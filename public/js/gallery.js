/* ============================================================
   本地图库 · 前端 ／ gallery —— 看图
   打开目录、列表渲染、懒加载、空状态、自动滚动、灯箱
   依赖 core.js 里的 S / $ / el 等。
   ============================================================ */
'use strict';
// ------------------------------------------------------------ 打开目录
let openSeq = 0;

function syncURL(p, replace) {
  try {
    const u = new URL(location.href);
    if (p) u.searchParams.set('p', p); else u.searchParams.delete('p');
    const st = { p: p || '' };
    if (replace) history.replaceState(st, '', u);
    else history.pushState(st, '', u);
  } catch (e) { }
}

async function openDir(p, opts) {
  opts = opts || {};
  const seq = ++openSeq;
  unlockScroll();
  S.path = p || '';
  S.local = false;
  // 换目录时把搜索词清掉，否则进新相册会直接显示「没有匹配的图片」
  if (S.q) { S.q = ''; const qi = $('#q'); if (qi) qi.value = ''; }
  if (opts.history !== false) syncURL(S.path, opts.replace);
  markActive();

  if (!S.cfgLoaded) { renderEmpty('cfg-error', S.cfgError); return; }
  if (!S.rootPath) { renderEmpty(S.rootMissing ? 'root-missing' : 'no-root'); return; }

  try {
    const qs = '/api/list?p=' + encodeURIComponent(S.path) + (S.ui.recursive ? '&recursive=1' : '');
    const d = await api(qs);
    if (seq !== openSeq) return;

    S.dirs = d.dirs || [];
    S.items = d.files || [];
    render();
    markActive();
    renderTree();
    if (d.truncated) toast('文件太多，只加载了前 ' + S.items.length + ' 张');

    // 只有「点进一个纯目录壳」才自动往下钻；图库根目录永远停在相册列表页，
    // 否则相册墙永远看不到，点「根目录」也会被弹回最大的那个相册。
    if (!S.items.length && S.dirs.length && S.path && opts.auto !== false) {
      const target = await findGalleryDir(S.dirs, 0);
      if (target && target !== S.path) {
        openDir(target, { auto: false, replace: true });   // 同步 URL，刷新/分享才对得上
        return;
      }
    }
    if (!S.items.length && S.dirs.length) renderFolders();
    else if (!S.items.length) renderEmpty('no-image');
  } catch (e) {
    if (e.status === 409) {
      S.rootPath = '';
      // 目录可能是在运行中被删/断开的：回读一次配置，别一律当成「还没选目录」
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

// ------------------------------------------------------------ 空状态
function renderEmpty(kind, msg) {
  const box = $('#empty');
  box.innerHTML = '';
  box.hidden = false;
  $('#gallery').innerHTML = '';
  S.list = [];

  if (kind === 'no-root') {
    box.appendChild(el('div', 'e1', '还没有选择图库目录'));
    box.appendChild(el('div', 'e2', '选一个放图片的文件夹。选择会记在 gallery/config.json，下次打开直接用。'));
    const b = el('button', 'btn primary', '选择图库目录');
    b.addEventListener('click', () => openPicker(''));
    box.appendChild(b);
  } else if (kind === 'cfg-error') {
    box.appendChild(el('div', 'e1', '读不到服务端配置'));
    box.appendChild(el('div', 'e2', msg || '请确认服务还在运行'));
    const b = el('button', 'btn primary', '重新加载');
    b.addEventListener('click', () => location.reload());
    box.appendChild(b);
    // config.json 被写坏（比如记事本存成了带 BOM 的 UTF-8）时，重选一次目录就能覆盖修复
    const b2 = el('button', 'btn', '重新选择图库目录');
    b2.style.marginLeft = '8px';
    b2.addEventListener('click', () => openPicker(''));
    box.appendChild(b2);
  } else if (kind === 'root-missing') {
    box.appendChild(el('div', 'e1', '上次用的图库目录现在打不开'));
    box.appendChild(el('div', 'e2', S.configuredRoot || ''));
    const b1 = el('button', 'btn primary', '重新选择图库目录');
    b1.addEventListener('click', () => openPicker(''));
    box.appendChild(b1);
    const b2 = el('button', 'btn', '清空这个设置');
    b2.style.marginLeft = '8px';
    b2.addEventListener('click', async () => {
      try {
        await saveConfig({ root: '' });
        S.rootPath = ''; S.configuredRoot = ''; S.rootMissing = false;
        renderEmpty('no-root');
      } catch (e) { toast('清空失败：' + e.message); }
    });
    box.appendChild(b2);
  } else if (kind === 'error') {
    box.appendChild(el('div', 'e1', '加载失败'));
    box.appendChild(el('div', 'e2', msg || ''));
    const b = el('button', 'btn', '重试');
    b.addEventListener('click', () => openDir(S.path));
    box.appendChild(b);
  } else if (kind === 'no-image') {
    box.appendChild(el('div', 'e1', '这个文件夹里没有图片'));
    box.appendChild(el('div', 'e2', '把图片放进来后刷新，或直接把文件夹拖进页面（仅本机可见）。'));
  } else {
    box.appendChild(el('div', 'e1', '空目录'));
  }
  updateHeader();
}

// ------------------------------------------------------------ 渲染
function filtered() {
  const q = S.q.trim().toLowerCase();
  if (!q) return S.items;
  return S.items.filter((it) => it.n.toLowerCase().indexOf(q) >= 0);
}

function applyCellBox(c) {
  const it = c.__it;
  const ph = c.querySelector('.ph');
  const im = c.__img;
  if (!ph || !im || !it) return;
  const single = view() === 'single';
  // 单列固定按原图比例（不拉伸），网格才听设置
  const f = single ? 'auto' : S.ui.fit;
  const a = aspectOf(it);
  const cw = c.__cw || 240;

  // 180°：盒子比例不变，只要把图翻过来（原来这里被漏掉，180° 完全不生效）
  if (S.ui.rot === 180) {
    ph.style.aspectRatio = String(a);
    ph.style.height = '';
    ph.style.minHeight = '';
    im.style.position = 'absolute';
    im.style.width = '100%';
    im.style.height = '100%';
    im.style.objectFit = (f === 'auto') ? 'cover' : f;
    im.style.transform = 'translate(-50%,-50%) rotate(180deg)';
    return;
  }

  // 旋转：必须用绝对定位 + px 盒子，按旋转后的真实比例算
  if (S.ui.rot % 180 !== 0) {
    const bh = cw * a;
    ph.style.aspectRatio = '';
    ph.style.height = bh.toFixed(2) + 'px';
    im.style.position = '';
    im.style.width = bh.toFixed(2) + 'px';
    im.style.height = cw.toFixed(2) + 'px';
    im.style.objectFit = 'fill';
    im.style.transform = 'translate(-50%,-50%) rotate(' + S.ui.rot + 'deg)';
    return;
  }

  // 多列 + 图片缩放：格子按原图比例，只把图片放大/缩小
  if (view() === 'two') {
    const k = Math.max(0.6, Math.min(1.5, (S.ui.twoH || 100) / 100));
    ph.style.aspectRatio = String(a);
    ph.style.height = '';
    im.style.position = 'absolute';
    im.style.width = '100%';
    im.style.height = '100%';
    im.style.objectFit = 'cover';
    im.style.transform = 'translate(-50%,-50%) scale(' + k + ')';
    return;
  }

  // 其余：满格铺排
  ph.style.height = '';
  ph.style.minHeight = '';
  ph.style.aspectRatio = (f === 'auto') ? String(a) : '3 / 4';
  im.style.position = 'absolute';
  im.style.width = '100%';
  im.style.height = '100%';
  im.style.objectFit = (f === 'auto') ? 'cover' : f;
  im.style.transform = 'translate(-50%,-50%)';
}

function applyBoxes() {
  const cells = $$('#gallery .cell');
  if (!cells.length) return;
  const cw = cells[0].getBoundingClientRect().width || 240;
  for (const c of cells) { c.__cw = cw; applyCellBox(c); }
}

function loadCell(c) {
  const im = c.__img;
  if (!im) return;
  if (S.pending) S.pending.delete(c);
  if (im.getAttribute('src')) return;
  im.src = srcOf(c.__it);
}

function scheduleSweep() {
  if (scheduleSweep.raf) return;
  scheduleSweep.raf = requestAnimationFrame(() => {
    scheduleSweep.raf = 0;
    sweepNow();
    // 轮询可能已经自己停了，滚动/缩放时再叫醒一次
    if (!sweepTimer && S.pending && S.pending.size) startSweepLoop();
  });
}

function sweepNow() {
  if (!S.pending || !S.pending.size) return;
  const vh = window.innerHeight || 800;
  for (const c of Array.from(S.pending)) {
    const r = c.getBoundingClientRect();
    if (r.width === 0 && r.height === 0) { loadCell(c); continue; }
    if (r.top < vh * 2.5 && r.bottom > -vh * 1.5) loadCell(c);
  }
}

let sweepTimer = 0;
/**
 * 视口外还没加载的图靠这个轮询补。
 * 关键：用户不滚动就不会有新图需要加载，所以连续几轮没有进展就停下，等 scroll / resize
 * 再唤醒；否则图一多就变成每 600ms 对上千个节点做 getBoundingClientRect，纯白烧 CPU。
 */
function startSweepLoop() {
  clearInterval(sweepTimer);
  sweepTimer = 0;
  if (!S.pending || !S.pending.size) return;
  let lastSize = S.pending.size;
  let idle = 0;
  sweepTimer = setInterval(() => {
    if (!S.pending || !S.pending.size) { clearInterval(sweepTimer); sweepTimer = 0; return; }
    sweepNow();
    if (S.pending.size === lastSize) {
      if (++idle >= 4) { clearInterval(sweepTimer); sweepTimer = 0; }
    } else {
      lastSize = S.pending.size;
      idle = 0;
    }
  }, 600);
}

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
    ph.appendChild(el('div', 'ph-fail', '加载失败'));
    im.remove();
    c.__img = null;
  }, { once: true });

  ph.appendChild(im);
  c.append(ph, badge);
  c.__it = it;
  c.__img = im;
  c.__idx = idx;
  c.addEventListener('click', () => openLB(c.__idx));
  return c;
}

