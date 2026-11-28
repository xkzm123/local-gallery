'use strict';

const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const os = require('os');
const zlib = require('zlib');
const { spawn, execFile } = require('child_process');
const util = require('util');

const execFileAsync = util.promisify(execFile);

const DSH_HOME = process.env.DSH_HOME || path.join(os.homedir(), '.dsh');
const DSH_SESSIONS_DIR = path.join(DSH_HOME, 'sessions');
const DSH_WORKSPACE_JSON = path.join(DSH_HOME, 'storages', 'workspace.json');
const ZSTD_MAGIC = Buffer.from([0x28, 0xb5, 0x2f, 0xfd]);

// ---------------------------------------------------------------- Zstd Multi-frame Decoder & Cache
const sessionCache = new Map(); // absFile -> { mtimeMs, size, parsed }
const MAX_CACHE_ENTRIES = 60;
let scanCache = null; // { at, list } 目录扫描的短缓存

function decodeZstdJsonlFrames(buf) {
    if (!buf || !buf.length) return [];
    const offs = [];
    let idx = 0;
    while ((idx = buf.indexOf(ZSTD_MAGIC, idx)) !== -1) {
        offs.push(idx);
        idx += 4;
    }
    if (!offs.length) return [];

    const events = [];
    let i = 0;
    while (i < offs.length) {
        let decoded = null;
        let nextIdx = i + 1;
        // 如果压缩负载中偶现伪 magic 字节，向后扩展到下一个真正的帧边界
        for (let j = i + 1; j <= offs.length; j++) {
            const end = j < offs.length ? offs[j] : buf.length;
            try {
                decoded = zlib.zstdDecompressSync(buf.subarray(offs[i], end)).toString('utf8');
                nextIdx = j;
                break;
            } catch (e) {
                if (j === offs.length) break;
            }
        }
        if (decoded) {
            const lines = decoded.split(/\r?\n/);
            for (const line of lines) {
                if (!line.trim()) continue;
                try {
                    events.push(JSON.parse(line));
                } catch (e) { /* skip malformed line */ }
            }
        }
        i = nextIdx;
    }
    return events;
}

function clipText(str, maxLen) {
    const s = String(str == null ? '' : str);
    if (s.length <= maxLen) return { text: s, truncated: false };
    return { text: s.slice(0, maxLen) + '\n…（内容过长，已截断显示）', truncated: true };
}

function extractUserText(content) {
    if (!Array.isArray(content)) return '';
    const parts = [];
    for (const b of content) {
        if (!b) continue;
        if (b.type === 'text' && typeof b.text === 'string') parts.push(b.text);
        else if (b.type === 'image') parts.push('[图片附件]');
    }
    return parts.join('\n').trim();
}

function extractToolResultText(ev) {
    const msg = ev && ev.data && ev.data.message;
    const blocks = msg && Array.isArray(msg.content) ? msg.content : [];
    const parts = [];
    let isError = false;
    for (const b of blocks) {
        if (!b) continue;
        if (b.isError === true) isError = true;
        if (typeof b.text === 'string') parts.push(b.text);
        else if (Array.isArray(b.content)) {
            for (const sub of b.content) {
                if (sub && sub.type === 'text' && typeof sub.text === 'string') parts.push(sub.text);
                else if (sub && sub.type === 'image') parts.push('[图片结果]');
            }
        }
    }
    if (ev && ev.data && ev.data.error) isError = true;
    return { text: parts.join('\n').trim(), isError };
}

