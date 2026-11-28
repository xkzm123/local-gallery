'use strict';
/* ============================================================
   本地图库 · 阅读器（小说 TXT / PDF）
   - 按需加载：进入书库或打开书时才下载本文件
   - 独立覆盖层，不复用灯箱，不触碰现有浏览路径
   ============================================================ */

const RD_BOOKS = '::books';
const RD_PDFS = '::pdfs';
const RD_FAV_PREFIX = '::doc:';
const RD_PREF_KEY = 'lg_reader_prefs';

const RD = {
  ready: false,
  open: false,
  kind: '',
  path: '',
  name: '',
  meta: null,
  chapters: [],
  ci: 0,
  enc: 'utf-8',
  bomLen: 0,
  txtToken: 0,
  txtText: '',
  pdfLib: null,
  pdf: null,
  pdfPages: 0,
  pdfPage: 1,
  pdfBaseW: 0,
  pdfBaseH: 0,
  pdfScale: 1,
  pdfZoom: 1,
  pdfFit: 'page',
  pdfRendered: new Set(),
  pdfObserver: null,
  saveTimer: 0,
  scrollTimer: 0,
  prefs: { fs: 18, lh: 1.9, theme: 'default' },
};

/* ------------------------------------------------------------ 偏好 */
function rdLoadPrefs() {
  try {
    const raw = localStorage.getItem(RD_PREF_KEY);
    if (raw) Object.assign(RD.prefs, JSON.parse(raw) || {});
  } catch (e) { }
}
function rdSavePrefs() {
  try { localStorage.setItem(RD_PREF_KEY, JSON.stringify(RD.prefs)); } catch (e) { }
}

/* ------------------------------------------------------------ DOM */
function rdEnsureDom() {
  if (RD.ready) return;
  if (!document.querySelector('link[href="/reader.css"]')) {
    const css = document.createElement('link');
    css.rel = 'stylesheet';
    css.href = '/reader.css';
    document.head.appendChild(css);
  }
  const wrap = document.createElement('div');
  wrap.id = 'reader';
  wrap.className = 'reader';
  wrap.hidden = true;
  wrap.innerHTML = [
    '<header class="rd-top">',
    '  <button class="rd-btn" data-rd="back" title="返回书库 (Esc)" aria-label="返回书库">←</button>',
    '  <div class="rd-title"><b id="rdName"></b><span id="rdSub"></span></div>',
    '  <button class="rd-btn" data-rd="fit" id="rdFitBtn" title="适页 / 适宽" hidden>适页</button>',
    '  <button class="rd-btn" data-rd="toc" title="目录">目录</button>',
    '  <button class="rd-btn" data-rd="fav" title="收藏这本书">☆</button>',
    '  <button class="rd-btn" data-rd="font" title="排版">Aa</button>',
    '  <button class="rd-btn" data-rd="close" title="关闭" aria-label="关闭">✕</button>',
    '</header>',
    '<div class="rd-body">',
    '  <aside class="rd-toc" id="rdToc" hidden></aside>',
    '  <div class="rd-stage" id="rdStage"></div>',
    '</div>',
    '<footer class="rd-bar" id="rdBar">',
    '  <button class="rd-btn" data-rd="prev" title="上一页 / 上一章">‹</button>',
    '  <input class="rd-range" id="rdRange" type="range" min="1" max="1" value="1" aria-label="阅读进度">',
    '  <span class="rd-pager" id="rdPager">1 / 1</span>',
    '  <button class="rd-btn" data-rd="next" title="下一页 / 下一章">›</button>',
    '</footer>',
    '<div class="rd-panel" id="rdPanel" hidden>',
    '  <div class="rd-panel-row"><span>字号</span><button class="rd-btn" data-rd="fsDown">A−</button><b id="rdFs">18</b><button class="rd-btn" data-rd="fsUp">A+</button></div>',
    '  <div class="rd-panel-row"><span>行距</span><button class="rd-btn" data-rd="lhDown">紧</button><button class="rd-btn" data-rd="lhUp">松</button></div>',
    '  <div class="rd-panel-row"><span>背景</span>',
    '    <button class="rd-btn" data-rd="theme" data-theme-v="default">默认</button>',
    '    <button class="rd-btn" data-rd="theme" data-theme-v="sepia">米黄</button>',
    '    <button class="rd-btn" data-rd="theme" data-theme-v="night">夜间</button>',
    '  </div>',
    '</div>',
  ].join('');
  document.body.appendChild(wrap);

  wrap.addEventListener('click', rdOnClick);
  const stage = wrap.querySelector('#rdStage');
  stage.addEventListener('scroll', rdOnScroll, { passive: true });
  const range = wrap.querySelector('#rdRange');
  range.addEventListener('input', () => {
    const v = Number(range.value) || 1;
    if (RD.kind === 'pdf') {
      const next = Math.max(1, Math.min(RD.pdfPages, v));
      const holder = stage.querySelector('.rd-page[data-page="' + next + '"]');
      if (holder) stage.scrollTop = Math.max(0, holder.offsetTop - 8);
      RD.pdfPage = next;
      rdSyncPager();
      rdSaveProgress({ k: 'pdf', page: next, total: RD.pdfPages });
    } else if (RD.chapters.length) {
      const next = Math.max(0, Math.min(RD.chapters.length - 1, v - 1));
      if (next === RD.ci) return;
      RD.ci = next;
      rdRenderToc();
      rdLoadChapter(next, 0);
    }
  });
  window.addEventListener('keydown', rdOnKey, true);
  window.addEventListener('resize', rdOnResize);

  RD.ready = true;
}