function render() {
  const g = $('#gallery');
  const box = $('#empty');
  g.innerHTML = '';
  box.hidden = true;
  box.innerHTML = '';

  S.list = filtered();
  S.list.forEach((it, i) => { it.__idx = i; });

  if (!S.list.length) {
    if (S.items.length) {
      box.hidden = false;
      box.appendChild(el('div', 'e1', '没有匹配的图片'));
      box.appendChild(el('div', 'e2', '换个关键词试试'));
      updateHeader();
    } else {
      renderEmpty('no-image');
    }
    return;
  }

  let lastFolder = null;
  const frag = document.createDocumentFragment();

  // 多列模式：左右横排。第 1 张进第 1 列、第 2 张进第 2 列、第 3 张回第 1 列……
  // 换相册（group-head）时重新开一组列，保证每册都从第一列开始。
  const two = view() === 'two';
  const nCols = Math.max(2, Math.min(6, S.ui.twoCols || 2));
  let cols = null;
  let colEls = [];
  let ci = 0;
  const openCols = () => {
    cols = el('div', 'cols');
    colEls = [];
    for (let c = 0; c < nCols; c++) {
      const box = el('div', 'col');
      colEls.push(box);
      cols.appendChild(box);
    }
    frag.appendChild(cols);
    ci = 0;
  };

  S.list.forEach((it, i) => {
    if (S.ui.recursive || S.local) {
      const f = it.f == null ? '' : it.f;
      if (f !== lastFolder) {
        lastFolder = f;
        const head = el('div', 'group-head');
        head.appendChild(el('span', null, f ? f.split('/').pop() : currentLabel()));
        const cnt = S.list.filter((x) => (x.f == null ? '' : x.f) === f).length;
        head.appendChild(el('span', 'ct', cnt + ' 张'));
        frag.appendChild(head);
        if (two) cols = null;          // 新相册从第一列重新排
      }
    }
    if (two) {
      if (!cols) openCols();
      colEls[ci % nCols].appendChild(cellEl(it, i));
      ci++;
    } else {
      frag.appendChild(cellEl(it, i));
    }
  });
  g.appendChild(frag);
  S._rendered = true;

  applyBoxes();
  S.pending = new Set($$('#gallery .cell'));
  Array.from(S.pending).slice(0, 8).forEach(loadCell);
  scheduleSweep();
  startSweepLoop();
  updateHeader();
}