function parseSessionEvents(events, mtimeMs) {
    let header = null;
    let title = '';
    let fallbackTitle = '';
    let modelInfo = null;
    let openTurn = null;
    let lastEndReason = null;
    let lastEventTime = 0;
    let lastEventType = '';
    let turnCount = 0;

    const timeline = [];
    const toolMap = new Map();

    for (const ev of events) {
        if (!ev || typeof ev !== 'object') continue;
        if (typeof ev.time === 'number' && ev.time > lastEventTime) lastEventTime = ev.time;
        if (typeof ev.type === 'string') lastEventType = ev.type;

        if (ev.type === 'session') {
            header = {
                id: ev.id,
                version: ev.version,
                createdAt: ev.createdAt || 0,
                cwd: ev.cwd || '',
                agentPreset: ev.agentPreset || 'standard',
                isSeeded: !!ev.isSeeded,
            };
            continue;
        }

        if (ev.type === 'session/title' && ev.data && typeof ev.data.title === 'string') {
            title = ev.data.title.trim();
            continue;
        }

        if (ev.type === 'model/selection' && ev.data) {
            modelInfo = {
                provider: ev.data.provider || '',
                model: ev.data.model || '',
                reasoningEffort: ev.data.reasoningEffort || '',
            };
            continue;
        }

        if (ev.type === 'request/header' && ev.data) {
            const cfg = (ev.data.header && ev.data.header.config) || ev.data.config;
            if (cfg) {
                modelInfo = {
                    provider: cfg.provider || (modelInfo && modelInfo.provider) || '',
                    model: cfg.model || (modelInfo && modelInfo.model) || '',
                    reasoningEffort: cfg.reasoningEffort || (modelInfo && modelInfo.reasoningEffort) || '',
                };
            }
            continue;
        }

        if (ev.type === 'turn/start' && ev.data) {
            openTurn = ev.data.turn;
            turnCount++;
            continue;
        }

        if (ev.type === 'turn/end' && ev.data) {
            if (openTurn === ev.data.turn) openTurn = null;
            lastEndReason = ev.data.reason ? ev.data.reason.kind : 'completed';
            continue;
        }

        if (ev.type === 'system/message' && ev.data) {
            const txt = extractUserText(ev.data.content);
            if (txt) {
                timeline.push({ kind: 'system', seq: ev.seq, time: ev.time || 0, text: clipText(txt, 2500).text });
            }
            continue;
        }

        if (ev.type === 'user/message' && ev.data) {
            const srcKind = (ev.data.source && ev.data.source.kind) || 'user';
            const txt = extractUserText(ev.data.content);
            if (!txt) continue;
            const isInternal = srcKind === 'runtime-context' || srcKind === 'skill-catalog' || srcKind === 'time-context';
            if (!isInternal && srcKind === 'user' && !fallbackTitle) {
                fallbackTitle = txt.replace(/\s+/g, ' ').slice(0, 40);
            }
            const isNotice = !isInternal && srcKind !== 'user';
            timeline.push({
                kind: isInternal ? 'system' : (isNotice ? 'notice' : 'user'),
                sourceKind: srcKind,
                seq: ev.seq,
                time: ev.time || 0,
                text: isInternal || isNotice ? clipText(txt, 1200).text : txt,
            });
            continue;
        }

        if (ev.type === 'assistant/message' && ev.data && ev.data.message) {
            const content = Array.isArray(ev.data.message.content) ? ev.data.message.content : [];
            const reasoningParts = [];
            const textParts = [];
            for (const b of content) {
                if (!b) continue;
                if (b.type === 'reasoning' && b.text) reasoningParts.push(b.text);
                else if (b.type === 'text' && b.text) textParts.push(b.text);
            }
            const reasoning = reasoningParts.join('\n').trim();
            const text = textParts.join('\n').trim();
            if (reasoning || text) {
                timeline.push({
                    kind: 'assistant',
                    seq: ev.seq,
                    time: ev.time || 0,
                    turn: ev.data.turn,
                    step: ev.data.step,
                    reasoning,
                    text,
                });
            }
            continue;
        }

        if (ev.type === 'tool/call' && ev.data) {
            const argClip = clipText(ev.data.arguments || '', 1600);
            const item = {
                kind: 'tool',
                seq: ev.seq,
                time: ev.time || 0,
                turn: ev.data.turn,
                step: ev.data.step,
                callId: ev.data.callId || ('seq-' + ev.seq),
                name: ev.data.name || 'tool',
                argumentsText: argClip.text,
                resultText: '',
                isError: false,
                settled: false,
            };
            toolMap.set(item.callId, item);
            timeline.push(item);
            continue;
        }

        if (ev.type === 'tool/result' && ev.data) {
            const msg = ev.data.message || {};
            const callId = msg.toolCallId || (msg.source && msg.source.callId) || '';
            const resInfo = extractToolResultText(ev);
            const resClip = clipText(resInfo.text, 4000);
            const existing = callId ? toolMap.get(callId) : null;
            if (existing) {
                existing.resultText = resClip.text;
                existing.isError = resInfo.isError;
                existing.settled = true;
            } else {
                timeline.push({
                    kind: 'tool',
                    seq: ev.seq,
                    time: ev.time || 0,
                    turn: ev.data.turn,
                    step: ev.data.step,
                    callId: callId || ('seq-' + ev.seq),
                    name: 'tool_result',
                    argumentsText: '',
                    resultText: resClip.text,
                    isError: resInfo.isError,
                    settled: true,
                });
            }
        }
    }

    const now = Date.now();
    const lastActive = lastEventTime || mtimeMs || 0;
    // 一轮对话只有在 turn/start 之后没有对应 turn/end 才算真的在跑；
    // 再加一个最近活动窗口，避免 DSH 崩溃/强退后永远显示「运行中」
    const recentActive = openTurn !== null && (now - lastActive) < 120000;
    const live = (now - lastActive) < 20000;
    const userMessages = timeline.filter((m) => m.kind === 'user' && m.sourceKind === 'user');
    const lastVisible = [...timeline].reverse().find((m) => m.kind === 'assistant' && m.text) || userMessages[userMessages.length - 1];

    return {
        header,
        title: title || fallbackTitle || (header && header.id) || '未命名会话',
        model: modelInfo,
        isRunning: recentActive,
        live,
        openTurn,
        turnCount,
        toolCount: toolMap.size,
        lastEventAt: lastActive,
        lastEventType,
        lastEndReason: lastEndReason || (openTurn !== null && !recentActive ? 'interrupted' : 'completed'),
        totalEvents: events.length,
        messageCount: timeline.filter((m) => m.kind === 'user' || m.kind === 'assistant').length,
        lastPreview: lastVisible ? String(lastVisible.text || '').replace(/\s+/g, ' ').slice(0, 90) : '',
        timeline,
    };
}

