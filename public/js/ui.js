/* ============================================================
   本地图库 · 前端 ／ ui —— 交互
   设置面板、目录选择器、拖入文件夹、事件绑定与启动
   依赖 core.js 与 gallery.js；最后加载，末尾触发 boot()。
   ============================================================ */
'use strict';
// ------------------------------------------------------------ 设置面板
function syncSettingsUI() {
  $('#setRoot').textContent = S.rootPath || '（未设置）';
  $('#setCfgPath').textContent = S.cfgPath || 'config.json';
  $$('#fitRow .segb').forEach((b) => b.classList.toggle('on', b.dataset.fit === S.ui.fit));
  $$('#viewRow .segb').forEach((b) => b.classList.toggle('on', b.dataset.view === S.ui.view));
  $$('#themeRow .segb').forEach((b) => b.classList.toggle('on', b.dataset.theme === S.ui.theme));
  $$('#indexRow .segb').forEach((b) => b.classList.toggle('on', (b.dataset.index === '1') === !!S.ui.showIndex));
  $$('#playModeRow .segb').forEach((b) => b.classList.toggle('on', b.dataset.play === S.ui.playMode));
  $('#setCols').value = S.ui.cols;
  $('#vCols').textContent = S.ui.cols + ' 列';
  $('#setGap').value = S.ui.gap;
  $('#vGap').textContent = S.ui.gap + ' px';
  $('#setTwoH').value = S.ui.twoH || 100;
  $('#vTwoH').textContent = (S.ui.twoH || 100) + '%';
  $$('#autoModeRow .segb').forEach((b) => b.classList.toggle('on', b.dataset.mode === S.ui.autoMode));
  $('#setSpeed').value = S.ui.autoSpeed;
  $('#vSpeed').textContent = S.ui.autoSpeed + ' px/s';
  $('#setStep').value = S.ui.autoStep;
  $('#vStep').textContent = S.ui.autoStep + ' s';
  $('#setSlide').value = S.ui.slideSec;
  $('#vSlide').textContent = S.ui.slideSec + ' s';
  $('#btnRecursive').classList.toggle('on', !!S.ui.recursive);
  const inDrawer = $('#btnAutoInDrawer');
  if (inDrawer) inDrawer.textContent = S.autoOn ? '停止自动滚动' : '开始自动滚动';
}

function openSettings() {
  closeSpeedPop();
  syncSettingsUI();
  $('#settings').hidden = false;
  $('#drawerScrim').classList.add('on');
}
function closeSettings() {
  $('#settings').hidden = true;
  $('#drawerScrim').classList.remove('on');
}

// ------------------------------------------------------------ 目录选择器
function folderIcon() {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  const p = document.createElementNS(ns, 'path');
  p.setAttribute('d', 'M3 7h6l2 2h10v10H3z');
  svg.appendChild(p);
  return svg;
}

async function openPicker(start) {
  $('#picker').hidden = false;
  $('#pickerList').innerHTML = '';
  try {
    const d = await api('/api/drives');
    S.places = d.places || [];
  } catch (e) { }
  const q = $('#pickerQuick');
  q.innerHTML = '';
  for (const pl of S.places) {
    const c = el('div', 'chip', pl.n);
    c.title = pl.p;
    c.addEventListener('click', () => browse(pl.p));
    q.appendChild(c);
  }
  await browse(start || S.rootPath || '');
}

async function browse(p) {
  let d;
  try {
    d = await api('/api/browse?p=' + encodeURIComponent(p || ''));
  } catch (e) {
    toast('打不开：' + e.message);
    return;
  }
  S.pickerCur = d.path || '';
  $('#pickerPath').value = d.path || '';
  $('#pickerSel').textContent = S.pickerCur || '（未选中文件夹）';
  const list = $('#pickerList');
  list.innerHTML = '';
  if (!d.dirs.length) {
    list.appendChild(el('div', 'hint', d.drives ? '没有检测到盘符' : '这个文件夹里没有子文件夹（可以直接用它）'));
  }
  for (const sub of d.dirs) {
    const row = el('div', 'picker-row');
    row.appendChild(folderIcon());
    row.appendChild(el('span', 'prn', sub.n));
    row.addEventListener('click', () => browse(sub.p));
    list.appendChild(row);
  }
  const up = $('#pickerUp');
  up.disabled = !d.parent;
  up.__parent = d.parent || '';
}

