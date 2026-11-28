/* ============================================================
   本地图库 · 前端 ／ gallery —— 看图与交互核心
   包含：多维排序过滤、网格/瀑布/条漫/双页视图、懒加载、自动滚动、
   漫画双页模式、视频播放、触控手势、灯箱与元数据面板
   ============================================================ */
'use strict';

let openSeq = 0;
let dismissedResumePath = '';

function syncURL(p, replace) {
  try {
    const u = new URL(location.href);
    if (p) u.searchParams.set('p', p); else u.searchParams.delete('p');
    const st = { p: p || '' };
    if (replace) history.replaceState(st, '', u);
    else history.pushState(st, '', u);
  } catch (e) { }
}

function revokeLocalUrls() {
  if (!S.local || !Array.isArray(S.items)) return;
  for (const it of S.items) {
    if (it && it.url && it.url.startsWith('blob:')) {
      try { URL.revokeObjectURL(it.url); } catch (e) {}
    }
  }
}

// ------------------------------------------------------------ 打开目录
async function openDir(p, opts) {
  opts = opts || {};
  const seq = ++openSeq;
  unlockScroll();
  revokeLocalUrls();
  S.path = p || '';
  S.local = false;

  const rBar = $('#resumeBar');
  if (rBar) {
    rBar.hidden = true;
    rBar.style.display = 'none';
  }

  if (S.q) {
    S.q = '';
    const qi = $('#q');
    if (qi) qi.value = '';
    const qm = $('#qMobile');
    if (qm) qm.value = '';
    const qc = $('#qClear');
    if (qc) qc.hidden = true;
    // 手机端搜索浮层也一并收起，避免进相册后还盖在顶栏上
    const mw = $('#mSearchWrap');
    if (mw) mw.hidden = true;
  }

  if (opts.history !== false) syncURL(S.path, opts.replace);
  markActive();
  updateHeader();

  if (!S.cfgLoaded) { renderEmpty('cfg-error', S.cfgError); return; }
  if (!S.rootPath) { renderEmpty(S.rootMissing ? 'root-missing' : 'no-root'); return; }

  // 书库是虚拟路径（::books / ::pdfs），不进 /api/list
  if (p === '::books' || p === '::pdfs') {
    S.dirs = [];
    S.items = [];
    S.list = [];
    renderTree();
    const show = () => { if (window.renderDocGrid) window.renderDocGrid(p); };
    if (window.renderDocGrid) show();
    else if (typeof loadPanelScript === 'function') loadPanelScript('reader').then(show).catch(() => { });
    return;
  }

  try {
    const qs = '/api/list?p=' + encodeURIComponent(S.path) + (S.ui.recursive ? '&recursive=1' : '');
    const d = await api(qs);
    if (seq !== openSeq) return;

    S.dirs = d.dirs || [];
    S.items = d.files || [];
    render();
    markActive();
    renderTree();
    checkResumeBanner();

    if (d.truncated) toast('文件过多，已自动截取前 ' + S.items.length + ' 个媒体文件');

    // 只有点进纯目录壳时才自动进入第一个有图相册；根目录永远展示相册墙
    if (!S.items.length && S.dirs.length && S.path && opts.auto !== false) {
      const target = await findGalleryDir(S.dirs, 0);
      if (seq !== openSeq) return;
      if (target && target !== S.path) {
        openDir(target, { auto: false, replace: true });
        return;
      }
    }
    if (!S.items.length && S.dirs.length) renderFolders();
    else if (!S.items.length) renderEmpty('no-image');
  } catch (e) {
    if (e.status === 409) {
      S.rootPath = '';
      try {
        const c = await api('/api/config');
        S.configuredRoot = c.configuredRoot || '';
        S.rootMissing = !!c.rootMissing;
      } catch (err) { }
      renderEmpty(S.rootMissing ? 'root-missing' : 'no-root');
      return;
    }
    renderEmpty('error', e.message);
  }
}

async function findGalleryDir(dirs, depth) {
  let best = null;
  for (const d of dirs) if (d.count > 0 && (!best || d.count > best.count)) best = d;
  if (best) return best.p;
  if (depth >= 3) return null;
  for (const d of dirs) {
    if (!d.sub) continue;
    try {
      const sub = await api('/api/list?p=' + encodeURIComponent(d.p));
      const r = await findGalleryDir(sub.dirs || [], depth + 1);
      if (r) return r;
    } catch (e) { }
  }
  return null;
}

