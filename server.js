#!/usr/bin/env node
/*
 * 本地图库浏览器 · 零依赖服务端
 * ------------------------------------------------------------------
 * 启动:  node server.js [--port=8710] [--root="D:\图片"] [--no-kill]
 *
 * 图库根目录不再写死：默认从 gallery/config.json 读取，
 * 也可以在网页里点「设置 → 更改图库目录」随时改，改完立即生效、无需重启。
 *
 * 接口:
 *   GET  /                    前端
 *   GET  /api/config          当前配置（root + ui）
 *   POST /api/config          保存配置 { root?, ui? }
 *   GET  /api/drives          盘符 + 常用目录（目录选择器用）
 *   GET  /api/browse?p=DIR    列出目录下的子目录（不受 root 限制，用于选路径）
 *   GET  /api/list?p=REL      root 内的目录内容；&recursive=1 递归
 *   GET  /img?p=REL           图片字节（Range / ETag / 强缓存）
 */
'use strict';

const http = require('http');
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const os = require('os');
const zlib = require('zlib');
const dgram = require('dgram');
const util = require('util');
const { execSync, execFile, exec } = require('child_process');
const execFileAsync = util.promisify(execFile);
const dshModule = require('./lib/dsh');

// ---------------------------------------------------------------- 参数
const argv = process.argv.slice(2);
const ARG_PORT = Number((argv.find((a) => a.startsWith('--port=')) || '').split('=')[1]) || 0;
const ARG_ROOT = (argv.find((a) => a.startsWith('--root=')) || '').split('=')[1]
    || (argv.find((a) => !a.startsWith('--')) || '');
const NO_KILL = argv.includes('--no-kill');
const OPEN_BROWSER = !argv.includes('--no-open');

const PORT = ARG_PORT || Number(process.env.PORT) || 8710;
const HOST = '0.0.0.0';
const APP_DIR = __dirname;
const PUBLIC_DIR = path.join(APP_DIR, 'public');
const CONFIG_PATH = process.env.GALLERY_CONFIG ? path.resolve(process.env.GALLERY_CONFIG) : path.join(APP_DIR, 'config.json');
/** 收藏 / 历史 / 中转区单独存一个文件：翻页时只重写这 2KB，不碰手改的 config.json */
const USERDATA_PATH = path.join(APP_DIR, 'userdata.json');

const MAX_RECURSIVE_FILES = 20000;
const MAX_DEPTH = 8;

const IMG_EXT = new Set(['.webp', '.jpg', '.jpeg', '.png', '.gif', '.avif', '.bmp', '.jfif', '.tif', '.tiff']);
const VID_EXT = new Set(['.mp4', '.webm', '.mov', '.mkv', '.m4v']);
const MEDIA_EXT = new Set([...IMG_EXT, ...VID_EXT]);

/** 文档类型：小说只认 .txt，PDF 只认 .pdf（与媒体白名单完全隔离） */
const DOC_EXT = new Map([['.txt', 'txt'], ['.pdf', 'pdf']]);
/** 书库聚合扫描上限（与递归浏览保持一致） */
const DOC_MAX_FILES = 20000;
/** /api/docs 结果缓存时长 */
const DOC_CACHE_TTL = 5000;
/** 分章上限 */
const MAX_CHAPTERS = 5000;
/** 单个 txt 参与分章的最大字节数，超出只按前 32MB 分章 */
const MAX_CHAPTER_SCAN = 32 * 1024 * 1024;
const docCache = new Map();
const metaCache = new Map();
const META_CACHE_MAX = 200;

const MIME = {
    '.html': 'text/html; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.mjs': 'text/javascript; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.svg': 'image/svg+xml',
    '.ico': 'image/x-icon',
    '.webp': 'image/webp',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.jfif': 'image/jpeg',
    '.png': 'image/png',
    '.gif': 'image/gif',
    '.avif': 'image/avif',
    '.bmp': 'image/bmp',
    '.tif': 'image/tiff',
    '.tiff': 'image/tiff',
    '.mp4': 'video/mp4',
    '.webm': 'video/webm',
    '.mov': 'video/quicktime',
    '.mkv': 'video/x-matroska',
    '.m4v': 'video/mp4',
    '.txt': 'text/plain; charset=utf-8',
    '.pdf': 'application/pdf',
};

/** 可压缩的静态资源后缀（图片/字体已经是压缩格式，再压只浪费 CPU） */
const COMPRESSIBLE_EXT = new Set(['.html', '.css', '.js', '.mjs', '.json', '.svg', '.txt', '.webmanifest']);
/** 静态资源压缩缓存：abs -> { mtimeMs, size, raw, gzip, br, etag } */
const staticCache = new Map();

/**
 * 取静态资源的压缩副本；文件 mtime / 大小变了才重建。
 * 一次构建、进程内复用，命中后只做一次 Buffer 比较，不再压。
 */
function buildStaticEntry(abs, st) {
    const raw = fs.readFileSync(abs);
    const entry = {
        mtimeMs: st.mtimeMs,
        size: st.size,
        raw: raw,
        gzip: zlib.gzipSync(raw, { level: 9 }),
        br: zlib.brotliCompressSync(raw, {
            params: {
                [zlib.constants.BROTLI_PARAM_QUALITY]: 6,
                [zlib.constants.BROTLI_PARAM_SIZE_HINT]: raw.length,
            },
        }),
        etag: 'W/"' + st.size.toString(16) + '-' + Math.floor(st.mtimeMs).toString(16) + '"',
    };
    return entry;
}

const DEFAULT_UI = {
    view: 'grid',        // grid | two | single | dual
    cols: 4,
    gap: 4,
    fit: 'auto',         // auto(原图比例) | cover | contain | fill
    theme: 'light',
    rot: 0,
    autoSpeed: 90,
    autoMode: 'scroll',  // scroll = 连续滚动 / step = 按间隔跳
    autoStep: 6,         // step 模式下的间隔（秒）
    slideSec: 6,
    playMode: 'loop',    // loop = 播完循环本册 / next = 播完跳下一册
    twoH: 100,           // 多列模式图片缩放（%），100 = 正好填满一列
    twoCols: 2,          // 多列模式列数 2–6
    dualRtl: false,      // 双页模式：从右向左翻页 (日漫习惯)
    dualCover: true,     // 双页模式：首页单张封皮
    recursive: false,
    showIndex: false,
    sort: 'name_asc',    // name_asc | name_desc | time_desc | time_asc | size_desc | size_asc | random
};

// ---------------------------------------------------------------- 配置
let CONFIG = {
    root: '',
    ui: { ...DEFAULT_UI },
    favorites: { folders: [], items: [] },
    history: {},
    staging: [],
};

// 去掉行注释和块注释（跳过字符串内部），让 config.json 可以写中文注释
function stripJsonComments(text) {
    let out = '';
    let inStr = false, quote = '', esc = false;
    for (let i = 0; i < text.length; i++) {
        const c = text[i], n = text[i + 1];
        if (inStr) {
            out += c;
            if (esc) esc = false;
            else if (c === '\\') esc = true;
            else if (c === quote) inStr = false;
            continue;
        }
        if (c === '"' || c === "'") { inStr = true; quote = c; out += c; continue; }
        if (c === '/' && n === '/') {
            while (i < text.length && text[i] !== '\n') i++;
            out += '\n';
            continue;
        }
        if (c === '/' && n === '*') {
            i += 2;
            while (i < text.length && !(text[i] === '*' && text[i + 1] === '/')) i++;
            i++;
            continue;
        }
        out += c;
    }
    return out;
}

// 生成带中文注释的 config.json（写盘用，注释不会丢）
function renderConfig(cfg) {
    const u = cfg.ui;
    const j = (v) => JSON.stringify(v);
    const b = (v) => (v ? 'true' : 'false');
    return [
        '{',
        '  // === 图库根目录 ==========================================',
        '  // 网页里「设置 -> 更改图库目录」选完会自动写这里',
        '  // 留空 = 启动后在网页里选；填绝对路径会直接用它',
        '  "root": ' + j(cfg.root) + ',',
        '',
        '  // ui = 界面与浏览的默认设置，网页里「保存设置」会写回这里',
        '  "ui": {',
        '    // 默认视图：grid = 网格 / two = 多列瀑布 / single = 单列条漫 / dual = 双页翻页',
        '    "view": ' + j(u.view) + ',',
        '    // 网格列数：1 - 8',
        '    "cols": ' + u.cols + ',',
        '    // 图片间距（px）：0 - 24',
        '    "gap": ' + u.gap + ',',
        '    // 图片填充：auto = 原图比例 / cover = 裁剪填满 / contain = 完整显示 / fill = 拉伸铺满',
        '    "fit": ' + j(u.fit) + ',',
        '    // 主题：light = 浅色 / dark = 深色',
        '    "theme": ' + j(u.theme) + ',',
        '    // 初始旋转角度：0 / 90 / 180 / 270',
        '    "rot": ' + u.rot + ',',
        '    // 自动滚动速度（px/s）：10 - 400，仅连续滚动时生效',
        '    "autoSpeed": ' + u.autoSpeed + ',',
        '    // 自动滚动方式：scroll = 连续匀速下滑 / step = 每隔 N 秒翻一屏',
        '    "autoMode": ' + j(u.autoMode || 'scroll') + ',',
        '    // 自动滚动间隔（秒）：1 - 60，仅 step 模式生效',
        '    "autoStep": ' + (u.autoStep || 6) + ',',
        '    // 幻灯片间隔（秒）：1 - 30',
        '    "slideSec": ' + u.slideSec + ',',
        '    // 播完一整册后：loop = 循环本册 / next = 自动跳下一个相册',
        '    "playMode": ' + j(u.playMode || 'loop') + ',',
        '    // 多列模式图片缩放（%）：100 = 填满一列，<100 变小留白，>100 放大裁边',
        '    "twoH": ' + (u.twoH || 100) + ',',
        '    // 多列模式列数：2 - 6',
        '    "twoCols": ' + (u.twoCols || 2) + ',',
        '    // 双页模式：从右向左翻页 (日漫习惯)',
        '    "dualRtl": ' + b(u.dualRtl) + ',',
        '    // 双页模式：首页单张封皮',
        '    "dualCover": ' + b(u.dualCover !== false) + ',',
        '    // 是否默认「读取所有子文件夹」',
        '    "recursive": ' + b(u.recursive) + ',',
        '    // 是否在图片上显示序号：true = 显示，false = 不显示',
        '    "showIndex": ' + b(u.showIndex) + ',',
        '    // 排序字段',
        '    "sort": ' + j(u.sort || 'name_asc'),
        '  }',
        '',
        '  // 收藏 / 阅读进度 / 中转区已移到 userdata.json（翻页时只重写那个文件，',
        '  // 这个文件只在你改设置时才会变）。要备份书签就一起拷这两个文件。',
        '}',
        '',
    ].join('\n');
}

/** 配置读取失败的原因（前端会显示，不再假装「还没选目录」） */
let CONFIG_ERROR = '';

function readConfig() {
    CONFIG_ERROR = '';
    let raw = '';
    try {
        raw = fs.readFileSync(CONFIG_PATH, 'utf8');
    } catch (e) {
        // 文件不存在：第一次运行
        CONFIG = { root: '', ui: { ...DEFAULT_UI }, favorites: { folders: [], items: [] }, history: {}, staging: [], books: {} };
        if (ARG_ROOT && isDir(ARG_ROOT)) CONFIG.root = path.resolve(ARG_ROOT);
        return;
    }
    try {
        // 记事本存 UTF-8 默认带 BOM，JSON.parse 会直接报错；先吃掉它
        let text = raw;
        if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
        const j = JSON.parse(stripJsonComments(text));
        CONFIG.root = typeof j.root === 'string' ? j.root : '';
        CONFIG.ui = { ...DEFAULT_UI, ...(j.ui || {}) };
        CONFIG.favorites = j.favorites && typeof j.favorites === 'object' ? {
            folders: cleanFavFolders(j.favorites.folders),
            items: Array.isArray(j.favorites.items) ? j.favorites.items.filter((x) => typeof x === 'string') : [],
        } : { folders: [], items: [] };
        CONFIG.history = j.history && typeof j.history === 'object' ? j.history : {};
        CONFIG.staging = Array.isArray(j.staging) ? j.staging : [];
        CONFIG.books = j.books && typeof j.books === 'object' && !Array.isArray(j.books) ? j.books : {};
    } catch (e) {
        // 文件在、但读不懂：保留磁盘上的原文，不要把 root 静默清空
        CONFIG = { root: '', ui: { ...DEFAULT_UI }, favorites: { folders: [], items: [] }, history: {}, staging: [], books: {} };
        CONFIG_ERROR = 'config.json 解析失败：' + e.message;
        console.error('[gallery] ' + CONFIG_ERROR);
    }
    if (ARG_ROOT && isDir(ARG_ROOT)) CONFIG.root = path.resolve(ARG_ROOT);
}

function writeConfig() {
    const ui = safeUi();
    const text = renderConfig({ root: CONFIG.root, ui: ui });
    // 写盘前先确认生成的内容能被解析回来，防止把 config.json 写成坏文件
    const round = JSON.parse(stripJsonComments(text));
    if (!round || typeof round !== 'object' || !round.ui) throw new Error('配置生成异常');
    const tmp = CONFIG_PATH + '.tmp';
    fs.writeFileSync(tmp, text, 'utf8');
    fs.renameSync(tmp, CONFIG_PATH);
    CONFIG.ui = ui;
    return round;
}

function cleanFavFolders(list) {
    return (Array.isArray(list) ? list : []).filter((x) => typeof x === 'string' && x.trim() !== '');
}

/** 读取 userdata.json（收藏 / 历史 / 中转区）；返回是否读到 */
function readUserData() {
    let raw = '';
    try { raw = fs.readFileSync(USERDATA_PATH, 'utf8'); } catch (e) { return false; }
    if (raw.charCodeAt(0) === 0xfeff) raw = raw.slice(1);
    try {
        const j = JSON.parse(raw);
        if (j && typeof j === 'object') {
            if (j.favorites && typeof j.favorites === 'object') {
                CONFIG.favorites = {
                    folders: cleanFavFolders(j.favorites.folders),
                    items: Array.isArray(j.favorites.items) ? j.favorites.items.filter((x) => typeof x === 'string') : [],
                };
            }
            if (j.history && typeof j.history === 'object' && !Array.isArray(j.history)) CONFIG.history = j.history;
            if (Array.isArray(j.staging)) CONFIG.staging = j.staging;
            if (j.books && typeof j.books === 'object' && !Array.isArray(j.books)) CONFIG.books = j.books;
        }
        return true;
    } catch (e) {
        // 文件坏了就留着原文，不覆盖（用户还能手工救回来）
        console.error('[gallery] userdata.json 解析失败，已忽略：' + e.message);
        return false;
    }
}

let userDataTimer = 0;
/** 立刻落盘（原子写：临时文件 + rename） */
function writeUserData() {
    if (userDataTimer) { clearTimeout(userDataTimer); userDataTimer = 0; }
    const text = JSON.stringify({
        favorites: CONFIG.favorites || { folders: [], items: [] },
        history: CONFIG.history || {},
        staging: CONFIG.staging || [],
        books: CONFIG.books || {},
    }, null, 2);
    try {
        const tmp = USERDATA_PATH + '.tmp';
        fs.writeFileSync(tmp, text, 'utf8');
        fs.renameSync(tmp, USERDATA_PATH);
        return true;
    } catch (e) {
        console.error('[gallery] 写 userdata.json 失败：' + e.message);
        return false;
    }
}

/** 翻页记录这类高频写入：攒一会儿再落盘 */
function scheduleUserDataWrite(delay) {
    if (userDataTimer) clearTimeout(userDataTimer);
    userDataTimer = setTimeout(() => { userDataTimer = 0; writeUserData(); }, Math.max(200, delay || 1200));
}

/**
 * 老版本把收藏/历史/中转区存在 config.json 里。
 * 第一次启动时搬到 userdata.json，并把 config.json 重写成只有 root + ui 的干净版本。
 */
function migrateUserData() {
    if (fs.existsSync(USERDATA_PATH)) return;
    if (CONFIG_ERROR) return; // 配置都读不懂，别拿空值去覆盖
    const hasLegacy = (CONFIG.favorites && ((CONFIG.favorites.folders || []).length || (CONFIG.favorites.items || []).length))
        || Object.keys(CONFIG.history || {}).length
        || (CONFIG.staging || []).length;
    writeUserData();
    try { writeConfig(); } catch (e) { console.error('[gallery] 迁移后重写 config.json 失败：' + e.message); }
    if (hasLegacy) console.log('[gallery] 已把收藏/历史/中转区迁移到 ' + USERDATA_PATH);
}

function clampInt(v, lo, hi, dflt) {
    const n = Number(v);
    if (!isFinite(n)) return dflt;
    return Math.min(hi, Math.max(lo, Math.round(n)));
}