async function readParsedSessionFile(absFile, stat) {
    const st = stat || await fsp.stat(absFile);
    const hit = sessionCache.get(absFile);
    if (hit && hit.mtimeMs === st.mtimeMs && hit.size === st.size) {
        return hit.parsed;
    }
    const buf = await fsp.readFile(absFile);
    const events = decodeZstdJsonlFrames(buf);
    const parsed = parseSessionEvents(events, st.mtimeMs);
    if (sessionCache.size >= MAX_CACHE_ENTRIES) {
        const oldestKey = sessionCache.keys().next().value;
        if (oldestKey) sessionCache.delete(oldestKey);
    }
    sessionCache.set(absFile, { mtimeMs: st.mtimeMs, size: st.size, parsed });
    return parsed;
}

async function readWorkspaceRegistry() {
    try {
        const raw = await fsp.readFile(DSH_WORKSPACE_JSON, 'utf8');
        const j = JSON.parse(raw);
        const tables = (j && j.tables && j.tables.workspaces) || {};
        const global = (j && j.global) || {};
        const archivedSet = new Set(Array.isArray(global.archivedSessionIds) ? global.archivedSessionIds : []);
        const pinnedSet = new Set(Array.isArray(global.pinnedSessionIds) ? global.pinnedSessionIds : []);
        const sessionToWs = new Map();
        const workspaces = [];
        for (const [id, ws] of Object.entries(tables)) {
            if (!ws || typeof ws !== 'object') continue;
            workspaces.push({
                id,
                title: ws.title || path.basename(ws.path || '') || id,
                path: ws.path || '',
                updatedAt: ws.updatedAt || '',
            });
            for (const sid of (ws.sessionIds || [])) {
                sessionToWs.set(sid, { id, title: ws.title || path.basename(ws.path || ''), path: ws.path || '' });
            }
        }
        return { workspaces, sessionToWs, archivedSet, pinnedSet };
    } catch (e) {
        return { workspaces: [], sessionToWs: new Map(), archivedSet: new Set(), pinnedSet: new Set() };
    }
}