// ------------------------------------------------------------ 检查继续阅读横条
function checkResumeBanner() {
  const bar = $('#resumeBar');
  if (!bar) return;
  // 仅当用户处于具体的相册子目录中，且该相册有阅读记录且页数大于1时展示
  if (!S.path || dismissedResumePath === S.path) {
    bar.hidden = true;
    bar.style.display = 'none';
    return;
  }
  const hist = S.history[S.path];
  if (hist && hist.page > 1 && hist.page <= S.items.length) {
    const pEl = $('#rbPage');
    if (pEl) pEl.textContent = hist.page;
    bar.hidden = false;
    bar.style.display = 'flex';
  } else {
    bar.hidden = true;
    bar.style.display = 'none';
  }
}

// ------------------------------------------------------------ 空状态
function renderEmpty(kind, msg) {
  const bar = $('#resumeBar');
  if (bar) {
    bar.hidden = true;
    bar.style.display = 'none';
  }
  const box = $('#empty');
  box.innerHTML = '';
  box.hidden = false;
  $('#gallery').innerHTML = '';
  S.list = [];

  if (kind === 'no-root') {
    box.appendChild(el('div', 'e1', '还没有选择图库目录'));
    box.appendChild(el('div', 'e2', '选择一个存放图片或漫画的文件夹。路径将自动保存在 config.json，下次启动直接可用。'));
    const b = el('button', 'btn primary', '选择图库目录');
    b.addEventListener('click', () => openPicker(''));
    box.appendChild(b);
  } else if (kind === 'cfg-error') {
    box.appendChild(el('div', 'e1', '未能连接到服务端'));
    box.appendChild(el('div', 'e2', msg || '请确认服务已启动'));
    const b = el('button', 'btn primary', '重新加载');
    b.addEventListener('click', () => location.reload());
    box.appendChild(b);
    const b2 = el('button', 'btn', '重新配置图库目录');
    b2.style.marginLeft = '8px';
    b2.addEventListener('click', () => openPicker(''));
    box.appendChild(b2);
  } else if (kind === 'root-missing') {
    box.appendChild(el('div', 'e1', '已配置的图库目录当前无法访问'));
    box.appendChild(el('div', 'e2', S.configuredRoot || ''));
    const b1 = el('button', 'btn primary', '重新选择图库目录');
    b1.addEventListener('click', () => openPicker(''));
    box.appendChild(b1);
  } else if (kind === 'error') {
    box.appendChild(el('div', 'e1', '加载失败'));
    box.appendChild(el('div', 'e2', msg || ''));
    const b = el('button', 'btn', '重试');
    b.addEventListener('click', () => openDir(S.path));
    box.appendChild(b);
  } else if (kind === 'no-image') {
    box.appendChild(el('div', 'e1', '此文件夹中暂无图片或媒体'));
    box.appendChild(el('div', 'e2', '把图片放到该文件夹后刷新，或者直接将文件夹拖拽到本网页（即刻浏览）。'));
  } else {
    box.appendChild(el('div', 'e1', '空文件夹'));
  }
  updateHeader();
}

// ------------------------------------------------------------ 排序与过滤
function sortItems(list) {
  const sortMode = S.ui.sort || 'name_asc';
  const copy = list.slice();
  switch (sortMode) {
    case 'name_desc':
      return copy.sort((a, b) => b.n.localeCompare(a.n, 'zh-CN', { numeric: true }));
    case 'time_desc':
      return copy.sort((a, b) => (b.t || 0) - (a.t || 0));
    case 'time_asc':
      return copy.sort((a, b) => (a.t || 0) - (b.t || 0));
    case 'size_desc':
      return copy.sort((a, b) => (b.s || 0) - (a.s || 0));
    case 'size_asc':
      return copy.sort((a, b) => (a.s || 0) - (b.s || 0));
    case 'random':
      return copy.sort(() => Math.random() - 0.5);
    case 'name_asc':
    default:
      return copy.sort((a, b) => a.n.localeCompare(b.n, 'zh-CN', { numeric: true }));
  }
}

function filtered() {
  let list = S.items;
  const q = S.q.trim().toLowerCase();
  if (q) {
    list = list.filter((it) => it.n.toLowerCase().includes(q));
  }
  return sortItems(list);
}