/** 把任意来源的 ui 规整成合法值，避免写出 undefined / 越界值。 */
function safeUi() {
    const u = CONFIG.ui || {};
    const pick = (k) => (u[k] === undefined || u[k] === null ? DEFAULT_UI[k] : u[k]);
    const out = {
        view: pick('view'),
        cols: clampInt(pick('cols'), 1, 8, DEFAULT_UI.cols),
        gap: clampInt(pick('gap'), 0, 24, DEFAULT_UI.gap),
        fit: pick('fit'),
        theme: pick('theme'),
        rot: Number(pick('rot')),
        autoSpeed: clampInt(pick('autoSpeed'), 10, 400, DEFAULT_UI.autoSpeed),
        autoMode: pick('autoMode'),
        autoStep: clampInt(pick('autoStep'), 1, 60, DEFAULT_UI.autoStep),
        slideSec: clampInt(pick('slideSec'), 1, 30, DEFAULT_UI.slideSec),
        playMode: pick('playMode'),
        twoH: clampInt(pick('twoH'), 60, 150, 100),
        twoCols: clampInt(pick('twoCols'), 2, 6, 2),
        dualRtl: !!pick('dualRtl'),
        dualCover: pick('dualCover') !== false,
        recursive: !!pick('recursive'),
        showIndex: !!pick('showIndex'),
        sort: pick('sort') || 'name_asc',
    };
    if (['grid', 'two', 'single', 'dual'].indexOf(out.view) < 0) out.view = DEFAULT_UI.view;
    if (['auto', 'cover', 'contain', 'fill'].indexOf(out.fit) < 0) out.fit = DEFAULT_UI.fit;
    if (['light', 'dark'].indexOf(out.theme) < 0) out.theme = DEFAULT_UI.theme;
    if (['scroll', 'step'].indexOf(out.autoMode) < 0) out.autoMode = DEFAULT_UI.autoMode;
    if (['loop', 'next'].indexOf(out.playMode) < 0) out.playMode = DEFAULT_UI.playMode;
    if ([0, 90, 180, 270].indexOf(out.rot) < 0) out.rot = 0;
    if (out.sort === 'name') out.sort = 'name_asc';
    if (['name_asc', 'name_desc', 'time_desc', 'time_asc', 'size_desc', 'size_asc', 'random'].indexOf(out.sort) < 0) {
        out.sort = DEFAULT_UI.sort;
    }
    return out;
}

function isDir(p) {
    try { return fs.statSync(p).isDirectory(); } catch (e) { return false; }
}

/** 当前生效的图库根（可能为空字符串 = 还没选） */
function root() {
    return CONFIG.root && isDir(CONFIG.root) ? path.resolve(CONFIG.root) : '';
}

// ---------------------------------------------------------------- 工具
function log(...a) { console.log('[gallery]', ...a); }

function isImage(name) {
    return IMG_EXT.has(path.extname(name).toLowerCase());
}

function isVideo(name) {
    return VID_EXT.has(path.extname(name).toLowerCase());
}

function isMedia(name) {
    return MEDIA_EXT.has(path.extname(name).toLowerCase());
}

/** 文档类型判定：返回 'txt' | 'pdf' | null。与 isMedia 互不重叠 */
function docKind(name) {
    return DOC_EXT.get(path.extname(String(name == null ? '' : name)).toLowerCase()) || null;
}

function fail(status, msg) {
    const e = new Error(msg);
    e.status = status;
    return e;
}

function resolveSafe(rel) {
    const R = root();
    if (!R) throw fail(409, '还没有设置图库目录');
    let clean = String(rel == null ? '' : rel).replace(/\\/g, '/').replace(/^\/+/, '');
    if (clean.includes('\0')) throw fail(400, 'bad path');
    const abs = path.resolve(R, clean);
    const r = path.relative(R, abs);
    if (r === '') return abs;
    if (r.startsWith('..') || path.isAbsolute(r)) throw fail(403, 'path out of root');
    return abs;
}

function toRel(abs) {
    const R = root();
    if (!R) return '';
    const r = path.relative(R, abs).replace(/\\/g, '/');
    return r === '' ? '' : r;
}

async function mapLimit(list, limit, fn) {
    const out = new Array(list.length);
    let i = 0;
    const workers = new Array(Math.min(limit, list.length || 1)).fill(0).map(async () => {
        for (;;) {
            const k = i++;
            if (k >= list.length) return;
            out[k] = await fn(list[k], k);
        }
    });
    await Promise.all(workers);
    return out;
}

// ---------------------------------------------------------------- 尺寸探测
const dimCache = new Map();
/** 宽高索引：重启后不用把每张图的文件头再读一遍 */
const DIM_INDEX_PATH = path.join(APP_DIR, '.cache', 'media-index.json');
let dimIndexReady = null;
let dimIndexTimer = 0;

function loadDimIndex() {
    if (dimIndexReady) return dimIndexReady;
    dimIndexReady = (async () => {
        try {
            const raw = await fsp.readFile(DIM_INDEX_PATH, 'utf8');
            const j = JSON.parse(raw);
            const dims = j && j.dims;
            if (dims && typeof dims === 'object') {
                for (const k of Object.keys(dims)) {
                    const v = dims[k];
                    if (Array.isArray(v) && v.length >= 3 && typeof v[0] === 'number') {
                        dimCache.set(k, { mtimeMs: v[0], w: v[1] | 0, h: v[2] | 0 });
                    }
                }
            }
        } catch (e) { /* 第一次运行没有索引，正常 */ }
        return dimCache;
    })();
    return dimIndexReady;
}

function saveDimIndex() {
    if (dimIndexTimer) { clearTimeout(dimIndexTimer); dimIndexTimer = 0; }
    try {
        if (!dimCache.size) return;
        // 超过上限时只留最近写入的 4 万条，别让索引无限长
        if (dimCache.size > 40000) {
            const drop = dimCache.size - 40000;
            let i = 0;
            for (const k of dimCache.keys()) {
                if (i++ >= drop) break;
                dimCache.delete(k);
            }
        }
        const dims = {};
        for (const [k, v] of dimCache) dims[k] = [v.mtimeMs, v.w, v.h];
        fs.mkdirSync(path.dirname(DIM_INDEX_PATH), { recursive: true });
        const tmp = DIM_INDEX_PATH + '.tmp';
        fs.writeFileSync(tmp, JSON.stringify({ version: 1, dims }), 'utf8');
        fs.renameSync(tmp, DIM_INDEX_PATH);
    } catch (e) {
        console.error('[gallery] 写宽高索引失败：' + e.message);
    }
}

function scheduleDimIndexSave() {
    if (dimIndexTimer) return;
    dimIndexTimer = setTimeout(saveDimIndex, 5000);
    if (dimIndexTimer.unref) dimIndexTimer.unref();
}

function parseDims(b) {
    if (!b || b.length < 16) return null;

    // WEBP: 遍历 RIFF chunk，兼容 VP8X(带 alpha/动图) / VP8(有损) / VP8L(无损)
    if (b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP') {
        let p = 12;
        let guard = 0;
        while (p + 8 <= b.length && guard++ < 32) {
            const id = b.toString('ascii', p, p + 4);
            const size = b.readUInt32LE(p + 4);
            const d = p + 8;
            if (id === 'VP8X' && d + 10 <= b.length) {
                return {
                    w: (b[d + 4] | (b[d + 5] << 8) | (b[d + 6] << 16)) + 1,
                    h: (b[d + 7] | (b[d + 8] << 8) | (b[d + 9] << 16)) + 1,
                };
            }
            if (id === 'VP8 ' && d + 10 <= b.length) {
                if (b[d + 3] === 0x9d && b[d + 4] === 0x01 && b[d + 5] === 0x2a) {
                    return { w: b.readUInt16LE(d + 6) & 0x3fff, h: b.readUInt16LE(d + 8) & 0x3fff };
                }
                return null;
            }
            if (id === 'VP8L' && d + 5 <= b.length && b[d] === 0x2f) {
                const v = b.readUInt32LE(d + 1);
                return { w: (v & 0x3fff) + 1, h: ((v >> 14) & 0x3fff) + 1 };
            }
            if (size <= 0 || size > b.length) break;
            p = d + size + (size & 1);
        }
        return null;
    }

    // PNG
    if (b[0] === 0x89 && b.toString('ascii', 1, 4) === 'PNG' && b.length >= 24) {
        return { w: b.readUInt32BE(16), h: b.readUInt32BE(20) };
    }

    // GIF
    if (b.toString('ascii', 0, 3) === 'GIF' && b.length >= 10) {
        return { w: b.readUInt16LE(6), h: b.readUInt16LE(8) };
    }

    // BMP
    if (b[0] === 0x42 && b[1] === 0x4d && b.length >= 26) {
        return { w: Math.abs(b.readInt32LE(18)), h: Math.abs(b.readInt32LE(22)) };
    }

    // JPEG: 扫 SOFn 段
    if (b[0] === 0xff && b[1] === 0xd8) {
        let p = 2;
        while (p + 9 < b.length) {
            if (b[p] !== 0xff) { p++; continue; }
            const m = b[p + 1];
            if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7)) { p += 2; continue; }
            const len = b.readUInt16BE(p + 2);
            if (len < 2) break;
            const isSof = m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc;
            if (isSof) return { h: b.readUInt16BE(p + 5), w: b.readUInt16BE(p + 7) };
            p += 2 + len;
        }
    }
    return null;
}

async function probeDims(abs, stat) {
    if (isVideo(abs)) return { mtimeMs: stat.mtimeMs, w: 0, h: 0 };
    if (!dimIndexReady) await loadDimIndex();
    const hit = dimCache.get(abs);
    if (hit && hit.mtimeMs === stat.mtimeMs) return hit;
    let out = { mtimeMs: stat.mtimeMs, w: 0, h: 0 };
    try {
        const fh = await fsp.open(abs, 'r');
        const buf = Buffer.alloc(131072);
        const { bytesRead } = await fh.read(buf, 0, buf.length, 0);
        await fh.close();
        const d = parseDims(buf.subarray(0, bytesRead));
        if (d && d.w > 0 && d.h > 0) out = { mtimeMs: stat.mtimeMs, w: d.w, h: d.h };
    } catch (e) { /* ignore */ }
    if (dimCache.size > 40000) dimCache.clear();
    dimCache.set(abs, out);
    scheduleDimIndexSave();
    return out;
}

// ---------------------------------------------------------------- 目录扫描
const listCache = new Map();

async function countMediaIn(dirAbs) {
    let n = 0, cover = '', sub = 0;
    try {
        const ents = await fsp.readdir(dirAbs, { withFileTypes: true });
        for (const e of ents) {
            if (e.name.startsWith('.')) continue;
            if (e.isDirectory()) { sub++; continue; }
            if (!e.isFile() || !isMedia(e.name)) continue;
            n++;
            if (!cover) cover = e.name;
            else if (isImage(e.name) && isVideo(cover)) cover = e.name;
            else if (isImage(e.name) && isImage(cover) && e.name.localeCompare(cover, 'zh-CN', { numeric: true }) < 0) cover = e.name;
        }
    } catch (e) { /* ignore */ }
    return { n, cover, sub };
}

async function countAlbumTree(dirAbs) {
    let mediaCount = 0;
    let otherFiles = 0;
    let subDirs = 0;
    let totalBytes = 0;
    async function walk(cur, depth) {
        if (depth > 16) return;
        let ents = [];
        try { ents = await fsp.readdir(cur, { withFileTypes: true }); } catch (e) { return; }
        for (const e of ents) {
            const child = path.join(cur, e.name);
            if (e.isDirectory()) {
                subDirs++;
                await walk(child, depth + 1);
            } else if (e.isFile()) {
                try { totalBytes += (await fsp.stat(child)).size; } catch (err) {}
                if (isMedia(e.name)) mediaCount++;
                else otherFiles++;
            }
        }
    }
    await walk(dirAbs, 0);
    return { mediaCount, otherFiles, subDirs, totalBytes };
}

// ------------------------------------------------------------ 文档书库（TXT / PDF）

/** 递归聚合 root 下所有 txt / pdf；kind = 'all' | 'txt' | 'pdf' */
async function scanDocs(kind) {
    const R = root();
    if (!R) throw fail(409, '还没有设置图库目录');
    const key = kind + '|' + R;
    const hit = docCache.get(key);
    if (hit && Date.now() - hit.at < DOC_CACHE_TTL) return { ...hit.data, cached: true };

    const items = [];
    let truncated = false;

    async function walk(dirAbs, relDir, depth) {
        if (truncated || depth > MAX_DEPTH) return;
        let ents;
        try { ents = await fsp.readdir(dirAbs, { withFileTypes: true }); } catch (e) { return; }
        for (const e of ents) {
            if (truncated) return;
            if (!e.name || e.name.startsWith('.')) continue;
            const rel = relDir ? relDir + '/' + e.name : e.name;
            const abs = path.join(dirAbs, e.name);
            if (e.isDirectory()) { await walk(abs, rel, depth + 1); continue; }
            if (!e.isFile()) continue;
            const k = docKind(e.name);
            if (!k || (kind !== 'all' && k !== kind)) continue;
            let st;
            try { st = await fsp.stat(abs); } catch (err) { continue; }
            items.push({ n: e.name, p: rel, s: st.size, t: Math.floor(st.mtimeMs), dir: relDir, k });
            if (items.length >= DOC_MAX_FILES) { truncated = true; return; }
        }
    }
    await walk(R, '', 0);

    items.sort((a, b) => String(a.p).localeCompare(String(b.p), 'zh-CN', { numeric: true }));
    const data = { kind, total: items.length, truncated, items };
    docCache.set(key, { at: Date.now(), data });
    return data;
}

/** BOM 优先；无 BOM 时严格试解 UTF-8，失败按 GB18030（覆盖 GBK/GB2312） */
function detectTextEncoding(buf) {
    if (buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) return { encoding: 'utf-8', bom: true };
    if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) return { encoding: 'utf-16le', bom: true };
    if (buf.length >= 2 && buf[0] === 0xfe && buf[1] === 0xff) return { encoding: 'utf-16be', bom: true };
    // 采样尾部可能正好切在多字节字符中间：逐个回退 0-3 字节再试，
    // 只要有一种切法能严格解通，就认定是 UTF-8（GBK 文本在任何切法下都会失败）
    for (let cut = 0; cut <= 3 && cut < buf.length; cut++) {
        try {
            new TextDecoder('utf-8', { fatal: true }).decode(buf.subarray(0, buf.length - cut));
            return { encoding: 'utf-8', bom: false };
        } catch (e) { /* 继续回退 */ }
    }
    return { encoding: 'gb18030', bom: false };
}

const CHAPTER_RE = /^[\s\u3000]{0,8}(?:第[零一二三四五六七八九十百千万两〇0-9]{1,12}[章节回卷部篇集话幕]|序章|楔子|引子|尾声|后记|番外|Chapter\s+[0-9IVXLC]{1,6}\b|CHAPTER\s+[0-9IVXLC]{1,6}\b)/;
const NUM_CHAPTER_RE = /^[\s\u3000]{0,4}[0-9]{1,4}[、.．][\s\u3000]*\S/;

/** 按行扫字节，返回 [{t: 标题, o: 起始字节, l: 字节长度}] */
function splitChapters(buf, encoding) {
    const dec = new TextDecoder(encoding);
    const chapters = [];
    let start = 0;
    while (start < buf.length && chapters.length < MAX_CHAPTERS) {
        let end = buf.indexOf(0x0a, start);
        if (end === -1) end = buf.length;
        const lineLen = end - start;
        if (lineLen > 0 && lineLen <= 200) {
            let line = '';
            try { line = dec.decode(buf.subarray(start, end)).replace(/\r$/, ''); } catch (e) { line = ''; }
            if (line && (CHAPTER_RE.test(line) || NUM_CHAPTER_RE.test(line))) {
                chapters.push({ t: line.trim().slice(0, 80), o: start, l: 0 });
            }
        }
        start = end + 1;
    }
    for (let i = 0; i < chapters.length; i++) {
        const next = chapters[i + 1];
        chapters[i].l = (next ? next.o : buf.length) - chapters[i].o;
    }
    return chapters;
}