async function scanSessionFiles() {
    // SSE 每 1.5 秒要探一次文件变化，这里做个极短的扫描缓存，避免反复 stat 上百个目录
    const now = Date.now();
    if (scanCache && now - scanCache.at < 700) return scanCache.list;
    const out = [];
    let wsDirs = [];
    try {
        wsDirs = await fsp.readdir(DSH_SESSIONS_DIR, { withFileTypes: true });
    } catch (e) {
        return out;
    }
    for (const wd of wsDirs) {
        if (!wd.isDirectory()) continue;
        const wsPath = path.join(DSH_SESSIONS_DIR, wd.name);
        let sessDirs = [];
        try {
            sessDirs = await fsp.readdir(wsPath, { withFileTypes: true });
        } catch (e) { continue; }
        for (const sd of sessDirs) {
            if (!sd.isDirectory()) continue;
            // 桌面端会话目录形如 session-<uuid>，ACP/其它入口创建的会话目录是裸 <uuid>，
            // 两种都要收进来，否则网页里会「看不到历史对话」
            const file = path.join(wsPath, sd.name, 'session.v4.jsonl.zstd');
            try {
                const st = await fsp.stat(file);
                if (st.isFile()) {
                    out.push({
                        sessionId: sd.name,
                        workspaceDir: wd.name,
                        file,
                        mtimeMs: st.mtimeMs,
                        size: st.size,
                        stat: st,
                    });
                }
            } catch (e) {}
        }
    }
    out.sort((a, b) => b.mtimeMs - a.mtimeMs);
    scanCache = { at: now, list: out };
    return out;
}

async function listDshSessions(opts = {}) {
    const limit = Math.min(300, Math.max(10, Number(opts.limit) || 80));
    const q = String(opts.q || '').trim().toLowerCase();
    const wsFilter = String(opts.workspace || '').trim();
    // all = 全部（默认） / hide = 隐藏归档 / only = 只看归档
    const archivedMode = opts.archivedMode === 'hide' || opts.archivedMode === 'only'
        ? opts.archivedMode
        : 'all';
    const includeEmpty = opts.includeEmpty === true;
    // 只列最近 N 天有活动的会话；0 = 不限
    const days = Math.max(0, Math.min(3650, Number(opts.days) || 0));
    const sinceMs = days > 0 ? Date.now() - days * 86400000 : 0;

    const [reg, files] = await Promise.all([readWorkspaceRegistry(), scanSessionFiles()]);
    const sessions = [];
    const counts = { total: files.length, archived: 0, running: 0, empty: 0, outOfRange: 0 };

    for (const item of files) {
        if (sessions.length >= limit) break;
        if (sinceMs && item.mtimeMs < sinceMs) { counts.outOfRange++; continue; }
        const wsMeta = reg.sessionToWs.get(item.sessionId);
        const archived = reg.archivedSet.has(item.sessionId);
        if (archived) counts.archived++;
        if (archivedMode === 'hide' && archived) continue;
        if (archivedMode === 'only' && !archived) continue;
        if (wsFilter && (!wsMeta || (wsMeta.id !== wsFilter && wsMeta.path !== wsFilter)) && item.workspaceDir !== wsFilter) continue;

        let parsed = null;
        try {
            parsed = await readParsedSessionFile(item.file, item.stat);
        } catch (e) { continue; }

        if (!includeEmpty && (parsed.totalEvents === 0 || parsed.messageCount === 0)) {
            counts.empty++;
            continue;
        }

        const cwd = (parsed.header && parsed.header.cwd) || (wsMeta && wsMeta.path) || '';
        const wsTitle = (wsMeta && wsMeta.title) || (cwd ? path.basename(cwd) : item.workspaceDir);
        const title = parsed.title || item.sessionId;
        if (q) {
            const hay = `${title} ${cwd} ${wsTitle} ${parsed.lastPreview} ${item.sessionId}`.toLowerCase();
            if (!hay.includes(q)) continue;
        }
        if (parsed.isRunning) counts.running++;

        sessions.push({
            sessionId: item.sessionId,
            workspaceDir: item.workspaceDir,
            workspaceTitle: wsTitle,
            cwd,
            title,
            createdAt: (parsed.header && parsed.header.createdAt) || 0,
            updatedAt: Math.round(item.mtimeMs),
            lastEventAt: Math.round(parsed.lastEventAt || item.mtimeMs),
            size: item.size,
            messageCount: parsed.messageCount,
            turnCount: parsed.turnCount,
            toolCount: parsed.toolCount,
            lastPreview: parsed.lastPreview,
            model: parsed.model,
            isRunning: parsed.isRunning,
            live: parsed.live,
            pinned: reg.pinnedSet.has(item.sessionId),
            archived,
        });
    }

    sessions.sort((a, b) => {
        if (a.isRunning !== b.isRunning) return a.isRunning ? -1 : 1;
        return b.updatedAt - a.updatedAt;
    });

    return {
        sessions,
        workspaces: reg.workspaces,
        counts,
        days,
        activeSessionId: sessions[0] ? sessions[0].sessionId : '',
    };
}