// ------------------------------------------------------------ 单元格样式适配
function applyCellBox(c) {
  const it = c.__it;
  const ph = c.querySelector('.ph');
  const im = c.__img;
  if (!ph || !im || !it) return;

  const v = view();
  const f = (v === 'single' || v === 'dual') ? 'auto' : S.ui.fit;
  const a = aspectOf(it);
  const cw = c.__cw || 240;

  if (S.ui.rot === 180) {
    ph.style.aspectRatio = String(a);
    ph.style.height = '';
    im.style.transform = 'translate(-50%,-50%) rotate(180deg)';
    im.style.objectFit = (f === 'auto') ? 'cover' : f;
    return;
  }

  if (S.ui.rot % 180 !== 0) {
    const bh = cw * a;
    ph.style.aspectRatio = '';
    ph.style.height = bh.toFixed(2) + 'px';
    im.style.width = bh.toFixed(2) + 'px';
    im.style.height = cw.toFixed(2) + 'px';
    im.style.objectFit = 'fill';
    im.style.transform = 'translate(-50%,-50%) rotate(' + S.ui.rot + 'deg)';
    return;
  }

  if (v === 'two') {
    const k = Math.max(0.6, Math.min(1.5, (S.ui.twoH || 100) / 100));
    ph.style.aspectRatio = String(a);
    ph.style.height = '';
    im.style.width = '100%';
    im.style.height = '100%';
    im.style.objectFit = 'cover';
    im.style.transform = 'translate(-50%,-50%) scale(' + k + ')';
    return;
  }

  ph.style.height = '';
  ph.style.aspectRatio = (f === 'auto') ? String(a) : '3 / 4';
  im.style.width = '100%';
  im.style.height = '100%';
  im.style.objectFit = (f === 'auto') ? 'cover' : f;
  im.style.transform = 'translate(-50%,-50%)';
}

function applyBoxes() {
  document.body.classList.toggle('rot-on', S.ui.rot % 180 !== 0);
  const cells = $$('#gallery .cell');
  if (!cells.length) return;
  const cw = cells[0].getBoundingClientRect().width || 240;
  for (const c of cells) {
    c.__cw = cw;
    applyCellBox(c);
  }
}

function loadCell(c) {
  const im = c.__img;
  if (!im) return;
  if (im.getAttribute('src')) return;
  im.src = srcOf(c.__it);
}

// ------------------------------------------------------------ 懒加载观察器
let cellIO = null;
function cellObserver() {
  if (cellIO) return cellIO;
  cellIO = new IntersectionObserver((entries) => {
    for (let i = 0; i < entries.length; i++) {
      const en = entries[i];
      if (!en.isIntersecting) continue;
      cellIO.unobserve(en.target);
      loadCell(en.target);
    }
  }, { root: null, rootMargin: '120% 0px', threshold: 0 });
  return cellIO;
}

function observeCells() {
  const io = cellObserver();
  const cells = $$('#gallery .cell');
  for (let i = 0; i < cells.length; i++) io.observe(cells[i]);
}

// 全屏沉浸浏览时不打开单图：此时只做滚动看图
function inImmersive() {
  return !!(S.immersive || (document.body && document.body.classList.contains('fs-mode')));
}

// ------------------------------------------------------------ 渲染单元格元素
function cellEl(it, idx) {
  const c = el('div', 'cell');
  const ph = el('div', 'ph');
  const im = el('img');
  im.alt = it.n;
  im.decoding = 'async';
  im.draggable = false;
  im.style.transform = 'translate(-50%,-50%)';

  const badge = el('div', 'idx', String(idx + 1));
  badge.title = it.n;

  // 视频角标
  if (it.v || VID_RE.test(it.n)) {
    const vb = el('div', 'vid-badge');
    vb.innerHTML = '<svg viewBox="0 0 24 24"><polygon points="5 3 19 12 5 21 5 3"/></svg><span>视频</span>';
    c.appendChild(vb);
  }

  im.addEventListener('load', () => {
    im.classList.add('loaded');
    ph.classList.add('done');
    const nw = im.naturalWidth || 0;
    const nh = im.naturalHeight || 0;
    if (nw && nh && (nw !== it.w || nh !== it.h)) {
      it.w = nw;
      it.h = nh;
      applyCellBox(c);
    }
    S.loaded++;
  }, { once: true });

  im.addEventListener('error', () => {
    ph.classList.add('done');
    ph.appendChild(el('div', 'hint center', '加载失败'));
    im.remove();
    c.__img = null;
  }, { once: true });

  ph.appendChild(im);
  c.append(ph, badge);
  c.__it = it;
  c.__img = im;
  c.__idx = idx;

  // 直接绑在单元格上：不依赖上层的事件委托，
  // 这样即使全屏、布局重排、容器层级变化，点图片也能打开灯箱
  c.addEventListener('click', (ev) => {
    ev.stopPropagation();
    if (inImmersive()) return;      // 全屏浏览状态下点图片不展开
    try {
      openLB(idx);
    } catch (err) {
      // 真出问题时至少把原因显示出来，而不是"点了没反应"
      if (typeof toast === 'function') toast('打开图片失败：' + (err && err.message ? err.message : err));
    }
  });

  // 右键菜单与长按上下文菜单（存入中转区/加星/下载）
  c.addEventListener('contextmenu', (ev) => {
    ev.preventDefault();
    ev.stopPropagation();
    showItemContextMenu(ev.clientX, ev.clientY, it);
  });

  let touchTimer = 0;
  let touchPos = { x: 0, y: 0 };
  c.addEventListener('touchstart', (e) => {
    if (e.touches.length === 1) {
      touchPos = { x: e.touches[0].clientX, y: e.touches[0].clientY };
      touchTimer = setTimeout(() => {
        showItemContextMenu(touchPos.x, touchPos.y, it);
      }, 450);
    }
  }, { passive: true });
  c.addEventListener('touchmove', (e) => {
    if (touchTimer && e.touches.length === 1) {
      const dx = Math.abs(e.touches[0].clientX - touchPos.x);
      const dy = Math.abs(e.touches[0].clientY - touchPos.y);
      if (dx > 10 || dy > 10) { clearTimeout(touchTimer); touchTimer = 0; }
    }
  }, { passive: true });
  c.addEventListener('touchend', () => { clearTimeout(touchTimer); touchTimer = 0; });
  c.addEventListener('touchcancel', () => { clearTimeout(touchTimer); touchTimer = 0; });

  return c;
}