/** txt 元信息：编码 + 分章表（按 path+size+mtime 缓存） */
async function probeTextMeta(abs, rel, st) {
    const key = st.size + '-' + Math.floor(st.mtimeMs);
    const hit = metaCache.get(abs);
    if (hit && hit.key === key) return { ...hit.data, cached: true };

    const scanLen = Math.min(st.size, MAX_CHAPTER_SCAN);
    const fh = await fsp.open(abs, 'r');
    let buf;
    try {
        buf = Buffer.alloc(scanLen);
        if (scanLen > 0) await fh.read(buf, 0, scanLen, 0);
    } finally {
        await fh.close();
    }
    const det = detectTextEncoding(buf.subarray(0, Math.min(buf.length, 64 * 1024)));
    const chapters = splitChapters(buf, det.encoding);
    if (chapters.length && chapters[0].o > 0) chapters.unshift({ t: '开始', o: 0, l: chapters[0].o });

    const data = {
        p: rel,
        k: 'txt',
        size: st.size,
        mtime: Math.floor(st.mtimeMs),
        encoding: det.encoding,
        bom: det.bom,
        chapters: chapters.length > 1 ? chapters : [],
        truncated: st.size > MAX_CHAPTER_SCAN || chapters.length >= MAX_CHAPTERS,
    };
    metaCache.set(abs, { key, data });
    if (metaCache.size > META_CACHE_MAX) {
        const first = metaCache.keys().next().value;
        if (first !== undefined) metaCache.delete(first);
    }
    return data;
}

function invalidateCachesUnder(absPath) {
    listCache.clear();
    docCache.clear();
    metaCache.clear();
    if (!absPath) {
        dimCache.clear();
        return;
    }
    const prefix = absPath.endsWith(path.sep) ? absPath : absPath + path.sep;
    for (const k of dimCache.keys()) {
        if (k === absPath || k.startsWith(prefix)) dimCache.delete(k);
    }
}

async function listDir(relDir) {
    const abs = resolveSafe(relDir);
    const stat = await fsp.stat(abs).catch(() => null);
    if (!stat) throw fail(404, '目录不存在');
    if (!stat.isDirectory()) throw fail(400, '不是目录');

    const cached = listCache.get(abs);
    // 目录 mtime 只反映「增删文件」，原地替换一张图不会变；再加一个短 TTL 兜住这种情况
    if (cached && cached.mtimeMs === stat.mtimeMs && Date.now() - cached.at < 4000) {
        return { ...cached.data, cached: true };
    }

    const ents = await fsp.readdir(abs, { withFileTypes: true });
    const dirEnts = [], fileEnts = [];
    for (const e of ents) {
        if (e.name.startsWith('.')) continue;
        if (e.isDirectory()) dirEnts.push(e);
        else if (e.isFile() && isMedia(e.name)) fileEnts.push(e);
    }

    const dirs = await mapLimit(dirEnts, 16, async (e) => {
        const childAbs = path.join(abs, e.name);
        const c = await countMediaIn(childAbs);
        let mtime = 0;
        try { mtime = (await fsp.stat(childAbs)).mtimeMs; } catch (err) { }
        return { n: e.name, p: toRel(childAbs), count: c.n, sub: c.sub, cover: c.cover, t: Math.round(mtime) };
    });

    const files = await mapLimit(fileEnts, 24, async (e) => {
        const fAbs = path.join(abs, e.name);
        let st;
        try { st = await fsp.stat(fAbs); } catch (err) { return null; }
        const d = await probeDims(fAbs, st);
        return { n: e.name, p: toRel(fAbs), s: st.size, t: Math.round(st.mtimeMs), w: d.w, h: d.h, v: isVideo(e.name) ? 1 : 0 };
    });

    const clean = files.filter(Boolean).sort((a, b) => a.n.localeCompare(b.n, 'zh-CN', { numeric: true }));
    const data = {
        path: toRel(abs),
        name: path.basename(abs) || root(),
        parent: (() => {
            const r = toRel(abs);
            if (!r) return null;
            const i = r.lastIndexOf('/');
            return i < 0 ? '' : r.slice(0, i);
        })(),
        dirs: dirs.sort((a, b) => a.n.localeCompare(b.n, 'zh-CN', { numeric: true })),
        files: clean,
        total: clean.length,
    };

    if (listCache.size > 500) listCache.clear();
    listCache.set(abs, { mtimeMs: stat.mtimeMs, at: Date.now(), data });
    return { ...data, cached: false };
}

async function listRecursive(relDir) {
    const abs0 = resolveSafe(relDir);
    const out = [];
    let truncated = false;

    async function walk(abs, depth) {
        if (truncated || depth > MAX_DEPTH) return;
        let ents = [];
        try { ents = await fsp.readdir(abs, { withFileTypes: true }); } catch (e) { return; }

        const files = ents.filter((e) => e.isFile() && isMedia(e.name) && !e.name.startsWith('.'));
        await mapLimit(files, 24, async (e) => {
            if (out.length >= MAX_RECURSIVE_FILES) { truncated = true; return; }
            const fAbs = path.join(abs, e.name);
            let st;
            try { st = await fsp.stat(fAbs); } catch (err) { return; }
            const d = await probeDims(fAbs, st);
            out.push({ n: e.name, p: toRel(fAbs), f: toRel(abs), s: st.size, t: Math.round(st.mtimeMs), w: d.w, h: d.h, v: isVideo(e.name) ? 1 : 0 });
        });

        for (const s of ents.filter((e) => e.isDirectory() && !e.name.startsWith('.'))) {
            if (truncated) return;
            await walk(path.join(abs, s.name), depth + 1);
        }
    }

    const stat = await fsp.stat(abs0).catch(() => null);
    if (!stat || !stat.isDirectory()) throw fail(404, '目录不存在');
    await walk(abs0, 0);

    out.sort((a, b) => {
        if (a.f !== b.f) return a.f.localeCompare(b.f, 'zh-CN', { numeric: true });
        return a.n.localeCompare(b.n, 'zh-CN', { numeric: true });
    });

    return { path: toRel(abs0), files: out, total: out.length, truncated, recursive: true };
}

/** 目录选择器用：列任意路径下的子目录（不读文件内容，只列名字）；withFiles 时连文件名一起列 */
async function browseDir(target, withFiles) {
    if (process.platform === 'win32' && (!target || /^[A-Za-z]:?$/.test(target))) {
        const drives = [];
        for (let i = 67; i <= 90; i++) {
            const d = String.fromCharCode(i) + ':\\';
            if (isDir(d)) drives.push({ n: d, p: d });
        }
        return { path: '', parent: null, dirs: drives, drives: true, files: [] };
    }
    const abs = path.resolve(target);
    if (!isDir(abs)) throw fail(404, '目录不存在');
    const ents = await fsp.readdir(abs, { withFileTypes: true }).catch(() => []);
    const dirs = ents
        .filter((e) => e.isDirectory() && !e.name.startsWith('.'))
        .map((e) => ({ n: e.name, p: path.join(abs, e.name) }))
        .sort((a, b) => a.n.localeCompare(b.n, 'zh-CN', { numeric: true }));
    const files = withFiles
        ? ents
            .filter((e) => e.isFile() && !e.name.startsWith('.'))
            .map((e) => ({ n: e.name, p: path.join(abs, e.name) }))
            .sort((a, b) => a.n.localeCompare(b.n, 'zh-CN', { numeric: true }))
        : [];
    const parent = path.dirname(abs);
    return { path: abs, parent: parent === abs ? null : parent, dirs, files };
}

function quickPlaces() {
    const home = os.homedir();
    const cands = [
        { n: '桌面', p: path.join(home, 'Desktop') },
        { n: '下载', p: path.join(home, 'Downloads') },
        { n: '图片', p: path.join(home, 'Pictures') },
        { n: '文档', p: path.join(home, 'Documents') },
        { n: '用户目录', p: home },
    ];
    return cands.filter((c) => isDir(c.p));
}

// ---------------------------------------------------------------- HTTP
// 本进程（也就是跑这个网页的 node 进程）的资源占用
let selfCpuPrev = { usage: process.cpuUsage(), at: Date.now() };
function selfStats() {
    const now = Date.now();
    const usage = process.cpuUsage();
    const elapsedMs = Math.max(200, now - selfCpuPrev.at);
    const duUs = (usage.user - selfCpuPrev.usage.user) + (usage.system - selfCpuPrev.usage.system);
    const cpuPct = Math.max(0, Math.min(100 * (os.cpus() || []).length, (duUs / (elapsedMs * 1000)) * 100));
    selfCpuPrev = { usage, at: now };
    const mem = process.memoryUsage();
    const mb = (v) => Math.round(v / 1048576 * 10) / 10;
    return {
        pid: process.pid,
        ppid: process.ppid,
        node: process.version,
        platform: process.platform,
        arch: process.arch,
        uptimeSec: Math.round(process.uptime()),
        cpuPct: Math.round(cpuPct * 10) / 10,
        cpus: (os.cpus() || []).length,
        memRssMb: mb(mem.rss),
        memHeapUsedMb: mb(mem.heapUsed),
        memHeapTotalMb: mb(mem.heapTotal),
        memExternalMb: mb(mem.external),
        sysMemTotalGb: Math.round(os.totalmem() / 1073741824 * 10) / 10,
        sysMemFreeGb: Math.round(os.freemem() / 1073741824 * 10) / 10,
    };
}

function sendJSON(req, res, code, obj) {
    const body = Buffer.from(JSON.stringify(obj), 'utf8');
    const head = { 'Content-Type': MIME['.json'], 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };
    const ae = String(req.headers['accept-encoding'] || '');

    const flush = (buf, encoding) => {
        if (res.destroyed || res.writableEnded) return;
        if (encoding) {
            head['Content-Encoding'] = encoding;
            head['Vary'] = 'Accept-Encoding';
        }
        head['Content-Length'] = buf.length;
        res.writeHead(code, head);
        res.end(buf);
    };

    // 大响应走异步压缩，别用 gzipSync 堵住事件循环（相册列表 40KB+ 很常见）
    if (body.length > 4096 && /\bgzip\b/.test(ae)) {
        zlib.gzip(body, { level: 6 }, (err, gz) => {
            if (err || !gz) flush(body, null);
            else flush(gz, 'gzip');
        });
        return;
    }
    flush(body, null);
}

function sendFile(req, res, abs, stat, cacheControl, downloadName) {
    const total = stat.size;
    const etag = 'W/"' + total.toString(16) + '-' + Math.floor(stat.mtimeMs).toString(16) + '"';
    const type = MIME[path.extname(abs).toLowerCase()] || 'application/octet-stream';

    const base = {
        'Content-Type': type,
        'ETag': etag,
        'Last-Modified': stat.mtime.toUTCString(),
        'Accept-Ranges': 'bytes',
        'Cache-Control': cacheControl || 'public, max-age=31536000, immutable',
        'X-Content-Type-Options': 'nosniff',
    };
    if (downloadName) {
        const fname = encodeFilenameRFC5987(downloadName);
        base['Content-Disposition'] = 'attachment; filename="' + fname + '"; filename*=UTF-8\'\'' + fname;
    }

    if (req.headers['if-none-match'] === etag) { res.writeHead(304, base); res.end(); return; }

    const range = req.headers.range;
    if (range) {
        const m = /^bytes=(\d*)-(\d*)$/.exec(range);
        if (m) {
            let start = m[1] === '' ? null : Number(m[1]);
            let end = m[2] === '' ? null : Number(m[2]);
            if (start === null && end !== null) { start = Math.max(0, total - end); end = total - 1; }
            if (start !== null && end === null) end = total - 1;
            if (start === null || start > end || start >= total) {
                res.writeHead(416, { 'Content-Range': 'bytes */' + total });
                res.end();
                return;
            }
            end = Math.min(end, total - 1);
            res.writeHead(206, { ...base, 'Content-Range': 'bytes ' + start + '-' + end + '/' + total, 'Content-Length': end - start + 1 });
            const rs = fs.createReadStream(abs, { start, end });
            // 200 分支挂了 error 监听，这里也必须挂：文件被占用/中途读失败时，
            // 没有监听就是未捕获异常，整个服务进程会直接退出。
            rs.on('error', () => { try { res.destroy(); } catch (e) { } });
            rs.pipe(res);
            return;
        }
    }

    res.writeHead(200, { ...base, 'Content-Length': total });
    if (req.method === 'HEAD') { res.end(); return; }
    const stream = fs.createReadStream(abs);
    stream.on('error', () => { try { res.destroy(); } catch (e) { } });
    stream.pipe(res);
}

function servePublic(req, res, pathname) {
    const rel = pathname === '/' ? '/index.html' : pathname;
    const abs = path.resolve(PUBLIC_DIR, rel.replace(/^\/+/, ''));
    // startsWith 会把 ...\public2 这种前缀也算成命中，用 path.relative 判包含才严谨
    const inside = path.relative(PUBLIC_DIR, abs);
    if (inside.startsWith('..') || path.isAbsolute(inside)) {
        res.writeHead(403);
        res.end('forbidden');
        return;
    }
    const ext = path.extname(abs).toLowerCase();
    const compressible = COMPRESSIBLE_EXT.has(ext);

    fs.stat(abs, (err, st) => {
        if (err || !st.isFile()) {
            res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
            res.end('404');
            return;
        }
        if (!compressible) {
            sendFile(req, res, abs, st, 'no-cache');
            return;
        }

        let entry = staticCache.get(abs);
        if (!entry || entry.mtimeMs !== st.mtimeMs || entry.size !== st.size) {
            try {
                entry = buildStaticEntry(abs, st);
                staticCache.set(abs, entry);
            } catch (e) {
                sendFile(req, res, abs, st, 'no-cache');
                return;
            }
        }

        const ae = String(req.headers['accept-encoding'] || '');
        const useBr = /\bbr\b/.test(ae) && entry.br && entry.br.length < entry.raw.length;
        const useGz = !useBr && /\bgzip\b/.test(ae) && entry.gzip.length < entry.raw.length;
        const enc = useBr ? 'br' : useGz ? 'gzip' : '';
        const body = useBr ? entry.br : useGz ? entry.gzip : entry.raw;
        const etag = enc ? entry.etag.slice(0, -1) + '-' + enc + '"' : entry.etag;

        const head = {
            'Content-Type': MIME[ext] || 'application/octet-stream',
            'ETag': etag,
            'Last-Modified': st.mtime.toUTCString(),
            'Cache-Control': 'public, max-age=0, must-revalidate',
            'Vary': 'Accept-Encoding',
            'X-Content-Type-Options': 'nosniff',
        };
        if (enc) head['Content-Encoding'] = enc;

        if (req.headers['if-none-match'] === etag) {
            res.writeHead(304, head);
            res.end();
            return;
        }
        head['Content-Length'] = body.length;
        res.writeHead(200, head);
        if (req.method === 'HEAD') { res.end(); return; }
        res.end(body);
    });
}

function openBrowser(url) {
    try {
        if (process.platform === 'win32') {
            exec('start "" "' + url + '"', { shell: 'cmd.exe', windowsHide: true }, () => { });
        } else if (process.platform === 'darwin') {
            exec('open "' + url + '"', () => { });
        } else {
            exec('xdg-open "' + url + '"', () => { });
        }
    } catch (e) { /* 打不开就算了，不影响服务 */ }
}

function lanAddresses() {
    const out = [];
    for (const [name, list] of Object.entries(os.networkInterfaces())) {
        for (const a of list || []) {
            if (a.family !== 'IPv4' || a.internal) continue;
            if (a.address.startsWith('169.254.')) continue;
            out.push({ iface: name, ip: a.address });
        }
    }
    // 私网地址排前面：VPN / 虚拟网卡（198.18.x、100.64.x）不该抢到第一行，
    // 手机要输的永远是 192.168 / 10 / 172.16-31 那一个。
    // 192.168.137.1 是 Windows 移动热点的固定地址，优先级压到最后。
    const rank = (ip) => (ip === '192.168.137.1' ? 9
        : /^192\.168\./.test(ip) ? 0
            : /^10\./.test(ip) ? 1
                : /^172\.(1[6-9]|2\d|3[01])\./.test(ip) ? 2 : 3);
    out.sort((a, b) => rank(a.ip) - rank(b.ip));
    return out;
}

function readBody(req, limit) {
    return new Promise((resolve, reject) => {
        let n = 0;
        let tooBig = false;
        const chunks = [];
        req.on('data', (c) => {
            if (tooBig) return;
            n += c.length;
            if (n > (limit || 262144)) {
                // 不 destroy：socket 一销毁，上层连 413 都回不出去
                tooBig = true;
                chunks.length = 0;
                reject(fail(413, 'body too large'));
                return;
            }
            chunks.push(c);
        });
        req.on('end', () => {
            if (tooBig) return;
            try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')); }
            catch (e) { reject(fail(400, 'bad json')); }
        });
        req.on('error', reject);
    });
}

// ---------------------------------------------------------------- ZIP & CRC32 (零依赖极速流式打包)
const CRC_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
    CRC_TABLE[i] = c;
}

function calcBufferCrc32(buf) {
    let c = (-1) ^ 0;
    for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xFF] ^ (c >>> 8);
    return (c ^ (-1)) >>> 0;
}