// 当前窗口正在进行的对话：取「最近真正活动过」的会话（优先正在运行的轮次）
async function getCurrentDshSession() {
    const all = await scanSessionFiles();
    if (!all.length) return null;

    let best = null;
    let bestScore = -1;
    for (const item of all.slice(0, 8)) {
        let parsed = null;
        try {
            parsed = await readParsedSessionFile(item.file, item.stat);
        } catch (e) { continue; }
        if (parsed.totalEvents === 0) continue;
        const score = (parsed.isRunning ? 1e15 : 0) + (parsed.lastEventAt || item.mtimeMs);
        if (score > bestScore) {
            bestScore = score;
            best = { item, parsed };
        }
    }
    if (!best) return null;

    const { item, parsed } = best;
    const reg = await readWorkspaceRegistry();
    const wsMeta = reg.sessionToWs.get(item.sessionId);
    const cwd = (parsed.header && parsed.header.cwd) || (wsMeta && wsMeta.path) || '';

    return {
        sessionId: item.sessionId,
        workspaceDir: item.workspaceDir,
        workspaceTitle: (wsMeta && wsMeta.title) || (cwd ? path.basename(cwd) : item.workspaceDir),
        cwd,
        title: parsed.title,
        header: parsed.header,
        model: parsed.model,
        isRunning: parsed.isRunning,
        live: parsed.live,
        lastEventAt: Math.round(parsed.lastEventAt || item.mtimeMs),
        lastEventType: parsed.lastEventType,
        turnCount: parsed.turnCount,
        toolCount: parsed.toolCount,
        totalEvents: parsed.totalEvents,
        updatedAt: Math.round(item.mtimeMs),
        fileSize: item.size,
        following: true,
        timeline: parsed.timeline.filter((m) => m.kind !== 'system'),
    };
}

async function locateSessionFile(sessionId, workspaceDir) {
    if (!sessionId) return null;
    // 只允许安全的目录名（session-xxx 或裸 uuid），杜绝路径穿越
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]{1,160}$/.test(sessionId) || sessionId.includes('..')) return null;
    if (workspaceDir && !/[\\/]/.test(workspaceDir) && !workspaceDir.includes('..')) {
        const direct = path.join(DSH_SESSIONS_DIR, workspaceDir, sessionId, 'session.v4.jsonl.zstd');
        try {
            const st = await fsp.stat(direct);
            if (st.isFile()) return { file: direct, workspaceDir, stat: st };
        } catch (e) {}
    }
    const all = await scanSessionFiles();
    const hit = all.find((x) => x.sessionId === sessionId);
    return hit || null;
}

async function getDshSessionDetail(opts = {}) {
    let target = null;
    if (opts.sessionId) {
        target = await locateSessionFile(opts.sessionId, opts.workspaceDir);
    } else {
        const all = await scanSessionFiles();
        target = all[0] || null;
    }
    if (!target) return null;

    const parsed = await readParsedSessionFile(target.file, target.stat);
    const includeRaw = !!opts.raw;
    const timeline = includeRaw ? parsed.timeline : parsed.timeline.filter((m) => m.kind !== 'system');
    const reg = await readWorkspaceRegistry();
    const wsMeta = reg.sessionToWs.get(target.sessionId);
    const cwd = (parsed.header && parsed.header.cwd) || (wsMeta && wsMeta.path) || '';

    return {
        sessionId: target.sessionId,
        workspaceDir: target.workspaceDir,
        workspaceTitle: (wsMeta && wsMeta.title) || (cwd ? path.basename(cwd) : target.workspaceDir),
        cwd,
        title: parsed.title,
        header: parsed.header,
        model: parsed.model,
        isRunning: parsed.isRunning,
        live: parsed.live,
        lastEventAt: Math.round(parsed.lastEventAt || target.mtimeMs),
        lastEventType: parsed.lastEventType,
        turnCount: parsed.turnCount,
        toolCount: parsed.toolCount,
        lastEndReason: parsed.lastEndReason,
        totalEvents: parsed.totalEvents,
        updatedAt: Math.round(target.mtimeMs),
        fileSize: target.size,
        following: false,
        timeline,
    };
}