// 事件委托
let galleryBound = false;
function bindGalleryEvents() {
  if (galleryBound) return;
  galleryBound = true;
  // 挂在 #main 上而不是 #gallery：全屏等状态下即使容器层级变化也能收到点击
  const g = $('#main');
  if (!g) return;
  g.addEventListener('click', (e) => {
    const c = e.target && e.target.closest ? e.target.closest('.cell') : null;
    if (!c || !g.contains(c)) return;
    if (inImmersive()) return;      // 全屏浏览状态下点图片不展开
    const idx = c.__idx;
    if (typeof idx === 'number' && idx >= 0) openLB(idx);
  });
}

// ------------------------------------------------------------ 渲染主体
function render() {
  const g = $('#gallery');
  const box = $('#empty');
  if (cellIO) cellIO.disconnect();
  g.innerHTML = '';
  box.hidden = true;
  box.innerHTML = '';

  S.list = filtered();
  S.list.forEach((it, i) => { it.__idx = i; });

  if (!S.list.length) {
    if (S.items.length) {
      box.hidden = false;
      box.appendChild(el('div', 'e1', '没有匹配的图片'));
      box.appendChild(el('div', 'e2', '换个关键词搜索试试'));
      updateHeader();
    } else if (S.dirs.length) {
      renderFolders();
    } else {
      renderEmpty('no-image');
    }
    return;
  }

  const v = view();
  const frag = document.createDocumentFragment();

  // 1. 双页翻页漫画模式 (Dual-page view)
  if (v === 'dual') {
    const rtl = !!S.ui.dualRtl;
    const coverSingle = S.ui.dualCover !== false;
    let i = 0;

    // 封面单张排布
    if (coverSingle && S.list.length > 0) {
      const row = el('div', 'dual-row single-cover');
      const wrap = el('div', 'dual-cell');
      wrap.appendChild(cellEl(S.list[0], 0));
      row.appendChild(wrap);
      frag.appendChild(row);
      i = 1;
    }

    // 后续双张排布
    while (i < S.list.length) {
      const row = el('div', 'dual-row' + (rtl ? ' rtl' : ''));
      const wrap1 = el('div', 'dual-cell');
      wrap1.appendChild(cellEl(S.list[i], i));
      row.appendChild(wrap1);
      i++;

      if (i < S.list.length) {
        const wrap2 = el('div', 'dual-cell');
        wrap2.appendChild(cellEl(S.list[i], i));
        row.appendChild(wrap2);
        i++;
      }
      frag.appendChild(row);
    }
  }
  // 2. 瀑布流多列模式 (Two/Columns)
  else if (v === 'two') {
    const nCols = Math.max(2, Math.min(6, S.ui.twoCols || 2));
    const cols = el('div', 'cols');
    const colEls = [];
    for (let c = 0; c < nCols; c++) {
      const col = el('div', 'col');
      colEls.push(col);
      cols.appendChild(col);
    }
    S.list.forEach((it, i) => {
      colEls[i % nCols].appendChild(cellEl(it, i));
    });
    frag.appendChild(cols);
  }
  // 3. 普通网格或单列模式
  else {
    S.list.forEach((it, i) => {
      frag.appendChild(cellEl(it, i));
    });
  }

  g.appendChild(frag);
  S._rendered = true;

  bindGalleryEvents();
  applyBoxes();
  observeCells();
  updateHeader();
}