function rdOnClick(ev) {
  const btn = ev.target.closest('[data-rd]');
  if (!btn) return;
  const act = btn.dataset.rd;
  if (act === 'theme') { rdSetTheme(btn.dataset.themeV); return; }
  switch (act) {
    case 'back':
    case 'close': closeReader(); break;
    case 'toc': rdToggleToc(); break;
    case 'fav': rdToggleFav(); break;
    case 'font': rdToggleFontPanel(); break;
    case 'prev': rdStep(-1); break;
    case 'next': rdStep(1); break;
    case 'fit': rdToggleFit(); break;
    case 'fsUp': rdSetFont(RD.prefs.fs + 1); break;
    case 'fsDown': rdSetFont(RD.prefs.fs - 1); break;
    case 'lhUp': rdSetLh(RD.prefs.lh + 0.1); break;
    case 'lhDown': rdSetLh(RD.prefs.lh - 0.1); break;
  }
}

function rdOnResize() {
  if (!RD.open || RD.kind !== 'pdf' || !RD.pdf) return;
  clearTimeout(RD.scrollTimer);
  RD.scrollTimer = setTimeout(() => rdPdfLayout(true), 220);
}

function rdToggleFit() {
  if (RD.kind !== 'pdf') return;
  RD.pdfFit = RD.pdfFit === 'page' ? 'width' : 'page';
  const btn = $('#rdFitBtn');
  if (btn) btn.textContent = RD.pdfFit === 'page' ? '适页' : '适宽';
  rdPdfLayout(true);
}

/* ------------------------------------------------------------ 书库列表 */

/** gallery.js 在 openDir 里调用：渲染小说 / PDF 书库 */
async function renderDocGrid(kindPath) {
  rdEnsureDom();
  const kind = kindPath === RD_PDFS ? 'pdf' : 'txt';
  const box = $('#empty');
  const gal = $('#gallery');
  if (!box) return;
  if (gal) gal.innerHTML = '';
  S.items = [];
  S.dirs = [];
  S.list = [];
  box.hidden = false;
  box.innerHTML = '';
  box.appendChild(el('div', 'e1', kind === 'pdf' ? '正在扫描 PDF…' : '正在扫描小说…'));

  let data;
  try {
    data = await api('/api/docs?kind=' + kind);
  } catch (e) {
    box.innerHTML = '';
    box.appendChild(el('div', 'e1', '书库读取失败'));
    box.appendChild(el('div', 'e2', e.message || ''));
    updateHeader();
    return;
  }

  box.innerHTML = '';
  if (!data.items || !data.items.length) {
    box.appendChild(el('div', 'e1', kind === 'pdf' ? '还没有 PDF' : '还没有小说'));
    box.appendChild(el('div', 'e2', '把 .' + (kind === 'pdf' ? 'pdf' : 'txt') + ' 文件放进图库目录下的任意子文件夹，这里会自动聚合。'));
    updateHeader();
    return;
  }

  // 书库内独立筛选，不占用顶栏的 S.q
  const bar = el('div', 'doc-filter');
  const input = el('input');
  input.type = 'search';
  input.placeholder = '筛选书名…';
  input.value = S.docQ || '';
  input.autocomplete = 'off';
  bar.appendChild(input);
  box.appendChild(bar);

  const grid = el('div', 'docgrid');
  box.appendChild(grid);

  const draw = (q) => {
    grid.innerHTML = '';
    const kw = String(q || '').trim().toLowerCase();
    const list = kw ? data.items.filter((it) => (it.n + ' ' + it.dir).toLowerCase().includes(kw)) : data.items;
    if (!list.length) {
      grid.appendChild(el('div', 'rd-msg', '没有匹配的书'));
      return;
    }
    for (const it of list) grid.appendChild(rdDocCard(it, kind));
  };
  draw(input.value);
  input.addEventListener('input', () => {
    S.docQ = input.value;
    clearTimeout(renderDocGrid._t);
    renderDocGrid._t = setTimeout(() => draw(input.value), 120);
  });

  if (data.truncated) box.appendChild(el('div', 'e2', '文件过多，只显示前 ' + data.items.length + ' 个'));
  updateHeader();
}