// ---------------------------------------------------------------- Official ACP Client (dsh --profile acp)
async function resolveAcpCommand() {
    const candidates = [];
    // 1. 优先从运行中的 DeepSeek Harness.exe 同目录定位官方随附 CLI
    if (process.platform === 'win32') {
        try {
            const { stdout } = await execFileAsync(
                'powershell.exe',
                ['-NoProfile', '-NonInteractive', '-Command', "(Get-Process -Name 'DeepSeek Harness' -ErrorAction SilentlyContinue | Select-Object -First 1 -ExpandProperty Path)"],
                { encoding: 'utf8', timeout: 3000, windowsHide: true }
            );
            const runningExe = (stdout || '').trim();
            if (runningExe) candidates.push(path.dirname(runningExe));
        } catch (e) {}
        candidates.push(
            'E:\\software\\Deepseek Harness',
            path.join(process.env.LOCALAPPDATA || '', 'Programs', 'DeepSeek Harness'),
            path.join(process.env.ProgramFiles || '', 'DeepSeek Harness')
        );
        for (const dir of candidates) {
            if (!dir) continue;
            const exe = path.join(dir, 'DeepSeek Harness.exe');
            const asar = path.join(dir, 'resources', 'app.asar');
            const cli = path.join(asar, 'dsh', 'node_modules', '@deepseek-ai', 'dsh-desktop-host', 'lib', 'cli.js');
            // Plain Node cannot traverse inside app.asar via fs.existsSync, so verify exe + app.asar exist
            if (fs.existsSync(exe) && fs.existsSync(asar)) {
                return {
                    command: exe,
                    args: ['--expose-internals', cli, '--profile', 'acp'],
                    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
                };
            }
        }
    }
    const npmBin = path.join(process.env.APPDATA || '', 'npm', 'node_modules', '@deepseek-ai', 'dsh', 'lib', 'bin.js');
    if (fs.existsSync(npmBin)) {
        return { command: process.execPath, args: [npmBin, '--profile', 'acp'], env: { ...process.env } };
    }
    return { command: 'dsh', args: ['--profile', 'acp'], env: { ...process.env } };
}

class DshAcpBridge {
    constructor(onEvent) {
        this.onEvent = onEvent;
        this.proc = null;
        this.initPromise = null;
        this.nextId = 1;
        this.pending = new Map();
        this.openSessions = new Map(); // sessionId -> { cwd, configOptions, busy, lastUsedAt }
        this.permissions = new Map();  // requestId -> { resolve, timer }
        this.buf = '';
    }

    async ensureReady() {
        if (this.proc && !this.proc.killed && this.initPromise) {
            return this.initPromise;
        }
        this.initPromise = (async () => {
            const spec = await resolveAcpCommand();
            const child = spawn(spec.command, spec.args, {
                env: spec.env,
                stdio: ['pipe', 'pipe', 'pipe'],
                windowsHide: true,
            });
            this.proc = child;
            this.buf = '';

            child.stdout.on('data', (chunk) => {
                this.buf += chunk.toString('utf8');
                let nl;
                while ((nl = this.buf.indexOf('\n')) !== -1) {
                    const line = this.buf.slice(0, nl).trim();
                    this.buf = this.buf.slice(nl + 1);
                    if (line) this._handleLine(line);
                }
            });

            child.stderr.on('data', (chunk) => {
                const txt = chunk.toString('utf8').trim();
                if (txt) console.warn('[dsh-acp]', txt.slice(0, 300));
            });

            child.on('exit', () => {
                this.proc = null;
                this.initPromise = null;
                this.openSessions.clear();
                for (const [, p] of this.pending) {
                    p.reject(new Error('DSH ACP 进程已退出'));
                }
                this.pending.clear();
            });

            await this._request('initialize', { protocolVersion: 1, clientCapabilities: {} }, 15000);
            await this._request('authenticate', {}, 8000).catch(() => {});
            return true;
        })();

        try {
            return await this.initPromise;
        } catch (err) {
            this.shutdown();
            throw err;
        }
    }