// ------------------------------------------------------------ 渲染文件夹墙
function renderFolders() {
  const box = $('#empty');
  box.hidden = false;
  box.innerHTML = '';
  const q = (S.q || '').trim().toLowerCase();
  const dirs = q ? S.dirs.filter((d) => d.n.toLowerCase().includes(q)) : S.dirs;
  if (!dirs.length) {
    box.appendChild(el('div', 'e1', '没有匹配的相册'));
    box.appendChild(el('div', 'e2', '换个关键词搜索试试'));
    updateHeader();
    return;
  }
  const wrap = el('div', 'folders');
  for (const d of dirs) {
    const card = el('div', 'fc');
    const v = el('div', 'fcv');
    if (d.cover) {
      const im = el('img');
      im.loading = 'lazy';
      im.decoding = 'async';
      im.addEventListener('load', () => im.classList.add('loaded'), { once: true });
      im.src = '/img?p=' + encodeURIComponent((d.p ? d.p + '/' : '') + d.cover);
      v.appendChild(im);
    }
    const delBtn = el('button', 'fc-del');
    delBtn.type = 'button';
    delBtn.title = '删除相册（本地删除）';
    delBtn.setAttribute('aria-label', '删除相册 ' + d.n);
    delBtn.innerHTML = '<svg viewBox="0 0 24 24"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/></svg>';
    delBtn.addEventListener('click', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      confirmAndDeleteAlbum(d.p, d);
    });
    v.appendChild(delBtn);

    const meta = el('div', 'fcm');
    meta.appendChild(el('div', 'fcn', d.n));
    const info = [];
    if (d.count) info.push(d.count + ' 张');
    if (d.sub) info.push(d.sub + ' 个子目录');
    meta.appendChild(el('div', 'fcc', info.join(' \u00b7 ') || '空'));
    card.append(v, meta);
    card.addEventListener('click', () => openDir(d.p));
    card.addEventListener('contextmenu', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      showFolderContextMenu(ev.clientX, ev.clientY, d);
    });

    let cardTouchTimer = 0;
    let cardTouchPos = { x: 0, y: 0 };
    card.addEventListener('touchstart', (e) => {
      if (e.touches.length === 1) {
        cardTouchPos = { x: e.touches[0].clientX, y: e.touches[0].clientY };
        cardTouchTimer = setTimeout(() => {
          showFolderContextMenu(cardTouchPos.x, cardTouchPos.y, d);
        }, 450);
      }
    }, { passive: true });
    card.addEventListener('touchmove', (e) => {
      if (cardTouchTimer && e.touches.length === 1) {
        const dx = Math.abs(e.touches[0].clientX - cardTouchPos.x);
        const dy = Math.abs(e.touches[0].clientY - cardTouchPos.y);
        if (dx > 10 || dy > 10) { clearTimeout(cardTouchTimer); cardTouchTimer = 0; }
      }
    }, { passive: true });
    card.addEventListener('touchend', () => { clearTimeout(cardTouchTimer); cardTouchTimer = 0; });
    card.addEventListener('touchcancel', () => { clearTimeout(cardTouchTimer); cardTouchTimer = 0; });

    wrap.appendChild(card);
  }
  box.appendChild(wrap);
  updateHeader();
}

// ------------------------------------------------------------ 自动滚动
let autoRAF = 0;
let lastT = 0;
let lastStep = 0;

function setAuto(on) {
  S.autoOn = !!on;
  lastStep = 0;
  $('#btnAuto').classList.toggle('on', on);
  $('#mAuto').classList.toggle('on', on);
  const inDrawer = $('#btnAutoInDrawer');
  if (inDrawer) inDrawer.textContent = on ? '停止自动滚动' : '开始自动滚动';
  if (on) {
    lastT = performance.now();
    if (!autoRAF) autoRAF = requestAnimationFrame(tickScroll);
  } else {
    if (autoRAF) cancelAnimationFrame(autoRAF);
    autoRAF = 0;
  }
  updateHeader();
}

function scroller() {
  return document.scrollingElement || document.documentElement;
}

function unlockScroll() {
  const lb = $('#lightbox');
  if (lb && !lb.classList.contains('open') && document.body.style.overflow === 'hidden') {
    document.body.style.overflow = '';
  }
}

let maxCache = 0;
let maxAt = 0;
function scrollMax() {
  const t = performance.now();
  if (maxCache && t - maxAt < 400) return maxCache;
  const sc = scroller();
  maxCache = Math.max(sc.scrollHeight, document.body.scrollHeight, $('#gallery').scrollHeight) - window.innerHeight;
  maxAt = t;
  return maxCache;
}