function renderFolders() {
  const box = $('#empty');
  box.hidden = false;
  box.innerHTML = '';
  const wrap = el('div', 'folders');
  for (const d of S.dirs) {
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
    const meta = el('div', 'fcm');
    meta.appendChild(el('div', 'fcn', d.n));
    const info = [];
    if (d.count) info.push(d.count + ' 张');
    if (d.sub) info.push(d.sub + ' 个子目录');
    meta.appendChild(el('div', 'fcc', info.join(' \u00b7 ') || '空'));
    card.append(v, meta);
    card.addEventListener('click', () => openDir(d.p));
    wrap.appendChild(card);
  }
  box.appendChild(wrap);
  updateHeader();
}

// ------------------------------------------------------------ 自动滚动
let autoTimer = 0;
let lastT = 0;

let lastStep = 0;

// ---------------- 长按唤出滚动调节 ----------
function syncSpeedPop() {
  $('#popSpeed').value = S.ui.autoSpeed;
  $('#popSpeedV').textContent = S.ui.autoSpeed + ' px/s';
  $('#popStep').value = S.ui.autoStep;
  $('#popStepV').textContent = S.ui.autoStep + ' s';
  $('#popSlide').value = S.ui.slideSec;
  $('#popSlideV').textContent = S.ui.slideSec + ' s';
  const stepMode = S.ui.autoMode === 'step';
  $('#popSpeed').style.opacity = stepMode ? '.3' : '1';
  $('#popStep').style.opacity = stepMode ? '1' : '.3';
  const tc = S.ui.twoCols || 2;
  $$('#popColsSeg .pseg').forEach((b) => b.classList.toggle('on', Number(b.dataset.c) === tc));
  $('#popTwoH').value = S.ui.twoH || 100;
  $('#popTwoHV').textContent = (S.ui.twoH || 100) + '%';
  const m = $('#popMode');
  if (m) {
    m.textContent = stepMode
      ? '当前：按间隔跳，每 ' + S.ui.autoStep + ' 秒翻一屏'
      : '当前：连续滚动，' + S.ui.autoSpeed + ' px/s';
  }
}