function rdDocCard(it, kind) {
  const card = el('div', 'fc doc-card');
  const v = el('div', 'fcv');
  v.appendChild(el('div', 'doc-ico', kind === 'pdf' ? '📄' : '📖'));
  v.appendChild(el('span', 'doc-badge', rdSize(it.s)));
  const meta = el('div', 'fcm');
  meta.appendChild(el('div', 'fcn', it.n.replace(/\.(txt|pdf)$/i, '')));
  const info = el('div', 'fcc');
  info.appendChild(el('span', '', it.dir || '根目录'));
  const prog = rdProgressText(it.p, kind);
  if (prog) info.appendChild(el('span', 'doc-progress', prog));
  meta.appendChild(info);
  card.append(v, meta);
  card.addEventListener('click', () => openReader(it.p));
  return card;
}

function rdProgressText(p, kind) {
  const b = (S.books || {})[p];
  if (!b) return '';
  if (kind === 'pdf') return b.page ? b.page + '/' + (b.total || '?') + ' 页' : '';
  if (typeof b.c === 'number') {
    const pct = Math.round((b.r || 0) * 100);
    return '第 ' + (b.c + 1) + ' 章' + (pct ? ' · ' + pct + '%' : '');
  }
  return '';
}

function rdSize(n) {
  if (!n) return '0 B';
  if (n < 1024) return n + ' B';
  if (n < 1024 * 1024) return (n / 1024).toFixed(0) + ' KB';
  return (n / 1024 / 1024).toFixed(1) + ' MB';
}

/* ------------------------------------------------------------ 打开 / 关闭 */

async function openReader(p) {
  rdEnsureDom();
  if (!p) return;
  const kind = /\.pdf$/i.test(p) ? 'pdf' : 'txt';
  RD.open = true;
  RD.kind = kind;
  RD.path = p;
  RD.name = p.split('/').pop() || p;
  RD.chapters = [];
  RD.ci = 0;
  RD.meta = null;
  RD.txtText = '';
  RD.pdf = null;
  RD.pdfPages = 0;
  RD.pdfPage = 1;
  RD.pdfRendered = new Set();

  const wrap = $('#reader');
  wrap.hidden = false;
  document.body.classList.add('rd-open');
  requestAnimationFrame(() => wrap.classList.add('open'));
  $('#rdName').textContent = RD.name.replace(/\.(txt|pdf)$/i, '');
  $('#rdSub').textContent = '';
  $('#rdToc').hidden = true;
  $('#rdToc').innerHTML = '';
  $('#rdBar').hidden = true;
  $('#rdPanel').hidden = true;
  const fitBtn = $('#rdFitBtn');
  if (fitBtn) {
    fitBtn.hidden = kind !== 'pdf';
    fitBtn.textContent = RD.pdfFit === 'page' ? '适页' : '适宽';
  }
  rdSyncFavBtn();

  try {
    const meta = await api('/api/doc/meta?p=' + encodeURIComponent(p));
    RD.meta = meta;
    if (kind === 'txt') await rdOpenTxt(p, meta);
    else await rdOpenPdf(p, meta);
  } catch (e) {
    const stage = $('#rdStage');
    stage.innerHTML = '';
    stage.appendChild(el('div', 'rd-msg', '打开失败：' + (e.message || '未知错误')));
  }
}

