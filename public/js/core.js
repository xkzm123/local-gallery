/* ============================================================
   本地图库 · 前端 ／ core —— 内核
   状态、工具函数、配置读写、主题与布局、目录树、标题
   只有声明，不直接绑事件；必须最先加载。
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

const DEFAULT_UI = {
  view: 'grid', cols: 4, gap: 4, fit: 'auto', theme: 'light',
  rot: 0, autoSpeed: 90, autoMode: 'scroll', autoStep: 6, slideSec: 6, playMode: 'loop', twoH: 100, twoCols: 2,
  recursive: false, showIndex: false, sort: 'name',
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

  path: '',
  dirs: [],
  items: [],
  list: [],
  q: '',
  loaded: 0,

  autoOn: false,
  slideshow: false,
  lbIndex: -1,
  zoom: 1,
  panX: 0,
  panY: 0,
  lbRot: 0,
  local: false,
  pending: null,
  pickerCur: '',
};

const view = () => S.ui.view;
const fitMode = () => S.ui.fit;

// ------------------------------------------------------------ 基础
let toastTimer = 0;
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('on');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('on'), 1800);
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

async function saveConfig(patch) {
  const r = await api('/api/config', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patch),
  });
  if (typeof r.root === 'string') S.rootPath = r.root;
  if (r.ui) S.ui = Object.assign({}, S.ui, r.ui);
  if (r.configPath) S.cfgPath = r.configPath;
  return r;
}

// ---- 自动保存：任何设置变更都立刻写盘，不用点按钮 ----
let saveTimer = 0;
let savePending = false;

function collectUi() {
  return {
    view: S.ui.view, cols: S.ui.cols, gap: S.ui.gap, fit: S.ui.fit,
    theme: S.ui.theme, rot: S.ui.rot, autoSpeed: S.ui.autoSpeed,
    autoMode: S.ui.autoMode, autoStep: S.ui.autoStep,
    slideSec: S.ui.slideSec, playMode: S.ui.playMode, twoH: S.ui.twoH || 100, twoCols: S.ui.twoCols || 2,
    recursive: S.ui.recursive,
    showIndex: !!S.ui.showIndex,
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
    const r = await saveConfig({ ui: collectUi() });
    if (r && r.onDiskRoot !== undefined && r.onDiskRoot !== null
        && r.onDiskRoot !== (r.configuredRoot || '')) {
      setSaveState('err', '写盘校验失败，请检查 config.json');
      return r;
    }
    if (r && typeof r.configuredRoot === 'string') S.configuredRoot = r.configuredRoot;
    setSaveState('ok', '已保存 · ' + new Date().toLocaleTimeString());
    return r;
  } catch (e) {
    setSaveState('err', '保存失败：' + e.message);
    toast('设置没保存上：' + e.message);
    throw e;
  }
}

function autoSave() {
  clearTimeout(saveTimer);
  savePending = true;
  setSaveState('', '保存中…');
  saveTimer = setTimeout(() => { doSave().catch(() => { }); }, 250);
}

/**
 * 页面被隐藏 / 切后台 / 关掉时，立刻把待保存的设置发出去。
 * 手机端改完设置直接切走很常见，400ms 的防抖等不到就会丢。
 */
function flushSave() {
  if (!savePending) return;
  savePending = false;
  clearTimeout(saveTimer);
  try {
    fetch('/api/config', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ui: collectUi() }),
      keepalive: true,
    }).catch(() => { });
  } catch (e) { }
}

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

// ------------------------------------------------------------ 设置应用
function applyTheme() {
  document.documentElement.dataset.theme = S.ui.theme === 'dark' ? 'dark' : 'light';
  const m = $('meta[name=theme-color]');
  if (m) m.setAttribute('content', S.ui.theme === 'dark' ? '#0d0e10' : '#ffffff');
  $('#btnTheme').classList.toggle('on', S.ui.theme === 'dark');
}