    _handleLine(line) {
        let msg;
        try { msg = JSON.parse(line); } catch (e) { return; }

        if (msg.id !== undefined && msg.method) {
            this._handleIncomingRequest(msg);
            return;
        }
        if (msg.id !== undefined) {
            const p = this.pending.get(msg.id);
            if (!p) return;
            this.pending.delete(msg.id);
            clearTimeout(p.timer);
            if (msg.error) {
                const err = new Error(msg.error.message || 'ACP 请求失败');
                err.code = msg.error.code;
                p.reject(err);
            } else {
                p.resolve(msg.result);
            }
            return;
        }
        if (msg.method === 'session/update' && msg.params) {
            this.onEvent('acp-update', msg.params);
        }
    }

    _handleIncomingRequest(msg) {
        if (msg.method === 'session/request_permission') {
            const reqId = 'perm_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7);
            const params = msg.params || {};
            const timer = setTimeout(() => {
                this.resolvePermission(reqId, false);
            }, 90000);
            this.permissions.set(reqId, { rpcId: msg.id, timer, sessionId: params.sessionId });
            this.onEvent('acp-permission', {
                requestId: reqId,
                sessionId: params.sessionId,
                toolCall: params.toolCall || {},
                options: params.options || [],
            });
            return;
        }
        this._send({ jsonrpc: '2.0', id: msg.id, error: { code: -32601, message: 'Method not found' } });
    }

    resolvePermission(requestId, allow) {
        const entry = this.permissions.get(requestId);
        if (!entry) return false;
        this.permissions.delete(requestId);
        clearTimeout(entry.timer);
        this._send({
            jsonrpc: '2.0',
            id: entry.rpcId,
            result: {
                outcome: {
                    outcome: 'selected',
                    optionId: allow ? 'allow-once' : 'reject-once',
                },
            },
        });
        return true;
    }

    _send(payload) {
        if (!this.proc || !this.proc.stdin.writable) throw new Error('DSH ACP 管道未就绪');
        this.proc.stdin.write(JSON.stringify(payload) + '\n');
    }

    _request(method, params, timeoutMs = 30000) {
        const id = this.nextId++;
        return new Promise((resolve, reject) => {
            const timer = timeoutMs > 0 ? setTimeout(() => {
                this.pending.delete(id);
                reject(new Error(`ACP 请求超时 (${method})`));
            }, timeoutMs) : 0;
            this.pending.set(id, { resolve, reject, timer });
            try {
                this._send({ jsonrpc: '2.0', id, method, params });
            } catch (e) {
                clearTimeout(timer);
                this.pending.delete(id);
                reject(e);
            }
        });
    }

    async ensureSession(opts) {
        await this.ensureReady();
        const cwd = opts.cwd && fs.existsSync(opts.cwd) ? path.resolve(opts.cwd) : process.cwd();
        if (opts.mode === 'new' || !opts.sessionId) {
            const res = await this._request('session/new', { cwd, mcpServers: [] }, 25000);
            this.openSessions.set(res.sessionId, {
                cwd,
                configOptions: res.configOptions || [],
                busy: false,
                lastUsedAt: Date.now(),
            });
            return { sessionId: res.sessionId, configOptions: res.configOptions || [] };
        }

        const existing = this.openSessions.get(opts.sessionId);
        if (existing) {
            existing.lastUsedAt = Date.now();
            return { sessionId: opts.sessionId, configOptions: existing.configOptions || [] };
        }

        const res = await this._request('session/resume', {
            sessionId: opts.sessionId,
            cwd,
            mcpServers: [],
        }, 25000);
        this.openSessions.set(opts.sessionId, {
            cwd,
            configOptions: res.configOptions || [],
            busy: false,
            lastUsedAt: Date.now(),
        });
        return { sessionId: opts.sessionId, configOptions: res.configOptions || [] };
    }

    async setConfigOption(sessionId, configId, value) {
        await this.ensureReady();
        const res = await this._request('session/set_config_option', { sessionId, configId, value }, 15000);
        const rec = this.openSessions.get(sessionId);
        if (rec && res && res.configOptions) rec.configOptions = res.configOptions;
        return res;
    }