async function usePickedFolder() {
  // 优先用当前浏览到的目录，其次用输入框里手打的路径
  const typed = ($('#pickerPath').value || '').trim();
  // 手打/粘贴的路径优先：输入框里有内容就用它，别静默换成上次浏览到的目录
  const target = typed || S.pickerCur;
  if (!target) { toast('先进入一个文件夹，或粘贴完整路径'); return; }
  try {
    setSaveState('', '保存中…');
    await saveConfig({ root: target });
    // 回读校验：确认服务端真的记住了，而不是只在前端改了变量
    const chk = await api('/api/config');
    if (!chk.root) {
      throw new Error(chk.rootMissing
        ? '服务端记住了 ' + chk.configuredRoot + '，但这个目录访问不到'
        : '服务端没有记住这个目录');
    }
    S.rootPath = chk.root;
    S.configuredRoot = chk.configuredRoot || chk.root;
    S.rootMissing = false;
    $('#picker').hidden = true;
    $('#setRoot').textContent = S.rootPath;
    setSaveState('ok', '已保存图库目录');
    toast('图库目录已设置');
    S.path = '';
    syncURL('', true);
    if (!$('#settings').hidden) syncSettingsUI();
    await openDir('');
  } catch (e) {
    setSaveState('err', '设置失败：' + e.message);
    toast('设置失败：' + e.message);
  }
}

// ------------------------------------------------------------ 拖入文件夹
function readEntries(reader) {
  return new Promise((res) => {
    const acc = [];
    const step = () => reader.readEntries((ents) => {
      if (!ents.length) { res(acc); return; }
      acc.push.apply(acc, ents);
      step();
    }, () => res(acc));
    step();
  });
}

async function collectFromEntry(entry, folder, out) {
  if (!entry) return;
  if (entry.isFile) {
    const file = await new Promise((res) => entry.file(res, () => res(null))).catch(() => null);
    if (file && IMG_RE.test(file.name)) out.push({ file: file, folder: folder });
    return;
  }
  if (entry.isDirectory) {
    const ents = await readEntries(entry.createReader());
    const f = folder ? folder + '/' + entry.name : entry.name;
    for (const e of ents) await collectFromEntry(e, f, out);
  }
}

function dimsOf(url) {
  return new Promise((res) => {
    const im = new Image();
    im.onload = () => res({ w: im.naturalWidth, h: im.naturalHeight });
    im.onerror = () => res({ w: 0, h: 0 });
    im.src = url;
  });
}

async function handleDrop(dt) {
  const entries = [];
  if (dt.items && dt.items.length) {
    for (const item of dt.items) {
      const e = item.webkitGetAsEntry && item.webkitGetAsEntry();
      if (e) entries.push(e);
    }
  }
  const out = [];
  if (entries.length) {
    for (const e of entries) await collectFromEntry(e, '', out);
  } else if (dt.files) {
    for (const f of dt.files) if (IMG_RE.test(f.name)) out.push({ file: f, folder: '' });
  }
  if (!out.length) { toast('没发现图片文件'); return; }

  out.sort((a, b) => (a.folder + '/' + a.file.name).localeCompare(b.folder + '/' + b.file.name, 'zh-CN', { numeric: true }));
  const items = out.map((o) => ({
    n: o.file.name, f: o.folder, s: o.file.size, w: 0, h: 0,
    url: URL.createObjectURL(o.file),
  }));

  // 换一批图之前先关掉灯箱，否则正在看的那张 blob URL 会被 revoke 掉变成白屏
  if (inLB()) closeLB();
  for (const old of S.items) {
    if (old.url && old.url.indexOf('blob:') === 0) { try { URL.revokeObjectURL(old.url); } catch (e) { } }
  }
  S.local = true;
  S.items = items;
  S.path = '';
  S.q = '';
  $('#q').value = '';
  render();
  toast('已载入 ' + items.length + ' 张（本地模式，仅本机可见）');
  (async () => {
    for (const it of items) {
      const d = await dimsOf(it.url);
      it.w = d.w; it.h = d.h;
    }
    applyBoxes();
  })();
}

/** 长按 480ms 触发 onLong，短按触发 onClick；长按之后吞掉随之而来的 click */
/**
 * 长按 360ms 触发 onLong；短按触发 onClick。
 * 移动端浏览器会在长按时抛 pointercancel / pointerleave，这里不把它们当取消，
 * 只要按下超过 260ms 就认作长按，避免「按了没反应」。
 */
