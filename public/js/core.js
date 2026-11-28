/* ============================================================
   本地图库 · 前端 ／ core —— 内核
   状态管理、配置读写、收藏与历史、主题布局、树与面包屑、QR码
   ============================================================ */
'use strict';

const $ = (s, r) => (r || document).querySelector(s);
const $$ = (s, r) => Array.from((r || document).querySelectorAll(s));

function el(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
}

const IMG_RE = /\.(webp|jpe?g|png|gif|avif|bmp|jfif|tiff?)$/i;
const VID_RE = /\.(mp4|webm|mov|mkv|m4v)$/i;
const MEDIA_RE = /\.(webp|jpe?g|png|gif|avif|bmp|jfif|tiff?|mp4|webm|mov|mkv|m4v)$/i;

const DEFAULT_UI = {
  view: 'grid',
  cols: 4,
  gap: 4,
  fit: 'auto',
  theme: 'light',
  rot: 0,
  autoSpeed: 90,
  autoMode: 'scroll',
  autoStep: 6,
  slideSec: 6,
  playMode: 'loop',
  twoH: 100,
  twoCols: 2,
  dualRtl: false,
  dualCover: true,
  recursive: false,
  showIndex: false,
  sort: 'name_asc',
};

const S = {
  rootPath: '',
  configuredRoot: '',
  rootMissing: false,
  cfgLoaded: false,
  cfgError: '',
  ui: Object.assign({}, DEFAULT_UI),
  cfgPath: '',
  places: [],
  lan: [],

  favorites: { folders: [], items: [] },
  history: {},
  books: {},
  docQ: '',

  path: '',
  dirs: [],
  items: [],
  list: [],
  q: '',
  loaded: 0,

  autoOn: false,
  slideshow: false,
  lbIndex: -1,
  lbOpenIndex: -1,
  zoom: 1,
  panX: 0,
  panY: 0,
  lbRot: 0,
  local: false,
  immersive: false,
  pickerCur: '',

  activeTab: 'tree',
  folderFilter: '',

  staging: [],
  stagingCount: 0,
  stagingBytes: 0,
  dsh: { running: false, processCount: 0, totalRamMb: 0, plugins: [], hostInfo: {} },
  net: { linkSpeed: '', gateway: '', lan: [] },
  clientId: (() => {
    try {
      let id = sessionStorage.getItem('lg_client_id');
      if (!id) {
        id = 'c_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 7);
        sessionStorage.setItem('lg_client_id', id);
      }
      return id;
    } catch (e) {
      return 'c_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 7);
    }
  })(),
  clientIsLocal: /^(localhost|127\.0\.0\.1|\[?::1\]?)$/i.test(location.hostname),
  clientIp: '',
  pickerMode: 'root',
  pickerSelected: [],
  transferPeers: [],
  peerNodes: [],
  lanDevices: [],
  selectedSpeedTarget: null,
  dshSessions: [],
  dshWorkspaces: [],
  dshCounts: {},
  dshSession: null,
  dshFollow: true,
  dshMode: 'resume',
  dshStreaming: null,
  _treeRoot: null,
  _treeFilter: null,
};

const view = () => S.ui.view;
const fitMode = () => S.ui.fit;
const isDual = () => S.ui.view === 'dual';

// ------------------------------------------------------------ 基础工具
let toastTimer = 0;
function toast(msg) {
  const t = $('#toast');
  if (!t) return;
  t.textContent = msg;
  t.classList.add('on');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('on'), 2000);
}

function isOpen(sel) {
  const n = typeof sel === 'string' ? $(sel) : sel;
  return !!n && n.classList.contains('open');
}

function setOpen(sel, on) {
  const n = typeof sel === 'string' ? $(sel) : sel;
  if (!n) return;
  n.classList.toggle('open', !!on);
  n.setAttribute('aria-hidden', on ? 'false' : 'true');
}