    // 读取桌面端当前可选的模型 / 思考强度（临时开一个空会话拿 configOptions，读完立刻清掉）
    async getModelConfig(opts = {}) {
        const now = Date.now();
        if (this._modelCache && (now - this._modelCache.at) < 5 * 60 * 1000) {
            return this._modelCache.data;
        }
        await this.ensureReady();
        const cwd = opts.cwd && fs.existsSync(opts.cwd) ? path.resolve(opts.cwd) : process.cwd();
        const res = await this._request('session/new', { cwd, mcpServers: [] }, 30000);
        const sid = res.sessionId;
        const configOptions = res.configOptions || [];
        await this._request('session/close', { sessionId: sid }, 8000).catch(() => {});
        this.openSessions.delete(sid);
        // 清理探测用的空会话目录，避免在 DSH 侧栏留下垃圾会话
        try {
            scanCache = null;
            let hit = null;
            for (let i = 0; i < 4 && !hit; i++) {
                hit = await locateSessionFile(sid);
                if (!hit) await new Promise((r) => setTimeout(r, 200));
            }
            if (hit && hit.stat.size < 8192) {
                await fsp.rm(path.dirname(hit.file), { recursive: true, force: true });
                scanCache = null;
            }
        } catch (e) {}

        const pick = (id) => {
            const opt = configOptions.find((c) => c && c.id === id);
            if (!opt) return null;
            const flat = [];
            for (const o of (opt.options || [])) {
                if (o && Array.isArray(o.options)) {
                    for (const sub of o.options) flat.push({ group: o.name || o.group || '', value: sub.value, name: sub.name || sub.value, desc: sub.description || '' });
                } else if (o) {
                    flat.push({ group: '', value: o.value, name: o.name || o.value, desc: o.description || '' });
                }
            }
            return { id: opt.id, name: opt.name, currentValue: opt.currentValue, options: flat };
        };
        const data = {
            model: pick('model'),
            reasoning: pick('reasoning_effort'),
            raw: configOptions,
        };
        this._modelCache = { at: Date.now(), data };
        return data;
    }

    async sendPrompt(opts) {
        const opened = await this.ensureSession(opts);
        const sid = opened.sessionId;
        const rec = this.openSessions.get(sid);
        if (rec && rec.busy) {
            const err = new Error('当前会话正在回复中，请稍候或先停止生成');
            err.status = 409;
            throw err;
        }
        if (opts.model && rec) {
            await this.setConfigOption(sid, 'model', opts.model).catch(() => {});
        }
        if (opts.reasoningEffort && rec) {
            await this.setConfigOption(sid, 'reasoning_effort', opts.reasoningEffort).catch(() => {});
        }
        if (rec) {
            rec.busy = true;
            rec.lastUsedAt = Date.now();
        }

        // 异步驱动 prompt 轮次，通过 SSE 实时推送增量和完成事件
        this._request('session/prompt', {
            sessionId: sid,
            prompt: [{ type: 'text', text: opts.text }],
        }, 0).then((res) => {
            if (rec) { rec.busy = false; rec.lastUsedAt = Date.now(); }
            this.onEvent('acp-done', { sessionId: sid, stopReason: (res && res.stopReason) || 'end_turn' });
        }).catch((err) => {
            if (rec) { rec.busy = false; rec.lastUsedAt = Date.now(); }
            this.onEvent('acp-done', { sessionId: sid, error: err.message || '发送失败' });
        });

        return { ok: true, sessionId: sid, configOptions: (rec && rec.configOptions) || opened.configOptions || [] };
    }

    cancel(sessionId) {
        if (!this.proc || !sessionId) return false;
        this._send({ jsonrpc: '2.0', method: 'session/cancel', params: { sessionId } });
        return true;
    }

    async closeSession(sessionId) {
        if (!this.proc || !this.openSessions.has(sessionId)) return;
        const rec = this.openSessions.get(sessionId);
        this.openSessions.delete(sessionId);
        if (rec) await this._request('session/close', { sessionId }, 10000).catch(() => {});
    }

    isBusy(sessionId) {
        const rec = this.openSessions.get(sessionId);
        return !!(rec && rec.busy);
    }

    ownsSession(sessionId) {
        return this.openSessions.has(sessionId);
    }

    shutdown() {
        for (const [, p] of this.permissions) clearTimeout(p.timer);
        this.permissions.clear();
        if (this.proc && !this.proc.killed) {
            try { this.proc.kill(); } catch (e) {}
        }
        this.proc = null;
        this.initPromise = null;
        this.openSessions.clear();
    }
}

module.exports = {
    DSH_HOME,
    DSH_SESSIONS_DIR,
    listDshSessions,
    getDshSessionDetail,
    getCurrentDshSession,
    locateSessionFile,
    DshAcpBridge,
};