let popOutside = null;
let popArmTimer = 0;

function openSpeedPop(anchor) {
  const pop = $('#speedPop');
  syncSpeedPop();
  // 列数 / 双列这两行只跟「多列」按钮有关，从 ⬇ 或 ▶ 长按弹出来时不该出现
  const isTwo = anchor && anchor.id === 'btnTwo';
  const colsRow = $('#popColsRow');
  const twoRow = $('#popTwoRow');
  if (colsRow) colsRow.hidden = !isTwo;
  if (twoRow) twoRow.hidden = !isTwo;
  pop.hidden = false;

  const r = anchor.getBoundingClientRect();
  const pw = pop.offsetWidth;
  const ph = pop.offsetHeight;
  let left = r.left + r.width / 2 - pw / 2;
  left = Math.max(8, Math.min(window.innerWidth - pw - 8, left));
  let top = r.bottom + 8;
  if (top + ph > window.innerHeight - 8) top = r.top - ph - 8;
  pop.style.left = Math.round(left) + 'px';
  pop.style.top = Math.round(Math.max(8, top)) + 'px';

  clearTimeout(popArmTimer);
  if (popOutside) document.removeEventListener('pointerdown', popOutside, true);
  popOutside = (ev) => {
    if (!pop.contains(ev.target) && ev.target !== anchor && !anchor.contains(ev.target)) closeSpeedPop();
  };
  popArmTimer = setTimeout(() => document.addEventListener('pointerdown', popOutside, true), 60);
}

function closeSpeedPop() {
  $('#speedPop').hidden = true;
  if (popOutside) {
    document.removeEventListener('pointerdown', popOutside, true);
    popOutside = null;
  }
}

function setAuto(on) {
  S.autoOn = !!on;
  lastStep = 0;
  $('#btnAuto').classList.toggle('on', on);
  $('#mAuto').classList.toggle('on', on);
  const inDrawer = $('#btnAutoInDrawer');
  if (inDrawer) inDrawer.textContent = on ? '停止自动滚动' : '开始自动滚动';
  if (on) {
    lastT = performance.now();
    if (!autoTimer) autoTimer = setInterval(tickScroll, 16);
  } else {
    clearInterval(autoTimer);
    autoTimer = 0;
  }
  updateHeader();
}

/** 页面滚动容器（有的场景滚动发生在 html 而不是 window 上） */
function scroller() {
  return document.scrollingElement || document.documentElement;
}

/** 灯箱关着的时候，绝不允许 body 被 overflow:hidden 锁住 */
function unlockScroll() {
  const lb = $('#lightbox');
  if (lb && lb.hidden && document.body.style.overflow === 'hidden') {
    document.body.style.overflow = '';
  }
}