function applyLayoutVars() {
  document.documentElement.style.setProperty('--gap', S.ui.gap + 'px');
  const twoCols = Math.max(2, Math.min(6, S.ui.twoCols || 2));

  let c = S.ui.cols;
  if (view() === 'two') {
    c = twoCols;                            // 多列模式：2–6 列
  } else {
    // 配置里存了多少列就用多少列；只在窄屏上收上限，免得手机上被挤成一条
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
  document.body.classList.toggle('show-idx', !!S.ui.showIndex);
  $('#btnGrid').classList.toggle('on', view() === 'grid');
  $('#btnTwo').classList.toggle('on', view() === 'two');
  $('#btnSingle').classList.toggle('on', view() === 'single');
  const colRange = $('#setCols');
  if (colRange) colRange.disabled = view() === 'two';

  // 多列模式的 DOM 结构和别的视图不同（.cols > .col × N），
  // 换视图或改列数时必须是重建，光靠 CSS 改不动顺序。
  const sig = view() === 'two' ? 'two:' + twoCols : 'plain';
  if (S._rendered && S._layoutSig !== undefined && S._layoutSig !== sig) render();
  S._layoutSig = sig;
}

function applyAll() {
  applyTheme();
  applyLayoutVars();
  applyBoxes();
  syncSettingsUI();
}

// ------------------------------------------------------------ 目录树
function nodeEl(dir, depth) {
  const node = el('div', 'node' + (depth ? ' child' : ''));
  const tw = el('span', 'tw', (dir.sub || dir.count) ? '\u25b6' : '');
  const nm = el('span', 'nm', dir.n);
  const ct = el('span', 'ct', dir.count ? String(dir.count) : (dir.sub ? '\u00b7' : ''));
  node.title = dir.p;
  if (dir.p === S.path) node.classList.add('active');
  node.append(tw, nm, ct);

  const kids = el('div', '');
  kids.hidden = true;
  node.__kids = kids;
  node.__dir = dir;
  node.__depth = depth;

  node.addEventListener('click', (ev) => {
    if (ev.target === tw) { toggleNode(node); return; }
    openDir(dir.p);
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

async function renderTree() {
  const tree = $('#tree');
  tree.innerHTML = '';
  if (!S.rootPath) { tree.appendChild(el('div', 'hint', '还没有设置图库目录')); return; }
  try {
    // 侧栏始终以「图库根」为起点，这样进到子目录也不会丢失上一层结构
    const d = await api('/api/list?p=');
    if (!d.dirs.length) {
      tree.appendChild(el('div', 'hint', '根目录下没有子文件夹'));
      return;
    }
    for (const sub of d.dirs) {
      const n = nodeEl(sub, 0);
      tree.appendChild(n);
      tree.appendChild(n.__kids);
    }
    if (S.path) await expandTo(S.path);
    markActive();
  } catch (e) {
    tree.appendChild(el('div', 'hint', '读取目录失败：' + e.message));
  }
}

/** 把当前路径的整条祖先链在树里展开 */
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
  $$('#tree .node').forEach((n) => n.classList.toggle('active', n.__dir && n.__dir.p === S.path));
}

// ------------------------------------------------------------ 标题
function currentLabel() {
  if (S.local) return '本地拖入';
  if (S.path) return S.path.split('/').pop();
  if (S.rootPath) {
    const parts = S.rootPath.split(/[\\/]/).filter(Boolean);
    return parts.length ? parts[parts.length - 1] : S.rootPath;
  }
  return '图库';
}

function updateHeader() {
  $('#docTitle').textContent = currentLabel();
  $('#docTitle').title = S.path || S.rootPath || '';
  const total = S.list.length;
  const size = S.list.reduce((a, b) => a + (b.s || 0), 0);
  const bits = [];
  if (S.items.length) {
    bits.push(S.q ? total + ' / ' + S.items.length + ' 张' : total + ' 张');
    if (size) bits.push(fmtSize(size));
    if (S.autoOn) bits.push('滚动中');
  }
  $('#docMeta').textContent = bits.join(' \u00b7 ');
}