function longPress(el, onLong, onClick) {
  let timer = 0;
  let fired = false;
  let downAt = 0;
  let sx = 0;
  let sy = 0;

  const clear = () => { clearTimeout(timer); timer = 0; };

  const fire = () => {
    if (fired) return;
    fired = true;
    clear();
    try { el.classList.add('pressing'); } catch (e) { }
    try { if (navigator.vibrate) navigator.vibrate(14); } catch (e) { }
    try { onLong(); } catch (e) { toast('调节面板打不开：' + e.message); }
    setTimeout(() => { try { el.classList.remove('pressing'); } catch (e) { } }, 180);
  };

  el.addEventListener('pointerdown', (e) => {
    if (e.button !== undefined && e.button !== 0) return;
    fired = false;
    downAt = performance.now();
    sx = e.clientX;
    sy = e.clientY;
    clear();
    timer = setTimeout(fire, 360);
  });

  el.addEventListener('pointermove', (e) => {
    if (fired || !timer) return;
    // 手指轻微抖动不算取消，超过 26px 才认为是在滑页面
    if (Math.abs(e.clientX - sx) + Math.abs(e.clientY - sy) > 26) clear();
  });

  // 浏览器抢走手势时不直接放弃：按够时间就地触发
  const rescue = () => {
    if (!fired && downAt && performance.now() - downAt > 260) fire();
    else clear();
  };
  el.addEventListener('pointercancel', rescue);
  el.addEventListener('pointerleave', rescue);

  el.addEventListener('pointerup', () => {
    if (!fired && downAt && performance.now() - downAt > 360) { fire(); return; }
    clear();
    if (!fired) onClick();
  });

  el.addEventListener('contextmenu', (e) => e.preventDefault());

  // 长按之后浏览器还会补一个 click，吞掉它
  el.addEventListener('click', (e) => {
    if (fired) {
      e.preventDefault();
      e.stopPropagation();
      fired = false;
    }
  }, true);
}