function tickScroll(now) {
  autoRAF = 0;
  if (!S.autoOn) return;

  const t = typeof now === 'number' ? now : performance.now();
  const dt = Math.min(0.5, Math.max(0, (t - lastT) / 1000));
  lastT = t;

  unlockScroll();

  const sc = scroller();
  const max = scrollMax();
  const before = window.scrollY || sc.scrollTop || 0;

  if (max <= 2) {
    setAuto(false);
    toast('内容高度不足以滚动');
    return;
  }
  if (before >= max - 2) {
    setAuto(false);
    toast('已滚动到底部');
    return;
  }

  if (S.ui.autoMode === 'step') {
    if (!lastStep) lastStep = t;
    if (t - lastStep < S.ui.autoStep * 1000) {
      autoRAF = requestAnimationFrame(tickScroll);
      return;
    }
    lastStep = t;
    maxAt = 0;
    const stepPx = Math.round(window.innerHeight * 0.88);
    window.scrollBy({ top: stepPx, behavior: 'smooth' });
    autoRAF = requestAnimationFrame(tickScroll);
    return;
  }

  window.scrollBy(0, S.ui.autoSpeed * dt);
  const after = window.scrollY || sc.scrollTop || 0;
  if (after === before) {
    sc.scrollTop = Math.min(max, before + Math.max(1, S.ui.autoSpeed * dt));
  }
  if (max - after < 120) maxAt = 0;
  autoRAF = requestAnimationFrame(tickScroll);
}

// ------------------------------------------------------------ 灯箱系统 (Lightbox)
const inLB = () => S.lbIndex >= 0;

let lbUiTimer = 0;
function showLBUI(autoHide) {
  const el2 = $('#lightbox');
  el2.classList.remove('ui-hidden');
  clearTimeout(lbUiTimer);
  // 图片信息面板开着的时候不自动隐藏，不然看到一半就没了
  const panel = $('#lbInfoPanel');
  if (panel && !panel.hidden) return;
  if (autoHide) {
    lbUiTimer = setTimeout(() => el2.classList.add('ui-hidden'), 2000);
  }
}

function toggleLBUI() {
  const el2 = $('#lightbox');
  if (el2.classList.contains('ui-hidden')) showLBUI(true);
  else { el2.classList.add('ui-hidden'); clearTimeout(lbUiTimer); }
}

function openLB(i) {
  if (i < 0 || i >= S.list.length) return;
  if (typeof closeSpeedPop === 'function') closeSpeedPop();
  if (S.autoOn) setAuto(false);
  // 保存打开灯箱前的真实滚动位置
  S.savedScrollY = window.scrollY || document.documentElement.scrollTop || 0;
  S.lbIndex = i;
  S.lbOpenIndex = i;
  S.zoom = 1; S.panX = 0; S.panY = 0;
  S.lbRot = S.ui.rot;
  setOpen('#lightbox', true);
  document.body.style.overflow = 'hidden';
  showLB();
  showLBUI(true);
  recordHistory(S.path, i + 1, S.list.length);
}

function showLB() {
  const it = S.list[S.lbIndex];
  if (!it) return;

  const img = $('#lbImg');
  const img2 = $('#lbImg2');
  const vid = $('#lbVideo');
  const container = $('#lbMediaContainer');
  const infoPanel = $('#lbInfoPanel');
  if (infoPanel) infoPanel.hidden = true;
  if (container) container.classList.toggle('rtl', view() === 'dual' && !!S.ui.dualRtl);

  const isVid = it.v || VID_RE.test(it.n);

  if (isVid) {
    img.hidden = true;
    img2.hidden = true;
    vid.hidden = false;
    vid.src = srcOf(it);
    vid.play().catch(() => { });
  } else {
    if (vid.getAttribute('src')) {
      vid.pause();
      vid.removeAttribute('src');
      vid.load();
    }
    vid.hidden = true;
    img.hidden = false;
    img.src = srcOf(it);

    // 漫画双页模式在灯箱中的支持（封面单页时不拼第二张）
    const isCoverSolo = (S.ui.dualCover !== false && S.lbIndex === 0);
    if (view() === 'dual' && !isCoverSolo && S.lbIndex + 1 < S.list.length) {
      const nextIt = S.list[S.lbIndex + 1];
      if (!nextIt.v && !VID_RE.test(nextIt.n)) {
        img2.hidden = false;
        img2.src = srcOf(nextIt);
      } else {
        img2.hidden = true;
      }
    } else {
      img2.hidden = true;
    }
  }

  $('#lbCount').textContent = (S.lbIndex + 1) + ' / ' + S.list.length;
  $('#lbName').textContent = it.n;
  $('#lbBar').style.width = ((S.lbIndex + 1) / S.list.length * 100) + '%';

  fitLB();
  applyLBTransform();

  // 预取后面 5 张 + 前一张，翻页基本不用等
  for (let k = 1; k <= 5; k++) {
    const n = S.list[S.lbIndex + k];
    if (!n || n.__prefetched || n.v || VID_RE.test(n.n)) continue;
    n.__prefetched = true;
    new Image().src = srcOf(n);
  }
  const prev = S.list[S.lbIndex - 1];
  if (prev && !prev.__prefetched && !prev.v && !VID_RE.test(prev.n)) {
    prev.__prefetched = true;
    new Image().src = srcOf(prev);
  }

  recordHistory(S.path, S.lbIndex + 1, S.list.length);
}