async function getFileCrc32(filePath) {
    return new Promise((resolve, reject) => {
        let c = (-1) ^ 0;
        const stream = fs.createReadStream(filePath, { highWaterMark: 256 * 1024 });
        stream.on('data', (chunk) => {
            for (let i = 0; i < chunk.length; i++) c = CRC_TABLE[(c ^ chunk[i]) & 0xFF] ^ (c >>> 8);
        });
        stream.on('end', () => resolve((c ^ (-1)) >>> 0));
        stream.on('error', reject);
    });
}

function toDosDateTime(date) {
    const d = date instanceof Date ? date : new Date(date || Date.now());
    const year = d.getFullYear();
    const dosYear = year < 1980 ? 0 : year - 1980;
    const dosTime = (d.getHours() << 11) | (d.getMinutes() << 5) | (Math.floor(d.getSeconds() / 2));
    const dosDate = (dosYear << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
    return { dosTime, dosDate };
}

function encodeFilenameRFC5987(name) {
    return encodeURIComponent(name).replace(/[!'()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase());
}

function tryDecodeURIComponent(s) {
    try { return decodeURIComponent(s); } catch (e) { return s; }
}

/**
 * 将文件列表 entries: [{ name, absPath, buffer? }] 直接流式写入 res，零临时文件，线速传输
 */
async function streamZipArchive(entries, res, zipFilename) {
    const encodedName = encodeFilenameRFC5987(zipFilename);
    const max32 = 0xffffffff;
    const validEntries = [];

    for (const item of entries) {
        if (validEntries.length >= 65535) break;
        if (item.buffer) {
            if (item.buffer.length <= max32) validEntries.push(item);
        } else if (item.absPath) {
            try {
                const st = await fsp.stat(item.absPath);
                if (st.isFile() && st.size <= max32) {
                    validEntries.push({ ...item, _stat: st });
                }
            } catch (e) { /* skip missing */ }
        }
    }

    res.writeHead(200, {
        'Content-Type': 'application/zip',
        'Content-Disposition': 'attachment; filename="' + encodedName + '"; filename*=UTF-8\'\'' + encodedName,
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
    });

    let aborted = false;
    const onClose = () => { aborted = true; };
    res.on('close', onClose);

    const writeChunk = (buf) => new Promise((resolve) => {
        if (aborted || res.destroyed) { resolve(false); return; }
        if (res.write(buf)) { resolve(true); return; }
        res.once('drain', () => resolve(!aborted && !res.destroyed));
    });

    const centralHeaders = [];
    let currentOffset = 0;

    try {
        for (const item of validEntries) {
            if (aborted || res.destroyed) return;
            const cleanName = item.name.replace(/\\/g, '/').replace(/^\/+/, '');
            const nameBuf = Buffer.from(cleanName, 'utf8');
            let size = 0;
            let crc = 0;
            let mtime = new Date();

            if (item.buffer) {
                size = item.buffer.length;
                crc = calcBufferCrc32(item.buffer);
            } else if (item.absPath && item._stat) {
                size = item._stat.size;
                mtime = item._stat.mtime;
                crc = await getFileCrc32(item.absPath);
            } else {
                continue;
            }

            if (currentOffset + 30 + nameBuf.length + size > max32) break;
            if (aborted || res.destroyed) return;

            const { dosTime, dosDate } = toDosDateTime(mtime);

            // Local header (30 bytes + nameBuf.length)
            const local = Buffer.alloc(30 + nameBuf.length);
            local.writeUInt32LE(0x04034b50, 0);
            local.writeUInt16LE(20, 4);
            local.writeUInt16LE(0x0800, 6); // UTF-8
            local.writeUInt16LE(0, 8);      // Store
            local.writeUInt16LE(dosTime, 10);
            local.writeUInt16LE(dosDate, 12);
            local.writeUInt32LE(crc, 14);
            local.writeUInt32LE(size, 18);
            local.writeUInt32LE(size, 22);
            local.writeUInt16LE(nameBuf.length, 26);
            local.writeUInt16LE(0, 28);
            nameBuf.copy(local, 30);

            if (!(await writeChunk(local))) return;

            if (item.buffer) {
                if (!(await writeChunk(item.buffer))) return;
            } else if (item.absPath) {
                await new Promise((resolve, reject) => {
                    const rs = fs.createReadStream(item.absPath, { highWaterMark: 256 * 1024 });
                    const onAbort = () => {
                        rs.destroy();
                        resolve();
                    };
                    res.once('close', onAbort);
                    rs.on('data', (chunk) => {
                        if (aborted || res.destroyed) { rs.destroy(); return; }
                        if (!res.write(chunk)) {
                            rs.pause();
                            res.once('drain', () => {
                                if (!aborted && !res.destroyed) rs.resume();
                            });
                        }
                    });
                    rs.on('end', () => {
                        res.off('close', onAbort);
                        resolve();
                    });
                    rs.on('error', (err) => {
                        res.off('close', onAbort);
                        reject(err);
                    });
                });
            }

            if (aborted || res.destroyed) return;

            centralHeaders.push({
                nameBuf,
                dosTime,
                dosDate,
                crc,
                size,
                offset: currentOffset,
            });

            currentOffset += local.length + size;
        }

        // Central Directory
        let cdSize = 0;
        const cdOffset = currentOffset;

        for (const cd of centralHeaders) {
            const h = Buffer.alloc(46 + cd.nameBuf.length);
            h.writeUInt32LE(0x02014b50, 0);
            h.writeUInt16LE(20, 4);
            h.writeUInt16LE(20, 6);
            h.writeUInt16LE(0x0800, 8);
            h.writeUInt16LE(0, 10);
            h.writeUInt16LE(cd.dosTime, 12);
            h.writeUInt16LE(cd.dosDate, 14);
            h.writeUInt32LE(cd.crc, 16);
            h.writeUInt32LE(cd.size, 20);
            h.writeUInt32LE(cd.size, 24);
            h.writeUInt16LE(cd.nameBuf.length, 28);
            h.writeUInt16LE(0, 30);
            h.writeUInt16LE(0, 32);
            h.writeUInt16LE(0, 34);
            h.writeUInt16LE(0, 36);
            h.writeUInt32LE(0, 38);
            h.writeUInt32LE(cd.offset, 42);
            cd.nameBuf.copy(h, 46);

            if (!(await writeChunk(h))) return;
            cdSize += h.length;
        }

        // End of Central Directory
        const eocd = Buffer.alloc(22);
        eocd.writeUInt32LE(0x06054b50, 0);
        eocd.writeUInt16LE(0, 4);
        eocd.writeUInt16LE(0, 6);
        eocd.writeUInt16LE(centralHeaders.length, 8);
        eocd.writeUInt16LE(centralHeaders.length, 10);
        eocd.writeUInt32LE(cdSize, 12);
        eocd.writeUInt32LE(cdOffset, 16);
        eocd.writeUInt16LE(0, 20);

        res.write(eocd);
        res.end();
    } finally {
        res.off('close', onClose);
    }
}

// ---------------------------------------------------------------- 文件中转区 (零拷贝路径引用)
function normalizeIp(ip) {
    let s = String(ip || '').trim();
    if (s.startsWith('::ffff:')) s = s.slice(7);
    return s;
}

function isLoopbackIp(ip) {
    const n = normalizeIp(ip);
    return n === '127.0.0.1' || n === '::1' || n === 'localhost';
}

function isLocalRequest(req) {
    return isLoopbackIp(req && req.socket && req.socket.remoteAddress);
}

function normalizeStagingInput(raw) {
    let s = String(raw || '').trim();
    if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
        s = s.slice(1, -1).trim();
    }
    if (/^file:\/\//i.test(s)) {
        try {
            const u = new URL(s);
            let p = tryDecodeURIComponent(u.pathname || '');
            if (process.platform === 'win32' && /^\/[A-Za-z]:/.test(p)) p = p.slice(1);
            if (u.host && process.platform === 'win32') p = '\\\\' + u.host + p;
            s = p;
        } catch (e) {}
    }
    return s;
}

function isStagedEntry(target) {
    const list = Array.isArray(CONFIG.staging) ? CONFIG.staging : [];
    if (list.includes(target)) return true;
    const norm = path.resolve(target);
    return list.some((item) => {
        if (!item) return false;
        if (path.isAbsolute(item)) return path.resolve(item) === norm;
        const R = root();
        return R ? path.resolve(R, item) === norm : false;
    });
}

function resolveStagingAbs(entry, allowUnstagedInRoot) {
    const clean = String(entry || '').trim();
    if (!clean || clean.includes('\0')) throw fail(400, '无效路径');
    if (path.isAbsolute(clean)) {
        const abs = path.resolve(clean);
        if (!isStagedEntry(abs)) throw fail(403, '路径未在中转区登记');
        return abs;
    }
    if (!allowUnstagedInRoot && !isStagedEntry(clean)) {
        throw fail(403, '路径未在中转区登记');
    }
    return resolveSafe(clean);
}

async function getStagingDetails() {
    const list = Array.isArray(CONFIG.staging) ? CONFIG.staging : [];
    const items = [];
    let totalBytes = 0;
    const R = root();
    for (const entry of list) {
        if (!entry || typeof entry !== 'string') continue;
        const isAbs = path.isAbsolute(entry);
        let abs = '';
        try {
            abs = isAbs ? path.resolve(entry) : (R ? resolveSafe(entry) : '');
        } catch (e) { abs = ''; }

        if (!abs) {
            items.push({
                p: entry,
                n: path.basename(entry),
                displayPath: entry,
                external: isAbs,
                exists: false,
                s: 0,
                t: 0,
                v: isVideo(entry) ? 1 : 0,
                img: isImage(entry) ? 1 : 0,
            });
            continue;
        }
        try {
            const st = await fsp.stat(abs);
            if (st.isDirectory()) {
                const c = await countMediaIn(abs);
                items.push({
                    p: entry,
                    n: path.basename(abs) || abs,
                    displayPath: abs,
                    external: isAbs,
                    isDir: true,
                    count: c.n,
                    sub: c.sub,
                    exists: true,
                    s: 0,
                    t: Math.round(st.mtimeMs),
                    v: 0,
                    img: 0,
                });
            } else if (st.isFile()) {
                totalBytes += st.size;
                items.push({
                    p: entry,
                    n: path.basename(abs),
                    displayPath: abs,
                    external: isAbs,
                    isDir: false,
                    exists: true,
                    s: st.size,
                    t: Math.round(st.mtimeMs),
                    v: isVideo(abs) ? 1 : 0,
                    img: isImage(abs) ? 1 : 0,
                });
            }
        } catch (e) {
            items.push({
                p: entry,
                n: path.basename(entry),
                displayPath: abs || entry,
                external: isAbs,
                exists: false,
                s: 0,
                t: 0,
                v: isVideo(entry) ? 1 : 0,
                img: isImage(entry) ? 1 : 0,
            });
        }
    }
    return { items, count: items.length, totalBytes };
}

// ---------------------------------------------------------------- 局域网实时设备发现、SSE 与双端协同测速
const transferClients = new Map(); // clientId -> { clientId, ip, isLocal, deviceName, ua, connectedAt, res }
const speedtestSessions = new Map(); // testId -> session obj

function parseDeviceLabel(ua, ip, isLocal) {
    const s = String(ua || '');
    let osName = '未知设备';
    if (/iPhone/i.test(s)) osName = 'iPhone';
    else if (/iPad/i.test(s)) osName = 'iPad';
    else if (/Android/i.test(s)) osName = 'Android';
    else if (/Windows/i.test(s)) osName = 'Windows PC';
    else if (/Macintosh/i.test(s)) osName = 'Mac';
    else if (/Linux/i.test(s)) osName = 'Linux';

    let browser = '';
    if (/Edg\//i.test(s)) browser = 'Edge';
    else if (/MicroMessenger/i.test(s)) browser = '微信';
    else if (/Chrome\//i.test(s)) browser = 'Chrome';
    else if (/Safari\//i.test(s)) browser = 'Safari';
    else if (/Firefox\//i.test(s)) browser = 'Firefox';

    const tag = browser ? `${osName} · ${browser}` : osName;
    return isLocal ? `${tag} (本机端)` : tag;
}

function sendSse(res, eventName, data) {
    if (!res || res.destroyed || res.writableEnded) return false;
    try {
        res.write(`event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`);
        return true;
    } catch (e) { return false; }
}

function broadcastTransferEvent(eventName, data, onlyClientId) {
    if (onlyClientId) {
        const c = transferClients.get(onlyClientId);
        if (c) sendSse(c.res, eventName, data);
        return;
    }
    for (const [cid, c] of transferClients) {
        if (!sendSse(c.res, eventName, data)) {
            transferClients.delete(cid);
        }
    }
}

function listConnectedPeers() {
    const out = [];
    for (const c of transferClients.values()) {
        out.push({
            clientId: c.clientId,
            ip: c.ip,
            isLocal: c.isLocal,
            deviceName: c.deviceName,
            connectedAt: c.connectedAt,
        });
    }
    return out;
}

async function readArpTableAsync() {
    const out = new Map();
    try {
        const { stdout } = await execFileAsync('arp', ['-a'], { encoding: 'utf8', windowsHide: true, timeout: 4000, maxBuffer: 4 << 20 });
        const re = /(\d{1,3}(?:\.\d{1,3}){3})\s+([0-9a-f]{2}(?:[-:][0-9a-f]{2}){5})/gi;
        let m;
        while ((m = re.exec(stdout))) out.set(m[1], m[2].toLowerCase().replace(/:/g, '-'));
    } catch (e) { /* ignore */ }
    return out;
}

function isRandomMac(mac) {
    const b = parseInt(String(mac).slice(0, 2), 16);
    return (b & 0x02) === 0x02;
}

function probeHttpPeerNode(ip, port, timeoutMs = 350) {
    return new Promise((resolve) => {
        const req = http.get({ host: ip, port, path: '/api/info', timeout: timeoutMs }, (resp) => {
            let body = '';
            resp.on('data', (c) => { if (body.length < 4096) body += c.toString('utf8'); });
            resp.on('end', () => {
                if (resp.statusCode !== 200) { resolve(null); return; }
                try {
                    const info = JSON.parse(body);
                    if (info && typeof info.port === 'number' && Array.isArray(info.lan)) {
                        resolve({ ip, port, platform: info.platform || '', node: info.node || '' });
                        return;
                    }
                } catch (e) {}
                resolve(null);
            });
        });
        req.on('timeout', () => { try { req.destroy(); } catch (e) {} resolve(null); });
        req.on('error', () => resolve(null));
    });
}

let lanScanCache = { at: 0, data: null };
let lanScanPromise = null;

async function sweepSubnetArpUdp(localIp) {
    if (!localIp || !/^\d{1,3}(?:\.\d{1,3}){3}$/.test(localIp)) return;
    const base = localIp.split('.').slice(0, 3).join('.');
    await new Promise((resolve) => {
        let sock;
        try {
            sock = dgram.createSocket('udp4');
        } catch (e) {
            resolve();
            return;
        }
        const probeBuf = Buffer.from([0x4c]);
        sock.on('error', () => {});
        for (let i = 1; i <= 254; i++) {
            const candidate = base + '.' + i;
            if (candidate === localIp) continue;
            try { sock.send(probeBuf, 9, candidate, () => {}); } catch (e) {}
        }
        setTimeout(() => {
            try { sock.close(); } catch (e) {}
            resolve();
        }, 350);
    });
}

async function scanLanDevices(forceScan) {
    const now = Date.now();
    if (!forceScan && lanScanCache.data && now - lanScanCache.at < 15000) {
        return {
            ...lanScanCache.data,
            peers: listConnectedPeers(),
        };
    }
    if (lanScanPromise) return lanScanPromise;

    lanScanPromise = (async () => {
        const lan = lanAddresses();
        const me = lan[0] ? lan[0].ip : '';
        // 仅在用户主动点击「扫描设备」时发轻量 UDP ARP 探测，绝不衍生 254 个 ping 子进程阻塞主线程/连接池
        if (me && forceScan) {
            await sweepSubnetArpUdp(me);
        }

        const arp = await readArpTableAsync();
        const connectedByIp = new Map();
        for (const p of listConnectedPeers()) {
            if (!connectedByIp.has(p.ip)) connectedByIp.set(p.ip, []);
            connectedByIp.get(p.ip).push(p);
        }

        const candidateIps = [];
        for (const [ip] of arp) {
            if (ip === me || ip.endsWith('.255') || ip.endsWith('.0') || ip.startsWith('224.') || ip.startsWith('239.')) continue;
            candidateIps.push(ip);
        }

        const peerNodes = forceScan
            ? (await mapLimit(candidateIps.slice(0, 24), 12, (ip) => probeHttpPeerNode(ip, PORT, 220))).filter(Boolean)
            : ((lanScanCache.data && lanScanCache.data.peerNodes) || []);
        const peerNodeSet = new Map(peerNodes.map((n) => [n.ip, n]));

        const devices = [];
        if (me) {
            devices.push({
                ip: me,
                mac: '本机服务',
                self: true,
                randomMac: false,
                connectedClients: connectedByIp.get(me) || [],
                peerNode: null,
            });
        }
        for (const [ip, mac] of arp) {
            if (ip === me || ip.endsWith('.255') || ip.endsWith('.0') || ip.startsWith('224.') || ip.startsWith('239.')) continue;
            devices.push({
                ip,
                mac,
                self: false,
                randomMac: isRandomMac(mac),
                connectedClients: connectedByIp.get(ip) || [],
                peerNode: peerNodeSet.get(ip) || null,
            });
        }
        devices.sort((a, b) => {
            if (a.self !== b.self) return a.self ? -1 : 1;
            const aConn = (a.connectedClients.length > 0 || !!a.peerNode) ? 0 : 1;
            const bConn = (b.connectedClients.length > 0 || !!b.peerNode) ? 0 : 1;
            if (aConn !== bConn) return aConn - bConn;
            return Number(a.ip.split('.')[3] || 0) - Number(b.ip.split('.')[3] || 0);
        });

        const data = {
            selfIp: me,
            lan,
            peerNodes,
            devices,
            scannedAt: Date.now(),
        };
        lanScanCache = { at: Date.now(), data };
        return { ...data, peers: listConnectedPeers() };
    })();

    try {
        return await lanScanPromise;
    } finally {
        lanScanPromise = null;
    }
}

async function runNodeToNodeSpeedtest(testId, targetIp, targetPort, mode, sizeMb, initiatorClientId) {
    const mb = Math.min(100, Math.max(8, Number(sizeMb) || 32));
    const emit = (ev, payload) => broadcastTransferEvent(ev, { testId, ...payload }, initiatorClientId);
    const result = { down: null, up: null, rttMs: null };
    try {
        // 1. RTT ping
        const tPing = Date.now();
        await probeHttpPeerNode(targetIp, targetPort, 2500);
        result.rttMs = Math.max(1, Date.now() - tPing);

        if (mode === 'down' || mode === 'both') {
            emit('speedtest-progress', { phase: 'down', mBps: '0.0', mbps: 0, bytes: 0, totalBytes: mb * 1024 * 1024 });
            await new Promise((resolve, reject) => {
                const t0 = Date.now();
                let received = 0;
                let lastEmit = t0;
                const req = http.get({
                    host: targetIp,
                    port: targetPort,
                    path: `/api/network/speedtest/download?size=${mb}&nocache=${Date.now()}`,
                    headers: { 'Cache-Control': 'no-store' },
                    timeout: 30000,
                }, (resp) => {
                    if (resp.statusCode !== 200) {
                        resp.resume();
                        reject(new Error('对端节点返回 HTTP ' + resp.statusCode));
                        return;
                    }
                    resp.on('data', (chunk) => {
                        received += chunk.length;
                        const now = Date.now();
                        if (now - lastEmit >= 120) {
                            const dt = Math.max(1, now - t0) / 1000;
                            emit('speedtest-progress', {
                                phase: 'down',
                                mBps: (received / (1024 * 1024) / dt).toFixed(1),
                                mbps: Math.round((received * 8) / (dt * 1e6)),
                                bytes: received,
                                totalBytes: mb * 1024 * 1024,
                            });
                            lastEmit = now;
                        }
                    });
                    resp.on('end', () => {
                        const dt = Math.max(1, Date.now() - t0) / 1000;
                        result.down = {
                            mBps: (received / (1024 * 1024) / dt).toFixed(1),
                            mbps: Math.round((received * 8) / (dt * 1e6)),
                            bytes: received,
                            timeMs: Math.round(dt * 1000),
                        };
                        resolve();
                    });
                    resp.on('error', reject);
                });
                req.on('error', reject);
                req.on('timeout', () => { req.destroy(new Error('测速超时')); });
            });
        }

        if (mode === 'up' || mode === 'both') {
            const upMb = Math.min(64, mb);
            const totalBytes = upMb * 1024 * 1024;
            const chunk64k = Buffer.alloc(65536, 0x55);
            emit('speedtest-progress', { phase: 'up', mBps: '0.0', mbps: 0, bytes: 0, totalBytes });
            await new Promise((resolve, reject) => {
                const t0 = Date.now();
                let sent = 0;
                let lastEmit = t0;
                const req = http.request({
                    host: targetIp,
                    port: targetPort,
                    method: 'POST',
                    path: `/api/network/speedtest/upload?nocache=${Date.now()}`,
                    headers: {
                        'Content-Type': 'application/octet-stream',
                        'Content-Length': totalBytes,
                        'Cache-Control': 'no-store',
                    },
                    timeout: 30000,
                }, (resp) => {
                    let body = '';
                    resp.on('data', (c) => { body += c.toString('utf8'); });
                    resp.on('end', () => {
                        try {
                            const j = JSON.parse(body);
                            result.up = { mBps: j.mBps, mbps: j.mbps, bytes: j.receivedBytes, timeMs: j.timeMs };
                        } catch (e) {
                            const dt = Math.max(1, Date.now() - t0) / 1000;
                            result.up = { mBps: (sent / (1024 * 1024) / dt).toFixed(1), mbps: Math.round((sent * 8) / (dt * 1e6)), bytes: sent };
                        }
                        resolve();
                    });
                });
                req.on('error', reject);
                req.on('timeout', () => { req.destroy(new Error('上传测速超时')); });
                function pump() {
                    let ok = true;
                    while (ok && sent < totalBytes) {
                        const rem = totalBytes - sent;
                        const slice = rem < chunk64k.length ? chunk64k.subarray(0, rem) : chunk64k;
                        ok = req.write(slice);
                        sent += slice.length;
                        const now = Date.now();
                        if (now - lastEmit >= 120) {
                            const dt = Math.max(1, now - t0) / 1000;
                            emit('speedtest-progress', {
                                phase: 'up',
                                mBps: (sent / (1024 * 1024) / dt).toFixed(1),
                                mbps: Math.round((sent * 8) / (dt * 1e6)),
                                bytes: sent,
                                totalBytes,
                            });
                            lastEmit = now;
                        }
                    }
                    if (sent >= totalBytes) req.end();
                    else req.once('drain', pump);
                }
                pump();
            });
        }

        emit('speedtest-done', { status: 'done', ...result, cleanup: true });
    } catch (err) {
        emit('speedtest-done', { status: 'error', error: err.message || '测速失败', cleanup: true });
    } finally {
        speedtestSessions.delete(testId);
    }
}

// ---------------------------------------------------------------- DSH SSE Watcher & ACP Bridge
const dshSubscribers = new Set(); // { res, sessionId, lastMtimeMs, lastSize, timer }

function broadcastDshEvent(eventName, payload, filterSessionId) {
    for (const sub of dshSubscribers) {
        if (filterSessionId && sub.sessionId && sub.sessionId !== filterSessionId && eventName === 'acp-update') continue;
        if (!sendSse(sub.res, eventName, payload)) {
            if (sub.timer) clearInterval(sub.timer);
            dshSubscribers.delete(sub);
        }
    }
}

const dshAcp = new dshModule.DshAcpBridge((eventName, payload) => {
    broadcastDshEvent(eventName, payload, payload && payload.sessionId);
});

// ---------------------------------------------------------------- 网络探测与测速
let netProbeCache = { at: 0, data: null };
let netProbePromise = null;

async function probeNetwork() {
    if (Date.now() - netProbeCache.at < 60000 && netProbeCache.data) {
        return netProbeCache.data;
    }
    if (netProbePromise) return netProbePromise;

    netProbePromise = (async () => {
        const lan = lanAddresses();
        let adapters = [];
        let gateway = '';
        let linkSpeed = '未知';
        let linkSpeedMbps = 0;

        if (process.platform === 'win32') {
            // 1) 适配器速率：单独一条快速命令，别和路由查询混在一起（混在一起容易卡住）
            try {
                const { stdout } = await execFileAsync(
                    'powershell.exe',
                    ['-NoProfile', '-NonInteractive', '-Command',
                        "Get-NetAdapter -Physical -ErrorAction SilentlyContinue | Where-Object Status -eq 'Up' | Select-Object Name,InterfaceDescription,LinkSpeed | ConvertTo-Json -Compress"],
                    { encoding: 'utf8', timeout: 2500, windowsHide: true }
                );
                const out = (stdout || '').trim();
                if (out) {
                    const parsed = JSON.parse(out);
                    adapters = Array.isArray(parsed) ? parsed : [parsed];
                }
            } catch (e) { /* ignore */ }

            // 2) 网关：route 是原生命令，几十毫秒就能出结果
            try {
                const { stdout } = await execFileAsync('route', ['print', '0.0.0.0'], { encoding: 'utf8', timeout: 1500, windowsHide: true });
                const m = String(stdout || '').match(/^\s*0\.0\.0\.0\s+0\.0\.0\.0\s+(\d{1,3}(?:\.\d{1,3}){3})/m);
                if (m) gateway = m[1];
            } catch (e) { /* ignore */ }
        }

        const mainAdapter = adapters.find((a) => a && a.LinkSpeed && a.LinkSpeed !== '0 bps') || adapters[0];
        if (mainAdapter && mainAdapter.LinkSpeed) {
            linkSpeed = mainAdapter.LinkSpeed;
            const m = String(mainAdapter.LinkSpeed).match(/([\d.]+)\s*(Gbps|Mbps|Kbps)/i);
            if (m) {
                const val = parseFloat(m[1]);
                const unit = m[2].toLowerCase();
                if (unit === 'gbps') linkSpeedMbps = Math.round(val * 1000);
                else if (unit === 'mbps') linkSpeedMbps = Math.round(val);
                else if (unit === 'kbps') linkSpeedMbps = Math.round(val / 1000);
            }
        }

        const data = {
            adapters,
            mainAdapter,
            linkSpeed,
            linkSpeedMbps,
            lan,
            gateway: gateway || '未检测到',
            port: PORT,
            node: process.version,
        };
        netProbeCache = { at: Date.now(), data };
        return data;
    })();

    try {
        return await netProbePromise;
    } finally {
        netProbePromise = null;
    }
}

// ---------------------------------------------------------------- DeepSeek Harness 状态探测
let dshCache = { at: 0, data: null };
let dshPromise = null;
let dshCpuPrev = null; // 上一次 DSH 进程 CPU 秒数采样

async function getDshStatus() {
    if (Date.now() - dshCache.at < 12000 && dshCache.data) {
        return dshCache.data;
    }
    if (dshPromise) return dshPromise;

    dshPromise = (async () => {
        const result = {
            running: false,
            processCount: 0,
            totalRamMb: 0,
            pids: [],
            plugins: [],
            hostInfo: {
                platform: process.platform,
                arch: process.arch,
                totalMemGb: (os.totalmem() / (1024 ** 3)).toFixed(1),
                freeMemGb: (os.freemem() / (1024 ** 3)).toFixed(1),
                cpuCores: os.cpus().length,
                uptimeHours: (os.uptime() / 3600).toFixed(1),
            },
            lastCheck: Date.now(),
        };

        if (process.platform === 'win32') {
            try {
                const cmd = "@(Get-Process -Name 'DeepSeek Harness' -ErrorAction SilentlyContinue | Select-Object Id, WS, CPU) | ConvertTo-Json -Compress";
                const { stdout } = await execFileAsync(
                    'powershell.exe',
                    ['-NoProfile', '-NonInteractive', '-Command', cmd],
                    { encoding: 'utf8', timeout: 4500, windowsHide: true }
                );
                const out = (stdout || '').trim();
                if (out) {
                    const parsed = JSON.parse(out);
                    const list = Array.isArray(parsed) ? parsed : [parsed];
                    result.running = list.length > 0;
                    result.processCount = list.length;
                    result.pids = list.map(p => p.Id);
                    const totalBytes = list.reduce((acc, p) => acc + (p.WS || 0), 0);
                    result.totalRamMb = Math.round(totalBytes / (1024 * 1024));
                    // DSH 自身 CPU 占用：用两次采样的 CPU 秒数差算平均
                    const cpuSum = list.reduce((acc, p) => acc + (Number(p.CPU) || 0), 0);
                    if (dshCpuPrev && cpuSum >= dshCpuPrev.cpu) {
                        const dt = (Date.now() - dshCpuPrev.at) / 1000;
                        if (dt > 0.5) {
                            result.cpuPct = Math.round((((cpuSum - dshCpuPrev.cpu) / dt) / Math.max(1, os.cpus().length)) * 1000) / 10;
                        }
                    }
                    dshCpuPrev = { at: Date.now(), cpu: cpuSum };
                }
            } catch (e) {}
        } else {
            try {
                const { stdout } = await execFileAsync('pgrep', ['-f', 'DeepSeek'], { encoding: 'utf8', timeout: 3000 });
                const out = (stdout || '').trim();
                if (out) {
                    const pids = out.split(/\s+/).filter(Boolean);
                    result.running = pids.length > 0;
                    result.processCount = pids.length;
                }
            } catch (e) {}
        }

        const parentDir = path.resolve(APP_DIR, '..');
        const knownPlugins = [
            { name: 'dsh-browser-bridge', desc: '浏览器自动化连接桥' },
            { name: 'dsh-windows-control', desc: 'Windows 原生系统操作模块' },
            { name: 'dsh-windows-mcp', desc: 'Windows MCP 协议工具集' }
        ];
        for (const kp of knownPlugins) {
            const pPath = path.join(parentDir, kp.name);
            try {
                await fsp.access(pPath);
                let ver = '已就绪';
                const pkgJson = path.join(pPath, 'package.json');
                try {
                    const pj = JSON.parse(await fsp.readFile(pkgJson, 'utf8'));
                    if (pj.version) ver = 'v' + pj.version;
                } catch (err) {}
                result.plugins.push({ name: kp.name, desc: kp.desc, version: ver, exists: true });
            } catch (e) {}
        }

        dshCache = { at: Date.now(), data: result };
        return result;
    })();

    try {
        return await dshPromise;
    } finally {
        dshPromise = null;
    }
}

// ---------------------------------------------------------------- 宿主机硬件监控（CPU / 内存 / 显卡 / 温度）
let hwCache = { at: 0, data: null };
let hwPromise = null;
let cpuPrevSnap = null;
const cpuTemp = { at: 0, c: null, busy: false, failUntil: 0 };

function sampleCpuTimes() {
    let idle = 0;
    let total = 0;
    for (const c of os.cpus()) {
        const t = c.times;
        idle += t.idle;
        total += t.user + t.nice + t.sys + t.idle + t.irq;
    }
    return { idle, total };
}

function cpuUsagePct() {
    const now = sampleCpuTimes();
    let pct = 0;
    if (cpuPrevSnap) {
        const dTotal = now.total - cpuPrevSnap.total;
        const dIdle = now.idle - cpuPrevSnap.idle;
        if (dTotal > 0) pct = 100 * (1 - dIdle / dTotal);
    }
    cpuPrevSnap = now;
    return Math.max(0, Math.min(100, Math.round(pct * 10) / 10));
}

// CPU 温度：读 ACPI 热区性能计数器（不需要管理员），单位是开尔文
async function readCpuTemp() {
    const now = Date.now();
    if (cpuTemp.busy) return cpuTemp.c;
    if (now < cpuTemp.failUntil) return cpuTemp.c;
    if (now - cpuTemp.at < 30000) return cpuTemp.c;
    cpuTemp.busy = true;
    try {
        const { stdout } = await execFileAsync(
            'powershell.exe',
            ['-NoProfile', '-NonInteractive', '-Command',
                "(Get-Counter '\\Thermal Zone Information(*)\\Temperature' -ErrorAction SilentlyContinue).CounterSamples | ForEach-Object { $_.CookedValue }"],
            { encoding: 'utf8', timeout: 8000, windowsHide: true }
        );
        const vals = String(stdout || '').split(/\r?\n/).map((v) => parseFloat(v)).filter((v) => !isNaN(v) && v > 0);
        if (vals.length) {
            const max = Math.max(...vals);
            // >200 视为开尔文；否则可能已经是摄氏度
            cpuTemp.c = max > 200 ? Math.round((max - 273.15) * 10) / 10 : Math.round(max * 10) / 10;
        }
        cpuTemp.at = Date.now();
    } catch (e) {
        cpuTemp.failUntil = Date.now() + 5 * 60 * 1000;
    } finally {
        cpuTemp.busy = false;
    }
    return cpuTemp.c;
}

async function readGpuStats() {
    const out = [];
    try {
        const { stdout } = await execFileAsync(
            'nvidia-smi',
            ['--query-gpu=name,utilization.gpu,memory.used,memory.total,temperature.gpu,power.draw',
                '--format=csv,noheader,nounits'],
            { encoding: 'utf8', timeout: 2000, windowsHide: true }
        );
        for (const line of String(stdout || '').split(/\r?\n/)) {
            if (!line.trim()) continue;
            const [name, util, memUsed, memTotal, temp, power] = line.split(',').map((s) => s.trim());
            out.push({
                name: name || 'GPU',
                utilPct: Number(util) || 0,
                memUsedMb: Math.round(Number(memUsed) || 0),
                memTotalMb: Math.round(Number(memTotal) || 0),
                tempC: Number(temp) || null,
                powerW: Number(power) || null,
            });
        }
    } catch (e) { /* 没有 NVIDIA 显卡 / 没装驱动工具 */ }
    return out;
}

async function getHardwareStats() {
    if (Date.now() - hwCache.at < 2000 && hwCache.data) return hwCache.data;
    if (hwPromise) return hwPromise;

    hwPromise = (async () => {
        const memTotal = os.totalmem();
        const memFree = os.freemem();
        const usedBytes = memTotal - memFree;
        const cpuPct = cpuUsagePct();
        const cpus = os.cpus();
        const [gpus, cpuC] = await Promise.all([readGpuStats(), readCpuTemp()]);

        const data = {
            cpu: {
                usagePct: cpuPct,
                cores: cpus.length,
                model: ((cpus[0] && cpus[0].model) || '').trim(),
                speedMhz: (cpus[0] && cpus[0].speed) || 0,
                tempC: cpuC,
            },
            mem: {
                totalGb: Math.round((memTotal / (1024 ** 3)) * 10) / 10,
                usedGb: Math.round((usedBytes / (1024 ** 3)) * 10) / 10,
                freeGb: Math.round((memFree / (1024 ** 3)) * 10) / 10,
                usedPct: Math.round((usedBytes / memTotal) * 1000) / 10,
            },
            gpus,
            at: Date.now(),
        };
        hwCache = { at: Date.now(), data };
        return data;
    })();

    try {
        return await hwPromise;
    } finally {
        hwPromise = null;
    }
}

// ---------------------------------------------------------------- 备用机部署与备份打包
async function collectBackupFiles(withMedia) {
    const entries = [];
    const relFiles = [
        'server.js',
        'lib/dsh.js',
        'config.example.json',
        'start.bat',
        'start.sh',
        'stop.bat',
        'README.md',
        'assets/gallery.ico',
        'assets/gallery-preview.png',
        'public/index.html',
        'public/style.css',
        'public/js/core.js',
        'public/js/gallery.js',
        'public/js/ui.js',
    ];

    for (const rel of relFiles) {
        const abs = path.join(APP_DIR, rel);
        if (fs.existsSync(abs)) {
            entries.push({ name: rel, absPath: abs });
        }
    }

    const sampleConfig = renderConfig({
        root: withMedia ? './gallery' : '',
        ui: CONFIG.ui,
        favorites: { folders: [], items: [] },
        history: {},
        staging: [],
    });
    entries.push({ name: 'config.json', buffer: Buffer.from(sampleConfig, 'utf8') });

    if (withMedia) {
        const R = root();
        if (R && isDir(R)) {
            async function walkMedia(absDir, prefix, depth) {
                if (depth > 16) return;
                let ents = [];
                try { ents = await fsp.readdir(absDir, { withFileTypes: true }); } catch (e) { return; }
                for (const e of ents) {
                    if (e.name.startsWith('.')) continue;
                    const fAbs = path.join(absDir, e.name);
                    const zipPath = path.join('gallery', prefix, e.name).replace(/\\/g, '/');
                    if (e.isFile() && isMedia(e.name)) {
                        entries.push({ name: zipPath, absPath: fAbs });
                    } else if (e.isDirectory()) {
                        await walkMedia(fAbs, path.join(prefix, e.name), depth + 1);
                    }
                }
            }
            await walkMedia(R, '', 0);
        }
    }

    return entries;
}

const server = http.createServer(async (req, res) => {
    let u;
    try { u = new URL(req.url, 'http://' + (req.headers.host || 'localhost')); }
    catch (e) { res.writeHead(400); res.end('bad url'); return; }
    const p = u.pathname;

    try {
        if (p === '/api/self/stats') {
            sendJSON(req, res, 200, selfStats());
            return;
        }

        if (p === '/api/info') {
            sendJSON(req, res, 200, {
                root: root(),
                configuredRoot: CONFIG.root,
                port: PORT,
                lan: lanAddresses(),
                node: process.version,
                platform: process.platform,
                configPath: CONFIG_PATH,
                places: quickPlaces(),
            });
            return;
        }

        if (p === '/api/config' && req.method === 'GET') {
            sendJSON(req, res, 200, {
                root: root(),
                configuredRoot: CONFIG.root,
                rootExists: !!root(),
                rootMissing: !!CONFIG.root && !root(),
                configError: CONFIG_ERROR,
                ui: CONFIG.ui,
                favorites: CONFIG.favorites || { folders: [], items: [] },
                history: CONFIG.history || {},
                books: CONFIG.books || {},
                defaults: DEFAULT_UI,
                configPath: CONFIG_PATH,
            });
            return;
        }

        if (p === '/api/userdata' && req.method === 'POST') {
            const body = await readBody(req);
            if (body.favorites && typeof body.favorites === 'object' && !Array.isArray(body.favorites)) {
                CONFIG.favorites = {
                    folders: cleanFavFolders(body.favorites.folders),
                    items: Array.isArray(body.favorites.items) ? body.favorites.items.filter((x) => typeof x === 'string') : [],
                };
            }
            if (body.history && typeof body.history === 'object' && !Array.isArray(body.history)) {
                CONFIG.history = Object.assign(CONFIG.history || {}, body.history);
                const keys = Object.keys(CONFIG.history);
                if (keys.length > 100) {
                    keys.sort((a, b) => (CONFIG.history[b]?.t || 0) - (CONFIG.history[a]?.t || 0));
                    const pruned = {};
                    for (let i = 0; i < 100; i++) pruned[keys[i]] = CONFIG.history[keys[i]];
                    CONFIG.history = pruned;
                }
            }
            if (body.books && typeof body.books === 'object' && !Array.isArray(body.books)) {
                CONFIG.books = Object.assign(CONFIG.books || {}, body.books);
                const bkeys = Object.keys(CONFIG.books);
                if (bkeys.length > 200) {
                    bkeys.sort((a, b) => (CONFIG.books[b]?.t || 0) - (CONFIG.books[a]?.t || 0));
                    const prunedBooks = {};
                    for (let i = 0; i < 200; i++) prunedBooks[bkeys[i]] = CONFIG.books[bkeys[i]];
                    CONFIG.books = prunedBooks;
                }
            }
            // 只改收藏/历史，写 userdata.json 就够；历史是高频写，攒一下再落盘
            if (body.favorites) writeUserData();
            else scheduleUserDataWrite(1200);
            sendJSON(req, res, 200, {
                ok: true,
                favorites: CONFIG.favorites,
                history: CONFIG.history,
                books: CONFIG.books,
            });
            return;
        }

        if (p === '/api/config' && req.method === 'POST') {
            const body = await readBody(req);
            const prevRoot = CONFIG.root;
            const prevUi = CONFIG.ui;
            const prevFav = CONFIG.favorites;
            const prevHist = CONFIG.history;
            let saved;
            try {
                if (typeof body.root === 'string') {
                    const candidate = body.root.trim();
                    if (!candidate) {
                        CONFIG.root = '';
                    } else {
                        const abs = path.resolve(candidate);
                        if (!isDir(abs)) throw fail(400, '目录不存在：' + abs);
                        CONFIG.root = abs;
                    }
                    listCache.clear();
                    dimCache.clear();
                    docCache.clear();
                    metaCache.clear();
                }
                if (body.ui && typeof body.ui === 'object') {
                    const next = { ...CONFIG.ui };
                    for (const [k, v] of Object.entries(body.ui)) {
                        if (!(k in DEFAULT_UI)) continue;
                        next[k] = v;
                    }
                    CONFIG.ui = next;
                }
                if (body.favorites && typeof body.favorites === 'object') {
                    CONFIG.favorites = {
                        folders: cleanFavFolders(body.favorites.folders),
                        items: Array.isArray(body.favorites.items) ? body.favorites.items : [],
                    };
                }
                if (body.history && typeof body.history === 'object') {
                    CONFIG.history = Object.assign(CONFIG.history || {}, body.history);
                }
                saved = writeConfig();
                if (body.favorites || body.history) writeUserData();
            } catch (err) {
                // 写盘失败就回滚内存，别出现「界面显示改了、磁盘没改」
                CONFIG.root = prevRoot;
                CONFIG.ui = prevUi;
                CONFIG.favorites = prevFav;
                CONFIG.history = prevHist;
                throw err;
            }
            // 回读磁盘，确认真的落地了
            let onDisk = null;
            try { onDisk = JSON.parse(stripJsonComments(fs.readFileSync(CONFIG_PATH, 'utf8'))); } catch (e) { }
            console.log('[gallery] 已保存配置 -> ' + CONFIG_PATH
                + '  root=' + (CONFIG.root || '(空)')
                + '  disk.root=' + (onDisk ? JSON.stringify(onDisk.root) : '读取失败'));
            sendJSON(req, res, 200, {
                ok: true,
                root: root(),
                configuredRoot: CONFIG.root,
                rootMissing: !!CONFIG.root && !root(),
                ui: CONFIG.ui,
                favorites: CONFIG.favorites,
                history: CONFIG.history,
                saved: saved,
                onDiskRoot: onDisk ? onDisk.root : null,
                configPath: CONFIG_PATH,
            });
            return;
        }

        if (p === '/api/drives') {
            const places = quickPlaces();
            let drives = [];
            if (process.platform === 'win32') {
                for (let i = 67; i <= 90; i++) {
                    const d = String.fromCharCode(i) + ':\\';
                    if (isDir(d)) drives.push({ n: d, p: d });
                }
            } else {
                drives = [{ n: '/', p: '/' }];
            }
            sendJSON(req, res, 200, { drives, places });
            return;
        }

        if (p === '/api/browse') {
            const target = u.searchParams.get('p') || '';
            sendJSON(req, res, 200, await browseDir(target, u.searchParams.get('files') === '1'));
            return;
        }

        if (p === '/api/list') {
            const rel = u.searchParams.get('p') || '';
            if (!root()) { sendJSON(req, res, 409, { error: '还没有设置图库目录', needRoot: true }); return; }
            if (u.searchParams.get('recursive') === '1') sendJSON(req, res, 200, await listRecursive(rel));
            else sendJSON(req, res, 200, await listDir(rel));
            return;
        }

        if (p === '/img' || p === '/video') {
            const rel = u.searchParams.get('p') || '';
            const abs = resolveSafe(rel);
            if (!isMedia(abs)) throw fail(403, 'not supported media');
            const st = await fsp.stat(abs);
            if (!st.isFile()) throw fail(404, 'not a file');
            sendFile(req, res, abs, st);
            return;
        }

        // --- 文档书库（小说 / PDF）---
        if (p === '/file') {
            const rel = u.searchParams.get('p') || '';
            const abs = resolveSafe(rel);
            if (!docKind(abs)) throw fail(403, 'not a document');
            const st = await fsp.stat(abs).catch(() => null);
            if (!st || !st.isFile()) throw fail(404, 'file not found');
            sendFile(req, res, abs, st);
            return;
        }

        if (p === '/api/docs' && req.method === 'GET') {
            if (!root()) { sendJSON(req, res, 409, { error: '还没有设置图库目录', needRoot: true }); return; }
            const kind = u.searchParams.get('kind') || 'all';
            if (kind !== 'all' && kind !== 'txt' && kind !== 'pdf') throw fail(400, 'bad kind');
            sendJSON(req, res, 200, await scanDocs(kind));
            return;
        }

        if (p === '/api/doc/meta' && req.method === 'GET') {
            const rel = u.searchParams.get('p') || '';
            const abs = resolveSafe(rel);
            const k = docKind(abs);
            if (!k) throw fail(403, 'not a document');
            const st = await fsp.stat(abs).catch(() => null);
            if (!st || !st.isFile()) throw fail(404, 'file not found');
            if (k === 'txt') sendJSON(req, res, 200, await probeTextMeta(abs, rel, st));
            else sendJSON(req, res, 200, { p: rel, k: 'pdf', size: st.size, mtime: Math.floor(st.mtimeMs), chapters: [] });
            return;
        }

        // --- 相册统计与本地删除 API ---
        if (p === '/api/album/stats' && req.method === 'GET') {
            const clean = String(u.searchParams.get('p') || '').trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
            if (!clean) throw fail(400, '不能查询或删除图库根目录');
            const abs = resolveSafe(clean);
            const lst = await fsp.lstat(abs).catch(() => null);
            if (!lst) throw fail(404, '相册目录不存在');
            if (!lst.isDirectory()) throw fail(400, '目标不是相册目录');
            const stats = await countAlbumTree(abs);
            sendJSON(req, res, 200, { path: clean, name: path.basename(abs), ...stats });
            return;
        }

        if (p === '/api/album/delete' && req.method === 'POST') {
            const body = await readBody(req);
            const clean = String(body.path || '').trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
            if (!clean) throw fail(400, '不能删除图库根目录');
            const R = root();
            if (!R) throw fail(409, '还没有设置图库目录');
            const abs = resolveSafe(clean);
            if (abs === R || path.relative(R, abs) === '') throw fail(400, '不能删除图库根目录');

            const lst = await fsp.lstat(abs).catch(() => null);
            if (!lst) throw fail(404, '相册目录不存在');
            if (!lst.isDirectory()) throw fail(400, '目标不是相册目录');

            try {
                await fsp.rm(abs, { recursive: true, force: false });
            } catch (err) {
                throw fail(423, '删除失败（可能有文件正在占用或无权限：' + (err.code || err.message) + '）');
            }

            invalidateCachesUnder(abs);

            const isTarget = (relPath) => {
                const norm = String(relPath || '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
                return norm === clean || norm.startsWith(clean + '/');
            };

            if (CONFIG.favorites) {
                CONFIG.favorites.folders = (CONFIG.favorites.folders || []).filter((f) => !isTarget(f));
                CONFIG.favorites.items = (CONFIG.favorites.items || []).filter((it) => !isTarget(it));
            }
            if (CONFIG.history && typeof CONFIG.history === 'object') {
                for (const key of Object.keys(CONFIG.history)) {
                    if (isTarget(key)) delete CONFIG.history[key];
                }
            }
            if (Array.isArray(CONFIG.staging)) {
                CONFIG.staging = CONFIG.staging.filter((it) => !isTarget(it));
            }
            writeUserData();

            const slash = clean.lastIndexOf('/');
            const parent = slash < 0 ? '' : clean.slice(0, slash);
            sendJSON(req, res, 200, {
                ok: true,
                deleted: clean,
                parent,
                favorites: CONFIG.favorites,
                history: CONFIG.history,
                staging: await getStagingDetails(),
            });
            return;
        }

        // --- 局域网快速互传与文件中转区 API (零拷贝路径引用) ---
        if (p === '/api/transfer/events' && req.method === 'GET') {
            const clientId = String(u.searchParams.get('clientId') || ('c_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7)));
            const customName = String(u.searchParams.get('name') || '').trim().slice(0, 60);
            const ip = normalizeIp(req.socket && req.socket.remoteAddress);
            const isLocal = isLoopbackIp(ip);
            const deviceName = customName || parseDeviceLabel(req.headers['user-agent'], ip, isLocal);

            res.writeHead(200, {
                'Content-Type': 'text/event-stream; charset=utf-8',
                'Cache-Control': 'no-cache, no-store',
                'Connection': 'keep-alive',
                'X-Accel-Buffering': 'no',
            });

            const prev = transferClients.get(clientId);
            if (prev && prev.timer) clearInterval(prev.timer);

            const client = {
                clientId,
                ip,
                isLocal,
                deviceName,
                ua: String(req.headers['user-agent'] || ''),
                connectedAt: Date.now(),
                res,
                timer: null,
            };
            client.timer = setInterval(() => {
                if (!res.destroyed && !res.writableEnded) {
                    try { res.write(': ping\n\n'); } catch (e) {}
                }
            }, 25000);
            transferClients.set(clientId, client);

            sendSse(res, 'hello', { clientId, ip, isLocal, lan: lanAddresses(), port: PORT });
            broadcastTransferEvent('peers-updated', { peers: listConnectedPeers() });

            req.on('close', () => {
                clearInterval(client.timer);
                const cur = transferClients.get(clientId);
                if (cur && cur.res === res) {
                    transferClients.delete(clientId);
                    broadcastTransferEvent('peers-updated', { peers: listConnectedPeers() });
                }
            });
            return;
        }

        if (p === '/api/staging' && req.method === 'GET') {
            sendJSON(req, res, 200, await getStagingDetails());
            return;
        }

        if (p === '/api/staging/add' && req.method === 'POST') {
            const body = await readBody(req);
            const rawPaths = Array.isArray(body.paths) ? body.paths : (body.path ? [body.path] : []);
            const isLocal = isLocalRequest(req);
            const R = root();
            const set = new Set(CONFIG.staging || []);
            const added = [];
            const errors = [];

            for (const item of rawPaths) {
                if (typeof item !== 'string') continue;
                const clean = normalizeStagingInput(item);
                if (!clean) continue;

                try {
                    let abs = '';
                    let storeKey = '';
                    if (path.isAbsolute(clean)) {
                        if (!isLocal) {
                            errors.push({ path: clean, error: '仅本机 PC 端可登记图库根目录之外的绝对路径' });
                            continue;
                        }
                        abs = path.resolve(clean);
                        const st = await fsp.stat(abs).catch(() => null);
                        if (!st) {
                            errors.push({ path: clean, error: '路径不存在' });
                            continue;
                        }
                        if (R) {
                            const rel = path.relative(R, abs);
                            if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) {
                                storeKey = rel.replace(/\\/g, '/');
                            } else {
                                storeKey = abs;
                            }
                        } else {
                            storeKey = abs;
                        }
                    } else {
                        abs = resolveSafe(clean);
                        const st = await fsp.stat(abs).catch(() => null);
                        if (!st) {
                            errors.push({ path: clean, error: '文件或目录不存在' });
                            continue;
                        }
                        storeKey = toRel(abs);
                    }

                    if (storeKey) {
                        set.add(storeKey);
                        added.push(storeKey);
                    }
                } catch (e) {
                    errors.push({ path: clean, error: e.message });
                }
            }

            if (rawPaths.length && !added.length && errors.length) {
                sendJSON(req, res, 400, { error: errors[0].error, errors });
                return;
            }

            CONFIG.staging = [...set];
            writeUserData();
            const details = await getStagingDetails();
            broadcastTransferEvent('staging-updated', details);
            sendJSON(req, res, 200, { ...details, added, errors });
            return;
        }

        if (p === '/api/staging/remove' && req.method === 'POST') {
            const body = await readBody(req);
            const toRemove = new Set(Array.isArray(body.paths) ? body.paths : (body.path ? [body.path] : []));
            CONFIG.staging = (CONFIG.staging || []).filter((item) => !toRemove.has(item));
            writeUserData();
            const details = await getStagingDetails();
            broadcastTransferEvent('staging-updated', details);
            sendJSON(req, res, 200, details);
            return;
        }

        if (p === '/api/staging/clear' && req.method === 'POST') {
            CONFIG.staging = [];
            writeUserData();
            const empty = { ok: true, items: [], count: 0, totalBytes: 0 };
            broadcastTransferEvent('staging-updated', empty);
            sendJSON(req, res, 200, empty);
            return;
        }

        if (p === '/api/staging/preview' && req.method === 'GET') {
            const rel = u.searchParams.get('p') || '';
            const abs = resolveStagingAbs(rel, true);
            if (!isImage(abs)) throw fail(403, 'not an image');
            const st = await fsp.stat(abs);
            if (!st.isFile()) throw fail(404, 'not a file');
            sendFile(req, res, abs, st);
            return;
        }

        if (p === '/api/staging/download' && req.method === 'GET') {
            const rel = u.searchParams.get('p') || '';
            const abs = resolveStagingAbs(rel, true);
            const st = await fsp.stat(abs);
            if (!st.isFile()) throw fail(404, 'not a file');
            sendFile(req, res, abs, st, 'no-cache', path.basename(abs));
            return;
        }

        if (p === '/api/staging/zip' && req.method === 'GET') {
            const list = CONFIG.staging || [];
            if (!list.length) {
                sendJSON(req, res, 400, { error: '中转区为空，请先登记本机路径或在相册/图片上右键添加' });
                return;
            }
            const entries = [];
            for (const rel of list) {
                try {
                    const abs = resolveStagingAbs(rel, true);
                    const st = await fsp.stat(abs);
                    if (st.isFile()) {
                        entries.push({ name: path.basename(abs), absPath: abs });
                    } else if (st.isDirectory()) {
                        async function walkDir(curAbs, curPrefix, depth) {
                            if (depth > 16) return;
                            const ents = await fsp.readdir(curAbs, { withFileTypes: true });
                            for (const e of ents) {
                                if (e.name.startsWith('.')) continue;
                                const childAbs = path.join(curAbs, e.name);
                                const zipRel = path.join(curPrefix, e.name).replace(/\\/g, '/');
                                if (e.isFile()) {
                                    entries.push({ name: zipRel, absPath: childAbs });
                                } else if (e.isDirectory()) {
                                    await walkDir(childAbs, zipRel, depth + 1);
                                }
                            }
                        }
                        await walkDir(abs, path.basename(abs), 0);
                    }
                } catch (e) {}
            }
            if (!entries.length) {
                sendJSON(req, res, 400, { error: '中转区内没有找到可打包的文件' });
                return;
            }
            await streamZipArchive(entries, res, 'LocalGallery_Transfer_' + Date.now() + '.zip');
            return;
        }

        if (p === '/api/staging/sendto-status' && req.method === 'GET') {
            if (process.platform !== 'win32') {
                sendJSON(req, res, 200, { supported: false, installed: false });
                return;
            }
            const sendTo = path.join(process.env.APPDATA || '', 'Microsoft', 'Windows', 'SendTo');
            const target = path.join(sendTo, '本地图库中转站.cmd');
            sendJSON(req, res, 200, { supported: true, installed: fs.existsSync(target), path: target });
            return;
        }

        if (p === '/api/staging/install-sendto' && req.method === 'POST') {
            if (process.platform !== 'win32') throw fail(400, '右键「发送到」仅支持 Windows 系统');
            const sendTo = path.join(process.env.APPDATA || '', 'Microsoft', 'Windows', 'SendTo');
            if (!isDir(sendTo)) throw fail(404, '找不到 Windows SendTo 目录：' + sendTo);

            const toolsDir = path.join(APP_DIR, 'tools');
            await fsp.mkdir(toolsDir, { recursive: true });
            const ps1 = path.join(toolsDir, 'sendto.ps1');
            const psLines = [
                'param([Parameter(ValueFromRemainingArguments = $true)][string[]]$Paths)',
                'if (-not $Paths -or $Paths.Count -eq 0) { exit 0 }',
                '$body = @{ paths = @($Paths) } | ConvertTo-Json -Compress',
                '$bytes = [System.Text.Encoding]::UTF8.GetBytes($body)',
                'try {',
                "  Invoke-RestMethod -Uri 'http://127.0.0.1:" + PORT + "/api/staging/add' -Method Post -ContentType 'application/json; charset=utf-8' -Body $bytes -TimeoutSec 8 | Out-Null",
                '} catch { }',
                'exit 0',
                '',
            ];
            // UTF-8 with BOM for PowerShell 5.1 Chinese path compatibility
            fs.writeFileSync(ps1, '\ufeff' + psLines.join('\r\n'), 'utf8');

            const target = path.join(sendTo, '本地图库中转站.cmd');
            const cmdLines = [
                '@echo off',
                'chcp 65001 >nul',
                'powershell -NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File "' + ps1 + '" %*',
                '',
            ];
            fs.writeFileSync(target, cmdLines.join('\r\n'), 'utf8');
            sendJSON(req, res, 200, { ok: true, path: target, script: ps1 });
            return;
        }

        // --- 移动端 / 远端设备向电脑传输文件 (本机 PC 端禁止复制写盘) ---
        if (p === '/api/upload' && req.method === 'POST') {
            // 允许本机直接上传（浏览器拖入拿不到磁盘路径时，这是唯一可行的落地方式）
            const album = (u.searchParams.get('album') || '_inbox').trim();
            const rawName = u.searchParams.get('filename') || req.headers['x-filename'] || ('upload_' + Date.now() + '.jpg');
            const decodedName = tryDecodeURIComponent(String(rawName));
            const safeName = (path.basename(decodedName).replace(/[\\/:*?"<>|]/g, '_') || ('upload_' + Date.now()));
            const R = root();
            if (!R) { sendJSON(req, res, 409, { error: '尚未设置图库目录' }); return; }
            const targetDir = resolveSafe(album || '_inbox');
            await fsp.mkdir(targetDir, { recursive: true });
            let destPath = path.join(targetDir, safeName);
            if (fs.existsSync(destPath)) {
                const ext = path.extname(safeName);
                const base = path.basename(safeName, ext);
                destPath = path.join(targetDir, base + '_' + Date.now() + ext);
            }
            const ws = fs.createWriteStream(destPath);
            let bytes = 0;
            req.on('data', (chunk) => { bytes += chunk.length; });
            try {
                await new Promise((resolve, reject) => {
                    req.pipe(ws);
                    ws.on('finish', resolve);
                    ws.on('error', reject);
                    req.on('error', reject);
                    req.on('aborted', () => reject(fail(499, 'upload aborted')));
                });
            } catch (err) {
                try { ws.destroy(); } catch (e) {}
                await fsp.unlink(destPath).catch(() => {});
                throw err;
            }
            invalidateCachesUnder(targetDir);
            const relPath = toRel(destPath);
            const set = new Set(CONFIG.staging || []);
            set.add(relPath);
            CONFIG.staging = [...set];
            writeUserData();
            const details = await getStagingDetails();
            broadcastTransferEvent('staging-updated', details);
            sendJSON(req, res, 200, {
                ok: true,
                name: path.basename(destPath),
                path: relPath,
                size: bytes,
                staged: true,
            });
            return;
        }

        // --- 网络信息探测、在线设备扫描与双端真实测速 API ---
        if (p === '/api/network/probe' && req.method === 'GET') {
            const probe = await probeNetwork();
            sendJSON(req, res, 200, {
                ...probe,
                clientIp: normalizeIp(req.socket && req.socket.remoteAddress),
                clientIsLocal: isLocalRequest(req),
            });
            return;
        }

        if (p === '/api/network/devices' && req.method === 'GET') {
            const forceScan = u.searchParams.get('scan') === '1';
            const data = await scanLanDevices(forceScan);
            sendJSON(req, res, 200, {
                ...data,
                clientIp: normalizeIp(req.socket && req.socket.remoteAddress),
                clientIsLocal: isLocalRequest(req),
            });
            return;
        }

        if (p === '/api/network/speedtest/session/start' && req.method === 'POST') {
            const body = await readBody(req);
            const targetType = body.targetType || 'peer';
            const targetId = String(body.targetId || '');
            const mode = ['down', 'up', 'both'].includes(body.mode) ? body.mode : 'both';
            const sizeMb = Math.min(128, Math.max(8, Number(body.sizeMb) || 32));
            const streams = Math.max(1, Math.min(8, Number(body.streams) || 4));
            const initiatorClientId = String(body.initiatorClientId || '');
            const isLocal = isLocalRequest(req);

            if (targetType === 'server') {
                if (isLocal) {
                    throw fail(400, '当前为本机回环访问，不能用本机测本机；请在在线设备中选择手机/备用节点，或在手机端打开网页发起测速');
                }
                const testId = 'st_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6);
                speedtestSessions.set(testId, { testId, targetType: 'server', mode, sizeMb, streams, createdAt: Date.now() });
                sendJSON(req, res, 200, { ok: true, testId, direct: true, mode, sizeMb, streams });
                return;
            }

            if (targetType === 'node') {
                if (!/^\d{1,3}(?:\.\d{1,3}){3}$/.test(targetId)) throw fail(400, '无效的节点 IP');
                const lan = lanAddresses();
                if (lan.some((a) => a.ip === targetId) || isLoopbackIp(targetId)) {
                    throw fail(400, '不能对本机回环地址发起局域网测速');
                }
                const testId = 'st_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6);
                speedtestSessions.set(testId, { testId, targetType: 'node', targetIp: targetId, mode, sizeMb, streams, createdAt: Date.now() });
                runNodeToNodeSpeedtest(testId, targetId, Number(body.port) || PORT, mode, sizeMb, initiatorClientId);
                sendJSON(req, res, 200, { ok: true, testId, mode, sizeMb, streams });
                return;
            }

            // targetType === 'peer'
            const peer = transferClients.get(targetId);
            if (!peer) throw fail(404, '目标在线设备已离线或未连接');
            if (peer.isLocal && isLocal) {
                throw fail(400, '目标设备也是本机浏览器，请选择手机/局域网其他在线设备进行真实测速');
            }

            const testId = 'st_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6);
            const sess = {
                testId,
                targetType: 'peer',
                targetClientId: targetId,
                targetName: peer.deviceName,
                targetIp: peer.ip,
                initiatorClientId,
                initiatorIp: normalizeIp(req.socket && req.socket.remoteAddress),
                mode,
                sizeMb,
                streams,
                createdAt: Date.now(),
            };
            speedtestSessions.set(testId, sess);
            setTimeout(() => { speedtestSessions.delete(testId); }, 120000).unref();

            broadcastTransferEvent('speedtest-invite', {
                testId,
                mode,
                sizeMb,
                streams,
                fromIp: sess.initiatorIp,
                initiatorClientId,
            }, targetId);

            sendJSON(req, res, 200, { ok: true, testId, waitingAccept: true, targetName: peer.deviceName, targetIp: peer.ip });
            return;
        }

        if (p === '/api/network/speedtest/session/respond' && req.method === 'POST') {
            const body = await readBody(req);
            const sess = speedtestSessions.get(body.testId);
            if (!sess) throw fail(404, '测速会话已失效');
            if (!body.accepted) {
                broadcastTransferEvent('speedtest-done', {
                    testId: sess.testId,
                    status: 'rejected',
                    error: body.reason || '对方设备拒绝了测速请求',
                    cleanup: true,
                }, sess.initiatorClientId);
                speedtestSessions.delete(sess.testId);
            } else {
                broadcastTransferEvent('speedtest-state', {
                    testId: sess.testId,
                    status: 'accepted',
                    targetName: sess.targetName,
                }, sess.initiatorClientId);
            }
            sendJSON(req, res, 200, { ok: true });
            return;
        }

        if (p === '/api/network/speedtest/session/progress' && req.method === 'POST') {
            const body = await readBody(req);
            const sess = speedtestSessions.get(body.testId);
            if (sess && sess.initiatorClientId) {
                broadcastTransferEvent('speedtest-progress', {
                    testId: sess.testId,
                    phase: body.phase,
                    mBps: body.mBps,
                    mbps: body.mbps,
                    bytes: body.bytes,
                    totalBytes: body.totalBytes,
                }, sess.initiatorClientId);
            }
            sendJSON(req, res, 200, { ok: true });
            return;
        }

        if (p === '/api/network/speedtest/session/finish' && req.method === 'POST') {
            const body = await readBody(req);
            const sess = speedtestSessions.get(body.testId);
            if (sess) {
                if (sess.initiatorClientId) {
                    broadcastTransferEvent('speedtest-done', {
                        testId: sess.testId,
                        status: body.status || 'done',
                        down: body.down || null,
                        up: body.up || null,
                        rttMs: body.rttMs || null,
                        error: body.error || '',
                        targetName: sess.targetName,
                        targetIp: sess.targetIp,
                        cleanup: true,
                    }, sess.initiatorClientId);
                }
                speedtestSessions.delete(sess.testId);
            }
            sendJSON(req, res, 200, { ok: true, cleaned: true });
            return;
        }

        if (p === '/api/network/speedtest/session/cleanup' && req.method === 'POST') {
            const body = await readBody(req).catch(() => ({}));
            if (body && body.testId) speedtestSessions.delete(body.testId);
            sendJSON(req, res, 200, { ok: true, activeSessions: speedtestSessions.size });
            return;
        }

        if (p === '/api/network/speedtest/ping' && req.method === 'GET') {
            res.writeHead(200, {
                'Content-Type': 'application/json; charset=utf-8',
                'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0',
                'Pragma': 'no-cache',
                'Expires': '0',
            });
            res.end(JSON.stringify({ t: Date.now() }));
            return;
        }

        if (p === '/api/network/speedtest/download' && req.method === 'GET') {
            const mb = Math.min(256, Math.max(1, parseInt(u.searchParams.get('size') || '32', 10)));
            const totalBytes = mb * 1024 * 1024;
            // 大块 + 关掉 Nagle，避免小包往返把 Wi-Fi 上的有效吞吐压下去
            const chunkBig = Buffer.alloc(256 * 1024, 0x58);
            res.writeHead(200, {
                'Content-Type': 'application/octet-stream',
                'Content-Length': totalBytes,
                'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0',
                'Pragma': 'no-cache',
                'Expires': '0',
            });
            try { if (res.socket) res.socket.setNoDelay(true); } catch (e) {}
            let sent = 0;
            let closed = false;
            res.on('close', () => { closed = true; });
            function pump() {
                let canWrite = true;
                while (canWrite && sent < totalBytes && !closed && !res.destroyed) {
                    const remain = totalBytes - sent;
                    const chunk = remain < chunkBig.length ? chunkBig.subarray(0, remain) : chunkBig;
                    canWrite = res.write(chunk);
                    sent += chunk.length;
                }
                if (closed || res.destroyed) return;
                if (sent >= totalBytes) {
                    res.end();
                } else {
                    res.once('drain', pump);
                }
            }
            pump();
            return;
        }

        if (p === '/api/network/speedtest/upload' && req.method === 'POST') {
            let received = 0;
            const t0 = Date.now();
            try { if (req.socket) req.socket.setNoDelay(true); } catch (e) {}
            req.on('data', (chunk) => { received += chunk.length; });
            req.on('end', () => {
                const dt = Math.max(1, Date.now() - t0);
                const mbps = Math.round((received * 8) / (dt * 1000));
                const mBps = ((received / (1024 * 1024)) / (dt / 1000)).toFixed(1);
                res.writeHead(200, {
                    'Content-Type': 'application/json; charset=utf-8',
                    'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0',
                    'Pragma': 'no-cache',
                    'Expires': '0',
                });
                res.end(JSON.stringify({ receivedBytes: received, timeMs: dt, mbps, mBps }));
            });
            req.on('error', () => { try { res.destroy(); } catch (e) {} });
            return;
        }

        // --- 备用机部署与一键备份 API ---
        if (p === '/api/backup/bundle' && req.method === 'GET') {
            const withMedia = u.searchParams.get('with_media') === '1';
            const entries = await collectBackupFiles(withMedia);
            const zipName = withMedia ? ('LocalGallery_FullBackup_' + Date.now() + '.zip') : 'LocalGallery_StandbyBundle.zip';
            await streamZipArchive(entries, res, zipName);
            return;
        }

        if (p === '/api/backup/deploy.sh' && req.method === 'GET') {
            const host = req.headers.host || ('127.0.0.1:' + PORT);
            const script = [
                '#!/usr/bin/env bash',
                'set -e',
                'SERVER_URL="http://' + host + '"',
                'TARGET_DIR="$HOME/LocalGallery"',
                'echo "=========================================="',
                'echo " LocalGallery 备用机节点一键部署"',
                'echo " 目标目录: $TARGET_DIR"',
                'echo " 源服务:   $SERVER_URL"',
                'echo "=========================================="',
                'if ! command -v node >/dev/null 2>&1; then',
                '  if command -v pkg >/dev/null 2>&1; then',
                '    echo "[*] 检测到 Termux，正在安装 nodejs, curl, unzip..."',
                '    pkg update -y && pkg install -y nodejs curl unzip',
                '  elif command -v apt-get >/dev/null 2>&1; then',
                '    echo "[*] 检测到 Linux apt，正在安装 nodejs, curl, unzip..."',
                '    sudo apt-get update && sudo apt-get install -y nodejs curl unzip',
                '  fi',
                'fi',
                'mkdir -p "$TARGET_DIR"',
                'cd "$TARGET_DIR"',
                'echo "[*] 正在从局域网下载项目包..."',
                'curl -fSL "$SERVER_URL/api/backup/bundle?with_media=0" -o bundle.zip',
                'echo "[*] 正在解压项目文件..."',
                'if command -v unzip >/dev/null 2>&1; then',
                '  unzip -o -q bundle.zip',
                'else',
                '  node -e "console.log(\'未检测到 unzip，请解压 bundle.zip 后运行 node server.js\')"',
                'fi',
                'rm -f bundle.zip',
                'chmod +x start.sh 2>/dev/null || true',
                'echo ""',
                'echo "[√] 部署完成！正在启动备用机图库服务..."',
                'echo "=========================================="',
                'exec node server.js "$@"',
                '',
            ].join('\n');
            res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-cache' });
            res.end(script);
            return;
        }

        if (p === '/api/backup/deploy.ps1' && req.method === 'GET') {
            const host = req.headers.host || ('127.0.0.1:' + PORT);
            const script = [
                '$ErrorActionPreference = "Stop"',
                '$ServerUrl = "http://' + host + '"',
                '$TargetDir = Join-Path $HOME "LocalGallery"',
                'Write-Host "==========================================" -ForegroundColor Cyan',
                'Write-Host " LocalGallery 备用机节点一键部署" -ForegroundColor Cyan',
                'Write-Host " 目标目录: $TargetDir" -ForegroundColor Cyan',
                'Write-Host " 源服务:   $ServerUrl" -ForegroundColor Cyan',
                'Write-Host "==========================================" -ForegroundColor Cyan',
                'if (-not (Get-Command node -ErrorAction SilentlyContinue)) {',
                '    Write-Host "[!] 未检测到 Node.js，请先安装 Node.js (https://nodejs.org)" -ForegroundColor Yellow',
                '}',
                'New-Item -ItemType Directory -Force -Path $TargetDir | Out-Null',
                'Set-Location $TargetDir',
                'Write-Host "[*] 正在从局域网下载项目核心包..." -ForegroundColor Green',
                '$ZipFile = Join-Path $TargetDir "bundle.zip"',
                'Invoke-WebRequest -Uri "$ServerUrl/api/backup/bundle?with_media=0" -OutFile $ZipFile -UseBasicParsing',
                'Write-Host "[*] 正在解压项目核心文件..." -ForegroundColor Green',
                'Expand-Archive -Path $ZipFile -DestinationPath $TargetDir -Force',
                'Remove-Item $ZipFile -Force',
                'Write-Host "`n[√] 备用节点部署完成！正在启动..." -ForegroundColor Green',
                'Start-Process node -ArgumentList "server.js"',
                '',
            ].join('\r\n');
            res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-cache' });
            res.end(script);
            return;
        }

        // --- DeepSeek Harness 状态、完整对话监控、历史与续写 API ---
        if (p === '/api/dsh/status' && req.method === 'GET') {
            sendJSON(req, res, 200, await getDshStatus());
            return;
        }

        // 宿主机硬件：CPU / 内存 / 显卡占用与温度
        if (p === '/api/dsh/hardware' && req.method === 'GET') {
            sendJSON(req, res, 200, await getHardwareStats());
            return;
        }

        if (p === '/api/dsh/sessions' && req.method === 'GET') {
            const data = await dshModule.listDshSessions({
                workspace: u.searchParams.get('workspace') || '',
                q: u.searchParams.get('q') || '',
                archivedMode: u.searchParams.get('archived') === '1'
                    ? 'hide'
                    : (u.searchParams.get('archived') === 'only' ? 'only' : 'all'),
                includeEmpty: u.searchParams.get('empty') === '1',
                days: Number(u.searchParams.get('days') || 3),
                limit: Number(u.searchParams.get('limit') || 120),
            });
            sendJSON(req, res, 200, data);
            return;
        }

        // 桌面端当前可选的模型与思考强度（跟随 DSH，可在网页里配置）
        if (p === '/api/dsh/models' && req.method === 'GET') {
            const cwd = u.searchParams.get('cwd') || '';
            try {
                const cfg = await dshAcp.getModelConfig({ cwd });
                sendJSON(req, res, 200, cfg);
            } catch (e) {
                sendJSON(req, res, 200, { model: null, reasoning: null, error: e.message || '读取模型列表失败' });
            }
            return;
        }

        // 当前窗口正在进行的对话：永远返回最近活动的那个会话（前端「跟随」模式用）
        if (p === '/api/dsh/current' && req.method === 'GET') {
            const detail = await dshModule.getCurrentDshSession();
            if (!detail) {
                sendJSON(req, res, 200, { empty: true, timeline: [] });
                return;
            }
            detail.acpOwned = dshAcp.ownsSession(detail.sessionId);
            detail.acpBusy = dshAcp.isBusy(detail.sessionId);
            sendJSON(req, res, 200, detail);
            return;
        }

        if (p === '/api/dsh/session' && req.method === 'GET') {
            const sid = u.searchParams.get('id') || '';
            const wsDir = u.searchParams.get('workspaceDir') || '';
            const raw = u.searchParams.get('raw') === '1';
            const detail = await dshModule.getDshSessionDetail({ sessionId: sid, workspaceDir: wsDir, raw });
            if (!detail) {
                sendJSON(req, res, 404, { error: '未找到对应的 DSH 会话记录' });
                return;
            }
            detail.acpOwned = dshAcp.ownsSession(detail.sessionId);
            detail.acpBusy = dshAcp.isBusy(detail.sessionId);
            sendJSON(req, res, 200, detail);
            return;
        }

        if (p === '/api/dsh/events' && req.method === 'GET') {
            const watchSid = String(u.searchParams.get('sessionId') || '');
            const watchWs = String(u.searchParams.get('workspaceDir') || '');
            res.writeHead(200, {
                'Content-Type': 'text/event-stream; charset=utf-8',
                'Cache-Control': 'no-cache, no-store',
                'Connection': 'keep-alive',
                'X-Accel-Buffering': 'no',
            });

            const sub = { res, sessionId: watchSid, lastMtimeMs: 0, lastSize: 0, timer: null };
            const located = watchSid ? await dshModule.locateSessionFile(watchSid, watchWs) : null;
            if (located) {
                sub.lastMtimeMs = located.stat.mtimeMs;
                sub.lastSize = located.stat.size;
            }

            sub.timer = setInterval(async () => {
                if (res.destroyed || res.writableEnded) {
                    clearInterval(sub.timer);
                    dshSubscribers.delete(sub);
                    return;
                }
                if (sub.sessionId) {
                    try {
                        const hit = await dshModule.locateSessionFile(sub.sessionId, watchWs);
                        if (hit && (hit.stat.mtimeMs !== sub.lastMtimeMs || hit.stat.size !== sub.lastSize)) {
                            sub.lastMtimeMs = hit.stat.mtimeMs;
                            sub.lastSize = hit.stat.size;
                            sendSse(res, 'session-updated', {
                                sessionId: sub.sessionId,
                                updatedAt: Math.round(hit.stat.mtimeMs),
                                size: hit.stat.size,
                            });
                        }
                    } catch (e) {}
                }
                try { res.write(': ping\n\n'); } catch (e) {}
            }, 1500);

            dshSubscribers.add(sub);
            sendSse(res, 'ready', { sessionId: watchSid });

            req.on('close', () => {
                clearInterval(sub.timer);
                dshSubscribers.delete(sub);
            });
            return;
        }

        if (p === '/api/dsh/send' && req.method === 'POST') {
            const body = await readBody(req, 1024 * 1024);
            const text = String(body.text || '').trim();
            if (!text) throw fail(400, '发送内容不能为空');
            const mode = body.mode === 'new' ? 'new' : 'resume';
            let sessionId = String(body.sessionId || '').trim();
            let cwd = String(body.cwd || '').trim();

            if (mode === 'resume' && sessionId) {
                const detail = await dshModule.getDshSessionDetail({
                    sessionId,
                    workspaceDir: body.workspaceDir || '',
                });
                if (!detail) throw fail(404, '会话不存在');
                if (!cwd) cwd = detail.cwd || APP_DIR;
                if (!dshAcp.ownsSession(sessionId) && detail.isRunning) {
                    throw fail(409, '该会话当前正在由 DSH 桌面端运行中，为防止日志冲突不能并发写入；请等待本轮回答结束，或点击「新建对话」继续。');
                }
            }

            const out = await dshAcp.sendPrompt({
                sessionId,
                cwd: cwd || APP_DIR,
                text,
                mode,
                model: body.model || '',
                reasoningEffort: body.reasoningEffort || '',
            });
            sendJSON(req, res, 200, out);
            return;
        }

        if (p === '/api/dsh/cancel' && req.method === 'POST') {
            const body = await readBody(req);
            const ok = dshAcp.cancel(String(body.sessionId || ''));
            sendJSON(req, res, 200, { ok });
            return;
        }

        if (p === '/api/dsh/permission' && req.method === 'POST') {
            const body = await readBody(req);
            const ok = dshAcp.resolvePermission(String(body.requestId || ''), !!body.allow);
            sendJSON(req, res, 200, { ok });
            return;
        }

        if (p === '/api/dsh/config-option' && req.method === 'POST') {
            const body = await readBody(req);
            const resOpt = await dshAcp.setConfigOption(String(body.sessionId || ''), String(body.configId || ''), String(body.value || ''));
            sendJSON(req, res, 200, resOpt || {});
            return;
        }

        if (p === '/api/dsh/close-session' && req.method === 'POST') {
            const body = await readBody(req);
            await dshAcp.closeSession(String(body.sessionId || ''));
            sendJSON(req, res, 200, { ok: true });
            return;
        }

        if (p.startsWith('/api/')) { sendJSON(req, res, 404, { error: 'no such api' }); return; }

        servePublic(req, res, p);
    } catch (e) {
        const code = e.status || 500;
        if (code >= 500) console.error('[gallery] 500', p, e);
        if (res.headersSent) {
            try { res.destroy(); } catch (err) { }
        } else {
            try { sendJSON(req, res, code, { error: e.message }); } catch (err) { }
        }
    }
});

// ---------------------------------------------------------------- 端口占用清理
function findPidsOnPort(port) {
    const pids = new Set();
    try {
        if (process.platform === 'win32') {
            const out = execSync('netstat -ano -p tcp', { encoding: 'utf8', windowsHide: true, maxBuffer: 8 << 20 });
            for (const line of out.split(/\r?\n/)) {
                const m = line.match(/^\s*TCP\s+\S+:(\d+)\s+\S+\s+LISTENING\s+(\d+)\s*$/i);
                if (m && Number(m[1]) === port) pids.add(Number(m[2]));
            }
        } else {
            const out = execSync('lsof -ti tcp:' + port + ' -sTCP:LISTEN', { encoding: 'utf8', windowsHide: true });
            for (const s of out.split(/\s+/)) if (s) pids.add(Number(s));
        }
    } catch (e) { /* 没装 lsof 或没有占用 */ }
    return pids;
}

function killPids(pids) {
    let ok = 0;
    for (const pid of pids) {
        if (!pid || pid === process.pid) continue;
        try {
            if (process.platform === 'win32') execSync('taskkill /PID ' + pid + ' /F /T', { stdio: 'ignore', windowsHide: true });
            else execSync('kill -9 ' + pid, { stdio: 'ignore' });
            ok++;
        } catch (e) { /* 权限不足等 */ }
    }
    return ok;
}

function startListening(attempt) {
    server.once('error', (e) => {
        if (e.code !== 'EADDRINUSE' || NO_KILL || attempt >= 4) {
            if (e.code === 'EADDRINUSE') {
                console.error('');
                console.error('  [x] Port ' + PORT + ' is already in use.');
                console.error('      Close the other window, or run with another port:');
                console.error('      node server.js --port=' + (PORT + 1));
                console.error('');
            } else {
                console.error(e);
            }
            process.exit(1);
            return;
        }
        const pids = findPidsOnPort(PORT);
        if (!pids.size) {
            setTimeout(() => startListening(attempt + 1), 400);
            return;
        }
        console.log('[gallery] Port ' + PORT + ' is busy (pid ' + [...pids].join(', ') + '), stopping it...');
        killPids(pids);
        setTimeout(() => startListening(attempt + 1), 900);
    });

    server.listen(PORT, HOST, () => {
        const lan = lanAddresses();
        const R = root();
        // 预热网络探测，抽屉打开时直接有数据，不用等 PowerShell
        setTimeout(() => { probeNetwork().catch(() => {}); }, 800);
        // 预热硬件采样（CPU 占用要两次采样才有值）
        cpuPrevSnap = sampleCpuTimes();
        setTimeout(() => { getHardwareStats().catch(() => {}); }, 1500);
        console.log('');
        console.log('  +---------------------------------------------');
        console.log('  |  Local Gallery · 本地图库');
        console.log('  +---------------------------------------------');
        if (R) {
            console.log('  |  图库    : ' + R);
        } else if (CONFIG.root) {
            console.log('  |  图库    : [目录不存在] ' + CONFIG.root);
        } else {
            console.log('  |  图库    : 还没设置 → 在网页里点「更改图库目录」');
        }
        console.log('  |  配置    : ' + CONFIG_PATH);
        console.log('  |  本机    : http://localhost:' + PORT);
        for (const a of lan) console.log('  |  局域网  : http://' + a.ip + ':' + PORT);
        console.log('  +---------------------------------------------');
        console.log('  |  手机 / 平板：打开「局域网」那一行（同一 WiFi）');
        console.log('  |  Ctrl+C 停止服务');
        console.log('');
        if (OPEN_BROWSER) setTimeout(() => openBrowser('http://localhost:' + PORT + '/'), 200);
    });
}

server.requestTimeout = 0;
function flushOnExit() {
    try { saveDimIndex(); } catch (e) { }
    try { writeUserData(); } catch (e) { }
}
process.on('SIGINT', () => { flushOnExit(); dshAcp.shutdown(); process.exit(0); });
process.on('SIGTERM', () => { flushOnExit(); dshAcp.shutdown(); process.exit(0); });

readConfig();
readUserData();
migrateUserData();
loadDimIndex();
startListening(0);