function closeReader() {
  if (!RD.open) return;
  RD.open = false;
  const wrap = $('#reader');
  if (wrap) {
    wrap.classList.remove('open');
    setTimeout(() => { if (!RD.open) wrap.hidden = true; }, 170);
  }
  document.body.classList.remove('rd-open');
  if (RD.pdfObserver) { RD.pdfObserver.disconnect(); RD.pdfObserver = null; }
  if (RD.pdf) { try { RD.pdf.destroy(); } catch (e) { } RD.pdf = null; }
  if (typeof renderHistList === 'function') renderHistList();
  if (typeof renderFavList === 'function') renderFavList();
}

/* ------------------------------------------------------------ TXT */

async function rdOpenTxt(p, meta) {
  RD.enc = meta.encoding || 'utf-8';
  RD.bomLen = meta.bom ? (RD.enc === 'utf-8' ? 3 : 2) : 0;
  RD.chapters = Array.isArray(meta.chapters) ? meta.chapters : [];

  const book = (S.books || {})[p] || {};
  let ci = typeof book.c === 'number' ? book.c : 0;
  if (ci < 0 || ci >= Math.max(1, RD.chapters.length)) ci = 0;
  RD.ci = ci;

  rdRenderToc();
  $('#rdBar').hidden = false;
  await rdLoadChapter(ci, book.r || 0);
}

async function rdLoadChapter(i, restoreRatio) {
  const stage = $('#rdStage');
  const token = ++RD.txtToken;
  const ch = RD.chapters[i];
  const meta = RD.meta;
  stage.innerHTML = '';
  stage.appendChild(el('div', 'rd-msg', '正在加载…'));

  const base = '/file?p=' + encodeURIComponent(RD.path) + '&v=' + meta.mtime;
  let buf;
  try {
    if (ch && ch.l > 0) {
      const r = await fetch(base, { headers: { Range: 'bytes=' + ch.o + '-' + (ch.o + ch.l - 1) } });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      buf = await r.arrayBuffer();
    } else {
      const r = await fetch(base);
      if (!r.ok) throw new Error('HTTP ' + r.status);
      buf = await r.arrayBuffer();
    }
  } catch (e) {
    if (token !== RD.txtToken) return;
    stage.innerHTML = '';
    stage.appendChild(el('div', 'rd-msg', '读取失败：' + (e.message || '')));
    return;
  }
  if (token !== RD.txtToken) return;

  let bytes = new Uint8Array(buf);
  if (RD.bomLen && bytes.length > RD.bomLen) bytes = bytes.subarray(RD.bomLen);
  let text = '';
  try {
    text = new TextDecoder(RD.enc).decode(bytes);
  } catch (e) {
    text = new TextDecoder('utf-8').decode(bytes);
  }
  // 章节首行如果是标题，单独放大显示
  let title = '';
  if (ch && ch.t) {
    const nl = text.indexOf('\n');
    const first = (nl >= 0 ? text.slice(0, nl) : text).trim();
    if (first && first.length <= 80 && first === ch.t) {
      title = first;
      text = nl >= 0 ? text.slice(nl + 1) : '';
    }
  }

  stage.innerHTML = '';
  const box = el('div', 'rd-text');
  rdApplyTextPrefs(box);
  if (title) box.appendChild(el('div', 'rd-chapter-title', title));
  box.appendChild(document.createTextNode(text.replace(/\r\n/g, '\n')));
  stage.appendChild(box);

  // 恢复位置
  const max = Math.max(1, stage.scrollHeight - stage.clientHeight);
  stage.scrollTop = Math.max(0, Math.min(1, restoreRatio || 0)) * max;
  rdSyncPager();
}

function rdRenderToc() {
  const toc = $('#rdToc');
  toc.innerHTML = '';
  if (!RD.chapters.length) {
    toc.appendChild(el('div', 'rd-toc-hint', '这本书没有识别到章节，按整本阅读。'));
    return;
  }
  RD.chapters.forEach((c, i) => {
    const item = el('div', 'rd-toc-item' + (i === RD.ci ? ' on' : ''), c.t || ('第 ' + (i + 1) + ' 章'));
    item.addEventListener('click', () => {
      RD.ci = i;
      rdRenderToc();
      rdLoadChapter(i, 0);
      $('#rdToc').hidden = true;
    });
    toc.appendChild(item);
  });
}