function fitLB() {
  const it = S.list[S.lbIndex];
  const st = $('#lbStage').getBoundingClientRect();
  const img = $('#lbImg');
  if (!it || !st.width || !st.height) return;

  fitLB.lastW = st.width;
  fitLB.lastH = st.height;

  const rot = S.lbRot % 180 !== 0;
  if (!rot) {
    img.style.width = '100%';
    img.style.height = '100%';
    img.style.objectFit = 'contain';
    return;
  }

  const nw = it.w || img.naturalWidth || 0;
  const nh = it.h || img.naturalHeight || 0;
  const ar = (nw > 0 && nh > 0) ? nw / nh : 0.75;
  const boxAR = 1 / ar;
  let vw = st.width;
  let vh = vw / boxAR;
  if (vh > st.height) { vh = st.height; vw = vh * boxAR; }
  img.style.width = vh.toFixed(1) + 'px';
  img.style.height = vw.toFixed(1) + 'px';
  img.style.objectFit = 'fill';
}

function applyLBTransform() {
  const container = $('#lbMediaContainer');
  if (!container) return;
  container.style.transform = 'translate(' + S.panX + 'px,' + S.panY + 'px)'
    + ' rotate(' + S.lbRot + 'deg) scale(' + S.zoom + ')';
}

function lbStep(d) {
  if (!S.list.length) return;
  const stepCount = (view() === 'dual' && $('#lbImg2') && !$('#lbImg2').hidden) ? 2 : 1;
  let n = S.lbIndex + (d * stepCount);

  if (n >= S.list.length) {
    if (d > 0 && S.slideshow && S.ui.playMode === 'next' && !S.ui.recursive) {
      jumpToNextAlbum();
      return;
    }
    n = 0;
  }
  if (n < 0) n = Math.max(0, S.list.length - 1);

  S.lbIndex = n;
  S.zoom = 1; S.panX = 0; S.panY = 0;
  showLB();
}

async function jumpToNextAlbum() {
  try {
    const next = await nextAlbumPath();
    if (!next) {
      S.lbIndex = 0;
      S.zoom = 1; S.panX = 0; S.panY = 0;
      showLB();
      return;
    }
    const keepPlaying = S.slideshow;
    await openDir(next);
    if (!S.list.length) return;
    S.lbIndex = 0;
    S.lbOpenIndex = -1;
    S.zoom = 1; S.panX = 0; S.panY = 0;
    showLB();
    if (keepPlaying) {
      stopSlideshow();
      toggleSlideshow();
    }
    toast('已跳到下一个相册');
  } catch (e) {
    toast('跳转下一册失败：' + e.message);
  }
}

async function nextAlbumPath() {
  if (!S.path) return null;
  const idx = S.path.lastIndexOf('/');
  const parent = idx < 0 ? '' : S.path.slice(0, idx);
  let d;
  try {
    d = await api('/api/list?p=' + encodeURIComponent(parent));
  } catch (e) {
    return null;
  }
  const dirs = (d.dirs || []).filter((x) => x.count > 0);
  if (!dirs.length) return null;
  const cur = dirs.findIndex((x) => x.p === S.path);
  if (cur < 0) return dirs[0].p;
  for (let k = 1; k < dirs.length; k++) {
    const cand = dirs[(cur + k) % dirs.length];
    if (cand.p !== S.path) return cand.p;
  }
  return null;
}

function findCell(idx) {
  const targetItem = S.list[idx];
  const cells = $$('#gallery .cell');
  return cells.find((c) => c.__idx === idx || (targetItem && c.__it === targetItem)) || null;
}

function revealCell(idx) {
  const c = findCell(idx);
  if (!c) return;
  c.scrollIntoView({ block: 'center', behavior: 'smooth' });
  c.classList.add('flash');
  setTimeout(() => c.classList.remove('flash'), 1000);
}