// ------------------------------------------------------------ 事件
function bind() {
  // 侧栏：桌面是「收起留白」，窄屏是「抽屉覆盖」，都用同一个 hide 类
  $('#btnMenu').addEventListener('click', () => {
    const sb = $('#sidebar');
    const hidden = sb.classList.toggle('hide');
    if (window.innerWidth > 900) {
      document.body.classList.toggle('side-hide', hidden);
    } else {
      $('#scrim').classList.toggle('on', !hidden);
    }
  });
  $('#scrim').addEventListener('click', () => {
    $('#sidebar').classList.add('hide');
    $('#scrim').classList.remove('on');
  });
  $('#btnRoot').addEventListener('click', () => openDir(''));

  $('#btnGrid').addEventListener('click', () => setView('grid'));
  longPress($('#btnTwo'),
    () => {
      if (S.ui.view !== 'two') setView('two');
      openSpeedPop($('#btnTwo'));
    },
    () => setView('two'));
  $('#btnSingle').addEventListener('click', () => setView('single'));

  $('#btnRot').addEventListener('click', () => rotateBy(90));
  $('#mRot').addEventListener('click', () => rotateBy(90));

  longPress($('#btnAuto'), () => openSpeedPop($('#btnAuto')), () => setAuto(!S.autoOn));
  longPress($('#mAuto'), () => openSpeedPop($('#mAuto')), () => setAuto(!S.autoOn));
  $('#btnAutoInDrawer').addEventListener('click', () => setAuto(!S.autoOn));

  $('#popSpeed').addEventListener('input', (e) => {
    S.ui.autoSpeed = Number(e.target.value);
    // 拖速度就说明想用连续滚动，顺手切过去，免得改了没反应
    if (S.ui.autoMode !== 'scroll') S.ui.autoMode = 'scroll';
    syncSpeedPop();
    $('#setSpeed').value = S.ui.autoSpeed;
    $('#vSpeed').textContent = S.ui.autoSpeed + ' px/s';
    autoSave();
  });
  $$('#popColsSeg .pseg').forEach((b) => b.addEventListener('click', () => {
    S.ui.twoCols = Number(b.dataset.c);
    if (S.ui.view !== 'two') S.ui.view = 'two';
    applyLayoutVars();
    scheduleReflow();
    syncSettingsUI();
    syncSpeedPop();
    autoSave();
  }));

  $('#popTwoH').addEventListener('input', (e) => {
    S.ui.twoH = Number(e.target.value);
    $('#popTwoHV').textContent = S.ui.twoH + '%';
    $('#setTwoH').value = S.ui.twoH;
    $('#vTwoH').textContent = S.ui.twoH + '%';
    applyBoxes();
    autoSave();
  });

  $('#setTwoH').addEventListener('input', (e) => {
    S.ui.twoH = Number(e.target.value);
    $('#vTwoH').textContent = S.ui.twoH + '%';
    $('#popTwoH').value = S.ui.twoH;
    $('#popTwoHV').textContent = S.ui.twoH + '%';
    applyBoxes();
    autoSave();
  });

  $('#popSlide').addEventListener('input', (e) => {
    S.ui.slideSec = Number(e.target.value);
    $('#popSlideV').textContent = S.ui.slideSec + ' s';
    $('#setSlide').value = S.ui.slideSec;
    $('#vSlide').textContent = S.ui.slideSec + ' s';
    if (slideTimer) { stopSlideshow(); toggleSlideshow(); }
    autoSave();
  });

  $('#popStep').addEventListener('input', (e) => {
    S.ui.autoStep = Number(e.target.value);
    if (S.ui.autoMode !== 'step') S.ui.autoMode = 'step';
    syncSpeedPop();
    $('#setStep').value = S.ui.autoStep;
    $('#vStep').textContent = S.ui.autoStep + ' s';
    autoSave();
  });

  longPress($('#btnSlideshow'),
    () => openSpeedPop($('#btnSlideshow')),
    () => { if (!inLB()) openLB(0); toggleSlideshow(); });

  $('#btnFullscreen').addEventListener('click', toggleFullscreen);
  $('#lbFull').addEventListener('click', toggleFullscreen);

  $('#btnSettings').addEventListener('click', openSettings);
  $('#btnCloseSettings').addEventListener('click', closeSettings);
  $('#drawerScrim').addEventListener('click', closeSettings);

  $('#btnTheme').addEventListener('click', () => {
    S.ui.theme = S.ui.theme === 'dark' ? 'light' : 'dark';
    applyTheme();
    syncSettingsUI();
    autoSave();
  });

  const sb = $('#searchBox');
  const qi = $('#q');
  $('#btnSearch').addEventListener('click', () => {
    sb.classList.toggle('open');
    if (sb.classList.contains('open')) setTimeout(() => qi.focus(), 30);
  });
  let qTimer = 0;
  qi.addEventListener('input', () => {
    clearTimeout(qTimer);
    const v = qi.value;
    qTimer = setTimeout(() => {
      S.q = v;
      render();
      window.scrollTo({ top: 0 });
    }, 150);
  });
  qi.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { sb.classList.remove('open'); qi.blur(); }
  });

  $('#btnRootPick').addEventListener('click', () => {
    if (window.innerWidth <= 900) {
      $('#sidebar').classList.add('hide');
      $('#scrim').classList.remove('on');
    }
    openPicker(S.rootPath);
  });

  $('#btnRecursive').addEventListener('click', async () => {
    S.ui.recursive = !S.ui.recursive;
    syncSettingsUI();
    autoSave();
    if (S.local) render(); else await openDir(S.path);
  });

  $$('#fitRow .segb').forEach((b) => b.addEventListener('click', () => {
    S.ui.fit = b.dataset.fit;
    syncSettingsUI();
    autoSave();
    applyLayoutVars();
    applyBoxes();
  }));
  $$('#viewRow .segb').forEach((b) => b.addEventListener('click', () => {
    S.ui.view = b.dataset.view;
    applyLayoutVars();
    autoSave();
    syncSettingsUI();
    scheduleReflow();
  }));
  $$('#playModeRow .segb').forEach((b) => b.addEventListener('click', () => {
    S.ui.playMode = b.dataset.play;
    syncSettingsUI();
    autoSave();
  }));

  $$('#indexRow .segb').forEach((b) => b.addEventListener('click', () => {
    S.ui.showIndex = b.dataset.index === '1';
    document.body.classList.toggle('show-idx', S.ui.showIndex);
    syncSettingsUI();
    autoSave();
  }));
  $$('#themeRow .segb').forEach((b) => b.addEventListener('click', () => {
    S.ui.theme = b.dataset.theme;
    applyTheme();
    autoSave();
    syncSettingsUI();
  }));
  $('#setCols').addEventListener('input', (e) => {
    S.ui.cols = Number(e.target.value);
    $('#vCols').textContent = S.ui.cols + ' 列';
    applyLayoutVars();
    autoSave();
    scheduleReflow();
  });
  $('#setGap').addEventListener('input', (e) => {
    S.ui.gap = Number(e.target.value);
    $('#vGap').textContent = S.ui.gap + ' px';
    applyLayoutVars();
    autoSave();
    scheduleReflow();
  });
  $$('#autoModeRow .segb').forEach((b) => b.addEventListener('click', () => {
    S.ui.autoMode = b.dataset.mode;
    syncSettingsUI();
    autoSave();
  }));
  $('#setSpeed').addEventListener('input', (e) => {
    S.ui.autoSpeed = Number(e.target.value);
    $('#vSpeed').textContent = S.ui.autoSpeed + ' px/s';
    autoSave();
  });
  $('#setStep').addEventListener('input', (e) => {
    S.ui.autoStep = Number(e.target.value);
    $('#vStep').textContent = S.ui.autoStep + ' s';
    autoSave();
  });
  $('#setSlide').addEventListener('input', (e) => {
    S.ui.slideSec = Number(e.target.value);
    $('#vSlide').textContent = S.ui.slideSec + ' s';
    autoSave();
    if (slideTimer) { stopSlideshow(); toggleSlideshow(); }
  });

  $('#btnChangeRoot').addEventListener('click', () => { closeSettings(); openPicker(S.rootPath); });

  $('#btnSaveSettings').addEventListener('click', async () => {
    try { await doSave(); toast('已保存到 config.json'); } catch (e) { }
  });

  $('#pickerCancel').addEventListener('click', () => { $('#picker').hidden = true; });
  $('#pickerGo').addEventListener('click', () => browse($('#pickerPath').value.trim()));
  $('#pickerPath').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') browse(e.target.value.trim());
  });
  $('#pickerUp').addEventListener('click', () => {
    const p = $('#pickerUp').__parent;
    if (p) browse(p);
  });
  $('#pickerUse').addEventListener('click', usePickedFolder);

  $('#lbClose').addEventListener('click', closeLB);
  // 电脑端：鼠标在画面上移动就把控件叫回来，避免 Autohide 之后找不到按钮
  $('#lightbox').addEventListener('pointermove', (e) => {
    if (e.pointerType === 'mouse') showLBUI(true);
  });
  $('#lightbox').addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse') showLBUI(true);
  });
  // 触屏：长按图片不要弹「存储图片 / 分享」这种系统菜单
  if (document.body.classList.contains('touch')) {
    $('#lightbox').addEventListener('contextmenu', (e) => e.preventDefault());
  }
  $('#lbPrev').addEventListener('click', () => lbStep(-1));
  $('#lbNext').addEventListener('click', () => lbStep(1));
  // 手机底栏的上一屏 / 下一屏（之前完全没绑事件，是两颗死按钮）
  $('#mPrev').addEventListener('click', () => pageScroll(-1));
  $('#mNext').addEventListener('click', () => pageScroll(1));
  $('#lbRot').addEventListener('click', () => { S.lbRot = (S.lbRot + 90) % 360; fitLB(); applyLBTransform(); });
  $('#lbZoomIn').addEventListener('click', () => { S.zoom = Math.min(8, S.zoom * 1.25); applyLBTransform(); });
  $('#lbZoomOut').addEventListener('click', () => { S.zoom = Math.max(0.2, S.zoom / 1.25); applyLBTransform(); });
  longPress($('#lbPlay'),
    () => openSpeedPop($('#lbPlay')),
    () => toggleSlideshow());
  $('#lbStage').addEventListener('wheel', (e) => {
    e.preventDefault();
    S.zoom = Math.max(0.2, Math.min(8, S.zoom * (e.deltaY < 0 ? 1.12 : 1 / 1.12)));
    applyLBTransform();
    showLBUI(true);
  }, { passive: false });

  (function gestures() {
    const stage = $('#lbStage');
    const img = $('#lbImg');
    const pointers = new Map();

    let ghost = null;        // 跟手进来的那一张
    let ghostDir = 0;        // -1 = 上一张（往右滑），1 = 下一张（往左滑）
    let ghostIdx = -1;

    let dragging = false, moved = false, swiping = false;
    let startX = 0, startY = 0, baseX = 0, baseY = 0;
    let downT = 0, lastX = 0, lastT = 0, vx = 0;
    let pinchStart = 0, pinchZoom = 1;

    const stageW = () => stage.clientWidth || window.innerWidth;

    function resetPan() { S.panX = 0; S.panY = 0; }

    function ensureGhost(dir) {
      if (ghost && ghostDir === dir) return ghost;

      if (!ghost) {
        ghost = document.createElement('img');
        ghost.id = 'lbGhost';
        ghost.alt = '';
        ghost.draggable = false;
        stage.appendChild(ghost);
      }

      let n = S.lbIndex + dir;
      if (n < 0) n = S.list.length - 1;
      if (n >= S.list.length) n = 0;
      ghostIdx = n;
      ghostDir = dir;

      ghost.src = srcOf(S.list[n]);
      const cs = getComputedStyle(img);
      ghost.style.width = cs.width;
      ghost.style.height = cs.height;
      ghost.style.objectFit = cs.objectFit;
      ghost.style.display = 'block';
      ghost.style.transition = 'none';
      ghost.style.opacity = '1';
      ghost.style.transform = 'translate(-50%,-50%) translate(' + (dir * stageW()) + 'px,0) rotate(' + S.lbRot + 'deg)';
      return ghost;
    }

    function hideGhost() {
      if (!ghost) return;
      ghost.style.display = 'none';
      ghost.style.transition = 'none';
      ghostDir = 0;
      ghostIdx = -1;
    }

    function prefetchAround() {
      [S.lbIndex - 1, S.lbIndex + 1].forEach((k) => {
        const i = k < 0 ? S.list.length - 1 : (k >= S.list.length ? 0 : k);
        const n = S.list[i];
        if (n) { const p = new Image(); p.src = srcOf(n); }
      });
    }

    function setMeta() {
      const it = S.list[S.lbIndex];
      if (!it) return;
      $('#lbCount').textContent = (S.lbIndex + 1) + ' / ' + S.list.length;
      $('#lbName').textContent = it.n;
      $('#lbBar').style.width = ((S.lbIndex + 1) / S.list.length * 100) + '%';
    }

    // 吸附翻页：当前图滑出、下一张滑入
    function commitFlip(dir) {
      const w = stageW();
      const g = ghost || ensureGhost(dir);
      const ease = 'transform .26s cubic-bezier(.22,.61,.36,1), opacity .2s linear';

      img.style.transition = ease;
      img.style.transform = 'translate(-50%,-50%) translate(' + (-dir * w) + 'px,0) rotate(' + S.lbRot + 'deg) scale(1)';
      img.style.opacity = '0';

      g.style.transition = ease;
      g.style.transform = 'translate(-50%,-50%) translate(0,0) rotate(' + S.lbRot + 'deg)';
      g.style.opacity = '1';

      setTimeout(() => {
        if (ghostIdx >= 0) S.lbIndex = ghostIdx;
        S.zoom = 1;
        resetPan();

        const it = S.list[S.lbIndex];
        img.style.transition = 'none';
        img.style.opacity = '1';
        img.__for = it;
        img.src = srcOf(it);
        fitLB();
        applyLBTransform();   // 补回 rotate/scale，否则旋转过的图会被拉伸
        setMeta();

        hideGhost();
        requestAnimationFrame(() => {
          img.style.transition = 'transform .2s var(--ease), opacity .2s linear';
          setTimeout(() => { img.style.transition = ''; }, 220);
        });

        prefetchAround();
        showLBUI(true);
      }, 265);
    }

    // 没到翻页阈值：弹回原位
    function springBack() {
      const w = stageW();
      const ease = 'transform .28s cubic-bezier(.22,.61,.36,1)';

      img.style.transition = ease;
      img.style.transform = 'translate(-50%,-50%) rotate(' + S.lbRot + 'deg) scale(1)';

      if (ghost) {
        ghost.style.transition = ease;
        ghost.style.transform = 'translate(-50%,-50%) translate(' + (ghostDir * w) + 'px,0) rotate(' + S.lbRot + 'deg)';
      }

      setTimeout(() => {
        img.style.transition = '';
        hideGhost();
      }, 300);
    }

    stage.addEventListener('pointerdown', (e) => {
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pointers.size === 1) {
        dragging = true;
        moved = false;
        swiping = false;
        startX = e.clientX;
        startY = e.clientY;
        baseX = S.panX;
        baseY = S.panY;
        downT = performance.now();
        lastX = e.clientX;
        lastT = downT;
        vx = 0;
        try { stage.setPointerCapture(e.pointerId); } catch (err) { }
      } else if (pointers.size === 2) {
        const v = Array.from(pointers.values());
        pinchStart = Math.hypot(v[0].x - v[1].x, v[0].y - v[1].y);
        pinchZoom = S.zoom;
        moved = true;
        swiping = false;
        hideGhost();
      }
    });

    stage.addEventListener('pointermove', (e) => {
      if (!pointers.has(e.pointerId)) return;
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

      if (pointers.size === 2 && pinchStart > 0) {
        const v = Array.from(pointers.values());
        const d = Math.hypot(v[0].x - v[1].x, v[0].y - v[1].y);
        S.zoom = Math.max(0.2, Math.min(8, pinchZoom * (d / pinchStart)));
        img.style.transition = 'none';
        applyLBTransform();
        return;
      }

      if (!dragging) return;

      const dx = e.clientX - startX;
      const dy = e.clientY - startY;
      if (!moved && Math.abs(dx) + Math.abs(dy) > 5) moved = true;
      if (!moved) return;

      const now = performance.now();
      if (now - lastT > 12) {
        vx = (e.clientX - lastX) / Math.max(1, now - lastT);
        lastX = e.clientX;
        lastT = now;
      }

      img.style.transition = 'none';

      if (S.zoom > 1.02) {
        S.panX = baseX + dx;
        S.panY = baseY + dy;
        applyLBTransform();
        return;
      }

      if (!swiping && Math.abs(dx) > 8 && Math.abs(dx) > Math.abs(dy) * 1.15) swiping = true;

      if (swiping) {
        const dir = dx < 0 ? 1 : -1;
        const g = ensureGhost(dir);
        const w = stageW();
        img.style.transform = 'translate(-50%,-50%) translate(' + dx.toFixed(1) + 'px,0) rotate(' + S.lbRot + 'deg) scale(1)';
        g.style.transform = 'translate(-50%,-50%) translate(' + (dir * w + dx).toFixed(1) + 'px,0) rotate(' + S.lbRot + 'deg)';
      } else {
        img.style.transform = 'translate(-50%,-50%) translate(' + (dx * 0.35).toFixed(1) + 'px,'
          + (dy * 0.22).toFixed(1) + 'px) rotate(' + S.lbRot + 'deg) scale(1)';
      }
    });

    function end(e) {
      const had = pointers.has(e.pointerId);
      pointers.delete(e.pointerId);
      if (pointers.size < 2) pinchStart = 0;
      if (!had || !dragging) { if (!pointers.size) dragging = false; return; }

      const wasSwiping = swiping;
      dragging = false;
      swiping = false;

      const dx = e.clientX - startX;
      const dy = e.clientY - startY;
      const elapsed = Math.max(1, performance.now() - downT);
      const velocity = Math.abs(dx) / elapsed;

      if (!moved) {
        img.style.transition = '';
        resetPan();
        applyLBTransform();
        toggleLBUI();
        return;
      }

      if (S.zoom > 1.02) { applyLBTransform(); return; }

      if (wasSwiping && Math.abs(dx) > 30) {
        const w = stageW();
        const shouldFlip = Math.abs(dx) > w * 0.16
          || velocity > 0.45
          || (Math.abs(dx) > 70 && Math.abs(dy) < 110);
        if (shouldFlip) { commitFlip(dx < 0 ? 1 : -1); return; }
        springBack();
        return;
      }

      img.style.transition = 'transform .26s cubic-bezier(.22,.61,.36,1)';
      img.style.transform = 'translate(-50%,-50%) rotate(' + S.lbRot + 'deg) scale(1)';
      setTimeout(() => { img.style.transition = ''; }, 280);
    }

    stage.addEventListener('pointerup', end);
    stage.addEventListener('pointercancel', end);

    stage.addEventListener('dblclick', () => {
      if (S.zoom > 1.02) { S.zoom = 1; resetPan(); }
      else S.zoom = 2.4;
      applyLBTransform();
      showLBUI(true);
    });

    $$('#lightbox .ibtn, #lightbox .lb-nav').forEach((b) => {
      b.addEventListener('pointerdown', () => showLBUI(true), true);
    });

    document.addEventListener('lb:reset', () => {
      img.style.transition = '';
      img.style.opacity = '';
      hideGhost();
    });
  })();

  document.addEventListener('keydown', (e) => {
    const tag = (e.target.tagName || '').toLowerCase();
    if (tag === 'input' || tag === 'textarea') {
      if (e.key === 'Escape') e.target.blur();
      return;
    }
    switch (e.key) {
      case 'Escape':
        if (inLB()) closeLB();
        else if (!$('#settings').hidden) closeSettings();
        else if (!$('#picker').hidden) $('#picker').hidden = true;
        break;
      case 'ArrowLeft': if (inLB()) lbStep(-1); break;
      case 'ArrowRight': if (inLB()) lbStep(1); break;
      case 'r': case 'R':
        if (inLB()) { S.lbRot = (S.lbRot + 90) % 360; fitLB(); applyLBTransform(); }
        else rotateBy(90);
        break;
      case 'f': case 'F':
        toggleFullscreen();
        break;
      case ' ':
        e.preventDefault();
        // 按钮持焦点时，按钮自己的 click 会在 keyup 再触发一次，净效果等于没按
        if (e.target && /^(button|a)$/i.test(e.target.tagName || '')) { try { e.target.blur(); } catch (err) { } }
        if (inLB()) toggleSlideshow(); else setAuto(!S.autoOn);
        break;
      case '1': setView('grid'); break;
      case '2': setView('single'); break;
      case '3': setView('two'); break;
      case '-': nudgeCols(-1); break;
      case '=': case '+': nudgeCols(1); break;
      case 'm': case 'M': $('#btnMenu').click(); break;
      default: break;
    }
  });

  let depth = 0;
  const hasFiles = (dt) => Array.from((dt && dt.types) || []).indexOf('Files') >= 0;
  window.addEventListener('dragenter', (e) => {
    if (!hasFiles(e.dataTransfer)) return;
    depth++;
  });
  window.addEventListener('dragover', (e) => {
    if (hasFiles(e.dataTransfer)) e.preventDefault();
  });
  window.addEventListener('dragleave', () => { depth = Math.max(0, depth - 1); });
  window.addEventListener('drop', async (e) => {
    if (!hasFiles(e.dataTransfer)) return;
    e.preventDefault();
    depth = 0;
    try { await handleDrop(e.dataTransfer); } catch (err) { toast('拖入失败：' + err.message); }
  });

  // 页面隐藏 / 关闭前把没落盘的设置补上
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flushSave();
    else unlockScroll();
  });

  // 每 1.2 秒兜底一次：灯箱关着却还锁着滚动的情况几乎都出在这里
  setInterval(unlockScroll, 1200);
  window.addEventListener('pagehide', flushSave);
  window.addEventListener('beforeunload', flushSave);

  // 滑块松手立刻存，不等防抖
  ['setCols', 'setGap', 'setSpeed', 'setStep', 'setSlide', 'popSpeed', 'popStep', 'popSlide']
    .forEach((id) => {
      const el = $('#' + id);
      if (el) el.addEventListener('change', () => { doSave().catch(() => { }); });
    });

  window.addEventListener('scroll', scheduleSweep, { passive: true });
  window.addEventListener('popstate', (ev) => {
    const p = (ev.state && ev.state.p) || '';
    if (p !== S.path) openDir(p, { history: false });
  });
  let rz = 0;
  window.addEventListener('resize', () => {
    clearTimeout(rz);
    rz = setTimeout(() => {
      applyLayoutVars();
      applyBoxes();
      scheduleSweep();
      if (inLB()) {
        const st = $('#lbStage').getBoundingClientRect();
        const dw = Math.abs(st.width - (fitLB.lastW || 0));
        const dh = Math.abs(st.height - (fitLB.lastH || 0));
        // 只有横竖屏切换这种大变化才重算，地址栏伸缩不碰
        if (dw + dh > 120) { fitLB(); applyLBTransform(); }
      }
    }, 140);
  });
}