function rdToggleToc() {
  const toc = $('#rdToc');
  toc.hidden = !toc.hidden;
  if (!toc.hidden) rdRenderToc();
}

function rdSetFont(v) {
  RD.prefs.fs = Math.max(13, Math.min(34, Math.round(v)));
  rdSavePrefs();
  const box = $('.rd-text');
  if (box) rdApplyTextPrefs(box);
  const lab = $('#rdFs');
  if (lab) lab.textContent = RD.prefs.fs;
}

function rdSetLh(v) {
  RD.prefs.lh = Math.max(1.3, Math.min(2.4, Math.round(v * 10) / 10));
  rdSavePrefs();
  const box = $('.rd-text');
  if (box) rdApplyTextPrefs(box);
}

function rdSetTheme(v) {
  RD.prefs.theme = v || 'default';
  rdSavePrefs();
  const box = $('.rd-text');
  if (box) rdApplyTextPrefs(box);
}

function rdApplyTextPrefs(box) {
  box.style.setProperty('--rd-fs', RD.prefs.fs + 'px');
  box.style.setProperty('--rd-lh', RD.prefs.lh);
  box.classList.remove('rd-theme-sepia', 'rd-theme-night');
  if (RD.prefs.theme === 'sepia') box.classList.add('rd-theme-sepia');
  else if (RD.prefs.theme === 'night') box.classList.add('rd-theme-night');
}

function rdToggleFontPanel() {
  const p = $('#rdPanel');
  p.hidden = !p.hidden;
  const lab = $('#rdFs');
  if (lab) lab.textContent = RD.prefs.fs;
}

/* ------------------------------------------------------------ PDF */

async function rdOpenPdf(p, meta) {
  const stage = $('#rdStage');
  stage.innerHTML = '';
  stage.appendChild(el('div', 'rd-msg', '正在加载 PDF…'));
  $('#rdBar').hidden = false;

  if (!RD.pdfLib) {
    try {
      RD.pdfLib = await import('/vendor/pdfjs/pdf.min.mjs');
      RD.pdfLib.GlobalWorkerOptions.workerSrc = '/vendor/pdfjs/pdf.worker.min.mjs';
    } catch (e) {
      stage.innerHTML = '';
      stage.appendChild(el('div', 'rd-msg', 'PDF 组件加载失败：' + (e.message || '')));
      return;
    }
  }
  const url = '/file?p=' + encodeURIComponent(p) + '&v=' + (meta.mtime || Date.now());
  let doc;
  try {
    doc = await RD.pdfLib.getDocument({
      url,
      cMapUrl: '/vendor/pdfjs/cmaps/',
      cMapPacked: true,
      standardFontDataUrl: '/vendor/pdfjs/standard_fonts/',
      rangeChunkSize: 262144,
      disableAutoFetch: true,
    }).promise;
  } catch (e) {
    stage.innerHTML = '';
    const msg = (e && e.name === 'PasswordException') ? '这个 PDF 有密码保护，暂不支持打开。' : ('PDF 打开失败：' + (e && e.message ? e.message : ''));
    stage.appendChild(el('div', 'rd-msg', msg));
    return;
  }
  RD.pdf = doc;
  RD.pdfPages = doc.numPages;

  const first = await doc.getPage(1);
  const vp = first.getViewport({ scale: 1 });
  RD.pdfBaseW = vp.width;
  RD.pdfBaseH = vp.height;

  const book = (S.books || {})[p] || {};
  RD.pdfPage = Math.max(1, Math.min(RD.pdfPages, book.page || 1));

  rdPdfLayout(false);
  // 尺寸要等一帧稳定后再定位，否则 canvas 还没插入，offsetTop 是旧值
  requestAnimationFrame(() => {
    if (!RD.open || RD.kind !== 'pdf') return;
    const holder = $('#rdStage .rd-page[data-page="' + RD.pdfPage + '"]');
    if (holder) $('#rdStage').scrollTop = Math.max(0, holder.offsetTop - 8);
    rdSyncPager();
  });
}