function escapeHtml(str) {
  return String(str == null ? '' : str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function fmtTimeShort(ts) {
  const n = Number(ts);
  if (!Number.isFinite(n) || n <= 0) return '';
  const d = new Date(n);
  const pad = (v) => (v < 10 ? '0' + v : String(v));
  const now = new Date();
  const sameDay = d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate();
  if (sameDay) return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function detectDeviceName() {
  const ua = navigator.userAgent || '';
  let os = '未知设备';
  if (/Android/i.test(ua)) os = 'Android 手机';
  else if (/iPhone/i.test(ua)) os = 'iPhone';
  else if (/iPad/i.test(ua)) os = 'iPad';
  else if (/Windows/i.test(ua)) os = 'Windows PC';
  else if (/Mac OS X/i.test(ua)) os = 'Mac';
  else if (/Linux/i.test(ua)) os = 'Linux';

  let br = '';
  if (/Edg\//i.test(ua)) br = 'Edge';
  else if (/Chrome\//i.test(ua)) br = 'Chrome';
  else if (/Firefox\//i.test(ua)) br = 'Firefox';
  else if (/Safari\//i.test(ua)) br = 'Safari';
  return br ? `${os} (${br})` : os;
}

function renderMarkdownSafe(mdText) {
  const src = String(mdText || '');
  if (!src) return '';
  const codeBlocks = [];
  const withPlaceholders = src.replace(/```([a-zA-Z0-9_-]*)\r?\n([\s\S]*?)```/g, (_, lang, code) => {
    const idx = codeBlocks.length;
    const cls = lang ? ` class="language-${escapeHtml(lang)}"` : '';
    codeBlocks.push(`<pre><code${cls}>${escapeHtml(code.replace(/\r?\n$/, ''))}</code></pre>`);
    return `\u0000CODEBLOCK_${idx}\u0000`;
  });

  const formatInline = (line) => {
    let s = escapeHtml(line);
    s = s.replace(/`([^`\n]+)`/g, (_, c) => `<code>${c}</code>`);
    s = s.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>');
    s = s.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');
    return s;
  };

  const lines = withPlaceholders.split(/\r?\n/);
  const out = [];
  let inUl = false;
  let inOl = false;
  const closeLists = () => {
    if (inUl) { out.push('</ul>'); inUl = false; }
    if (inOl) { out.push('</ol>'); inOl = false; }
  };

  for (const rawLine of lines) {
    const line = rawLine;
    const trimmed = line.trim();
    const cbMatch = trimmed.match(/^\u0000CODEBLOCK_(\d+)\u0000$/);
    if (cbMatch) {
      closeLists();
      out.push(codeBlocks[Number(cbMatch[1])]);
      continue;
    }
    if (!trimmed) {
      closeLists();
      continue;
    }
    const hMatch = trimmed.match(/^(#{1,4})\s+(.+)$/);
    if (hMatch) {
      closeLists();
      const lvl = hMatch[1].length;
      out.push(`<h${lvl}>${formatInline(hMatch[2])}</h${lvl}>`);
      continue;
    }
    if (trimmed.startsWith('> ')) {
      closeLists();
      out.push(`<blockquote>${formatInline(trimmed.slice(2))}</blockquote>`);
      continue;
    }
    const ulMatch = trimmed.match(/^[-*]\s+(.+)$/);
    if (ulMatch) {
      if (inOl) { out.push('</ol>'); inOl = false; }
      if (!inUl) { out.push('<ul>'); inUl = true; }
      out.push(`<li>${formatInline(ulMatch[1])}</li>`);
      continue;
    }
    const olMatch = trimmed.match(/^\d+\.\s+(.+)$/);
    if (olMatch) {
      if (inUl) { out.push('</ul>'); inUl = false; }
      if (!inOl) { out.push('<ol>'); inOl = true; }
      out.push(`<li>${formatInline(olMatch[1])}</li>`);
      continue;
    }
    closeLists();
    out.push(`<p>${formatInline(line)}</p>`);
  }
  closeLists();
  return out.join('\n').replace(/\u0000CODEBLOCK_(\d+)\u0000/g, (_, idx) => codeBlocks[Number(idx)] || '');
}

async function api(url, opts) {
  const r = await fetch(url, opts);
  let j = null;
  try { j = await r.json(); } catch (e) { }
  if (!r.ok) {
    const err = new Error((j && j.error) || ('HTTP ' + r.status));
    err.status = r.status;
    throw err;
  }
  return j;
}

// ------------------------------------------------------------ 配置读写
async function saveConfig(patch) {
  const r = await api('/api/config', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patch),
  });
  if (typeof r.root === 'string') S.rootPath = r.root;
  if (r.ui) S.ui = Object.assign({}, S.ui, r.ui);
  if (r.favorites) S.favorites = r.favorites;
  if (r.history) S.history = r.history;
  if (r.configPath) S.cfgPath = r.configPath;
  return r;
}

let saveTimer = 0;
let savePending = false;

function collectUi() {
  return {
    view: S.ui.view,
    cols: S.ui.cols,
    gap: S.ui.gap,
    fit: S.ui.fit,
    theme: S.ui.theme,
    rot: S.ui.rot,
    autoSpeed: S.ui.autoSpeed,
    autoMode: S.ui.autoMode,
    autoStep: S.ui.autoStep,
    slideSec: S.ui.slideSec,
    playMode: S.ui.playMode,
    twoH: S.ui.twoH || 100,
    twoCols: S.ui.twoCols || 2,
    dualRtl: !!S.ui.dualRtl,
    dualCover: S.ui.dualCover !== false,
    recursive: !!S.ui.recursive,
    showIndex: !!S.ui.showIndex,
    sort: S.ui.sort || 'name_asc',
  };
}

function setSaveState(kind, msg) {
  const e = $('#saveState');
  if (!e) return;
  e.className = 'save-state' + (kind ? ' ' + kind : '');
  e.textContent = msg || '';
}

async function doSave() {
  savePending = false;
  try {
    const r = await saveConfig({
      ui: collectUi(),
      favorites: S.favorites,
      history: S.history,
    });
    if (r && r.onDiskRoot !== undefined && r.onDiskRoot !== null && r.onDiskRoot !== (r.configuredRoot || '')) {
      setSaveState('err', '写盘校验失败，请检查 config.json');
      return r;
    }
    if (r && typeof r.configuredRoot === 'string') S.configuredRoot = r.configuredRoot;
    setSaveState('ok', '已自动保存 · ' + new Date().toLocaleTimeString());
    return r;
  } catch (e) {
    setSaveState('err', '保存失败：' + e.message);
    toast('设置保存失败：' + e.message);
    throw e;
  }
}

function autoSave() {
  clearTimeout(saveTimer);
  savePending = true;
  setSaveState('', '保存中…');
  saveTimer = setTimeout(() => { doSave().catch(() => { }); }, 250);
}

function flushSave() {
  if (!savePending) return;
  savePending = false;
  clearTimeout(saveTimer);
  try {
    fetch('/api/config', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ui: collectUi(),
        favorites: S.favorites,
        history: S.history,
      }),
      keepalive: true,
    }).catch(() => { });
  } catch (e) { }
}

// ------------------------------------------------------------ 收藏与历史管理
function isFolderFav(p) {
  return S.favorites.folders.includes(p || '');
}

async function toggleFolderFav(p) {
  if (!p) return;                           // 根目录不允许收藏
  const key = p;
  const idx = S.favorites.folders.indexOf(key);
  if (idx >= 0) S.favorites.folders.splice(idx, 1);
  else S.favorites.folders.push(key);
  updateFavButton();
  renderFavList();
  updateTreeFavTags();
  toast(idx >= 0 ? '已从收藏夹移除' : '已添加到收藏夹');
  try {
    await api('/api/userdata', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ favorites: S.favorites }),
    });
  } catch (e) { }
}

function updateTreeFavTags() {
  $$('#tree .node').forEach((n) => {
    const tag = n.querySelector('.node-fav-tag');
    if (tag && n.__dir) tag.classList.toggle('on', isFolderFav(n.__dir.p));
  });
}

function recordHistory(path, page, total) {
  if (!path) return;
  S.history[path] = {
    page: page || 1,
    total: total || 1,
    t: Date.now(),
  };
  renderHistList();
  // 节流保存
  clearTimeout(recordHistory._t);
  recordHistory._t = setTimeout(() => {
    try {
      api('/api/userdata', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ history: { [path]: S.history[path] } }),
      }).catch(() => { });
    } catch (e) { }
  }, 1000);
}

function updateFavButton() {
  const btn = $('#btnFavCurrent');
  if (!btn) return;
  // 相册首页没有"当前相册"，本地拖入也没有路径可记，这两种情况不显示星标
  btn.hidden = !S.path || !!S.local;
  const faved = !!S.path && isFolderFav(S.path);
  btn.classList.toggle('on', faved);
  const icon = btn.querySelector('.fav-icon');
  if (icon) icon.classList.toggle('active', faved);
  btn.title = faved ? '已收藏此相册（点击取消）' : '收藏此相册';
}

// ------------------------------------------------------------ 媒体与排版
const srcOf = (it) => it.url || ('/img?p=' + encodeURIComponent(it.p));

function aspectOf(it) {
  const w = it.w || 0, h = it.h || 0;
  return w > 0 && h > 0 ? w / h : 3 / 4;
}

function fmtSize(n) {
  if (!n) return '';
  const u = ['B', 'KB', 'MB', 'GB', 'TB'];
  let i = 0;
  while (n >= 1024 && i < u.length - 1) { n /= 1024; i++; }
  return (i ? n.toFixed(1) : Math.round(n)) + ' ' + u[i];
}

function fmtDate(ms) {
  if (!ms) return '';
  const d = new Date(ms);
  const pad = (n) => String(n).padStart(2, '0');
  return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes());
}

// ------------------------------------------------------------ 视觉与主题
function applyTheme() {
  document.documentElement.dataset.theme = S.ui.theme === 'dark' ? 'dark' : 'light';
  const m = $('meta[name=theme-color]');
  if (m) m.setAttribute('content', S.ui.theme === 'dark' ? '#090a0f' : '#ffffff');
  $('#btnTheme').classList.toggle('on', S.ui.theme === 'dark');
}

function applyLayoutVars() {
  document.documentElement.style.setProperty('--gap', S.ui.gap + 'px');
  const twoCols = Math.max(2, Math.min(6, S.ui.twoCols || 2));

  let c = S.ui.cols;
  if (view() === 'two') {
    c = twoCols;
  } else {
    const vw = window.innerWidth;
    const cap = vw < 480 ? 3 : vw < 760 ? 4 : 8;
    c = Math.min(c, cap);
  }
  c = Math.max(1, Math.min(8, c));
  document.documentElement.style.setProperty('--cols', String(c));
  S._cols = c;

  unlockScroll();
  document.body.classList.toggle('view-two', view() === 'two');
  document.body.classList.toggle('view-single', view() === 'single');
  document.body.classList.toggle('view-dual', view() === 'dual');
  document.body.classList.toggle('show-idx', !!S.ui.showIndex);

  $('#btnGrid').classList.toggle('on', view() === 'grid');
  $('#btnTwo').classList.toggle('on', view() === 'two');
  $('#btnSingle').classList.toggle('on', view() === 'single');
  const bd = $('#btnDual');
  if (bd) bd.classList.toggle('on', view() === 'dual');

  const colRange = $('#setCols');
  if (colRange) colRange.disabled = (view() === 'two' || view() === 'single' || view() === 'dual');

  const btnRot = $('#btnRot');
  if (btnRot) btnRot.classList.toggle('on', S.ui.rot !== 0);
  const mRot = $('#mRot');
  if (mRot) mRot.classList.toggle('on', S.ui.rot !== 0);

  const sig = view() + ':' + (view() === 'two' ? twoCols : c);
  if (S._rendered && S._layoutSig !== undefined && S._layoutSig !== sig) {
    if (typeof render === 'function') render();
  }
  S._layoutSig = sig;
}

function applyAll() {
  applyTheme();
  applyLayoutVars();
  if (typeof applyBoxes === 'function') applyBoxes();
  if (typeof syncSettingsUI === 'function') syncSettingsUI();
  updateFavButton();
}

// ------------------------------------------------------------ 面包屑导航
function renderBreadcrumbs() {
  const sc = $('#bcScroll');
  if (!sc) return;
  sc.innerHTML = '';

  // 根节点：手机上只显示"全部"，桌面端仍是"全部相册"
  const home = el('div', 'bc-item', '');
  home.appendChild(el('span', 'bc-t-full', '全部相册'));
  home.appendChild(el('span', 'bc-t-short', '全部'));
  home.title = S.rootPath || '相册首页';
  home.addEventListener('click', () => {
    if (typeof openDir === 'function') openDir('');
  });
  sc.appendChild(home);

  if (!S.path) {
    home.classList.add('current');
    return;
  }

  // 书库是虚拟路径，面包屑直接显示中文名
  if (S.path === '::books' || S.path === '::pdfs') {
    sc.appendChild(el('span', 'bc-sep bc-sep-last', '/'));
    sc.appendChild(el('div', 'bc-item current', S.path === '::books' ? '📖 小说' : '📄 PDF'));
    return;
  }

  const parts = S.path.split('/').filter(Boolean);
  let acc = '';
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i];
    acc = acc ? acc + '/' + part : part;
    const isLast = (i === parts.length - 1);

    const sep = el('span', 'bc-sep' + (isLast ? ' bc-sep-last' : ''), '/');
    sc.appendChild(sep);

    const it = el('div', 'bc-item' + (isLast ? ' current' : ''), part);
    it.title = acc;
    const target = acc;
    it.addEventListener('click', () => {
      if (typeof openDir === 'function') openDir(target);
    });
    sc.appendChild(it);
  }

  // 滚动到最右端
  setTimeout(() => { sc.scrollLeft = sc.scrollWidth; }, 50);
}

// ------------------------------------------------------------ 目录右键上下文菜单
let activeContextDir = null;
function hideFolderContextMenu() {
  const menu = $('#folderContextMenu');
  if (menu) {
    menu.hidden = true;
    menu.style.display = 'none';
  }
  activeContextDir = null;
}

function showFolderContextMenu(x, y, dir) {
  let menu = $('#folderContextMenu');
  if (!menu) {
    menu = el('div', 'context-menu', '');
    menu.id = 'folderContextMenu';
    document.body.appendChild(menu);
    document.addEventListener('click', hideFolderContextMenu);
    window.addEventListener('scroll', hideFolderContextMenu, { passive: true });
    window.addEventListener('resize', hideFolderContextMenu);
  }

  activeContextDir = dir;
  menu.innerHTML = '';

  const itemStage = el('div', 'ctx-item', '🚀 存入中转区');
  itemStage.addEventListener('click', (e) => {
    e.stopPropagation();
    hideFolderContextMenu();
    addToStaging(dir.p);
  });

  const faved = isFolderFav(dir.p);
  const itemFav = el('div', 'ctx-item', faved ? '★ 取消收藏' : '⭐️ 收藏此相册');
  itemFav.addEventListener('click', (e) => {
    e.stopPropagation();
    hideFolderContextMenu();
    toggleFolderFav(dir.p);
  });

  const itemOpen = el('div', 'ctx-item', '📂 打开相册');
  itemOpen.addEventListener('click', (e) => {
    e.stopPropagation();
    hideFolderContextMenu();
    if (typeof openDir === 'function') openDir(dir.p);
  });

  const itemCopy = el('div', 'ctx-item', '📋 复制相册路径');
  itemCopy.addEventListener('click', (e) => {
    e.stopPropagation();
    hideFolderContextMenu();
    navigator.clipboard.writeText(dir.p).then(() => toast('已复制相册路径')).catch(() => toast(dir.p));
  });

  const divider = el('div', 'ctx-divider');
  const itemDelete = el('div', 'ctx-item danger', '🗑️ 删除相册（本地删除）');
  itemDelete.addEventListener('click', (e) => {
    e.stopPropagation();
    hideFolderContextMenu();
    confirmAndDeleteAlbum(dir.p, dir);
  });

  menu.append(itemStage, itemFav, itemOpen, itemCopy, divider, itemDelete);
  menu.hidden = false;
  menu.style.display = 'flex';

  const mw = menu.offsetWidth || 150;
  const mh = menu.offsetHeight || 110;
  let left = Math.min(x, window.innerWidth - mw - 8);
  let top = Math.min(y, window.innerHeight - mh - 8);
  left = Math.max(8, left);
  top = Math.max(8, top);

  menu.style.left = left + 'px';
  menu.style.top = top + 'px';
}

// ------------------------------------------------------------ 图片/视频右键上下文菜单
let activeContextItem = null;
function hideItemContextMenu() {
  const menu = $('#itemContextMenu');
  if (menu) {
    menu.hidden = true;
    menu.style.display = 'none';
  }
  activeContextItem = null;
}

function showItemContextMenu(x, y, it) {
  let menu = $('#itemContextMenu');
  if (!menu) {
    menu = el('div', 'context-menu', '');
    menu.id = 'itemContextMenu';
    document.body.appendChild(menu);
    document.addEventListener('click', hideItemContextMenu);
    window.addEventListener('scroll', hideItemContextMenu, { passive: true });
    window.addEventListener('resize', hideItemContextMenu);
  }

  activeContextItem = it;
  menu.innerHTML = '';

  const itemStage = el('div', 'ctx-item', '🚀 存入中转区');
  itemStage.addEventListener('click', (e) => {
    e.stopPropagation();
    hideItemContextMenu();
    addToStaging(it.p);
  });

  const itemDl = el('div', 'ctx-item', '⬇️ 下载原文件');
  itemDl.addEventListener('click', (e) => {
    e.stopPropagation();
    hideItemContextMenu();
    window.open('/api/staging/download?p=' + encodeURIComponent(it.p), '_blank');
  });

  const itemCopy = el('div', 'ctx-item', '📋 复制相对路径');
  itemCopy.addEventListener('click', (e) => {
    e.stopPropagation();
    hideItemContextMenu();
    navigator.clipboard.writeText(it.p).then(() => toast('已复制文件路径')).catch(() => toast(it.p));
  });

  menu.append(itemStage, itemDl, itemCopy);
  menu.hidden = false;
  menu.style.display = 'flex';

  const mw = menu.offsetWidth || 150;
  const mh = menu.offsetHeight || 140;
  let left = Math.min(x, window.innerWidth - mw - 8);
  let top = Math.min(y, window.innerHeight - mh - 8);
  left = Math.max(8, left);
  top = Math.max(8, top);
  menu.style.left = left + 'px';
  menu.style.top = top + 'px';
}

// ------------------------------------------------------------ 文件中转区管理
async function loadStaging() {
  try {
    const res = await api('/api/staging');
    S.staging = res.items || [];
    S.stagingCount = res.count || 0;
    S.stagingBytes = res.totalBytes || 0;
    updateStagingBadge();
    renderStagingList();
  } catch (e) {
    console.error('loadStaging error', e);
  }
}

async function addToStaging(paths) {
  const pList = Array.isArray(paths) ? paths : [paths];
  if (!pList.length) return null;
  try {
    const res = await api('/api/staging/add', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ paths: pList }),
    });
    S.staging = res.items || [];
    S.stagingCount = res.count || 0;
    S.stagingBytes = res.totalBytes || 0;
    updateStagingBadge();
    renderStagingList();
    const addedCount = Array.isArray(res.added) ? res.added.length : pList.length;
    const errList = Array.isArray(res.errors) ? res.errors : [];
    if (addedCount === 0 && errList.length > 0) {
      toast('路径登记失败：' + (errList[0].error || errList[0].path));
    } else if (errList.length > 0) {
      toast(`已零拷贝登记 ${addedCount} 项（${errList.length} 项无效）`);
    } else {
      toast(`已登记至中转区 (${addedCount} 项 · 零拷贝引用)`);
    }
    return res;
  } catch (e) {
    toast('存入中转区失败: ' + e.message);
    return null;
  }
}

async function removeFromStaging(paths) {
  const pList = Array.isArray(paths) ? paths : [paths];
  try {
    const res = await api('/api/staging/remove', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ paths: pList }),
    });
    S.staging = res.items || [];
    S.stagingCount = res.count || 0;
    S.stagingBytes = res.totalBytes || 0;
    updateStagingBadge();
    renderStagingList();
    toast('已从中转区移出');
  } catch (e) {
    toast('移除失败: ' + e.message);
  }
}

async function clearStaging() {
  if (!S.staging.length) return;
  try {
    await api('/api/staging/clear', { method: 'POST' });
    S.staging = [];
    S.stagingCount = 0;
    S.stagingBytes = 0;
    updateStagingBadge();
    renderStagingList();
    toast('中转区已清空');
  } catch (e) {
    toast('清空中转区失败: ' + e.message);
  }
}

function updateStagingBadge() {
  const badge = $('#stagingBadge');
  const tabCount = $('#tabStagingCount');
  const countTxt = $('#stagedCountTxt');
  const sizeTxt = $('#stagedSizeTxt');
  const count = S.stagingCount || 0;
  if (badge) {
    badge.textContent = count;
    badge.hidden = count === 0;
  }
  if (tabCount) tabCount.textContent = count;
  if (countTxt) countTxt.textContent = count;
  if (sizeTxt) sizeTxt.textContent = fmtSize(S.stagingBytes || 0);
}

function renderStagingList() {
  const container = $('#stagingList');
  if (!container) return;
  container.innerHTML = '';
  if (!S.staging || S.staging.length === 0) {
    container.innerHTML = `
      <div class="staging-empty-card">
        中转区为空。<br>
        把文件/文件夹直接拖到上方框里，或点「选择文件」「浏览磁盘」；也可以在资源管理器按 <b>Ctrl+Shift+C</b> 复制路径粘贴登记。
      </div>`;
    return;
  }

  for (const item of S.staging) {
    const missing = item.exists === false;
    const row = el('div', 'staging-item' + (missing ? ' missing' : ''));
    const isVid = !!item.v || VID_RE.test(item.p || '');
    const isImg = !item.isDir && !isVid && (!!item.img || IMG_RE.test(item.p || ''));
    const isDir = !!item.isDir;

    let thumbEl;
    if (isDir) {
      thumbEl = el('div', 'staging-thumb', '📁');
    } else if (isVid) {
      thumbEl = el('div', 'staging-thumb', '🎬');
    } else if (isImg && !missing) {
      thumbEl = el('img', 'staging-thumb');
      thumbEl.src = item.external
        ? ('/api/staging/preview?p=' + encodeURIComponent(item.p))
        : ('/img?p=' + encodeURIComponent(item.p));
      thumbEl.alt = item.n || '';
      thumbEl.loading = 'lazy';
    } else {
      thumbEl = el('div', 'staging-thumb', missing ? '⚠️' : '📄');
    }

    const info = el('div', 'staging-info');
    const name = el('div', 'staging-name', item.n || item.displayPath || item.p);
    name.title = item.displayPath || item.p;
    const meta = el('div', 'staging-meta');
    const extTag = el('span', 'staging-ext-tag', item.external ? '磁盘路径·零拷贝' : '图库·零拷贝');
    meta.appendChild(extTag);
    if (missing) {
      meta.classList.add('staging-missing-tag');
      meta.appendChild(document.createTextNode('文件已不存在'));
    } else {
      meta.appendChild(document.createTextNode(isDir ? `文件夹 · ${item.count || 0} 项` : (fmtSize(item.s) || '0 B')));
    }
    const pathLine = el('div', 'staging-path-line mono', item.displayPath || item.p);
    pathLine.title = item.displayPath || item.p;

    info.appendChild(name);
    info.appendChild(meta);
    info.appendChild(pathLine);

    const actions = el('div', 'staging-actions');
    if (!missing && !isDir) {
      const dlBtn = el('button', 'ibtn small', '');
      dlBtn.title = '直连流式下载此文件';
      dlBtn.innerHTML = '<svg viewBox="0 0 24 24" style="width:14px;height:14px"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>';
      dlBtn.onclick = () => {
        window.open('/api/staging/download?p=' + encodeURIComponent(item.p), '_blank');
      };
      actions.appendChild(dlBtn);
    }

    const rmBtn = el('button', 'ibtn small', '✕');
    rmBtn.title = '从中转区移出 (不删本地源文件)';
    rmBtn.onclick = () => {
      removeFromStaging(item.p);
    };
    actions.appendChild(rmBtn);

    row.appendChild(thumbEl);
    row.appendChild(info);
    row.appendChild(actions);
    container.appendChild(row);
  }
}

// ------------------------------------------------------------ DeepSeek Harness 状态与网络探测
async function loadDshStatus() {
  try {
    const res = await api('/api/dsh/status');
    S.dsh = res;
    updateDshUi();
  } catch (e) {}
}

function updateDshUi() {
  const d = S.dsh;
  if (!d) return;
  const dot = $('#dshDot');
  const hDot = $('#dshHeaderDot');
  const hBadge = $('#dshHeaderBadge');
  const statTxt = $('#dshStatusTxt');
  const pCount = $('#dshProcCount');
  const rMb = $('#dshRamMb');
  const linkSpd = $('#dshLinkSpeed');
  const pList = $('#dshPluginsList');
  const hMem = $('#dshHostMem');
  const hCpu = $('#dshHostCpu');
  const hUptime = $('#dshHostUptime');

  const isRunning = !!d.running;
  if (dot) dot.classList.toggle('active', isRunning);
  if (hDot) hDot.classList.toggle('active', isRunning);
  if (hBadge) {
    hBadge.textContent = isRunning ? `运行中 · ${d.processCount || 1} 进程 · ${d.totalRamMb || 0} MB` : 'Desktop 未运行 (历史/ACP可用)';
  }
  if (statTxt) {
    statTxt.textContent = isRunning ? '运行中' : '空闲 / 未运行';
    statTxt.className = 'dsh-stat-val ' + (isRunning ? 'success' : '');
  }
  if (pCount) pCount.textContent = (d.processCount || 0) + ' 进程';
  if (rMb) rMb.textContent = (d.totalRamMb || 0) + ' MB' + (d.cpuPct != null ? ' · ' + d.cpuPct + '%' : '');
  if (linkSpd && S.net && S.net.linkSpeed) linkSpd.textContent = S.net.linkSpeed;

  if (pList && Array.isArray(d.plugins)) {
    pList.innerHTML = '';
    if (d.plugins.length === 0) {
      pList.appendChild(el('div', 'hint', '未在父目录检测到伴侣插件'));
    } else {
      for (const p of d.plugins) {
        const row = el('div', 'dsh-plugin-row');
        const nm = el('span', 'dsh-plugin-name');
        nm.appendChild(document.createTextNode(p.name + ' '));
        if (p.desc) {
          const sm = el('small', null, `(${p.desc})`);
          sm.style.color = 'var(--fg-mute)';
          nm.appendChild(sm);
        }
        const ver = el('span', 'dsh-plugin-ver', p.version || 'installed');
        row.append(nm, ver);
        pList.appendChild(row);
      }
    }
  }

  if (d.hostInfo) {
    if (hMem) hMem.textContent = `${d.hostInfo.freeMemGb} GB 可用 / ${d.hostInfo.totalMemGb} GB 总内存`;
    if (hCpu) hCpu.textContent = `${d.hostInfo.cpuCores} 核 (${d.hostInfo.platform} ${d.hostInfo.arch})`;
    if (hUptime) hUptime.textContent = `${d.hostInfo.uptimeHours} 小时`;
  }
}

function syncClientRoleUi() {
  const isLocal = !!S.clientIsLocal;
  const roleEl = $('#netClientRole');
  if (roleEl) {
    roleEl.textContent = isLocal
      ? '本机 PC 端 (零拷贝路径模式)'
      : `局域网远端设备 (${S.clientIp || location.hostname})`;
  }
  const pcTools = $('#pcStagingTools');
  const mobBox = $('#mobileUploadBox');
  const btnBrowse = $('#btnStagingBrowse');
  const dzMain = $('#dropzoneMainText');
  const dzSub = $('#dropzoneSubText');
  if (pcTools) pcTools.hidden = !isLocal;
  if (mobBox) mobBox.hidden = false;
  if (btnBrowse) btnBrowse.hidden = !isLocal;
  if (dzMain) {
    dzMain.textContent = isLocal
      ? '把文件或文件夹拖到这里'
      : '把文件拖到这里，或点击选择上传到电脑';
  }
  if (dzSub) {
    dzSub.textContent = isLocal
      ? '任何类型都收；能拿到磁盘路径就零拷贝登记，否则直接上传到 _inbox'
      : '文件会通过 Wi-Fi 直接传到电脑中转区';
  }
}

async function loadNetworkProbe() {
  try {
    const res = await api('/api/network/probe');
    S.net = res;
    if (typeof res.clientIsLocal === 'boolean') S.clientIsLocal = res.clientIsLocal;
    if (res.clientIp) S.clientIp = res.clientIp;
    updateNetUi();
    syncClientRoleUi();
  } catch (e) {}
}

function updateNetUi() {
  const n = S.net;
  if (!n) return;
  const badge = $('#transferLinkSpeedBadge');
  if (badge && n.linkSpeed) badge.textContent = n.linkSpeed;
  const dshLink = $('#dshLinkSpeed');
  if (dshLink && n.linkSpeed) dshLink.textContent = n.linkSpeed;

  const aName = $('#netAdapterName');
  if (aName) aName.textContent = (n.mainAdapter && (n.mainAdapter.InterfaceDescription || n.mainAdapter.Name)) || '默认网络接口';
  const lSpd = $('#netLinkSpeed');
  if (lSpd) lSpd.textContent = n.linkSpeed || '-';
  const gw = $('#netGateway');
  if (gw) gw.textContent = n.gateway || '-';
  const lanIp = $('#netLanIp');
  if (lanIp && n.lan && n.lan.length) lanIp.textContent = n.lan[0].ip + ':' + (n.port || 8710);

  const host = window.location.host;
  const termuxCmd = $('#cmdTermuxDeploy');
  if (termuxCmd) termuxCmd.value = `curl -s http://${host}/api/backup/deploy.sh | bash`;
  const psCmd = $('#cmdPsDeploy');
  if (psCmd) psCmd.value = `irm http://${host}/api/backup/deploy.ps1 | iex`;
}

// ------------------------------------------------------------ 目录树与侧边栏 Tab
function nodeEl(dir, depth) {
  const node = el('div', 'node' + (depth ? ' child' : ''));
  node.style.setProperty('--depth', String(depth));

  const tw = el('span', 'tw', (dir.sub || dir.count) ? '\u25b6' : '');
  const nm = el('span', 'nm', dir.n);
  const ct = el('span', 'ct', dir.count ? String(dir.count) : (dir.sub ? '\u00b7' : ''));

  // 替代右侧星号按钮：已收藏时显示优雅的微标；支持右键/长按调出功能菜单
  const favBadge = el('span', 'node-fav-tag' + (isFolderFav(dir.p) ? ' on' : ''), '⭐️');
  favBadge.title = '已收藏';

  node.title = dir.p + '\n（右键或长按可收藏/管理）';
  if (dir.p === S.path) node.classList.add('active');
  node.append(tw, nm, ct, favBadge);

  const kids = el('div', 'kids');
  kids.hidden = true;
  node.__kids = kids;
  node.__dir = dir;
  node.__depth = depth;

  // 右键菜单支持（阻止默认浏览器右键菜单，消除冲突）
  node.addEventListener('contextmenu', (ev) => {
    ev.preventDefault();
    ev.stopPropagation();
    showFolderContextMenu(ev.clientX, ev.clientY, dir);
  });

  // 移动端长按支持
  let nodeTouchTimer = 0;
  let nodeTouchPos = { x: 0, y: 0 };
  node.addEventListener('touchstart', (e) => {
    if (e.touches.length === 1) {
      nodeTouchPos = { x: e.touches[0].clientX, y: e.touches[0].clientY };
      clearTimeout(nodeTouchTimer);
      nodeTouchTimer = setTimeout(() => {
        showFolderContextMenu(nodeTouchPos.x, nodeTouchPos.y, dir);
      }, 420);
    }
  }, { passive: true });
  node.addEventListener('touchmove', (e) => {
    if (nodeTouchTimer && e.touches.length === 1) {
      if (Math.hypot(e.touches[0].clientX - nodeTouchPos.x, e.touches[0].clientY - nodeTouchPos.y) > 10) {
        clearTimeout(nodeTouchTimer);
      }
    }
  }, { passive: true });
  node.addEventListener('touchend', () => clearTimeout(nodeTouchTimer), { passive: true });
  node.addEventListener('touchcancel', () => clearTimeout(nodeTouchTimer), { passive: true });

  // 单击展开或进入相册
  node.addEventListener('click', (ev) => {
    if (ev.target === tw) { toggleNode(node); return; }
    if (typeof openDir === 'function') openDir(dir.p);
    // 移动端点击目录项后自动收起侧边栏
    if (window.innerWidth <= 900) {
      const sb = $('#sidebar');
      const sc = $('#scrim');
      if (sb) sb.classList.remove('open');
      if (sc) sc.classList.remove('on');
    }
  });
  return node;
}

async function toggleNode(node, silent) {
  const kids = node.__kids;
  const tw = node.querySelector('.tw');
  if (!kids.hidden) { kids.hidden = true; tw.classList.remove('open'); return; }
  if (!kids.__filled) {
    try {
      const d = await api('/api/list?p=' + encodeURIComponent(node.__dir.p));
      if (!d.dirs.length) { if (!silent) toast('没有子文件夹'); return; }
      for (const sub of d.dirs) {
        const n = nodeEl(sub, node.__depth + 1);
        kids.appendChild(n);
        kids.appendChild(n.__kids);
      }
      kids.__filled = true;
    } catch (e) { if (!silent) toast('读取失败：' + e.message); return; }
  }
  kids.hidden = false;
  tw.classList.add('open');
}

let treeSeq = 0;
async function renderTree(force) {
  const tree = $('#tree');
  if (!tree) return;
  if (!S.rootPath) {
    tree.innerHTML = '';
    S._treeRoot = null;
    tree.appendChild(el('div', 'hint', '还没有设置图库目录'));
    return;
  }

  if (!force && tree.children.length && S._treeRoot === S.rootPath && S._treeFilter === S.folderFilter && !tree.querySelector('.hint')) {
    if (S.path) await expandTo(S.path);
    markActive();
    return;
  }

  const seq = ++treeSeq;
  try {
    const d = await api('/api/list?p=');
    if (seq !== treeSeq) return;
    tree.innerHTML = '';
    S._treeRoot = S.rootPath;
    S._treeFilter = S.folderFilter;

    // 书库入口：永远置顶，不受筛选影响
    const bookEntries = [
      { p: '::books', ico: '📖', name: '小说' },
      { p: '::pdfs', ico: '📄', name: 'PDF' },
    ];
    bookEntries.forEach((b, bi) => {
      const n = el('div', 'node node-book' + (bi === bookEntries.length - 1 ? ' node-book-last' : ''));
      n.dataset.p = b.p;
      n.appendChild(el('span', 'tw', b.ico));
      n.appendChild(el('span', 'nm', b.name));
      n.addEventListener('click', () => { if (typeof openDir === 'function') openDir(b.p); });
      tree.appendChild(n);
    });

    let dirs = d.dirs || [];
    if (S.folderFilter) {
      const q = S.folderFilter.toLowerCase();
      dirs = dirs.filter((x) => x.n.toLowerCase().includes(q));
    }
    if (!dirs.length) {
      tree.appendChild(el('div', 'hint', S.folderFilter ? '没有匹配的子文件夹' : '根目录下没有子文件夹'));
      return;
    }
    for (const sub of dirs) {
      const n = nodeEl(sub, 0);
      tree.appendChild(n);
      tree.appendChild(n.__kids);
    }
    if (S.path) await expandTo(S.path);
    markActive();
  } catch (e) {
    if (seq !== treeSeq) return;
    tree.innerHTML = '';
    tree.appendChild(el('div', 'hint', '读取目录失败：' + e.message));
  }
}

async function expandTo(path) {
  const segs = String(path).split('/').filter(Boolean);
  let acc = '';
  for (const seg of segs) {
    acc = acc ? acc + '/' + seg : seg;
    const node = $$('#tree .node').find((n) => n.__dir && n.__dir.p === acc);
    if (!node) return;
    if (node.__kids.hidden) await toggleNode(node, true);
  }
}

function markActive() {
  $$('#tree .node').forEach((n) => n.classList.toggle('active', (n.__dir && n.__dir.p === S.path) || n.dataset.p === S.path));
  $$('#favList .fav-item').forEach((n) => n.classList.toggle('active', n.dataset.p === S.path));
}

function renderFavList() {
  const box = $('#favList');
  if (!box) return;
  box.innerHTML = '';
  if (!S.favorites.folders.length) {
    box.appendChild(el('div', 'hint', '暂无收藏的相册。\n进入某个相册后点顶栏的五角星，或在目录里右键相册即可收藏。'));
    return;
  }
  for (const f of S.favorites.folders) {
    if (!f) continue;                       // 空路径 = 根目录，没有收藏意义
    const item = el('div', 'fav-item');
    item.dataset.p = f;
    const icon = el('span', 'fav-ico', '⭐️');
    const name = el('span', 'fav-name', f.split('/').pop() || f || '根目录');
    const removeBtn = el('button', 'ibtn small', '✕');
    removeBtn.title = '移除收藏';
    removeBtn.addEventListener('click', (ev) => {
      ev.stopPropagation();
      toggleFolderFav(f);
    });
    item.append(icon, name, removeBtn);
    item.addEventListener('click', () => {
      const p = String(f);
      if (p.indexOf('::doc:') === 0) {
        const target = p.slice(6);
        if (typeof loadPanelScript === 'function') {
          loadPanelScript('reader').then(() => { if (window.openReader) window.openReader(target); }).catch(() => { });
        }
      } else if (typeof openDir === 'function') {
        openDir(p);
      }
      if (window.innerWidth <= 900) {
        const sb = $('#sidebar');
        const sc = $('#scrim');
        if (sb) sb.classList.remove('open');
        if (sc) sc.classList.remove('on');
      }
    });
    box.appendChild(item);
  }
  markActive();
}

function renderHistList() {
  const box = $('#histList');
  if (!box) return;
  box.innerHTML = '';
  const albums = Object.entries(S.history || {}).map(([p, h]) => ({
    p, t: (h && h.t) || 0, kind: 'album', page: (h && h.page) || 1, total: (h && h.total) || 1,
  }));
  // 书籍（小说 / PDF）进度混入同一份历史列表
  const books = Object.entries(S.books || {}).map(([p, b]) => ({
    p, t: (b && b.t) || 0, kind: (b && b.k) || 'txt', raw: b || {},
  }));
  const entries = albums.concat(books);
  if (!entries.length) {
    box.appendChild(el('div', 'hint', '暂无阅读历史'));
    return;
  }
  entries.sort((a, b) => (b.t || 0) - (a.t || 0));
  for (const e of entries.slice(0, 30)) {
    const item = el('div', 'hist-item');
    const name = el('span', 'hist-name', e.p.split('/').pop() || e.p || '根目录');
    let metaText;
    if (e.kind === 'album') metaText = e.page + '/' + e.total;
    else if (e.kind === 'pdf') metaText = '📄 ' + (e.raw.page || 1) + '/' + (e.raw.total || '?');
    else metaText = '📖 第 ' + ((e.raw.c || 0) + 1) + ' 章';
    const meta = el('span', 'hist-meta', metaText);
    item.append(name, meta);
    item.addEventListener('click', () => {
      if (e.kind === 'album') {
        if (typeof openDir === 'function') openDir(e.p);
      } else if (typeof loadPanelScript === 'function') {
        loadPanelScript('reader').then(() => { if (window.openReader) window.openReader(e.p); }).catch(() => { });
      }
      if (window.innerWidth <= 900) {
        const sb = $('#sidebar');
        const sc = $('#scrim');
        if (sb) sb.classList.remove('open');
        if (sc) sc.classList.remove('on');
      }
    });
    box.appendChild(item);
  }
}

// ------------------------------------------------------------ 标题与元数据
function updateHeader() {
  renderBreadcrumbs();
  updateFavButton();

  // 手机上进入相册后不再需要顶栏搜索（相册里就是按顺序往下看）
  const searchBtn = $('#btnSearchM');
  if (searchBtn) searchBtn.hidden = !!S.path;

  // 首页（相册墙）/ 本地拖入：这些按钮点了也没有对象，直接收起
  const noAlbum = !S.path || !!S.local || S.path === '::books' || S.path === '::pdfs';
  for (const sel of ['#btnDeleteAlbum', '#btnRot', '#btnAuto', '#btnSlideshow']) {
    const b = $(sel);
    if (b) b.hidden = noAlbum;
  }
}

// ------------------------------------------------------------ 通用确认弹窗与删除相册
let confirmResolver = null;
function resolveConfirmModal(val) {
  setOpen('#confirmModal', false);
  const okBtn = $('#btnConfirmOk');
  if (okBtn) okBtn.disabled = false;
  if (confirmResolver) {
    const fn = confirmResolver;
    confirmResolver = null;
    fn(!!val);
  }
}

function showConfirmModal(opts) {
  opts = opts || {};
  const modal = $('#confirmModal');
  if (!modal) return Promise.resolve(window.confirm(opts.message || '确认执行此操作？'));

  if (confirmResolver) resolveConfirmModal(false);

  $('#confirmTitle').textContent = opts.title || '确认操作';
  $('#confirmMsg').textContent = opts.message || '';

  const det = $('#confirmDetail');
  if (det) {
    if (opts.detail) {
      det.textContent = opts.detail;
      det.style.whiteSpace = 'pre-line';
      det.hidden = false;
    } else {
      det.hidden = true;
    }
  }

  const warn = $('#confirmWarn');
  if (warn) {
    if (opts.warn) {
      warn.textContent = opts.warn;
      warn.hidden = false;
    } else {
      warn.hidden = true;
    }
  }

  const okBtn = $('#btnConfirmOk');
  if (okBtn) {
    okBtn.textContent = opts.confirmText || '确认';
    okBtn.className = 'btn ' + (opts.danger === false ? 'primary' : 'danger');
    okBtn.disabled = false;
  }

  setOpen(modal, true);
  return new Promise((resolve) => {
    confirmResolver = resolve;
  });
}

async function confirmAndDeleteAlbum(relPath, meta) {
  const clean = String(relPath || '').trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
  if (!clean) {
    toast('图库根目录不可删除');
    return false;
  }

  let stats = null;
  try {
    stats = await api('/api/album/stats?p=' + encodeURIComponent(clean));
  } catch (e) {
    if (e.status === 404) {
      toast('相册目录不存在或已被删除');
      if (typeof openDir === 'function') openDir(S.path, { history: false, auto: false });
      renderTree(true);
      return false;
    }
  }

  const name = (stats && stats.name) || (meta && meta.n) || clean.split('/').pop() || clean;
  const parts = [];
  if (stats) {
    parts.push(`${stats.mediaCount || 0} 个媒体文件`);
    if (stats.otherFiles) parts.push(`${stats.otherFiles} 个其他文件`);
    if (stats.subDirs) parts.push(`${stats.subDirs} 个子文件夹`);
    if (stats.totalBytes) parts.push(`共 ${fmtSize(stats.totalBytes)}`);
  } else if (meta) {
    if (meta.count) parts.push(`${meta.count} 个媒体`);
    if (meta.sub) parts.push(`${meta.sub} 个子目录`);
  }

  const detail = [
    `相册路径：${clean}`,
    parts.length ? `包含内容：${parts.join('、')}` : '包含内容：空文件夹或未统计',
  ].join('\n');

  const ok = await showConfirmModal({
    title: '删除相册（本地删除）',
    message: `确定要将相册「${name}」从本地磁盘删除吗？`,
    detail,
    warn: '⚠️ 此操作会直接从本地硬盘永久删除该文件夹及内部所有文件，删除后无法恢复！',
    confirmText: '确认删除',
    danger: true,
  });
  if (!ok) return false;

  // 释放可能正在播放的视频句柄，避免 Windows 下占用报错
  const vid = $('#lbVideo');
  if (vid && vid.getAttribute('src')) {
    vid.pause();
    vid.removeAttribute('src');
    vid.load();
  }
  if (typeof inLB === 'function' && inLB() && (S.path === clean || S.path.startsWith(clean + '/'))) {
    if (typeof closeLB === 'function') closeLB();
  }

  try {
    const res = await api('/api/album/delete', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: clean }),
    });
    if (res.favorites) S.favorites = res.favorites;
    if (res.history) S.history = res.history;
    if (res.staging) {
      S.staging = res.staging.items || [];
      S.stagingCount = res.staging.count || 0;
      S.stagingBytes = res.staging.totalBytes || 0;
      updateStagingBadge();
      renderStagingList();
    }
    renderFavList();
    renderHistList();
    updateFavButton();
    if (typeof dismissedResumePath !== 'undefined' && (dismissedResumePath === clean || dismissedResumePath.startsWith(clean + '/'))) {
      dismissedResumePath = '';
    }

    toast('已删除相册：' + name);
    S._treeRoot = null;
    if (S.path === clean || S.path.startsWith(clean + '/')) {
      if (typeof openDir === 'function') await openDir(res.parent || '', { replace: true, auto: false });
    } else {
      if (typeof openDir === 'function') await openDir(S.path, { history: false, auto: false });
    }
    return true;
  } catch (e) {
    toast('删除相册失败：' + e.message);
    return false;
  }
}

// ------------------------------------------------------------ 零依赖纯 JS QR 码 SVG 生成器 (严格遵循 ISO/IEC 18004 标准)
// 包含 GF(256) 伽罗华域算术、Reed-Solomon 纠错码、8种标准掩码惩罚打分与 4 模块静区
const QRCodeGenerator = (() => {
  const EXP = new Uint8Array(512);
  const LOG = new Uint8Array(256);
  for (let i = 0, x = 1; i < 255; i++) {
    EXP[i] = x;
    LOG[x] = i;
    x = (x << 1) ^ (x & 0x80 ? 0x11d : 0);
  }
  for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];

  const mul = (a, b) => (a === 0 || b === 0) ? 0 : EXP[LOG[a] + LOG[b]];

  function rsRemainder(data, numEc) {
    let g = [1];
    for (let i = 0; i < numEc; i++) {
      const next = new Array(g.length + 1).fill(0);
      const root = EXP[i];
      for (let j = 0; j < g.length; j++) {
        next[j] ^= g[j];
        next[j + 1] ^= mul(g[j], root);
      }
      g = next;
    }
    const rem = new Array(numEc).fill(0);
    for (const b of data) {
      const factor = b ^ rem[0];
      for (let i = 0; i < numEc - 1; i++) {
        rem[i] = rem[i + 1] ^ mul(g[i + 1], factor);
      }
      rem[numEc - 1] = mul(g[numEc], factor);
    }
    return rem;
  }

  // Version 1-10 规格表 (Level M ~15% 纠错)
  // [ver, numEcPerBlock, [[numBlocks, dataCwPerBlock], ...], [alignmentCoords]]
  const TABLE_M = [
    null,
    [1, 10, [[1, 16]], []],
    [2, 16, [[1, 28]], [6, 18]],
    [3, 26, [[1, 44]], [6, 22]],
    [4, 18, [[2, 32]], [6, 26]],
    [5, 24, [[2, 43]], [6, 30]],
    [6, 16, [[4, 27]], [6, 34]],
    [7, 18, [[2, 31], [2, 32]], [6, 22, 38]],
    [8, 22, [[2, 38], [2, 39]], [6, 24, 42]],
    [9, 22, [[3, 36], [2, 37]], [6, 26, 46]],
    [10, 26, [[4, 43], [1, 44]], [6, 28, 50]],
  ];

  function encodeQRMatrix(text) {
    const utf8 = new TextEncoder().encode(text);
    const dataLen = utf8.length;

    let chosen = null;
    for (let v = 1; v <= 10; v++) {
      const info = TABLE_M[v];
      const totalData = info[2].reduce((sum, [b, d]) => sum + b * d, 0);
      const countBits = v < 10 ? 8 : 16;
      if ((4 + countBits + dataLen * 8) <= totalData * 8) {
        chosen = { ver: v, info, totalData, countBits };
        break;
      }
    }
    if (!chosen) throw new Error('链接过长，超过二维码最大容量');

    const { ver, info, totalData, countBits } = chosen;
    const numEc = info[1];
    const blockDescs = info[2];
    const align = info[3];
    const size = ver * 4 + 17;

    // 构建数据流
    const bits = [];
    function pushBits(val, len) {
      for (let i = len - 1; i >= 0; i--) bits.push((val >> i) & 1);
    }
    pushBits(0b0100, 4); // 8-bit Byte 模式
    pushBits(dataLen, countBits);
    for (const b of utf8) pushBits(b, 8);

    const maxDataBits = totalData * 8;
    for (let i = 0; i < 4 && bits.length < maxDataBits; i++) bits.push(0);
    while (bits.length % 8 !== 0) bits.push(0);

    const pads = [0xEC, 0x11];
    let pIdx = 0;
    while (bits.length < maxDataBits) pushBits(pads[pIdx++ % 2], 8);

    const dataBytes = [];
    for (let i = 0; i < bits.length; i += 8) {
      let b = 0;
      for (let j = 0; j < 8; j++) b = (b << 1) | bits[i + j];
      dataBytes.push(b);
    }

    // 分块计算 RS 纠错码
    const blocks = [];
    let byteOffset = 0;
    for (const [numBlocks, numCw] of blockDescs) {
      for (let b = 0; b < numBlocks; b++) {
        const bData = dataBytes.slice(byteOffset, byteOffset + numCw);
        byteOffset += numCw;
        const bEc = rsRemainder(bData, numEc);
        blocks.push({ data: bData, ec: bEc });
      }
    }

    // 交织数据字与纠错字
    const interleaved = [];
    const maxDataBlockLen = Math.max(...blocks.map((b) => b.data.length));
    for (let i = 0; i < maxDataBlockLen; i++) {
      for (const b of blocks) {
        if (i < b.data.length) interleaved.push(b.data[i]);
      }
    }
    for (let i = 0; i < numEc; i++) {
      for (const b of blocks) interleaved.push(b.ec[i]);
    }

    // 矩阵初始化
    const baseMatrix = Array.from({ length: size }, () => new Uint8Array(size));
    const isFunction = Array.from({ length: size }, () => new Uint8Array(size));

    function setModule(r, c, val) {
      baseMatrix[r][c] = val ? 1 : 0;
      isFunction[r][c] = 1;
    }

    // 寻像图案 (7x7) + 白色分隔带 (1模块)
    function placeFinder(row, col) {
      for (let r = -1; r <= 7; r++) {
        for (let c = -1; c <= 7; c++) {
          const nr = row + r, nc = col + c;
          if (nr < 0 || nr >= size || nc < 0 || nc >= size) continue;
          const isOuter = (r >= 0 && r <= 6 && (c === 0 || c === 6)) || (c >= 0 && c <= 6 && (r === 0 || r === 6));
          const isCenter = (r >= 2 && r <= 4 && c >= 2 && c <= 4);
          setModule(nr, nc, isOuter || isCenter);
        }
      }
    }
    placeFinder(0, 0);
    placeFinder(0, size - 7);
    placeFinder(size - 7, 0);

    // 时钟线
    for (let i = 8; i < size - 8; i++) {
      if (!isFunction[6][i]) setModule(6, i, i % 2 === 0);
      if (!isFunction[i][6]) setModule(i, 6, i % 2 === 0);
    }

    // 暗模块 (固定坐标)
    setModule(size - 8, 8, 1);

    // 校正图案 (Alignment patterns)
    if (align.length > 0) {
      for (const r of align) {
        for (const c of align) {
          if (isFunction[r][c]) continue;
          for (let dr = -2; dr <= 2; dr++) {
            for (let dc = -2; dc <= 2; dc++) {
              const isBorder = Math.abs(dr) === 2 || Math.abs(dc) === 2;
              const isDot = dr === 0 && dc === 0;
              setModule(r + dr, c + dc, isBorder || isDot);
            }
          }
        }
      }
    }

    // 预留格式信息区
    for (let i = 0; i < 9; i++) {
      if (!isFunction[8][i]) isFunction[8][i] = 2;
      if (!isFunction[i][8]) isFunction[i][8] = 2;
    }
    for (let i = 0; i < 8; i++) {
      if (!isFunction[8][size - 1 - i]) isFunction[8][size - 1 - i] = 2;
      if (!isFunction[size - 1 - i][8]) isFunction[size - 1 - i][8] = 2;
    }

    // 填入数据比特 (锯齿折线)
    const allDataBits = [];
    for (const b of interleaved) {
      for (let i = 7; i >= 0; i--) allDataBits.push((b >> i) & 1);
    }

    let bitIdx = 0;
    let right = size - 1;
    let upward = true;
    while (right > 0) {
      if (right === 6) right--; // 跨过垂直时钟线
      for (let vert = 0; vert < size; vert++) {
        const row = upward ? (size - 1 - vert) : vert;
        for (let colOffset = 0; colOffset < 2; colOffset++) {
          const col = right - colOffset;
          if (isFunction[row][col] === 0) {
            baseMatrix[row][col] = bitIdx < allDataBits.length ? allDataBits[bitIdx++] : 0;
          }
        }
      }
      upward = !upward;
      right -= 2;
    }

    // 8 种标准掩码模式
    const masks = [
      (r, c) => (r + c) % 2 === 0,
      (r, c) => r % 2 === 0,
      (r, c) => c % 3 === 0,
      (r, c) => (r + c) % 3 === 0,
      (r, c) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0,
      (r, c) => ((r * c) % 2) + ((r * c) % 3) === 0,
      (r, c) => (((r * c) % 2) + ((r * c) % 3)) % 2 === 0,
      (r, c) => (((r + c) % 2) + ((r * c) % 3)) % 2 === 0,
    ];

    // BCH(15, 5) 计算格式信息
    function getFormatBits(ecLevel, mask) {
      let data = (ecLevel << 3) | mask;
      let rem = data << 10;
      for (let i = 4; i >= 0; i--) {
        if ((rem >> (i + 10)) & 1) rem ^= (0x537 << i);
      }
      return (data << 10 | rem) ^ 0x5412;
    }

    // 评估掩码罚分，选择最佳掩码
    function getPenalty(m) {
      let score = 0;
      // N1: 行/列连续同色
      for (let r = 0; r < size; r++) {
        let run = 1;
        for (let c = 1; c < size; c++) {
          if (m[r][c] === m[r][c - 1]) run++;
          else {
            if (run >= 5) score += 3 + (run - 5);
            run = 1;
          }
        }
        if (run >= 5) score += 3 + (run - 5);
      }
      for (let c = 0; c < size; c++) {
        let run = 1;
        for (let r = 1; r < size; r++) {
          if (m[r][c] === m[r - 1][c]) run++;
          else {
            if (run >= 5) score += 3 + (run - 5);
            run = 1;
          }
        }
        if (run >= 5) score += 3 + (run - 5);
      }
      // N2: 2x2 同色块
      for (let r = 0; r < size - 1; r++) {
        for (let c = 0; c < size - 1; c++) {
          const v = m[r][c];
          if (m[r + 1][c] === v && m[r][c + 1] === v && m[r + 1][c + 1] === v) score += 3;
        }
      }
      // N3: 类似定位图案
      const pat1 = [0, 0, 0, 0, 1, 0, 1, 1, 1, 0, 1];
      const pat2 = [1, 0, 1, 1, 1, 0, 1, 0, 0, 0, 0];
      for (let r = 0; r < size; r++) {
        for (let c = 0; c <= size - 11; c++) {
          let m1 = true, m2 = true;
          for (let k = 0; k < 11; k++) {
            if (m[r][c + k] !== pat1[k]) m1 = false;
            if (m[r][c + k] !== pat2[k]) m2 = false;
          }
          if (m1) score += 40;
          if (m2) score += 40;
        }
      }
      for (let c = 0; c < size; c++) {
        for (let r = 0; r <= size - 11; r++) {
          let m1 = true, m2 = true;
          for (let k = 0; k < 11; k++) {
            if (m[r + k][c] !== pat1[k]) m1 = false;
            if (m[r + k][c] !== pat2[k]) m2 = false;
          }
          if (m1) score += 40;
          if (m2) score += 40;
        }
      }
      // N4: 黑白比例平衡
      let dark = 0;
      for (let r = 0; r < size; r++) {
        for (let c = 0; c < size; c++) {
          if (m[r][c]) dark++;
        }
      }
      score += Math.floor(Math.abs((dark * 100) / (size * size) - 50) / 5) * 10;
      return score;
    }

    let bestMatrix = null;
    let bestScore = Infinity;

    for (let maskIdx = 0; maskIdx < 8; maskIdx++) {
      const candidate = Array.from({ length: size }, (_, r) => new Uint8Array(baseMatrix[r]));
      const maskFn = masks[maskIdx];
      for (let r = 0; r < size; r++) {
        for (let c = 0; c < size; c++) {
          if (isFunction[r][c] === 0 && maskFn(r, c)) candidate[r][c] ^= 1;
        }
      }

      const fmt = getFormatBits(0, maskIdx); // 0 = Level M
      for (let i = 0; i < 15; i++) {
        const bit = (fmt >> (14 - i)) & 1;
        if (i < 6) candidate[8][i] = bit;
        else if (i === 6) candidate[8][7] = bit;
        else if (i === 7) candidate[8][8] = bit;
        else if (i === 8) candidate[7][8] = bit;
        else candidate[14 - i][8] = bit;

        if (i < 7) candidate[size - 1 - i][8] = bit;
        else candidate[8][size - 8 + (i - 7)] = bit;
      }

      const score = getPenalty(candidate);
      if (score < bestScore) {
        bestScore = score;
        bestMatrix = candidate;
      }
    }

    return { matrix: bestMatrix, size };
  }

  // 生成带 4 模块标准静区 (Quiet Zone) 的高质量纯矢量 SVG
  function generateSVG(text, targetSize = 200) {
    try {
      const { matrix, size } = encodeQRMatrix(text);
      const border = 4; // ISO 标准要求四周至少留白 4 模块
      const totalSize = size + border * 2;
      let path = '';
      for (let r = 0; r < size; r++) {
        for (let c = 0; c < size; c++) {
          if (matrix[r][c]) {
            path += `M${c + border},${r + border}h1v1h-1z `;
          }
        }
      }
      return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${totalSize} ${totalSize}" width="${targetSize}" height="${targetSize}" shape-rendering="crispEdges">
        <rect width="100%" height="100%" fill="#ffffff"/>
        <path d="${path}" fill="#000000"/>
      </svg>`;
    } catch (e) {
      return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="${targetSize}" height="${targetSize}">
        <rect width="100" height="100" fill="#f8fafc" stroke="#cbd5e1"/>
        <text x="50" y="50" font-size="9" text-anchor="middle" fill="#64748b">二维码生成失败</text>
      </svg>`;
    }
  }

  return { generateSVG };
})();