let reflowTimer = 0;
function scheduleReflow() {
  clearTimeout(reflowTimer);
  reflowTimer = setTimeout(() => {
    applyBoxes();
    scheduleSweep();
  }, 30);
}

/** 切换视图：按钮和快捷键走同一条路，保证面板状态和落盘一致 */
function setView(v) {
  S.ui.view = v;
  applyLayoutVars();
  syncSettingsUI();
  scheduleReflow();
  autoSave();
}

/** 列数 +/-：顺手把面板文字和配置一起更新 */
function nudgeCols(d) {
  S.ui.cols = Math.max(1, Math.min(8, (S._cols || S.ui.cols) + d));
  applyLayoutVars();
  syncSettingsUI();
  scheduleReflow();
  autoSave();
}

function rotateBy(d) {
  S.ui.rot = ((S.ui.rot + d) % 360 + 360) % 360;
  $('#btnRot').classList.toggle('on', S.ui.rot !== 0);
  applyBoxes();
  autoSave();
  if (inLB()) { S.lbRot = S.ui.rot; fitLB(); applyLBTransform(); }
}

// ------------------------------------------------------------ 启动
async function loadConfig() {
  try {
    const c = await api('/api/config');
    if (!c || typeof c !== 'object') throw new Error('返回内容异常');
    S.rootPath = c.root || '';
    S.configuredRoot = c.configuredRoot || '';
    S.rootMissing = !!c.rootMissing;
    S.ui = Object.assign({}, DEFAULT_UI, c.ui || {});
    S.cfgPath = c.configPath || '';
    S.cfgLoaded = true;
    S.cfgError = c.configError || '';
  } catch (e) {
    // 读不到配置时不要静默当成「未设置」，否则看起来就像根目录丢了
    S.cfgLoaded = false;
    S.cfgError = e.message || String(e);
  }
}

async function boot() {
  try {
    if (window.matchMedia && window.matchMedia('(pointer: coarse)').matches) {
      document.body.classList.add('touch');
    }
  } catch (e) { }
  bind();
  await loadConfig();
  applyAll();
  $('#btnRot').classList.toggle('on', S.ui.rot !== 0);

  if (window.innerWidth <= 900) {
    document.body.classList.add('side-hide');
    $('#sidebar').classList.add('hide');
  }

  if (!S.cfgLoaded) { renderEmpty('cfg-error', S.cfgError); return; }
  if (S.cfgError) { renderEmpty('cfg-error', S.cfgError); return; }
  if (!S.rootPath) { renderEmpty(S.rootMissing ? 'root-missing' : 'no-root'); return; }

  let start = '';
  try { start = new URLSearchParams(location.search).get('p') || ''; } catch (e) { }
  await openDir(start, { replace: true });
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
else boot();