function rdPdfLayout(keepScroll) {
  const stage = $('#rdStage');
  const prev = keepScroll ? stage.scrollTop : 0;
  const prevPage = keepScroll ? rdCurrentPdfPage() : RD.pdfPage;
  const stageW = Math.max(240, stage.clientWidth - 24);
  const stageH = Math.max(240, stage.clientHeight - 32);
  const fitW = stageW / RD.pdfBaseW;
  const fitH = stageH / RD.pdfBaseH;
  const base = RD.pdfFit === 'width' ? fitW : Math.min(fitW, fitH);
  RD.pdfScale = base * RD.pdfZoom;

  stage.innerHTML = '';
  const wrap = el('div', 'rd-pages');
  if (!keepScroll) stage.scrollTop = 0;
  for (let i = 1; i <= RD.pdfPages; i++) {
    const d = el('div', 'rd-page rd-page-skel');
    d.dataset.page = String(i);
    d.style.width = Math.round(RD.pdfBaseW * RD.pdfScale) + 'px';
    d.style.height = Math.round(RD.pdfBaseH * RD.pdfScale) + 'px';
    d.appendChild(el('span', 'rd-page-no', String(i)));
    wrap.appendChild(d);
  }
  stage.appendChild(wrap);

  RD.pdfRendered = new Set();
  if (RD.pdfObserver) RD.pdfObserver.disconnect();
  RD.pdfObserver = new IntersectionObserver((ents) => {
    for (const en of ents) {
      if (!en.isIntersecting) continue;
      rdPdfRenderPage(Number(en.target.dataset.page), en.target);
    }
  }, { root: stage, rootMargin: '800px 0px' });
  wrap.querySelectorAll('.rd-page').forEach((d) => RD.pdfObserver.observe(d));

  if (keepScroll) {
    const target = wrap.querySelector('.rd-page[data-page="' + prevPage + '"]');
    stage.scrollTop = target ? Math.max(0, target.offsetTop + prev - (target.offsetTop || 0)) : prev;
  }
}

async function rdPdfRenderPage(n, holder) {
  if (!RD.pdf || RD.pdfRendered.has(n)) return;
  RD.pdfRendered.add(n);
  try {
    const page = await RD.pdf.getPage(n);
    const vp = page.getViewport({ scale: RD.pdfScale });
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.floor(vp.width * dpr));
    canvas.height = Math.max(1, Math.floor(vp.height * dpr));
    canvas.style.width = Math.floor(vp.width) + 'px';
    canvas.style.height = Math.floor(vp.height) + 'px';
    const ctx = canvas.getContext('2d', { alpha: false });
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    holder.classList.remove('rd-page-skel');
    holder.insertBefore(canvas, holder.firstChild);
    await page.render({
      canvasContext: ctx,
      viewport: vp,
      transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : null,
    }).promise;
  } catch (e) {
    RD.pdfRendered.delete(n);
  }
}

function rdCurrentPdfPage() {
  const stage = $('#rdStage');
  const top = stage.scrollTop + 40;
  let best = 1;
  const pages = stage.querySelectorAll('.rd-page');
  for (let i = 0; i < pages.length; i++) {
    const d = pages[i];
    if (d.offsetTop <= top) best = Number(d.dataset.page) || best;
    else break;
  }
  return best;
}

/* ------------------------------------------------------------ 进度 / 翻页 */

function rdSaveProgress(extra) {
  const p = RD.path;
  if (!p) return;
  const rec = Object.assign({ t: Date.now() }, extra);
  S.books = S.books || {};
  S.books[p] = rec;
  clearTimeout(RD.saveTimer);
  RD.saveTimer = setTimeout(() => {
    try {
      api('/api/userdata', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ books: { [p]: rec } }),
      }).catch(() => { });
    } catch (e) { }
  }, 800);
}

function rdOnScroll() {
  if (!RD.open) return;
  if (RD.kind === 'pdf') {
    RD.pdfPage = rdCurrentPdfPage();
    rdSyncPager();
    rdSaveProgress({ k: 'pdf', page: RD.pdfPage, total: RD.pdfPages });
    return;
  }
  clearTimeout(RD.scrollTimer);
  RD.scrollTimer = setTimeout(() => {
    const stage = $('#rdStage');
    const max = Math.max(1, stage.scrollHeight - stage.clientHeight);
    const r = Math.max(0, Math.min(1, stage.scrollTop / max));
    rdSaveProgress({ k: 'txt', c: RD.ci, r: Math.round(r * 1000) / 1000, total: RD.chapters.length || 1 });
    rdSyncPager();
  }, 260);
}

