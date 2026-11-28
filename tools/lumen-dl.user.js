// ==UserScript==
// @name         LumenDL · r18cg 图集下载器
// @namespace    https://github.com/xkzm123/lumen-dl
// @version      4.0.1
// @description  r18cg 作品页 / 列表页批量图集下载器：纯内联样式免疫 CSP，浅色与暗色双主题；默认只挂悬浮球，展开后才启用卡片勾选（支持 Shift 连续框选，自动排除 PDF 与原档伪链接）；多线程并发 + CDN 镜像轮转 + 反爬检测自动冷却 + IndexedDB 断点续传。
// @author       xkzm
// @match        https://r18cg.top/*
// @grant        GM_xmlhttpRequest
// @connect      r18cg.top
// @connect      api.r18cg.top
// @connect      img.960173.xyz
// @connect      img2.960173.xyz
// @connect      img3.960173.xyz
// @connect      img4.960173.xyz
// @connect      *.960173.xyz
// @connect      img.102300.xyz
// @connect      *.102300.xyz
// @noframes
// @run-at       document-idle
// @license      MIT
// ==/UserScript==

(async function () {
    'use strict';

    const UI_ID = 'lumen-dl-root';
    if (document.getElementById(UI_ID)) return;

    // ============ 常量 ============
    const IMAGE_RE = /^https:\/\/[a-z0-9.-]*(?:960173\.xyz|102300\.xyz)\//i;
    const IMAGE_HOST_RE = /^(?:[a-z0-9-]+\.)?(?:960173|102300)\.xyz$/i;
    const MIRROR_HOSTS = ['img2', 'img3', 'img4'];
    const CDN_ROOT_RE = /^img\d*\.(960173.xyz)$/i;

    const CARD_LINK_SEL = '#grid a[href], .masonry a[href], .gallery a[href], .list a[href]';

    const DEFAULT_CONC = 10;
    const MIN_CONC = 4;
    const MAX_CONC = 24;
    const DEFAULT_ALBUM_CONC = 2;
    const MIN_ALBUM_CONC = 1;
    const MAX_ALBUM_CONC = 5;
    const RETRY = 3;
    const TIMEOUT = 60000;
    const EACH_GAP_MS = 200;
    const MAX_ALBUMS_PER_PAGE = 200;

    // ============ 相册链接精确判定 ============
    const ALBUM_PATH_RE = /^\/c\/(\d{1,9})\/?$/;
    const ALBUM_ID_QS_RE = /^\d{1,9}$/;
    const DOC_EXT_RE = /\.(?:pdf|docx?|xlsx?|pptx?|txt|csv|rtf|odt|ods|epub|mobi|azw3?|zip|rar|7z|tar|t?gz|bz2|xz|iso|apk|exe|msi|dmg|pkg|deb|rpm|mp4|mkv|avi|mov|wmv|flv|webm|m3u8|mp3|flac|wav|torrent)$/i;
    const DL_SEG_RE = /\/(?:download|downloads|dl|file|files|attach|attachment|export|print|raw|source|resource)(?:\/|$)/i;
    const DL_KEY_RE = /^(?:download|dl|file|filename|attach|attachment|export|print|save|raw|format|pdf|doc|document|archive|zip|torrent|magnet)$/i;
    const DL_TEXT_RE = /^(?:pdf\s*下载|原档下载|打包下载|压包下载|下载|下载原档|种子|磁力|download|magnet)$/i;
    const NON_CARD_ZONE = '.card-meta, .pager, .search-bar, .meta-info, nav, header, footer';

    // ============ 本地配置持久化 ============
    const STORE_KEY = 'lumen_dl_prefs_v1';
    function loadPrefs() {
        try {
            const raw = localStorage.getItem(STORE_KEY);
            return raw ? JSON.parse(raw) : {};
        } catch (e) { return {}; }
    }
    function savePrefs(patch) {
        try {
            const cur = Object.assign(loadPrefs(), patch);
            localStorage.setItem(STORE_KEY, JSON.stringify(cur));
        } catch (e) { /* ignore */ }
    }
    const prefs = loadPrefs();

    const state = {
        running: false,
        stop: false,
        mode: 'single',
        theme: prefs.theme === 'dark' ? 'dark' : 'light',

        total: 0,
        done: 0,
        failed: [],
        bytes: 0,
        skipped: 0,
        conc: clamp(parseInt(prefs.conc, 10) || DEFAULT_CONC, MIN_CONC, MAX_CONC),
        title: '',
        archiveUrl: '',
        t0: 0,

        albumConc: clamp(parseInt(prefs.albumConc, 10) || DEFAULT_ALBUM_CONC, MIN_ALBUM_CONC, MAX_ALBUM_CONC),
        albumTotal: 0,
        albumDone: 0,
        albumFailed: [],
        imgTotalTotal: 0,
        imgDone: 0,
        currentAlbum: '',
        albumTitleMap: new Map(),

        dir: null,
        pendingDir: null,
        subName: '',
    };

    const deselected = new Set();
    let lastPickedId = null;

    // ============ 主题色板（高对比度浅色 / 护眼暗色） ============
    const FONT = '-apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif';
    const MONO = 'ui-monospace,SFMono-Regular,Menlo,Consolas,monospace';

    const THEMES = {
        light: {
            bg: '#ffffff',
            bgSub: '#f8fafc',
            bd: '#cbd5e1',
            bdSoft: '#e2e8f0',
            fg: '#0f172a',
            fgSub: '#334155',
            fgMuted: '#475569',
            primary: '#2563eb',
            primaryHover: '#1d4ed8',
            primaryFg: '#ffffff',
            btnHover: '#f1f5f9',
            danger: '#dc2626',
            dangerBg: '#fef2f2',
            dangerBd: '#fca5a5',
            ok: '#16a34a',
            warn: '#d97706',
            track: '#e2e8f0',
            shadow: '0 10px 30px rgba(15,23,42,.18), 0 2px 8px rgba(15,23,42,.08)',
            tip: {
                info: { bg: '#eff6ff', bd: '#2563eb', fg: '#1e293b' },
                ok:   { bg: '#f0fdf4', bd: '#16a34a', fg: '#14532d' },
                warn: { bg: '#fefce8', bd: '#d97706', fg: '#713f12' },
                err:  { bg: '#fef2f2', bd: '#dc2626', fg: '#7f1d1d' },
            },
        },
        dark: {
            bg: '#1e293b',
            bgSub: '#0f172a',
            bd: '#475569',
            bdSoft: '#334155',
            fg: '#f8fafc',
            fgSub: '#e2e8f0',
            fgMuted: '#cbd5e1',
            primary: '#3b82f6',
            primaryHover: '#2563eb',
            primaryFg: '#ffffff',
            btnHover: '#334155',
            danger: '#fca5a5',
            dangerBg: '#450a0a',
            dangerBd: '#991b1b',
            ok: '#4ade80',
            warn: '#fbbf24',
            track: '#334155',
            shadow: '0 12px 34px rgba(0,0,0,.55)',
            tip: {
                info: { bg: '#172554', bd: '#60a5fa', fg: '#f1f5f9' },
                ok:   { bg: '#052e16', bd: '#4ade80', fg: '#dcfce7' },
                warn: { bg: '#422006', bd: '#fbbf24', fg: '#fef3c7' },
                err:  { bg: '#450a0a', bd: '#f87171', fg: '#fee2e2' },
            },
        },
    };

    const T = () => THEMES[state.theme] || THEMES.light;

    // ============ 工具函数 ============
    const sleep = (ms) => new Promise(r => setTimeout(r, ms));

    function clamp(v, min, max) {
        return Math.min(max, Math.max(min, isFinite(v) ? v : min));
    }

    function mk(tag, css, text) {
        const n = document.createElement(tag);
        if (css) n.style.cssText = css;
        if (text != null) n.textContent = text;
        return n;
    }

    function isAlbumPage() {
        if (/^\/c\/\d{1,9}\/?$/.test(location.pathname)) return true;
        if (!document.getElementById('grid')) {
            const q = new URLSearchParams(location.search).get('id') || '';
            if (/^\d{1,9}$/.test(q)) return true;
        }
        return false;
    }

    function isListPage() {
        if (isAlbumPage()) return false;
        return !!(document.getElementById('grid') || document.getElementById('search-form'));
    }

    function chapterId() {
        const m = location.pathname.match(/^\/c\/(\d{1,9})\/?$/);
        if (m) return m[1];
        const q = new URLSearchParams(location.search).get('id') || '';
        return /^\d{1,9}$/.test(q) ? q : '';
    }

    function apiBase() {
        const c = window.READER_CONFIG || {};
        if (typeof c.API_BASE === 'string' && c.API_BASE) return c.API_BASE.replace(/\/+$/, '');
        if (typeof c.apiBase === 'string' && c.apiBase) return c.apiBase.replace(/\/+$/, '');
        return 'https://api.r18cg.top/v1';
    }

    function safeImageUrl(u) {
        if (typeof u !== 'string') return '';
        if (IMAGE_RE.test(u)) return u;
        if (u.startsWith('/') && !u.startsWith('//')) return location.origin + u;
        return '';
    }

    function bytes(n) {
        if (!n) return '0 B';
        const u = ['B', 'KB', 'MB', 'GB'];
        let i = 0;
        while (n >= 1024 && i < u.length - 1) { n /= 1024; i++; }
        return (i ? n.toFixed(1) : Math.round(n)) + ' ' + u[i];
    }

    function padNum(i, total) {
        const w = Math.max(3, String(total).length);
        return String(i).padStart(w, '0');
    }

    function cleanTitle(raw) {
        let t = String(raw || '').replace(/\s+/g, ' ').trim();
        if (!t) return '';
        const parts = t.split('|').map(s => s.trim()).filter(Boolean);
        if (parts.length > 1) {
            const uniq = Array.from(new Set(parts));
            t = uniq.length === 1 ? uniq[0] : parts[0];
        }
        return t;
    }

    function sanitizeName(s, max) {
        let t = String(s || '')
            .replace(/[\\/:*?"<>|\x00-\x1f\x7f]/g, '_')
            .replace(/\s+/g, ' ')
            .replace(/^[.\s]+/, '')
            .replace(/[.\s]+$/, '')
            .trim();
        if (!t) return '';
        if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(t)) t = '_' + t;
        const lim = max || 100;
        if (t.length > lim) t = t.slice(0, lim).replace(/[.\s]+$/, '');
        return t;
    }

    function throttle(fn, ms) {
        let last = 0, timer = null;
        return function () {
            const now = Date.now();
            const wait = ms - (now - last);
            if (wait <= 0) {
                last = now;
                fn();
            } else if (!timer) {
                timer = setTimeout(() => {
                    timer = null;
                    last = Date.now();
                    fn();
                }, wait);
            }
        };
    }

    // ============ 反爬检测 ============
    const anti = {
        req: 0,
        fail: 0,
        consec: 0,
        lastReq: 0,
        coolUntil: 0,
        level: 'ok',

        async gate() {
            const now = Date.now();
            if (now < this.coolUntil) {
                await sleep(Math.min(this.coolUntil - now, 30000));
            }
            const minGap = this.level === 'warn' ? 250 : (state.conc > 15 ? 40 : 0);
            if (minGap > 0) {
                const since = Date.now() - this.lastReq;
                if (since < minGap) await sleep(minGap - since);
            }
            this.lastReq = Date.now();
        },

        onSuccess() {
            this.req++;
            this.consec = 0;
            if (this.level !== 'ok') this.level = 'ok';
        },

        onFail(kind) {
            this.req++;
            this.fail++;
            this.consec++;
            if (kind === 'rate-limit' || kind === 'forbidden') {
                this.coolUntil = Date.now() + 20000 + Math.random() * 15000;
                this.level = 'cooldown';
            } else if (this.consec >= 3) {
                this.level = 'warn';
                this.coolUntil = Date.now() + 5000;
            }
        },

        label() {
            return { ok: '正常', warn: '限速', cooldown: '冷却中' }[this.level] || this.level;
        },
    };

    function checkAntiCrawl(r, opts) {
        if (r.status === 429) return { kind: 'rate-limit', msg: 'HTTP 429 限速' };
        if (r.status === 403) return { kind: 'forbidden', msg: 'HTTP 403 拒绝' };
        if (r.status === 503) return { kind: 'service-unavailable', msg: 'HTTP 503' };
        if (r.status < 200 || r.status >= 300) return { kind: 'http-' + r.status, msg: 'HTTP ' + r.status };

        if (opts && opts.expectHost) {
            try {
                const fu = new URL(r.finalUrl || r.url || '');
                if (!opts.expectHost.test(fu.hostname)) {
                    return { kind: 'redirect', msg: '被重定向到 ' + fu.hostname };
                }
            } catch (e) { /* ignore */ }
        }

        if (opts && (opts.expectType === 'image' || opts.expectType === 'json')) {
            let headStr = '';
            if (r.response instanceof ArrayBuffer) {
                const u = new Uint8Array(r.response, 0, Math.min(20, r.response.byteLength));
                headStr = String.fromCharCode.apply(null, u).toLowerCase();
            } else if (typeof r.response === 'string') {
                headStr = r.response.slice(0, 20).toLowerCase();
            }
            if (headStr.startsWith('<!do') || headStr.startsWith('<htm') || headStr.startsWith('<?xm')) {
                return { kind: 'html-blocked', msg: '返回 HTML 反爬页' };
            }
        }
        return null;
    }

    // ============ IndexedDB ============
    const IDB_NAME = 'r18cg-dl';
    const IDB_STORE = 'kv';

    function idbOpen() {
        return new Promise((res, rej) => {
            const r = indexedDB.open(IDB_NAME, 1);
            r.onupgradeneeded = () => {
                const db = r.result;
                if (!db.objectStoreNames.contains(IDB_STORE)) db.createObjectStore(IDB_STORE);
            };
            r.onsuccess = () => res(r.result);
            r.onerror = () => rej(r.error);
        });
    }

    async function idbGet(key) {
        try {
            const db = await idbOpen();
            return await new Promise((res, rej) => {
                const q = db.transaction(IDB_STORE, 'readonly').objectStore(IDB_STORE).get(key);
                q.onsuccess = () => res(q.result);
                q.onerror = () => rej(q.error);
            });
        } catch (e) { return null; }
    }

    async function idbSet(key, val) {
        try {
            const db = await idbOpen();
            await new Promise((res, rej) => {
                const tx = db.transaction(IDB_STORE, 'readwrite');
                tx.objectStore(IDB_STORE).put(val, key);
                tx.oncomplete = () => res();
                tx.onerror = () => rej(tx.error);
            });
        } catch (e) { /* ignore */ }
    }

    // ============ 网络层 ============
    const activeReq = new Set();

    async function gmRequest(url, type, opts) {
        opts = opts || {};
        await anti.gate();
        return new Promise((resolve, reject) => {
            const h = GM_xmlhttpRequest({
                method: 'GET',
                url,
                responseType: type || 'arraybuffer',
                timeout: TIMEOUT,
                headers: { 'Accept': opts.accept || 'image/webp,image/apng,image/*,*/*;q=0.8' },
                onload: (r) => {
                    activeReq.delete(h);
                    const bad = checkAntiCrawl(r, opts);
                    if (bad) { anti.onFail(bad.kind); reject(new Error(bad.msg)); return; }
                    anti.onSuccess();
                    if (r.status >= 200 && r.status < 300 && r.response != null) resolve(r);
                    else reject(new Error('HTTP ' + r.status));
                },
                onerror: () => { activeReq.delete(h); anti.onFail('network'); reject(new Error('网络错误')); },
                ontimeout: () => { activeReq.delete(h); anti.onFail('timeout'); reject(new Error('请求超时')); },
                onabort: () => { activeReq.delete(h); reject(new Error('aborted')); },
            });
            activeReq.add(h);
        });
    }

    function mirrorUrls(url) {
        try {
            const u = new URL(url);
            const m = u.hostname.match(CDN_ROOT_RE);
            if (!m) return [url];
            const root = m[1];
            const out = MIRROR_HOSTS.map(h => u.protocol + '//' + h + '.' + root + u.pathname + u.search);
            return out.length ? out : [url];
        } catch (e) { return [url]; }
    }

    function headBytes(buf) {
        const ab = buf instanceof ArrayBuffer ? buf : (buf.buffer || new ArrayBuffer(0));
        return new Uint8Array(ab, 0, Math.min(16, ab.byteLength));
    }

    function sniff(u, size) {
        if (u.length >= 5) {
            const s = String.fromCharCode.apply(null, u.slice(0, 15)).toLowerCase();
            if (s.startsWith('<!do') || s.startsWith('<htm') || s.startsWith('<?xm')) {
                return { ok: false, ext: 'html', mime: 'text/html', html: true };
            }
        }
        if (u.length >= 12
            && u[0] === 0x52 && u[1] === 0x49 && u[2] === 0x46 && u[3] === 0x46
            && u[8] === 0x57 && u[9] === 0x45 && u[10] === 0x42 && u[11] === 0x50) {
            return { ok: true, ext: 'webp', mime: 'image/webp' };
        }
        if (u.length >= 3 && u[0] === 0xFF && u[1] === 0xD8 && u[2] === 0xFF) {
            const wm = size >= 200000;
            return { ok: !wm, ext: 'jpg', mime: 'image/jpeg', watermark: wm };
        }
        if (u.length >= 8 && u[0] === 0x89 && u[1] === 0x50 && u[2] === 0x4E && u[3] === 0x47) {
            return { ok: true, ext: 'png', mime: 'image/png' };
        }
        if (u.length >= 3 && u[0] === 0x47 && u[1] === 0x49 && u[2] === 0x46) {
            return { ok: true, ext: 'gif', mime: 'image/gif' };
        }
        return { ok: false, ext: 'bin', mime: 'application/octet-stream' };
    }

    async function fetchImage(index, url) {
        const cands = mirrorUrls(url);
        let lastErr = '';
        for (let attempt = 0; attempt <= RETRY; attempt++) {
            if (state.stop) throw new Error('aborted');
            const target = cands[(index + attempt) % cands.length];
            try {
                const r = await gmRequest(target, 'arraybuffer', {
                    expectHost: IMAGE_HOST_RE,
                    expectType: 'image',
                });
                let buf = r.response;
                if (buf instanceof Blob) buf = await buf.arrayBuffer();
                const info = sniff(headBytes(buf), buf.byteLength);
                if (info.watermark) { lastErr = '防盗链占位图'; throw new Error(lastErr); }
                if (!info.ok) { lastErr = '非图片响应（' + buf.byteLength + 'B）'; throw new Error(lastErr); }
                return { buf, ext: info.ext, mime: info.mime };
            } catch (e) {
                lastErr = e.message || String(e);
                if (attempt < RETRY) await sleep(250 * Math.pow(2, attempt) + Math.random() * 250);
            }
        }
        throw new Error(lastErr || 'unknown');
    }

    async function fetchAlbumDetail(id) {
        const r = await gmRequest(apiBase() + '/c/' + id + '.json', 'text', {
            expectType: 'json',
            accept: 'application/json',
        });
        const txt = typeof r.response === 'string' ? r.response : '';
        if (!txt) throw new Error('空响应');
        let d;
        try { d = JSON.parse(txt); } catch (e) { throw new Error('JSON 解析失败'); }
        if (!d || typeof d !== 'object') throw new Error('数据结构异常');
        return d;
    }

    // ============ 作品页数据 ============
    function scanDom() {
        const nodes = Array.prototype.slice.call(
            document.querySelectorAll('#content img, img.image-item')
        );
        nodes.forEach((img) => {
            if (img.loading === 'lazy') img.loading = 'eager';
            const alt = img.getAttribute('data-src')
                || img.getAttribute('data-original')
                || img.getAttribute('data-lazy-src');
            if (alt && safeImageUrl(alt) && img.src !== alt) img.src = alt;
        });
        return nodes
            .map(img => img.currentSrc || img.getAttribute('data-src') || img.src)
            .map(safeImageUrl)
            .filter(Boolean);
    }

    async function collectImages(logFn) {
        const id = chapterId();
        state.archiveUrl = '';
        if (id) {
            try {
                const d = await fetchAlbumDetail(id);
                const list = Array.from(new Set((d.images || []).map(safeImageUrl).filter(Boolean)));
                if (d.title) state.title = cleanTitle(d.title);
                const uuid = d.downloads && d.downloads.archive;
                if (uuid) {
                    state.archiveUrl = 'https://t.me/fjxgjjbot?start=' + encodeURIComponent(uuid);
                    renderArchiveBtn();
                }
                if (list.length) return { urls: list, from: 'API' };
            } catch (e) {
                logFn('API 不可用，切换 DOM 抓取：' + e.message, 'warn');
            }
        }
        const dom = Array.from(new Set(scanDom()));
        if (!state.title) state.title = cleanTitle(document.title);
        return { urls: dom, from: dom.length ? 'DOM' : 'none' };
    }

    // ============ 列表页：相册判定 & 纯内联勾选框（支持 Shift 连选） ============
    function hasDownloadParam(u) {
        try {
            for (const [k, v] of u.searchParams) {
                if (DL_KEY_RE.test(k)) return true;
                if (v && DOC_EXT_RE.test(v)) return true;
            }
        } catch (e) { /* ignore */ }
        return false;
    }

    function albumIdFromAnchor(a) {
        if (!a || a.tagName !== 'A') return '';
        if (a.classList.contains('dl')) return '';
        if (a.hasAttribute('download')) return '';
        if (a.closest(NON_CARD_ZONE)) return '';

        const isCardLink = a.classList.contains('card-link');
        const hasCover = !!a.querySelector('.card-cover, .card-title, img, picture, video, canvas');
        if (!isCardLink && !hasCover) return '';

        if (!hasCover) {
            const t = (a.textContent || '').replace(/\s+/g, '');
            if (!t || DL_TEXT_RE.test(t)) return '';
        }

        const href = (a.getAttribute('href') || '').trim();
        if (!href) return '';
        const low = href.toLowerCase();
        if (low[0] === '#' || low.startsWith('javascript:') || low.startsWith('mailto:') || low.startsWith('tel:')) return '';

        let u;
        try { u = new URL(href, location.href); } catch (e) { return ''; }
        if (u.protocol !== 'http:' && u.protocol !== 'https:') return '';
        if (u.origin !== location.origin) return '';

        if (DOC_EXT_RE.test(u.pathname)) return '';
        if (DL_SEG_RE.test(u.pathname)) return '';
        if (hasDownloadParam(u)) return '';

        const m = u.pathname.match(ALBUM_PATH_RE);
        if (m) return m[1];

        if (u.pathname === '/' || u.pathname === '') {
            const id = u.searchParams.get('id') || '';
            if (ALBUM_ID_QS_RE.test(id)) return id;
        }
        return '';
    }

    function anchorTitle(a) {
        const tEl = a.querySelector('.card-title, .title, .name, h2, h3, h4, [class*="title"]');
        if (tEl && tEl.textContent.trim()) return tEl.textContent.trim();
        const im = a.querySelector('img');
        if (im) {
            const t = (im.getAttribute('alt') || im.getAttribute('title') || '').trim();
            if (t) return t;
        }
        if (a.title) return a.title.trim();
        const txt = (a.textContent || '').trim();
        if (txt.length > 1 && txt.length < 200) return txt.split('\n')[0].trim();
        return '';
    }

    const PICK_HIT_CSS = 'position:absolute;top:0;left:0;width:38px;height:38px;padding:8px;'
        + 'box-sizing:border-box;display:flex;align-items:center;justify-content:center;'
        + 'cursor:pointer;z-index:9999;background:transparent;touch-action:manipulation;';
    const PICK_VIS_CSS = 'width:22px;height:22px;box-sizing:border-box;border-radius:6px;'
        + 'border:2px solid #fff;display:flex;align-items:center;justify-content:center;'
        + 'font:900 13px/1 -apple-system,"Segoe UI",sans-serif;'
        + 'box-shadow:0 2px 6px rgba(0,0,0,.38);transition:background .12s,transform .12s;pointer-events:none;';

    function setPick(hit, on) {
        hit.dataset.ldOn = on ? '1' : '0';
        const v = hit.firstElementChild;
        if (!v) return;
        v.style.background = on ? '#2563eb' : 'rgba(15,23,42,.58)';
        v.style.color = on ? '#ffffff' : 'transparent';
        v.style.borderColor = '#ffffff';
    }

    function injectPicker(a) {
        if (a.hasAttribute('data-ld-scan')) return;
        a.setAttribute('data-ld-scan', '1');

        const id = albumIdFromAnchor(a);
        if (!id) return;

        a.setAttribute('data-ld-album', id);
        if (a.querySelector(':scope > .ld-pick')) return;

        if (getComputedStyle(a).position === 'static') {
            a.style.position = 'relative';
            a.setAttribute('data-ld-pos', '1');
        }

        const hit = mk('div', PICK_HIT_CSS);
        hit.className = 'ld-pick';
        hit.dataset.id = id;
        hit.title = '点击勾选 / Shift+点击连续框选';

        const vis = mk('div', PICK_VIS_CSS, '✓');
        hit.appendChild(vis);
        setPick(hit, !deselected.has(id));

        const stop = (ev) => { ev.preventDefault(); ev.stopPropagation(); };
        hit.addEventListener('pointerdown', stop, true);
        hit.addEventListener('mousedown', stop, true);
        hit.addEventListener('mouseenter', () => { vis.style.transform = 'scale(1.08)'; });
        hit.addEventListener('mouseleave', () => { vis.style.transform = 'scale(1)'; });
        hit.addEventListener('click', (ev) => {
            ev.preventDefault();
            ev.stopPropagation();
            const next = hit.dataset.ldOn !== '1';

            if (ev.shiftKey && lastPickedId && lastPickedId !== id) {
                const allAnchors = Array.from(document.querySelectorAll('a[data-ld-album]'));
                const i1 = allAnchors.findIndex(x => x.getAttribute('data-ld-album') === lastPickedId);
                const i2 = allAnchors.findIndex(x => x.getAttribute('data-ld-album') === id);
                if (i1 !== -1 && i2 !== -1) {
                    const [start, end] = i1 < i2 ? [i1, i2] : [i2, i1];
                    for (let i = start; i <= end; i++) {
                        const targetA = allAnchors[i];
                        const tid = targetA.getAttribute('data-ld-album');
                        const tbox = targetA.querySelector(':scope > .ld-pick');
                        if (tbox) {
                            setPick(tbox, next);
                            if (next) deselected.delete(tid); else deselected.add(tid);
                        }
                    }
                    lastPickedId = id;
                    refreshPickCount();
                    return;
                }
            }

            setPick(hit, next);
            if (next) deselected.delete(id); else deselected.add(id);
            lastPickedId = id;
            refreshPickCount();
        }, true);

        a.appendChild(hit);
    }

    function pickerStats() {
        let total = 0, on = 0;
        document.querySelectorAll('a[data-ld-album]').forEach(a => {
            total++;
            const box = a.querySelector(':scope > .ld-pick');
            if (!box || box.dataset.ldOn === '1') on++;
        });
        return { total, on };
    }

    function refreshPickCount() {
        if (!active || state.running || !isListPage()) return;
        const { total, on } = pickerStats();
        if (btnAlbums) {
            btnAlbums.textContent = '下载已选作品 (' + on + ')';
            btnAlbums.disabled = on === 0;
            btnAlbums.style.opacity = on === 0 ? '.45' : '1';
        }
        if (elStatMain && state.mode !== 'albums') {
            elStatMain.textContent = '本页 ' + total + ' 个作品 · 已选 ' + on + ' 个';
        }
    }

    function setAllPickers(on) {
        document.querySelectorAll('a[data-ld-album]').forEach(a => {
            const id = a.getAttribute('data-ld-album');
            const box = a.querySelector(':scope > .ld-pick');
            if (!box) return;
            setPick(box, on);
            if (on) deselected.delete(id); else deselected.add(id);
        });
        refreshPickCount();
    }

    function invertPickers() {
        document.querySelectorAll('a[data-ld-album]').forEach(a => {
            const id = a.getAttribute('data-ld-album');
            const box = a.querySelector(':scope > .ld-pick');
            if (!box) return;
            const next = box.dataset.ldOn !== '1';
            setPick(box, next);
            if (next) deselected.delete(id); else deselected.add(id);
        });
        refreshPickCount();
    }

    let pickerObserver = null;
    let broadScanned = false;

    function scanPickers() {
        if (!active || !isListPage()) return;
        document.querySelectorAll(CARD_LINK_SEL).forEach(injectPicker);
        if (!broadScanned && !document.querySelector('a[data-ld-album]')) {
            broadScanned = true;
            document.querySelectorAll('a[href]').forEach(injectPicker);
        }
        refreshPickCount();
    }

    function installPickers() {
        if (pickerObserver) return;
        const scan = throttle(scanPickers, 180);
        scanPickers();
        pickerObserver = new MutationObserver(scan);
        pickerObserver.observe(document.body, { childList: true, subtree: true });
    }

    function removePickers() {
        if (pickerObserver) {
            pickerObserver.disconnect();
            pickerObserver = null;
        }
        document.querySelectorAll('.ld-pick').forEach(b => b.remove());
        document.querySelectorAll('a[data-ld-scan]').forEach(a => {
            a.removeAttribute('data-ld-scan');
            a.removeAttribute('data-ld-album');
            if (a.hasAttribute('data-ld-pos')) {
                a.style.position = '';
                a.removeAttribute('data-ld-pos');
            }
        });
        broadScanned = false;
        lastPickedId = null;
    }

    function collectPageAlbums(checkedOnly) {
        const map = new Map();
        document.querySelectorAll('a[data-ld-album]').forEach(a => {
            const id = a.getAttribute('data-ld-album');
            if (!id) return;
            const box = a.querySelector(':scope > .ld-pick');
            if (checkedOnly && box && box.dataset.ldOn !== '1') return;
            if (map.has(id)) return;
            map.set(id, { id, title: anchorTitle(a) });
        });
        return Array.from(map.values()).slice(0, MAX_ALBUMS_PER_PAGE);
    }

    // ============ 落盘（带目录锁防并发碰撞） ============
    const dirLocks = new Map();
    async function withDirLock(key, fn) {
        const prev = dirLocks.get(key) || Promise.resolve();
        let release;
        const next = new Promise(r => { release = r; });
        dirLocks.set(key, prev.then(() => next));
        await prev;
        try { return await fn(); }
        finally { release(); }
    }

    async function ensureSubdir(root) {
        const base = sanitizeName(state.title, 100)
            || sanitizeName('r18cg_' + (chapterId() || 'untitled'), 100);
        const sub = await root.getDirectoryHandle(base, { create: true });
        state.subName = base;
        return sub;
    }

    async function ensureSubdirUnique(root, title, id) {
        const rawBase = sanitizeName(title, 100) || ('r18cg_' + id);
        return withDirLock(rawBase.toLowerCase(), async () => {
            let base = rawBase;
            let h = await root.getDirectoryHandle(base, { create: true });

            let sameAlbum = false;
            try {
                const fh = await h.getFileHandle('.album.json');
                const f = await fh.getFile();
                const meta = JSON.parse(await f.text());
                if (String(meta.id) === String(id)) sameAlbum = true;
            } catch (e) { /* 无 meta */ }

            if (!sameAlbum) {
                try {
                    const fh = await h.getFileHandle('.album.json');
                    await fh.getFile();
                    base = base + '_' + id;
                    h = await root.getDirectoryHandle(base, { create: true });
                } catch (e) { /* 空目录 */ }
                try {
                    const fh = await h.getFileHandle('.album.json', { create: true });
                    const w = await fh.createWritable();
                    await w.write(JSON.stringify({ id, title, ts: Date.now() }));
                    await w.close();
                } catch (e) { /* ignore */ }
            }
            return { handle: h, name: base };
        });
    }

    async function listExisting(sub) {
        const set = new Set();
        try {
            for await (const name of sub.keys()) {
                const m = /^(.*)\.(webp|jpg|jpeg|png|gif)$/i.exec(name);
                if (m) set.add(m[1]);
            }
        } catch (e) { /* empty */ }
        return set;
    }

    async function writeToDir(sub, base, ext, buf, mime) {
        const fh = await sub.getFileHandle(base + '.' + ext, { create: true });
        const w = await fh.createWritable();
        await w.write(new Blob([buf], { type: mime }));
        await w.close();
    }

    function saveAsFile(name, buf, mime) {
        const blob = new Blob([buf], { type: mime });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = name;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(a.href), 20000);
    }

    // ============ 纯内联 UI 构建与主题管理 ============
    let elRoot, elLauncher, elBadge, elPanel, elHead, elTitle, elVer, elCard;
    let elStatMain, elStatPct, elStatSub, elTrack, elFill, elTrack2, elFill2;
    let elFolder, elAntiPill, elAntiDot, elAntiTxt, elTip;
    let btnDir, btnEach, btnAlbums, btnArchive, btnStop, btnRetry, btnChange;
    let btnTheme, btnCollapse, btnClose;
    let inpConc, inpAlbumConc, cfgConc, cfgAlbumConc, cfgLbl1, cfgLbl2, selRow, selBtns = [];

    let active = false;
    let panelVisible = false;
    let dirRestored = false;
    let lastTipKind = 'info';

    function bindHover(node, getNormalBg, getHoverBg) {
        node.addEventListener('mouseenter', () => {
            if (!node.disabled) node.style.background = getHoverBg();
        });
        node.addEventListener('mouseleave', () => {
            if (!node.disabled) node.style.background = getNormalBg();
        });
    }

    function log(msg, kind) {
        if (!elTip) return;
        lastTipKind = kind || 'info';
        elTip.textContent = msg;
        const c = T().tip[lastTipKind] || T().tip.info;
        elTip.style.background = c.bg;
        elTip.style.borderLeftColor = c.bd;
        elTip.style.color = c.fg;
    }

    function renderArchiveBtn() {
        if (!btnArchive) return;
        btnArchive.style.display = state.archiveUrl ? 'block' : 'none';
    }

    function renderAnti() {
        if (!elAntiDot || !elAntiTxt) return;
        const t = T();
        const dotColor = anti.level === 'ok' ? t.ok : (anti.level === 'warn' ? t.warn : t.danger);
        elAntiDot.style.background = dotColor;
        const txt = '反爬：' + anti.label() + (anti.req ? ' (' + anti.fail + '/' + anti.req + ')' : '');
        if (elAntiTxt.textContent !== txt) elAntiTxt.textContent = txt;
    }

    function renderFolder() {
        if (!elFolder) return;
        if (state.dir) {
            elFolder.textContent = '目录：' + state.dir.name + (state.subName ? ' / ' + state.subName : '');
            elFolder.style.display = 'block';
        } else if (state.pendingDir) {
            elFolder.textContent = '已记住目录：' + state.pendingDir.name + '（开始时授权）';
            elFolder.style.display = 'block';
        } else {
            elFolder.style.display = 'none';
        }
    }

    function updateLauncherBadge(pctText) {
        if (!elBadge) return;
        if (state.running && !panelVisible && pctText) {
            elBadge.textContent = pctText;
            elBadge.style.display = 'flex';
        } else {
            elBadge.style.display = 'none';
        }
    }

    function renderStatsNow() {
        if (!elStatMain) return;

        if (state.mode === 'albums') {
            const sec = state.t0 ? Math.max(0.001, (performance.now() - state.t0) / 1000) : 0;
            const speed = state.t0 ? state.bytes / sec : 0;
            const albumPct = state.albumTotal ? Math.round(state.albumDone / state.albumTotal * 100) : 0;
            const imgPct = state.imgTotalTotal ? Math.round(state.imgDone / state.imgTotalTotal * 100) : 0;

            elStatMain.textContent = state.currentAlbum
                ? '作品 ' + state.albumDone + '/' + state.albumTotal + ' · ' + state.currentAlbum
                : '作品 ' + state.albumDone + '/' + state.albumTotal;
            elStatPct.textContent = albumPct + '%';
            elStatSub.textContent =
                '图片 ' + state.imgDone + '/' + state.imgTotalTotal + ' (' + imgPct + '%) · '
                + bytes(state.bytes) + ' · ' + bytes(speed) + '/s'
                + (state.skipped ? '\n跳过 ' + state.skipped : '')
                + (state.failed.length ? ' · 图败 ' + state.failed.length : '')
                + (state.albumFailed.length ? ' · 作品败 ' + state.albumFailed.length : '');

            elFill.style.width = albumPct + '%';
            elFill2.style.width = imgPct + '%';
            elTrack2.style.display = 'block';
            updateLauncherBadge(albumPct + '%');
        } else {
            elTrack2.style.display = 'none';
            if (!state.total) {
                elStatMain.textContent = state.running ? '正在准备任务…' : '等待开始';
                elStatPct.textContent = '';
                elStatSub.textContent = '';
                elFill.style.width = '0%';
                updateLauncherBadge('');
                renderAnti();
                return;
            }
            const sec = state.t0 ? Math.max(0.001, (performance.now() - state.t0) / 1000) : 0;
            const speed = state.t0 ? state.bytes / sec : 0;
            const pct = Math.round(state.done / state.total * 100);
            const left = state.total - state.done;
            const eta = speed > 0 && left > 0 && state.done > 0 ? Math.round(left / (state.done / sec)) : 0;

            elStatMain.textContent = '已完成 ' + state.done + ' / ' + state.total + ' 张';
            elStatPct.textContent = pct + '%';
            elStatSub.textContent =
                bytes(state.bytes) + ' · ' + bytes(speed) + '/s'
                + (eta ? ' · 约剩 ' + eta + 's' : '')
                + (state.skipped ? '\n跳过 ' + state.skipped : '')
                + (state.failed.length ? ' · 失败 ' + state.failed.length : '');

            elFill.style.width = pct + '%';
            updateLauncherBadge(pct + '%');
        }
        renderAnti();
    }

    const renderStats = throttle(renderStatsNow, 100);

    function show(node, on, disp) {
        if (!node) return;
        node.style.display = on ? (disp || 'block') : 'none';
    }

    function applyPageMode() {
        const albumPage = isAlbumPage();
        const listPage = !albumPage && isListPage();
        show(btnDir, albumPage, 'block');
        show(btnEach, albumPage, 'block');
        show(btnAlbums, listPage, 'block');
        show(selRow, listPage, 'flex');
        show(cfgAlbumConc, listPage, 'flex');
        show(cfgConc, true, 'flex');
        renderArchiveBtn();
    }

    function applyTheme(themeName) {
        state.theme = themeName === 'dark' ? 'dark' : 'light';
        savePrefs({ theme: state.theme });
        const t = T();

        elLauncher.style.background = t.primary;
        elLauncher.style.boxShadow = t.shadow;

        elPanel.style.background = t.bg;
        elPanel.style.color = t.fg;
        elPanel.style.borderColor = t.bd;
        elPanel.style.boxShadow = t.shadow;

        elHead.style.background = t.bgSub;
        elHead.style.borderBottomColor = t.bdSoft;
        elTitle.style.color = t.fg;
        elVer.style.color = t.fgMuted;
        elVer.style.background = t.bg;
        elVer.style.borderColor = t.bdSoft;

        [btnTheme, btnCollapse, btnClose].forEach(b => {
            b.style.background = t.bg;
            b.style.color = t.fgSub;
            b.style.borderColor = t.bdSoft;
        });
        btnTheme.textContent = state.theme === 'dark' ? '☀' : '☾';
        btnTheme.title = state.theme === 'dark' ? '切换浅色主题' : '切换暗色主题';

        elCard.style.background = t.bgSub;
        elCard.style.borderColor = t.bdSoft;
        elStatMain.style.color = t.fg;
        elStatPct.style.color = t.primary;
        elStatSub.style.color = t.fgSub;
        elTrack.style.background = t.track;
        elFill.style.background = t.primary;
        elTrack2.style.background = t.track;

        elAntiPill.style.background = t.bgSub;
        elAntiPill.style.borderColor = t.bdSoft;
        elAntiPill.style.color = t.fgSub;

        elFolder.style.background = t.bgSub;
        elFolder.style.borderColor = t.bd;
        elFolder.style.color = t.fgSub;

        [btnDir, btnAlbums].forEach(b => {
            b.style.background = t.primary;
            b.style.borderColor = t.primary;
            b.style.color = t.primaryFg;
        });
        [btnEach, btnArchive, btnChange, btnRetry].forEach(b => {
            b.style.background = t.bg;
            b.style.borderColor = t.bd;
            b.style.color = t.fg;
        });
        btnStop.style.background = t.dangerBg;
        btnStop.style.borderColor = t.dangerBd;
        btnStop.style.color = t.danger;

        selBtns.forEach(b => {
            b.style.background = t.bg;
            b.style.borderColor = t.bd;
            b.style.color = t.fgSub;
        });

        [cfgConc, cfgAlbumConc].forEach(c => {
            c.style.background = t.bgSub;
            c.style.borderColor = t.bdSoft;
        });
        [cfgLbl1, cfgLbl2].forEach(l => { l.style.color = t.fgSub; });
        [inpConc, inpAlbumConc].forEach(i => {
            i.style.background = t.bg;
            i.style.borderColor = t.bd;
            i.style.color = t.fg;
        });

        const tc = t.tip[lastTipKind] || t.tip.info;
        elTip.style.background = tc.bg;
        elTip.style.borderColor = t.bdSoft;
        elTip.style.borderLeftColor = tc.bd;
        elTip.style.color = tc.fg;

        renderAnti();
    }

    // ---- 展开 / 收起 / 关闭 ----
    function openPanel() {
        panelVisible = true;
        elLauncher.style.display = 'none';
        elPanel.style.display = 'block';
        updateLauncherBadge('');

        if (!active) {
            active = true;
            applyPageMode();
            if (isListPage()) installPickers();
            refreshPickCount();
            renderFolder();
            renderStatsNow();
            if (!dirRestored) { dirRestored = true; restoreDir(); }
            if (isAlbumPage()) {
                const n = document.querySelectorAll('#content img, img.image-item').length;
                log(n ? '检测到 ' + n + ' 张图，点击上方按钮即可开始下载。' : '暂未检测到图片，可直接点击按钮通过 API 获取。', 'info');
            } else if (isListPage()) {
                log('已开启卡片勾选，支持按住 Shift 连续框选。', 'info');
            } else {
                log('当前页面无可下载内容。', 'warn');
            }
        }
    }

    function collapsePanel() {
        panelVisible = false;
        elPanel.style.display = 'none';
        elLauncher.style.display = 'flex';
        if (!state.running) {
            active = false;
            removePickers();
        } else {
            renderStatsNow();
        }
    }

    function destroyUI() {
        if (state.running) {
            log('正在下载中，请先点击「停止任务」再关闭。', 'warn');
            return;
        }
        active = false;
        panelVisible = false;
        removePickers();
        elRoot.remove();
    }

    function buildUI() {
        const btnBase = 'display:block;width:100%;box-sizing:border-box;padding:8px 10px;border-radius:9px;'
            + 'border:1px solid #cbd5e1;font:600 12.5px/1.3 ' + FONT + ';cursor:pointer;text-align:center;'
            + 'transition:background .12s,opacity .12s;';
        const iconCss = 'width:24px;height:24px;box-sizing:border-box;border-radius:7px;border:1px solid #e2e8f0;'
            + 'display:flex;align-items:center;justify-content:center;font:600 12px/1 ' + FONT + ';cursor:pointer;flex:none;';

        elRoot = mk('div',
            'position:fixed;right:18px;bottom:18px;z-index:2147483647;display:flex;'
            + 'flex-direction:column;align-items:flex-end;gap:10px;font-family:' + FONT + ';box-sizing:border-box;'
        );
        elRoot.id = UI_ID;

        // 悬浮球
        elLauncher = mk('div',
            'width:44px;height:44px;box-sizing:border-box;border-radius:14px;color:#fff;'
            + 'border:2px solid rgba(255,255,255,.92);display:flex;align-items:center;justify-content:center;'
            + 'cursor:pointer;position:relative;user-select:none;font:800 18px/1 ' + FONT + ';transition:transform .14s,background .14s;',
            '↓'
        );
        elLauncher.title = 'LumenDL 光棱图集下载器 · 点击展开';
        elLauncher.addEventListener('mouseenter', () => {
            elLauncher.style.background = T().primaryHover;
            elLauncher.style.transform = 'translateY(-2px)';
        });
        elLauncher.addEventListener('mouseleave', () => {
            elLauncher.style.background = T().primary;
            elLauncher.style.transform = 'translateY(0)';
        });
        elLauncher.addEventListener('click', openPanel);

        elBadge = mk('span',
            'position:absolute;top:-6px;right:-6px;min-width:20px;height:20px;padding:0 5px;box-sizing:border-box;'
            + 'border-radius:999px;background:#0f172a;color:#fff;font:700 10px/1 ' + MONO + ';'
            + 'display:none;align-items:center;justify-content:center;border:1.5px solid #fff;'
        );
        elLauncher.appendChild(elBadge);

        // 主面板
        elPanel = mk('div',
            'width:312px;box-sizing:border-box;border:1px solid #cbd5e1;border-radius:14px;'
            + 'overflow:hidden;user-select:none;display:none;font:13px/1.5 ' + FONT + ';'
        );

        elHead = mk('div',
            'display:flex;align-items:center;gap:7px;padding:10px 12px;border-bottom:1px solid #e2e8f0;box-sizing:border-box;'
        );
        const dot = mk('span', 'width:9px;height:9px;border-radius:50%;background:#2563eb;flex:none;');
        elTitle = mk('span', 'font-size:13px;font-weight:700;letter-spacing:.02em;white-space:nowrap;', 'LumenDL');
        elVer = mk('span',
            'font:600 10px/1.4 ' + MONO + ';padding:1px 5px;border-radius:5px;border:1px solid #e2e8f0;margin-right:auto;',
            '4.0'
        );

        btnTheme = mk('button', iconCss, '☾');
        btnTheme.addEventListener('click', () => applyTheme(state.theme === 'dark' ? 'light' : 'dark'));

        btnCollapse = mk('button', iconCss, '—');
        btnCollapse.title = '最小化';
        btnCollapse.addEventListener('click', collapsePanel);

        btnClose = mk('button', iconCss, '✕');
        btnClose.title = '关闭插件';
        btnClose.addEventListener('click', destroyUI);

        [btnTheme, btnCollapse, btnClose].forEach(b => bindHover(b, () => T().bg, () => T().btnHover));
        elHead.append(dot, elTitle, elVer, btnTheme, btnCollapse, btnClose);

        const body = mk('div', 'padding:12px;display:flex;flex-direction:column;gap:8px;box-sizing:border-box;');

        // 状态卡
        elCard = mk('div',
            'border:1px solid #e2e8f0;border-radius:10px;padding:10px 11px;display:flex;flex-direction:column;gap:6px;box-sizing:border-box;'
        );
        const statTop = mk('div', 'display:flex;align-items:baseline;justify-content:space-between;gap:8px;');
        elStatMain = mk('div', 'font-size:12.5px;font-weight:600;word-break:break-all;', '等待开始');
        elStatPct = mk('div', 'font:700 12px/1 ' + MONO + ';flex:none;', '');
        statTop.append(elStatMain, elStatPct);

        elTrack = mk('div', 'height:6px;border-radius:999px;overflow:hidden;');
        elFill = mk('div', 'height:100%;width:0%;border-radius:999px;transition:width .16s linear;');
        elTrack.appendChild(elFill);

        elTrack2 = mk('div', 'height:4px;border-radius:999px;overflow:hidden;display:none;');
        elFill2 = mk('div', 'height:100%;width:0%;background:#0ea5e9;border-radius:999px;transition:width .16s linear;');
        elTrack2.appendChild(elFill2);

        elStatSub = mk('div', 'font:11.5px/1.5 ' + MONO + ';white-space:pre-line;word-break:break-all;', '');
        elCard.append(statTop, elTrack, elTrack2, elStatSub);

        // 反爬状态条
        const metaRow = mk('div', 'display:flex;align-items:center;justify-content:space-between;');
        elAntiPill = mk('span',
            'display:inline-flex;align-items:center;gap:6px;font-size:11.5px;font-weight:600;'
            + 'padding:3px 9px;border-radius:999px;border:1px solid #e2e8f0;'
        );
        elAntiDot = mk('span', 'width:7px;height:7px;border-radius:50%;display:inline-block;');
        elAntiTxt = mk('span', '', '反爬：正常');
        elAntiPill.append(elAntiDot, elAntiTxt);
        metaRow.appendChild(elAntiPill);

        // 目录提示
        elFolder = mk('div',
            'font-size:11.5px;border:1px dashed #cbd5e1;border-radius:8px;padding:5px 8px;word-break:break-all;display:none;'
        );

        // 按钮
        btnDir = mk('button', btnBase, '下载全部图片（存为子文件夹）');
        btnDir.addEventListener('click', (ev) => boot('dir', ev));
        bindHover(btnDir, () => T().primary, () => T().primaryHover);

        btnEach = mk('button', btnBase, '逐张下载（浏览器默认目录）');
        btnEach.addEventListener('click', (ev) => boot('each', ev));
        bindHover(btnEach, () => T().bg, () => T().btnHover);

        btnAlbums = mk('button', btnBase + 'display:none;', '下载已选作品 (0)');
        btnAlbums.addEventListener('click', (ev) => bootAlbums(ev));
        bindHover(btnAlbums, () => T().primary, () => T().primaryHover);

        selRow = mk('div', 'display:none;align-items:center;gap:6px;');
        const miniCss = 'flex:1 1 0;padding:5px 0;border-radius:7px;border:1px solid #cbd5e1;'
            + 'font:600 11.5px/1.3 ' + FONT + ';cursor:pointer;text-align:center;';
        const bAll = mk('button', miniCss, '全选');
        const bNone = mk('button', miniCss, '全不选');
        const bInv = mk('button', miniCss, '反选');
        bAll.addEventListener('click', () => setAllPickers(true));
        bNone.addEventListener('click', () => setAllPickers(false));
        bInv.addEventListener('click', invertPickers);
        selBtns = [bAll, bNone, bInv];
        selBtns.forEach(b => bindHover(b, () => T().bg, () => T().btnHover));
        selRow.append(bAll, bNone, bInv);

        btnArchive = mk('button', btnBase + 'display:none;', '复制 Telegram 原档链接');
        btnArchive.addEventListener('click', async () => {
            if (!state.archiveUrl) return;
            try {
                await navigator.clipboard.writeText(state.archiveUrl);
                log('已复制原档链接到剪贴板。', 'ok');
            } catch (e) {
                window.open(state.archiveUrl, '_blank', 'noopener');
            }
        });
        bindHover(btnArchive, () => T().bg, () => T().btnHover);

        btnChange = mk('button', btnBase + 'display:none;', '更换保存文件夹');
        btnChange.addEventListener('click', () => pickDir().catch(() => {}));
        bindHover(btnChange, () => T().bg, () => T().btnHover);

        btnStop = mk('button', btnBase + 'display:none;', '停止任务');
        btnStop.addEventListener('click', () => {
            state.stop = true;
            log('正在停止并中断进行中的请求…', 'warn');
            activeReq.forEach(h => { try { h.abort(); } catch (e) { } });
            activeReq.clear();
        });

        btnRetry = mk('button', btnBase + 'display:none;', '重试失败项');
        btnRetry.addEventListener('click', (ev) => bootRetry(ev));
        bindHover(btnRetry, () => T().bg, () => T().btnHover);

        // 并发配置
        const cfgRow = mk('div', 'display:flex;gap:8px;');
        const cfgItemCss = 'flex:1;display:flex;align-items:center;justify-content:space-between;gap:6px;'
            + 'padding:5px 8px;border-radius:8px;border:1px solid #e2e8f0;box-sizing:border-box;';
        const inpCss = 'width:46px;padding:2px 4px;border-radius:6px;border:1px solid #cbd5e1;'
            + 'font:600 12px/1.3 ' + MONO + ';text-align:center;outline:none;box-sizing:border-box;';

        cfgConc = mk('div', cfgItemCss);
        cfgLbl1 = mk('span', 'font-size:11.5px;font-weight:500;white-space:nowrap;', '图片并发');
        inpConc = document.createElement('input');
        inpConc.type = 'number';
        inpConc.min = String(MIN_CONC);
        inpConc.max = String(MAX_CONC);
        inpConc.value = String(state.conc);
        inpConc.style.cssText = inpCss;
        inpConc.addEventListener('change', () => {
            const v = clamp(parseInt(inpConc.value, 10) || DEFAULT_CONC, MIN_CONC, MAX_CONC);
            inpConc.value = String(v);
            state.conc = v;
            savePrefs({ conc: v });
        });
        cfgConc.append(cfgLbl1, inpConc);

        cfgAlbumConc = mk('div', cfgItemCss + 'display:none;');
        cfgLbl2 = mk('span', 'font-size:11.5px;font-weight:500;white-space:nowrap;', '作品并发');
        inpAlbumConc = document.createElement('input');
        inpAlbumConc.type = 'number';
        inpAlbumConc.min = String(MIN_ALBUM_CONC);
        inpAlbumConc.max = String(MAX_ALBUM_CONC);
        inpAlbumConc.value = String(state.albumConc);
        inpAlbumConc.style.cssText = inpCss;
        inpAlbumConc.addEventListener('change', () => {
            const v = clamp(parseInt(inpAlbumConc.value, 10) || DEFAULT_ALBUM_CONC, MIN_ALBUM_CONC, MAX_ALBUM_CONC);
            inpAlbumConc.value = String(v);
            state.albumConc = v;
            savePrefs({ albumConc: v });
        });
        cfgAlbumConc.append(cfgLbl2, inpAlbumConc);
        cfgRow.append(cfgConc, cfgAlbumConc);

        // 高对比度提示框
        elTip = mk('div',
            'font-size:12px;line-height:1.5;border:1px solid #e2e8f0;border-left:3px solid #2563eb;'
            + 'border-radius:8px;padding:7px 9px;overflow-wrap:anywhere;user-select:text;',
            '勾选框仅出现在相册卡片上，PDF / 原档按钮已自动排除。'
        );

        body.append(
            elCard, metaRow, elFolder,
            btnDir, btnEach, btnAlbums, selRow,
            btnArchive, btnChange, btnStop, btnRetry,
            cfgRow, elTip
        );

        elPanel.append(elHead, body);
        elRoot.append(elPanel, elLauncher);
        document.body.appendChild(elRoot);

        applyTheme(state.theme);
        applyPageMode();

        document.addEventListener('keydown', (ev) => {
            if (ev.key === 'Escape' && panelVisible) collapsePanel();
        });
    }

    function setBusy(on) {
        state.running = on;
        [btnDir, btnEach, btnAlbums, btnChange, inpConc, inpAlbumConc].concat(selBtns).forEach(b => {
            if (!b) return;
            b.disabled = on;
            b.style.opacity = on ? '.45' : '1';
            b.style.cursor = on ? 'not-allowed' : 'pointer';
        });
        show(btnStop, on, 'block');
        const hasFail = state.failed.length || state.albumFailed.length;
        show(btnRetry, !on && hasFail, 'block');
        show(btnChange, state.dir && !on, 'block');
        renderFolder();
        if (!on) updateLauncherBadge('');
    }

    // ============ 选目录 ============
    async function pickDir() {
        const h = await window.showDirectoryPicker({ mode: 'readwrite', id: 'mono-harvest-shots' });
        state.dir = h;
        state.pendingDir = null;
        await idbSet('dir', h);
        renderFolder();
        log('已设置保存目录：' + h.name, 'ok');
        return h;
    }

    async function acquireDir() {
        const tryHandle = async (h) => {
            if (!h || typeof h.queryPermission !== 'function') return null;
            try {
                let p = await h.queryPermission({ mode: 'readwrite' });
                if (p === 'granted') return h;
                p = await h.requestPermission({ mode: 'readwrite' });
                return p === 'granted' ? h : null;
            } catch (e) { return null; }
        };

        if (state.dir) {
            const ok = await tryHandle(state.dir);
            if (ok) return ok;
            state.dir = null;
        }
        if (state.pendingDir) {
            const ok = await tryHandle(state.pendingDir);
            if (ok) {
                state.dir = ok;
                state.pendingDir = null;
                await idbSet('dir', ok);
                renderFolder();
                return ok;
            }
        }
        return pickDir();
    }

    // ============ 单作品主流程 ============
    async function boot(mode) {
        if (state.running) return;
        const retrySource = mode === 'retry' ? state.failed.slice() : [];

        state.mode = 'single';
        state.stop = false;
        state.done = 0;
        state.failed = [];
        state.bytes = 0;
        state.skipped = 0;
        state.total = 0;
        state.t0 = 0;
        state.albumFailed = [];
        state.albumDone = 0;
        state.albumTotal = 0;
        state.imgDone = 0;
        state.imgTotalTotal = 0;
        state.currentAlbum = '';
        state.conc = clamp(parseInt(inpConc.value, 10) || DEFAULT_CONC, MIN_CONC, MAX_CONC);

        if (mode === 'retry' && !state.dir && !state.pendingDir) mode = 'each';
        let dir = null;
        if (mode === 'dir' || mode === 'retry') {
            if (typeof window.showDirectoryPicker !== 'function') {
                log('当前浏览器不支持选择文件夹，已自动切换为逐张下载。', 'warn');
                mode = 'each';
            } else {
                try { dir = await acquireDir(); }
                catch (e) {
                    if (e && e.name === 'AbortError') log('已取消选择目录。', 'info');
                    else log('选择文件夹失败：' + (e && e.message ? e.message : e), 'err');
                    return;
                }
                if (!dir) { log('未获得文件夹写入权限。', 'warn'); return; }
            }
        }

        setBusy(true);
        renderStatsNow();

        try {
            let jobs;
            if (mode === 'retry') {
                jobs = retrySource.map(f => ({ url: f.url, n: f.i }));
                state.total = jobs.length;
                log('正在重试 ' + jobs.length + ' 张失败图片…', 'info');
            } else {
                const got = await collectImages(log);
                jobs = got.urls.map((u, k) => ({ url: u, n: k + 1 }));
                state.total = jobs.length;
                if (!state.total) {
                    log('未抓取到图片：请确认这是作品页，或等待页面加载完成后重试。', 'warn');
                    setBusy(false);
                    return;
                }
                log('共获取 ' + state.total + ' 张图片（来源：' + got.from + '，并发 ' + state.conc + '）。', 'info');
            }
            if (!jobs.length) { log('没有待处理的图片。', 'warn'); setBusy(false); return; }
            if (!state.title) state.title = cleanTitle(document.title);

            let sub = null;
            if (dir) {
                sub = await ensureSubdir(dir);
                renderFolder();
            }

            const existing = sub ? await listExisting(sub) : new Set();
            const total = jobs.length;
            const padTotal = jobs.reduce((m, j) => Math.max(m, j.n), total);
            state.t0 = performance.now();
            renderStatsNow();

            let cursor = 0;
            const worker = async () => {
                while (!state.stop) {
                    const i = cursor++;
                    if (i >= total) return;
                    const job = jobs[i];
                    const base = padNum(job.n, padTotal);

                    if (sub && existing.has(base)) {
                        state.skipped++;
                        state.done++;
                        renderStats();
                        continue;
                    }

                    try {
                        const { buf, ext, mime } = await fetchImage(job.n, job.url);
                        state.bytes += buf.byteLength;
                        if (sub) await writeToDir(sub, base, ext, buf, mime);
                        else {
                            const prefix = sanitizeName(state.title, 40);
                            saveAsFile((prefix ? prefix + '_' : '') + base + '.' + ext, buf, mime);
                            await sleep(EACH_GAP_MS);
                        }
                    } catch (e) {
                        if (!state.stop) {
                            state.failed.push({ i: job.n, base, url: job.url, error: e.message || String(e) });
                        }
                    }

                    state.done++;
                    renderStats();
                }
            };

            const pool = [];
            for (let k = 0; k < Math.min(state.conc, total); k++) pool.push(worker());
            await Promise.all(pool);

            const sec = ((performance.now() - state.t0) / 1000).toFixed(1);
            if (state.stop) {
                log('已停止：完成 ' + state.done + '/' + total + ' · ' + bytes(state.bytes)
                    + (state.failed.length ? ' · 失败 ' + state.failed.length : ''), 'warn');
            } else if (state.failed.length) {
                log('下载完成（' + sec + 's）：成功 ' + (total - state.failed.length) + ' 张，失败 '
                    + state.failed.length + ' 张，可点击「重试失败项」。', 'warn');
                console.warn('[LumenDL] 失败清单', state.failed);
            } else {
                log('全部完成！共 ' + total + ' 张 · ' + bytes(state.bytes) + ' · 用时 ' + sec + 's', 'ok');
            }
        } catch (e) {
            log('运行出错：' + (e && e.message ? e.message : e), 'err');
            console.error('[LumenDL]', e);
        } finally {
            setBusy(false);
            renderStatsNow();
        }
    }

    // ============ 列表页批量主流程 ============
    async function bootAlbums() {
        if (state.running) return;
        if (typeof window.showDirectoryPicker !== 'function') {
            log('当前浏览器不支持文件夹选择 API，批量下载不可用。', 'err');
            return;
        }

        const albums = collectPageAlbums(true);
        if (!albums.length) {
            log('请先勾选至少 1 个作品。', 'warn');
            return;
        }

        state.mode = 'albums';
        state.stop = false;
        state.failed = [];
        state.albumFailed = [];
        state.bytes = 0;
        state.skipped = 0;
        state.done = 0;
        state.total = 0;
        state.albumDone = 0;
        state.albumTotal = albums.length;
        state.imgDone = 0;
        state.imgTotalTotal = 0;
        state.currentAlbum = '';
        state.title = '';
        state.subName = '';
        state.t0 = 0;
        state.conc = clamp(parseInt(inpConc.value, 10) || DEFAULT_CONC, MIN_CONC, MAX_CONC);
        state.albumConc = clamp(parseInt(inpAlbumConc.value, 10) || DEFAULT_ALBUM_CONC, MIN_ALBUM_CONC, MAX_ALBUM_CONC);
        state.albumTitleMap.clear();

        let dir;
        try { dir = await acquireDir(); }
        catch (e) {
            if (e && e.name === 'AbortError') log('已取消选择目录。', 'info');
            else log('选择文件夹失败：' + (e && e.message ? e.message : e), 'err');
            return;
        }
        if (!dir) { log('未获得文件夹写入权限。', 'warn'); return; }

        setBusy(true);
        state.t0 = performance.now();
        renderStatsNow();
        log('开始批量下载 ' + albums.length + ' 个作品（作品并发 ' + state.albumConc + ' × 图片并发 ' + state.conc + '）。', 'info');

        try {
            let cursor = 0;
            const albumWorker = async () => {
                while (!state.stop) {
                    const i = cursor++;
                    if (i >= albums.length) return;
                    await downloadAlbum(albums[i], dir);
                    state.albumDone++;
                    renderStats();
                }
            };
            const pool = [];
            for (let k = 0; k < Math.min(state.albumConc, albums.length); k++) pool.push(albumWorker());
            await Promise.all(pool);

            const sec = ((performance.now() - state.t0) / 1000).toFixed(1);
            if (state.stop) {
                log('已停止：作品 ' + state.albumDone + '/' + albums.length
                    + ' · 图片 ' + state.imgDone + '/' + state.imgTotalTotal
                    + ' · ' + bytes(state.bytes), 'warn');
            } else if (state.albumFailed.length || state.failed.length) {
                log('完成（' + sec + 's）：作品成功 ' + (albums.length - state.albumFailed.length)
                    + '/' + albums.length + ' · 图片失败 ' + state.failed.length + '，可点击「重试失败项」。', 'warn');
                console.warn('[LumenDL] 作品失败', state.albumFailed);
                console.warn('[LumenDL] 图片失败', state.failed);
            } else {
                log('全部完成！作品 ' + albums.length + ' 个 · 图片 ' + state.imgDone
                    + ' 张 · ' + bytes(state.bytes) + ' · 用时 ' + sec + 's', 'ok');
            }
        } catch (e) {
            log('运行出错：' + (e && e.message ? e.message : e), 'err');
            console.error('[LumenDL]', e);
        } finally {
            setBusy(false);
            renderStatsNow();
        }
    }

    async function downloadAlbum(album, root) {
        let data;
        try {
            data = await fetchAlbumDetail(album.id);
        } catch (e) {
            if (!state.stop) state.albumFailed.push({ album, error: e.message });
            return;
        }

        const title = cleanTitle(data.title || album.title || ('r18cg_' + album.id));
        if (title && !state.albumTitleMap.has(album.id)) state.albumTitleMap.set(album.id, title);
        state.currentAlbum = title;

        const images = Array.from(new Set((data.images || []).map(safeImageUrl).filter(Boolean)));
        if (!images.length) {
            if (!state.stop) state.albumFailed.push({ album, error: '无图片' });
            return;
        }

        let sub;
        try {
            const r = await ensureSubdirUnique(root, title || ('r18cg_' + album.id), album.id);
            sub = r.handle;
            state.subName = r.name;
            renderFolder();
        } catch (e) {
            if (!state.stop) state.albumFailed.push({ album, error: '建目录失败：' + e.message });
            return;
        }

        const existing = await listExisting(sub);
        const total = images.length;
        state.imgTotalTotal += total;
        renderStats();

        let imgCursor = 0;
        const imgWorker = async () => {
            while (!state.stop) {
                const k = imgCursor++;
                if (k >= total) return;
                const base = padNum(k + 1, total);
                if (existing.has(base)) {
                    state.skipped++;
                    state.imgDone++;
                    renderStats();
                    continue;
                }
                try {
                    const { buf, ext, mime } = await fetchImage(k + 1, images[k]);
                    state.bytes += buf.byteLength;
                    await writeToDir(sub, base, ext, buf, mime);
                } catch (e) {
                    if (!state.stop) {
                        state.failed.push({
                            album: album.id, i: k + 1, base, url: images[k],
                            error: e.message || String(e),
                        });
                    }
                }
                state.imgDone++;
                renderStats();
            }
        };

        const pool = [];
        for (let k = 0; k < Math.min(state.conc, total); k++) pool.push(imgWorker());
        await Promise.all(pool);
    }

    // ============ 重试 ============
    async function bootRetry() {
        if (state.running) return;
        if (state.mode !== 'albums') {
            boot('retry');
            return;
        }

        if (!state.albumFailed.length && !state.failed.length) return;
        if (!state.dir && !state.pendingDir) {
            log('重试需要已授权文件夹，请先完成一次下载。', 'warn');
            return;
        }

        const retryMap = new Map();
        state.albumFailed.forEach(x => retryMap.set(x.album.id, x.album));
        state.failed.forEach(f => {
            if (f.album && !retryMap.has(f.album)) {
                retryMap.set(f.album, { id: f.album, title: state.albumTitleMap.get(f.album) || '' });
            }
        });
        const list = Array.from(retryMap.values());
        if (!list.length) return;

        state.stop = false;
        state.albumFailed = [];
        state.failed = [];
        state.albumDone = 0;
        state.albumTotal = list.length;
        state.imgDone = 0;
        state.imgTotalTotal = 0;
        state.bytes = 0;
        state.skipped = 0;
        state.t0 = performance.now();

        let dir;
        try { dir = await acquireDir(); } catch (e) { return; }
        if (!dir) return;

        setBusy(true);
        renderStatsNow();
        log('正在重试 ' + list.length + ' 个含失败项的作品…', 'info');

        try {
            let cursor = 0;
            const worker = async () => {
                while (!state.stop) {
                    const i = cursor++;
                    if (i >= list.length) return;
                    await downloadAlbum(list[i], dir);
                    state.albumDone++;
                    renderStats();
                }
            };
            const pool = [];
            for (let k = 0; k < Math.min(state.albumConc, list.length); k++) pool.push(worker());
            await Promise.all(pool);

            if (state.albumFailed.length || state.failed.length) {
                log('重试结束：仍有作品失败 ' + state.albumFailed.length + ' · 图败 ' + state.failed.length, 'warn');
            } else {
                log('重试全部成功！', 'ok');
            }
        } finally {
            setBusy(false);
            renderStatsNow();
        }
    }

    // ============ 启动与目录恢复 ============
    async function restoreDir() {
        try {
            const h = await idbGet('dir');
            if (!h || typeof h.queryPermission !== 'function') return;
            const p = await h.queryPermission({ mode: 'readwrite' });
            if (p === 'granted') state.dir = h;
            else state.pendingDir = h;
            renderFolder();
            if (state.dir) show(btnChange, true, 'block');
        } catch (e) { /* ignore */ }
    }

    function start() {
        buildUI();
    }

    function waitForContent() {
        let tries = 0;
        const timer = setInterval(() => {
            tries++;
            const albumPage = isAlbumPage();
            const ready = albumPage
                ? !!document.querySelector('#content img, img.image-item')
                : (!!document.querySelector('#grid a[href]') || !!document.getElementById('search-form'));
            if (ready || tries > 40) {
                clearInterval(timer);
                start();
            }
        }, 250);
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', waitForContent);
    } else {
        waitForContent();
    }
})();