function closeLB() {
  const last = S.lbIndex;
  const moved = last >= 0 && last !== S.lbOpenIndex;
  clearTimeout(lbUiTimer);
  $('#lightbox').classList.remove('ui-hidden');
  setOpen('#lightbox', false);
  document.body.style.overflow = '';
  const vid = $('#lbVideo');
  if (vid) { vid.pause(); vid.src = ''; }
  S.lbIndex = -1;
  stopSlideshow();

  if (moved && last >= 0) {
    setTimeout(() => revealCell(last), 60);
  } else {
    // 退出未切换图片，精准复原打开灯箱前浏览位置
    if (typeof S.savedScrollY === 'number') {
      window.scrollTo({ top: S.savedScrollY, behavior: 'instant' });
    }
    if (last >= 0) {
      setTimeout(() => {
        const c = findCell(last);
        if (c) {
          const r = c.getBoundingClientRect();
          if (r.top < 40 || r.bottom > window.innerHeight - 20) {
            c.scrollIntoView({ block: 'center', behavior: 'smooth' });
          }
        }
      }, 50);
    }
  }
}

// ------------------------------------------------------------ 图片信息面板 (Metadata Inspector)
/**
 * 灯箱里点空白处的统一处理：
 * 信息面板开着就先关它，否则把顶/底信息栏显示出来（2 秒后自动收起）。
 */
function lbClickBlank() {
  const panel = $('#lbInfoPanel');
  if (panel && !panel.hidden) {
    panel.hidden = true;
    showLBUI(true);
    return;
  }
  showLBUI(true);
}

function toggleLBInfo() {
  const panel = $('#lbInfoPanel');
  if (!panel) return;
  panel.hidden = !panel.hidden;
  if (panel.hidden) {
    showLBUI(true);        // 关掉面板后重新开始 2 秒倒计时
    return;
  }
  showLBUI(false);         // 面板开着：信息栏常显，不自动隐藏

  const it = S.list[S.lbIndex];
  if (!it) return;

  const rows = $('#lbInfoRows');
  rows.innerHTML = '';
  const makeRow = (lbl, val) => {
    const r = el('div', 'info-row');
    r.appendChild(el('span', null, lbl));
    r.appendChild(el('span', null, val));
    rows.appendChild(r);
  };

  makeRow('文件名称', it.n);
  makeRow('文件大小', fmtSize(it.s));
  if (it.w && it.h) {
    makeRow('分辨率', it.w + ' × ' + it.h);
    makeRow('比例', (it.w / it.h).toFixed(2));
  }
  if (it.t) makeRow('修改时间', fmtDate(it.t));
  makeRow('缩放级别', Math.round(S.zoom * 100) + '%');
}

// ------------------------------------------------------------ 幻灯片
let slideTimer = 0;
function toggleSlideshow() {
  if (slideTimer) { stopSlideshow(); return; }
  if (!inLB()) {
    if (!S.list.length) return;
    openLB(0);
  }
  if (!inLB()) return;
  S.slideshow = true;
  $('#lbPlay').classList.add('on');
  $('#btnSlideshow').classList.add('on');
  slideTimer = setInterval(() => lbStep(1), S.ui.slideSec * 1000);
}

function stopSlideshow() {
  S.slideshow = false;
  $('#lbPlay').classList.remove('on');
  $('#btnSlideshow').classList.remove('on');
  clearInterval(slideTimer);
  slideTimer = 0;
}

// ------------------------------------------------------------ 全屏沉浸
function toggleFullscreen() {
  const d = document.documentElement;
  const req = d.requestFullscreen || d.webkitRequestFullscreen;
  const isFs = !!(document.fullscreenElement || document.webkitFullscreenElement || S.immersive);

  if (isFs) {
    if (document.exitFullscreen) document.exitFullscreen().catch(() => { });
    else if (document.webkitExitFullscreen) document.webkitExitFullscreen().catch(() => { });
    document.body.classList.remove('fs-mode');
    S.immersive = false;
    $('#btnFullscreen').classList.remove('on');
    $('#fsExit').setAttribute('aria-hidden', 'true');
    return;
  }

  // 进入沉浸模式前先收起抽屉与侧栏，避免残留遮罩盖住图库、点不到图片
  if (typeof closeSettings === 'function') { try { closeSettings(); } catch (e) { } }
  ['#transferDrawer', '#dshDrawer', '#sidebar'].forEach((sel) => {
    const el2 = $(sel);
    if (el2) el2.classList.remove('open');
  });
  ['#transferScrim', '#dshScrim', '#scrim'].forEach((sel) => {
    const el2 = $(sel);
    if (el2) el2.classList.remove('on');
  });

  document.body.classList.add('fs-mode');
  S.immersive = true;
  $('#btnFullscreen').classList.add('on');
  $('#fsExit').setAttribute('aria-hidden', 'false');
  if (req) {
    req.call(d).catch(() => { });
  }
}