function tickScroll() {
  if (!S.autoOn) { clearInterval(autoTimer); autoTimer = 0; return; }

  const now = performance.now();
  const dt = Math.min(0.5, (now - lastT) / 1000);
  lastT = now;

  unlockScroll();

  const el = scroller();
  const max = Math.max(el.scrollHeight, document.body.scrollHeight, $('#gallery').scrollHeight) - window.innerHeight;
  const before = window.scrollY || el.scrollTop || 0;

  if (max <= 2) {
    setAuto(false);
    toast('内容不够长（高 ' + Math.round(el.scrollHeight) + ' / 视口 ' + window.innerHeight + '）');
    return;
  }
  if (before >= max - 2) { setAuto(false); toast('到底了'); return; }

  if (S.ui.autoMode === 'step') {
    if (!lastStep) { lastStep = now; return; }
    if (now - lastStep < S.ui.autoStep * 1000) return;
    lastStep = now;
    const stepPx = view() === 'single'
      ? Math.round(window.innerHeight * 0.94)   // 单列一张图基本占满一屏
      : Math.round(window.innerHeight * 0.86);
    window.scrollBy({ top: stepPx, behavior: 'smooth' });
    // 平滑滚动是异步的，这里必须直接返回：下面的兜底会写 scrollTop，
    // 一写就把动画掐掉，结果每轮只挪一两像素 —— 「按间隔跳」形同失效。
    return;
  }

  window.scrollBy(0, S.ui.autoSpeed * dt);

  // 兜底：如果 window.scrollBy 没生效，直接写 scrollTop（只在连续滚动模式下用）
  const after = window.scrollY || el.scrollTop || 0;
  if (after === before) {
    el.scrollTop = Math.min(max, before + Math.max(1, S.ui.autoSpeed * dt));
  }
}

// ------------------------------------------------------------ 灯箱
const inLB = () => S.lbIndex >= 0;

let lbUiTimer = 0;
function showLBUI(autoHide) {
  const el2 = $('#lightbox');
  el2.classList.remove('ui-hidden');
  clearTimeout(lbUiTimer);
  if (autoHide) {
    lbUiTimer = setTimeout(() => el2.classList.add('ui-hidden'), 4000);
  }
}
function toggleLBUI() {
  const el2 = $('#lightbox');
  if (el2.classList.contains('ui-hidden')) showLBUI(true);
  else { el2.classList.add('ui-hidden'); clearTimeout(lbUiTimer); }
}

function openLB(i) {
  if (i < 0 || i >= S.list.length) return;
  closeSpeedPop();
  S.lbIndex = i;
  S.lbOpenIndex = i;          // 用来判断关掉时要不要跳回列表位置
  S.zoom = 1; S.panX = 0; S.panY = 0;
  S.lbRot = S.ui.rot;
  $('#lightbox').hidden = false;
  document.body.style.overflow = 'hidden';
  showLB();
  showLBUI(true);
  try {
    if (!localStorage.getItem('gallery-lb-tip')) {
      localStorage.setItem('gallery-lb-tip', '1');
      setTimeout(() => toast('点一下画面显示 / 隐藏控件，右上角 ✕ 关闭'), 500);
    }
  } catch (e) { }
}

function showLB() {
  const it = S.list[S.lbIndex];
  if (!it) return;
  const img = $('#lbImg');
  img.style.opacity = '';
  img.style.transition = '';
  img.classList.add('instant');
  img.__for = it;
  img.onload = () => {
    if (img.naturalWidth && img.naturalHeight) {
      it.w = img.naturalWidth;
      it.h = img.naturalHeight;
    }
  };
  img.src = srcOf(it);
  requestAnimationFrame(() => img.classList.remove('instant'));
  $('#lbCount').textContent = (S.lbIndex + 1) + ' / ' + S.list.length;
  $('#lbName').textContent = it.n;
  $('#lbBar').style.width = ((S.lbIndex + 1) / S.list.length * 100) + '%';
  fitLB();
  applyLBTransform();
  [S.lbIndex - 1, S.lbIndex + 1].forEach((k) => {
    const n = S.list[k];
    if (n) { const p = new Image(); p.src = srcOf(n); }
  });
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
    // 永远是「等比放到最大 + 完整可见」：一边贴满，另一边留黑边，既不裁也不变形
    img.style.width = '100%';
    img.style.height = '100%';
    img.style.objectFit = 'contain';
    return;
  }

  // 旋转 90/270：按旋转后的真实比例算框，再把框放到最大
  // 优先用服务端量好的尺寸：src 刚换掉时 img.naturalWidth 还是上一张的值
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
  $('#lbImg').style.transform = 'translate(-50%,-50%) translate(' + S.panX + 'px,' + S.panY + 'px)'
    + ' rotate(' + S.lbRot + 'deg) scale(' + S.zoom + ')';
}