function rdSyncPager() {
  const range = $('#rdRange');
  const pager = $('#rdPager');
  if (!range || !pager) return;
  if (RD.kind === 'pdf') {
    range.max = String(RD.pdfPages || 1);
    range.value = String(RD.pdfPage || 1);
    pager.textContent = (RD.pdfPage || 1) + ' / ' + (RD.pdfPages || 1);
  } else {
    const n = RD.chapters.length || 1;
    range.max = String(n);
    range.value = String(RD.ci + 1);
    pager.textContent = RD.chapters.length ? ('第 ' + (RD.ci + 1) + ' / ' + n + ' 章') : '整本';
  }
  const sub = $('#rdSub');
  if (sub) {
    sub.textContent = RD.kind === 'pdf'
      ? ((RD.pdfPages || 0) + ' 页' + (RD.meta ? ' · ' + rdSize(RD.meta.size) : ''))
      : ((RD.chapters.length ? RD.chapters.length + ' 章' : '无章节') + (RD.meta ? ' · ' + RD.enc.toUpperCase() + ' · ' + rdSize(RD.meta.size) : ''));
  }
}

function rdStep(dir) {
  if (RD.kind === 'pdf') {
    const next = Math.max(1, Math.min(RD.pdfPages, RD.pdfPage + dir));
    const holder = $('#rdStage .rd-page[data-page="' + next + '"]');
    if (holder) $('#rdStage').scrollTop = Math.max(0, holder.offsetTop - 8);
    RD.pdfPage = next;
    rdSyncPager();
    rdSaveProgress({ k: 'pdf', page: next, total: RD.pdfPages });
    return;
  }
  if (!RD.chapters.length) {
    const stage = $('#rdStage');
    stage.scrollTop += dir * (stage.clientHeight * 0.9);
    return;
  }
  const next = Math.max(0, Math.min(RD.chapters.length - 1, RD.ci + dir));
  if (next === RD.ci) return;
  RD.ci = next;
  rdRenderToc();
  rdLoadChapter(next, 0);
}

function rdOnKey(ev) {
  if (!RD.open) return;
  const k = ev.key;
  if (k === 'Escape') { ev.stopPropagation(); ev.preventDefault(); closeReader(); return; }
  const tag = (ev.target && ev.target.tagName) || '';
  if (tag === 'INPUT' || tag === 'TEXTAREA') return;
  if (k === 'ArrowLeft' || k === 'PageUp') { ev.stopPropagation(); ev.preventDefault(); rdStep(-1); return; }
  if (k === 'ArrowRight' || k === 'PageDown') { ev.stopPropagation(); ev.preventDefault(); rdStep(1); return; }
  if (k === ' ' || k === 'Spacebar') {
    ev.stopPropagation(); ev.preventDefault();
    $('#rdStage').scrollTop += (ev.shiftKey ? -1 : 1) * ($('#rdStage').clientHeight * 0.9);
    return;
  }
  if (k === 't' || k === 'T') { ev.stopPropagation(); rdToggleToc(); return; }
  // 其余单键快捷键一律拦下，别触发底层的视图切换 / 自动滚动 / 幻灯片
  if (!ev.ctrlKey && !ev.metaKey && !ev.altKey) ev.stopPropagation();
}

/* ------------------------------------------------------------ 收藏 */

function rdFavKey(p) { return RD_FAV_PREFIX + p; }

function rdSyncFavBtn() {
  const btn = $('#reader [data-rd="fav"]');
  if (!btn) return;
  const on = !!(S.favorites && S.favorites.folders.includes(rdFavKey(RD.path)));
  btn.textContent = on ? '★' : '☆';
  btn.classList.toggle('on', on);
}

function rdToggleFav() {
  const key = rdFavKey(RD.path);
  const list = S.favorites.folders;
  const i = list.indexOf(key);
  if (i >= 0) list.splice(i, 1);
  else list.push(key);
  rdSyncFavBtn();
  if (typeof renderFavList === 'function') renderFavList();
  if (typeof toast === 'function') toast(i >= 0 ? '已从收藏夹移除' : '已收藏这本书');
  api('/api/userdata', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ favorites: S.favorites }),
  }).catch(() => { });
}

/* ------------------------------------------------------------ 供其他模块使用 */
window.RD_BOOKS = RD_BOOKS;
window.RD_PDFS = RD_PDFS;
window.RD_FAV_PREFIX = RD_FAV_PREFIX;
window.renderDocGrid = renderDocGrid;
window.openReader = openReader;
window.closeReader = closeReader;

rdLoadPrefs();