function lbStep(d) {
  if (!S.list.length) return;
  let n = S.lbIndex + d;

  if (n >= S.list.length) {
    // 幻灯片播到最后一页：按设置决定循环还是跳下一册
    if (d > 0 && S.slideshow && S.ui.playMode === 'next' && !S.ui.recursive) {
      jumpToNextAlbum();
      return;
    }
    n = 0;
  }
  if (n < 0) n = S.list.length - 1;

  S.lbIndex = n;
  S.zoom = 1; S.panX = 0; S.panY = 0;
  showLB();
}

/** 找同级的下一个「有图」的相册（文件夹），没有就返回 null */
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
  return null;   // 只有自己
}

let albumJumping = false;

async function jumpToNextAlbum() {
  if (albumJumping) return;
  albumJumping = true;
  try {
    const next = await nextAlbumPath();
    if (!next) {           // 没有下一册，回到本册第一张继续播
      S.lbIndex = 0;
      S.zoom = 1; S.panX = 0; S.panY = 0;
      showLB();
      return;
    }
    const keepPlaying = S.slideshow;
    await openDir(next);
    if (!S.list.length) return;
    S.lbIndex = 0;
    S.lbOpenIndex = -1;       // 换册了，关灯箱时一定要重新定位
    S.zoom = 1; S.panX = 0; S.panY = 0;
    showLB();
    if (keepPlaying) {
      stopSlideshow();
      toggleSlideshow();
    }
    toast('已跳到下一个相册');
  } catch (e) {
    toast('跳转失败：' + e.message);
  } finally {
    albumJumping = false;
  }
}

function closeLB() {
  const last = S.lbIndex;
  const moved = last >= 0 && last !== S.lbOpenIndex;
  try { document.dispatchEvent(new Event('lb:reset')); } catch (e) { }
  clearTimeout(lbUiTimer);
  $('#lightbox').classList.remove('ui-hidden');
  $('#lightbox').hidden = true;
  document.body.style.overflow = '';
  S.lbIndex = -1;
  stopSlideshow();
  // 幻灯片/翻页看到哪张，关掉后就滚到列表里的那一张
  if (moved && last >= 0) {
    setTimeout(() => revealCell(last), 80);
  }
  if (S.lbFullscreen) {
    S.lbFullscreen = false;
    const ex = document.exitFullscreen || document.webkitExitFullscreen;
    if (ex && (document.fullscreenElement || document.webkitFullscreenElement)) {
      try { ex.call(document); } catch (e) { }
    }
  }
}

/** 把列表滚到第 idx 张，并闪一下作为定位提示 */
function revealCell(idx) {
  const cells = $$('#gallery .cell');
  const c = cells[idx];
  if (!c) return;
  const bar = parseInt(getComputedStyle(document.documentElement).getPropertyValue('--topbar-h'), 10) || 48;
  const rect = c.getBoundingClientRect();
  const target = Math.max(0, window.scrollY + rect.top - bar - 6);
  const far = Math.abs(target - window.scrollY) > window.innerHeight * 2.5;
  window.scrollTo({ top: target, behavior: far ? 'auto' : 'smooth' });
  c.classList.add('flash');
  setTimeout(() => c.classList.remove('flash'), 950);
}

/** 手机底栏的上一屏 / 下一屏：整屏滚动，单列模式下正好一张图 */
function pageScroll(dir) {
  const step = Math.round(window.innerHeight * (view() === 'single' ? 0.94 : 0.86));
  window.scrollBy({ top: dir * step, behavior: 'smooth' });
}

/** 全屏：顶栏 ⛶、灯箱 ⛶、F 键共用一套（带 webkit 前缀，iOS 上不会抛 TypeError） */
function toggleFullscreen() {
  const d = document.documentElement;
  const req = d.requestFullscreen || d.webkitRequestFullscreen;
  const exit = document.exitFullscreen || document.webkitExitFullscreen;
  const active = document.fullscreenElement || document.webkitFullscreenElement;
  if (!active) {
    if (!req) { toast('这个浏览器不支持网页全屏，可以用「添加到主屏幕」'); return; }
    try { Promise.resolve(req.call(d)).catch(() => toast('全屏被拒绝')); } catch (e) { toast('全屏被拒绝'); }
  } else if (exit) {
    try { Promise.resolve(exit.call(document)).catch(() => { }); } catch (e) { }
  }
}

let slideTimer = 0;
function toggleSlideshow() {
  if (slideTimer) { stopSlideshow(); return; }
  if (!inLB()) {
    if (!S.list.length) return;      // 空列表别开一个空转的定时器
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
