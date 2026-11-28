/* ============================================================
   本地图库 · 前端 ／ ui —— 用户交互与触控手势
   包含：设置面板、目录选择器、局域网QR码、快捷键弹窗、
   移动端底栏手势、缩放平移、灯箱手势 (滑动/双击/捏合)、启动逻辑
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
  $$('#autoModeRow .segb').forEach((b) => b.classList.toggle('on', b.dataset.mode === S.ui.autoMode));
  $$('#sortRow .segb').forEach((b) => b.classList.toggle('on', b.dataset.sort === S.ui.sort));

  // 漫画双页
  $$('#dualRtlRow .segb').forEach((b) => b.classList.toggle('on', (b.dataset.rtl === '1') === !!S.ui.dualRtl));
  $$('#dualCoverRow .segb').forEach((b) => b.classList.toggle('on', (b.dataset.cover === '1') === (S.ui.dualCover !== false)));

  $('#setCols').value = S.ui.cols;
  $('#vCols').textContent = S.ui.cols + ' 列';

  $('#setGap').value = S.ui.gap;
  $('#vGap').textContent = S.ui.gap + ' px';

  $('#setTwoCols').value = S.ui.twoCols || 2;
  $('#vTwoCols').textContent = (S.ui.twoCols || 2) + ' 列';

  $('#setTwoH').value = S.ui.twoH || 100;
  $('#vTwoH').textContent = (S.ui.twoH || 100) + '%';

  $('#setSpeed').value = S.ui.autoSpeed;
  $('#vSpeed').textContent = S.ui.autoSpeed + ' px/s';

  $('#setStep').value = S.ui.autoStep;
  $('#vStep').textContent = S.ui.autoStep + ' 秒';

  $('#setSlide').value = S.ui.slideSec;
  $('#vSlide').textContent = S.ui.slideSec + ' 秒';

  $('#btnRecursive').classList.toggle('on', !!S.ui.recursive);
  const inDrawer = $('#btnAutoInDrawer');
  if (inDrawer) inDrawer.textContent = S.autoOn ? '停止自动滚动' : '开始自动滚动';

  // 更新排序菜单选中状态
  $$('#sortMenu .dd-item').forEach((it) => it.classList.toggle('on', it.dataset.sort === S.ui.sort));
}

// ------------------------------------------------------------ 本机进程资源占用（仅电脑端）
let statsTimer = 0;

function fmtUptime(sec) {
  const s = Math.max(0, Math.round(sec));
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (d) return d + ' 天 ' + h + ' 小时';
  if (h) return h + ' 小时 ' + m + ' 分';
  return m + ' 分 ' + (s % 60) + ' 秒';
}

async function loadSelfStats() {
  if (window.innerWidth <= 900) return;      // 只给电脑端
  const sec = $('#runStatsSec');
  if (!sec) return;
  try {
    const d = await api('/api/self/stats');
    const set = (id, txt) => { const e = document.getElementById(id); if (e) e.textContent = txt; };
    set('rsPid', String(d.pid));
    const pidHint = sec.querySelector('.grp .hint');
    if (pidHint) pidHint.textContent = '任务管理器 → 详细信息里按 PID ' + d.pid + ' 就是本项目进程（父进程 ' + d.ppid + ' 是 --watch 的监视进程）。';
    set('rsMem', d.memRssMb + ' MB');
    set('rsMemSub', '堆 ' + d.memHeapUsedMb + ' / ' + d.memHeapTotalMb + ' MB · 系统可用 ' + d.sysMemFreeGb + ' / ' + d.sysMemTotalGb + ' GB');
    set('rsCpu', d.cpuPct + '%');
    set('rsCpuSub', d.cpus + ' 核 · 每 2 秒采样一次');
    set('rsUp', fmtUptime(d.uptimeSec));
    set('rsNode', 'Node ' + d.node + ' · ' + d.platform + ' ' + d.arch);
  } catch (e) { }
}

function startStatsPoll() {
  stopStatsPoll();
  loadSelfStats();
  statsTimer = setInterval(() => {
    if (document.hidden) return;
    if (!isOpen('#settings')) { stopStatsPoll(); return; }
    loadSelfStats();
  }, 2000);
}

function stopStatsPoll() {
  if (statsTimer) clearInterval(statsTimer);
  statsTimer = 0;
}

function openSettings() {
  closeSpeedPop();
  if (isOpen('#transferDrawer')) {
    setOpen('#transferDrawer', false);
    const ts = $('#transferScrim');
    if (ts) ts.classList.remove('on');
    const bt = $('#btnTransfer');
    if (bt) bt.classList.remove('on');
  }
  if (isOpen('#dshDrawer')) {
    if (window.__closeDsh) window.__closeDsh();
    else {
      setOpen('#dshDrawer', false);
      const ds = $('#dshScrim');
      if (ds) ds.classList.remove('on');
      const bdsh = $('#btnDshStatus');
      if (bdsh) bdsh.classList.remove('on');
    }
  }
  const sm = $('#sortMenu');
  if (sm) sm.hidden = true;
  syncSettingsUI();
  setOpen('#settings', true);
  $('#drawerScrim').classList.add('on');
  startStatsPoll();
}

function closeSettings() {
  setOpen('#settings', false);
  $('#drawerScrim').classList.remove('on');
  stopStatsPoll();
}

// ------------------------------------------------------------ 目录 / 文件选择器
function folderIcon() {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  const p = document.createElementNS(ns, 'path');
  p.setAttribute('d', 'M3 7h6l2 2h10v10H3z');
  svg.appendChild(p);
  return svg;
}

function fileIcon() {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  const p = document.createElementNS(ns, 'path');
  p.setAttribute('d', 'M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z');
  const p2 = document.createElementNS(ns, 'polyline');
  p2.setAttribute('points', '14 2 14 8 20 8');
  svg.append(p, p2);
  return svg;
}

function updatePickerSelectionUi() {
  const sel = $('#pickerSel');
  if (!sel) return;
  if (S.pickerMode === 'staging') {
    const cnt = (S.pickerSelected || []).length;
    sel.textContent = cnt > 0 ? `已勾选 ${cnt} 项（零拷贝引用）` : (S.pickerCur ? `当前目录：${S.pickerCur}` : '请勾选文件或文件夹');
    const useBtn = $('#pickerUse');
    if (useBtn) useBtn.textContent = cnt > 0 ? `加入中转区 (${cnt})` : '加入中转区';
  } else {
    sel.textContent = S.pickerCur || '（未选择文件夹）';
  }
}

async function openPicker(start, mode = 'root') {
  S.pickerMode = mode === 'staging' ? 'staging' : 'root';
  S.pickerSelected = [];
  const titleEl = $('#pickerTitle');
  const useBtn = $('#pickerUse');
  const addDirBtn = $('#pickerAddDir');
  if (titleEl) {
    titleEl.textContent = S.pickerMode === 'staging' ? '选择本机文件或文件夹（零拷贝登记）' : '选择图库目录';
  }
  if (useBtn) {
    useBtn.textContent = S.pickerMode === 'staging' ? '加入中转区' : '使用此文件夹';
  }
  if (addDirBtn) {
    addDirBtn.hidden = S.pickerMode !== 'staging';
  }

  setOpen('#picker', true);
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
  const withFiles = S.pickerMode === 'staging' ? '&files=1' : '';
  try {
    d = await api('/api/browse?p=' + encodeURIComponent(p || '') + withFiles);
  } catch (e) {
    toast('打不开该路径：' + e.message);
    return;
  }
  S.pickerCur = d.path || '';
  $('#pickerPath').value = d.path || '';
  const addDirBtn = $('#pickerAddDir');
  if (addDirBtn && S.pickerMode === 'staging') {
    addDirBtn.disabled = !S.pickerCur || !!d.drives;
  }
  updatePickerSelectionUi();

  const list = $('#pickerList');
  list.innerHTML = '';

  const dirs = d.dirs || [];
  const files = d.files || [];
  if (!dirs.length && !files.length) {
    list.appendChild(el('div', 'hint', d.drives ? '未发现磁盘驱动器' : '此文件夹为空'));
  }

  const togglePick = (pathStr, rowEl, chkEl) => {
    const idx = S.pickerSelected.indexOf(pathStr);
    if (idx >= 0) {
      S.pickerSelected.splice(idx, 1);
      rowEl.classList.remove('selected');
      if (chkEl) chkEl.checked = false;
    } else {
      S.pickerSelected.push(pathStr);
      rowEl.classList.add('selected');
      if (chkEl) chkEl.checked = true;
    }
    updatePickerSelectionUi();
  };

  for (const sub of dirs) {
    const row = el('div', 'picker-row');
    if (S.pickerMode === 'staging' && !d.drives) {
      const chk = document.createElement('input');
      chk.type = 'checkbox';
      chk.checked = S.pickerSelected.includes(sub.p);
      if (chk.checked) row.classList.add('selected');
      chk.addEventListener('click', (ev) => ev.stopPropagation());
      chk.addEventListener('change', () => {
        const has = S.pickerSelected.includes(sub.p);
        if (chk.checked && !has) S.pickerSelected.push(sub.p);
        else if (!chk.checked && has) S.pickerSelected = S.pickerSelected.filter((x) => x !== sub.p);
        row.classList.toggle('selected', chk.checked);
        updatePickerSelectionUi();
      });
      row.appendChild(chk);
    }
    row.appendChild(folderIcon());
    row.appendChild(el('span', 'prn', sub.n));
    row.addEventListener('click', () => browse(sub.p));
    list.appendChild(row);
  }

  if (S.pickerMode === 'staging') {
    for (const f of files) {
      const row = el('div', 'picker-row file');
      const chk = document.createElement('input');
      chk.type = 'checkbox';
      chk.checked = S.pickerSelected.includes(f.p);
      if (chk.checked) row.classList.add('selected');
      chk.addEventListener('click', (ev) => ev.stopPropagation());
      chk.addEventListener('change', () => togglePick(f.p, row, chk));
      row.appendChild(chk);
      row.appendChild(fileIcon());
      row.appendChild(el('span', 'prn', f.n));
      row.appendChild(el('span', 'pr-meta', '零拷贝'));
      row.addEventListener('click', () => togglePick(f.p, row, chk));
      list.appendChild(row);
    }
  }

  const up = $('#pickerUp');
  up.disabled = !d.parent;
  up.__parent = d.parent || '';
}

async function usePickedFolder() {
  const typed = ($('#pickerPath').value || '').trim();
  if (S.pickerMode === 'staging') {
    let targets = (S.pickerSelected || []).slice();
    if (!targets.length && typed && typed !== S.pickerCur) {
      targets = [typed];
    }
    if (!targets.length) {
      toast('请勾选要添加的文件/文件夹，或点击「登记当前文件夹」');
      return;
    }
    const res = await addToStaging(targets);
    if (res && res.added && res.added.length) {
      setOpen('#picker', false);
    }
    return;
  }

  const target = typed || S.pickerCur;
  if (!target) { toast('请先选择一个文件夹或粘贴有效路径'); return; }

  try {
    setSaveState('', '保存中…');
    await saveConfig({ root: target });
    const chk = await api('/api/config');
    if (!chk.root) throw new Error(chk.rootMissing ? '目标目录不可访问' : '服务端未能保存目录');

    S.rootPath = chk.root;
    S.configuredRoot = chk.configuredRoot || chk.root;
    S.rootMissing = false;
    setOpen('#picker', false);
    $('#setRoot').textContent = S.rootPath;
    setSaveState('ok', '图库目录已更新');
    toast('图库目录设置成功');
    S.path = '';
    syncURL('', true);
    if (isOpen('#settings')) syncSettingsUI();
    await openDir('');
  } catch (e) {
    setSaveState('err', '设置失败：' + e.message);
    toast('目录设置失败：' + e.message);
  }
}

// ------------------------------------------------------------ 手机扫码直连弹窗 (QR Modal)
async function openQrModal() {
  setOpen('#qrModal', true);
  try {
    const info = await api('/api/info');
    S.lan = info.lan || [];
    const sel = $('#qrIfaceSel');
    sel.innerHTML = '';

    if (!S.lan.length) {
      sel.appendChild(el('option', null, 'http://localhost:' + (info.port || 8710)));
    } else {
      for (const iface of S.lan) {
        const opt = el('option', null, `${iface.ip} (${iface.iface})`);
        opt.value = `http://${iface.ip}:${info.port || 8710}/`;
        sel.appendChild(opt);
      }
    }

    const updateQr = () => {
      const url = sel.value || location.href;
      $('#qrUrlInput').value = url;
      const svg = QRCodeGenerator.generateSVG(url, 180);
      $('#qrContainer').innerHTML = svg;
    };

    sel.onchange = updateQr;
    updateQr();
  } catch (e) {
    toast('获取局域网地址失败');
  }
}

function closeQrModal() {
  setOpen('#qrModal', false);
}

// ------------------------------------------------------------ 快捷键帮助弹窗
function openHelpModal() {
  setOpen('#helpModal', true);
}
function closeHelpModal() {
  setOpen('#helpModal', false);
}

// ------------------------------------------------------------ 长按弹出调节面板 (Speed Pop)
function syncSpeedPop() {
  $('#popSpeed').value = S.ui.autoSpeed;
  $('#popSpeedV').textContent = S.ui.autoSpeed + ' px/s';
  $('#popStep').value = S.ui.autoStep;
  $('#popStepV').textContent = S.ui.autoStep + ' 秒';
  $('#popSlide').value = S.ui.slideSec;
  $('#popSlideV').textContent = S.ui.slideSec + ' 秒';

  const stepMode = S.ui.autoMode === 'step';
  $('#popSpeed').style.opacity = stepMode ? '0.35' : '1';
  $('#popStep').style.opacity = stepMode ? '1' : '0.35';

  const tc = S.ui.twoCols || 2;
  $$('#popColsSeg .pseg').forEach((b) => b.classList.toggle('on', Number(b.dataset.c) === tc));
  $('#popTwoH').value = S.ui.twoH || 100;
  $('#popTwoHV').textContent = (S.ui.twoH || 100) + '%';

  const m = $('#popMode');
  if (m) {
    m.textContent = stepMode
      ? `按间隔跳翻屏 · 每 ${S.ui.autoStep} 秒`
      : `连续匀速滑动 · ${S.ui.autoSpeed} px/s`;
  }
}

let popOutside = null;
let popArmTimer = 0;

function openSpeedPop(anchor) {
  const pop = $('#speedPop');
  if (!pop) return;

  // 如果已经打开且再次点击同一个 anchor，则直接关闭
  if (!pop.hidden && pop.style.display !== 'none' && pop.__anchor === anchor) {
    closeSpeedPop();
    return;
  }
  pop.__anchor = anchor;

  syncSpeedPop();

  const isTwo = anchor && anchor.id === 'btnTwo';
  const colsRow = $('#popColsRow');
  const twoRow = $('#popTwoRow');
  if (colsRow) colsRow.hidden = !isTwo;
  if (twoRow) twoRow.hidden = !isTwo;

  pop.hidden = false;
  pop.style.display = 'flex';

  const r = anchor ? anchor.getBoundingClientRect() : { left: window.innerWidth / 2, bottom: 60, width: 0, top: 60 };
  const pw = pop.offsetWidth || 250;
  const ph = pop.offsetHeight || 220;
  let left = r.left + r.width / 2 - pw / 2;
  left = Math.max(8, Math.min(window.innerWidth - pw - 8, left));
  let top = r.bottom + 8;
  if (top + ph > window.innerHeight - 8) top = Math.max(8, r.top - ph - 8);

  pop.style.left = Math.round(left) + 'px';
  pop.style.top = Math.round(top) + 'px';

  clearTimeout(popArmTimer);
  if (popOutside) {
    document.removeEventListener('pointerdown', popOutside, true);
    document.removeEventListener('click', popOutside, true);
    document.removeEventListener('touchstart', popOutside, true);
  }
  popOutside = (ev) => {
    if (!pop.contains(ev.target) && ev.target !== anchor && !anchor.contains(ev.target)) {
      closeSpeedPop();
    }
  };
  popArmTimer = setTimeout(() => {
    document.addEventListener('pointerdown', popOutside, true);
    document.addEventListener('click', popOutside, true);
    document.addEventListener('touchstart', popOutside, true);
  }, 100);
}

function closeSpeedPop() {
  const pop = $('#speedPop');
  if (pop) {
    pop.hidden = true;
    pop.style.display = 'none';
    pop.__anchor = null;
  }
  clearTimeout(popArmTimer);
  if (popOutside) {
    document.removeEventListener('pointerdown', popOutside, true);
    document.removeEventListener('click', popOutside, true);
    document.removeEventListener('touchstart', popOutside, true);
    popOutside = null;
  }
}

// ------------------------------------------------------------ 长按绑定辅助 (带微抖动容差与桌面右键支持)
function longPress(el, onLong, onClick) {
  let timer = 0;
  let fired = false;
  let startX = 0, startY = 0;

  const clear = () => { clearTimeout(timer); timer = 0; };
  const fire = () => {
    if (fired) return;
    fired = true;
    clear();
    try { if (navigator.vibrate) navigator.vibrate(15); } catch (e) { }
    try { onLong(); } catch (e) { }
  };

  el.addEventListener('pointerdown', (e) => {
    if (e.button !== undefined && e.button !== 0) return;
    fired = false;
    clear();
    startX = e.clientX;
    startY = e.clientY;
    timer = setTimeout(fire, 320);
  });

  el.addEventListener('pointermove', (e) => {
    if (!timer) return;
    const dx = e.clientX - startX;
    const dy = e.clientY - startY;
    if (Math.hypot(dx, dy) > 10) clear();
  });

  el.addEventListener('pointerup', () => {
    const wasLong = fired;
    clear();
    if (!wasLong && onClick) onClick();
  });

  el.addEventListener('pointercancel', clear);
}

// ------------------------------------------------------------ 灯箱移动触控与手势系统
function bindLightboxGestures() {
  const stage = $('#lbStage');
  if (!stage) return;

  let startX = 0, startY = 0;
  let currentX = 0, currentY = 0;
  let isDragging = false;
  let touchStartTime = 0;
  let lastTapTime = 0;
  let singleTapTimer = 0;
  let initialPinchDist = 0;
  let initialZoom = 1;

  stage.addEventListener('touchstart', (e) => {
    if (e.touches.length === 1) {
      startX = e.touches[0].clientX;
      startY = e.touches[0].clientY;
      currentX = startX;
      currentY = startY;
      isDragging = true;
      touchStartTime = Date.now();
    } else if (e.touches.length === 2) {
      isDragging = false;
      clearTimeout(singleTapTimer);
      const dx = e.touches[0].clientX - e.touches[1].clientX;
      const dy = e.touches[0].clientY - e.touches[1].clientY;
      initialPinchDist = Math.hypot(dx, dy);
      initialZoom = S.zoom;
    }
  }, { passive: false });

  stage.addEventListener('touchmove', (e) => {
    if (e.touches.length === 1 && isDragging) {
      currentX = e.touches[0].clientX;
      currentY = e.touches[0].clientY;
      const dx = currentX - startX;
      const dy = currentY - startY;

      // 若处于放大状态，平移画面
      if (S.zoom > 1.05) {
        e.preventDefault();
        S.panX += dx * 0.8;
        S.panY += dy * 0.8;
        startX = currentX;
        startY = currentY;
        applyLBTransform();
      }
    } else if (e.touches.length === 2) {
      e.preventDefault();
      const dx = e.touches[0].clientX - e.touches[1].clientX;
      const dy = e.touches[0].clientY - e.touches[1].clientY;
      const dist = Math.hypot(dx, dy);
      if (initialPinchDist > 0) {
        const factor = dist / initialPinchDist;
        S.zoom = Math.max(0.6, Math.min(4, initialZoom * factor));
        applyLBTransform();
      }
    }
  }, { passive: false });

  stage.addEventListener('touchend', (e) => {
    if (isDragging && S.zoom <= 1.05) {
      const dx = currentX - startX;
      const dy = currentY - startY;
      const touchDuration = Date.now() - touchStartTime;

      // 1. 横向滑动翻页
      if (Math.abs(dx) > 45 && Math.abs(dy) < 60) {
        clearTimeout(singleTapTimer);
        if (dx < 0) lbStep(1);   // 左滑 -> 下一张
        else lbStep(-1);         // 右滑 -> 上一张
      }
      // 2. 下滑关闭灯箱
      else if (dy > 65 && Math.abs(dx) < 60) {
        clearTimeout(singleTapTimer);
        closeLB();
      }
      // 3. 点击事件检测 (位移小且耗时短)
      else if (Math.hypot(dx, dy) < 15 && touchDuration < 350) {
        const now = Date.now();
        if (now - lastTapTime < 280) {
          // 双击放大/还原
          clearTimeout(singleTapTimer);
          lastTapTime = 0;
          toggleZoomDoubleTap();
        } else {
          // 单击：立刻显示信息栏（不再等 280ms，也不再切换隐藏，
          // 否则连点两下会先等一拍再闪一下，像"点不动"）
          lastTapTime = now;
          clearTimeout(singleTapTimer);
          lbClickBlank();
        }
      }
    }
    isDragging = false;
    initialPinchDist = 0;
  });

  // PC 端鼠标拖拽平移、滚轮缩放与单击/双击支持
  let mouseDragging = false;
  let mouseStartX = 0, mouseStartY = 0;
  let mouseMoved = false;

  stage.addEventListener('mousedown', (e) => {
    if (e.button === 0) {
      mouseStartX = e.clientX;
      mouseStartY = e.clientY;
      mouseMoved = false;
      if (S.zoom > 1.05) {
        mouseDragging = true;
        stage.style.cursor = 'grabbing';
      }
    }
  });

  window.addEventListener('mousemove', (e) => {
    if (Math.hypot(e.clientX - mouseStartX, e.clientY - mouseStartY) > 5) {
      mouseMoved = true;
    }
    if (mouseDragging) {
      const dx = e.clientX - mouseStartX;
      const dy = e.clientY - mouseStartY;
      S.panX += dx;
      S.panY += dy;
      mouseStartX = e.clientX;
      mouseStartY = e.clientY;
      applyLBTransform();
    }
  });

  window.addEventListener('mouseup', () => {
    mouseDragging = false;
    stage.style.cursor = '';
  });

  // PC 单击 = 显示顶/底信息栏（不再切换隐藏；隐藏交给 4 秒自动收起或 Esc）
  stage.addEventListener('click', (e) => {
    if (e.target.closest('button') || e.target.closest('.lb-nav') || e.target.closest('#lbInfoPanel') || e.target.closest('video')) return;
    if (mouseMoved) return;
    if (S.zoom > 1.05) return;
    lbClickBlank();
  });

  stage.addEventListener('dblclick', (e) => {
    if (e.target.closest('button') || e.target.closest('.lb-nav') || e.target.closest('#lbInfoPanel') || e.target.closest('video')) return;
    toggleZoomDoubleTap();
  });

  stage.addEventListener('wheel', (e) => {
    if (!inLB()) return;
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.15 : 0.85;
    S.zoom = Math.max(0.5, Math.min(5, S.zoom * factor));
    if (S.zoom <= 1) { S.panX = 0; S.panY = 0; }
    applyLBTransform();
  }, { passive: false });
}

function toggleZoomDoubleTap() {
  if (S.zoom > 1.1) {
    S.zoom = 1;
    S.panX = 0;
    S.panY = 0;
  } else {
    S.zoom = 2.2;
  }
  applyLBTransform();
}

// ------------------------------------------------------------ 拖拽导入文件夹
async function handleDrop(dt) {
  toast('正在扫描拖入的图片...');
  const files = [];
  if (dt.items && dt.items.length) {
    for (const item of dt.items) {
      const e = item.webkitGetAsEntry && item.webkitGetAsEntry();
      if (e) await walkEntry(e, '', files);
    }
  } else if (dt.files) {
    for (const f of dt.files) {
      if (MEDIA_RE.test(f.name)) files.push({ file: f, folder: '' });
    }
  }

  if (!files.length) {
    toast('拖入的是非图片/视频文件；传文件请用右上角 🚀 互传抽屉');
    return;
  }

  files.sort((a, b) => (a.folder + '/' + a.file.name).localeCompare(b.folder + '/' + b.file.name, 'zh-CN', { numeric: true }));
  const items = files.map((o) => ({
    n: o.file.name,
    f: o.folder,
    s: o.file.size,
    w: 0,
    h: 0,
    v: VID_RE.test(o.file.name) ? 1 : 0,
    url: URL.createObjectURL(o.file),
  }));

  if (inLB()) closeLB();
  if (typeof revokeLocalUrls === 'function') revokeLocalUrls();
  S.local = true;
  S.items = items;
  S.path = '';
  S.q = '';
  $('#q').value = '';
  render();
  toast('已载入 ' + items.length + ' 个文件（本地拖入模式）');
}

async function walkEntry(entry, folder, out) {
  if (entry.isFile) {
    const file = await new Promise((res) => entry.file(res, () => res(null))).catch(() => null);
    if (file && MEDIA_RE.test(file.name)) out.push({ file, folder });
  } else if (entry.isDirectory) {
    const reader = entry.createReader();
    const ents = [];
    for (;;) {
      const batch = await new Promise((res) => reader.readEntries(res, () => res([])));
      if (!batch || !batch.length) break;
      ents.push(...batch);
    }
    const subFolder = folder ? folder + '/' + entry.name : entry.name;
    for (const sub of ents) await walkEntry(sub, subFolder, out);
  }
}

// 互传用：不挑类型，文件夹结构原样保留
async function walkEntryAll(entry, folder, out) {
  if (!entry) return;
  if (entry.isFile) {
    const file = await new Promise((res) => entry.file(res, () => res(null))).catch(() => null);
    if (file) out.push({ file, folder });
  } else if (entry.isDirectory) {
    const reader = entry.createReader();
    const ents = [];
    for (;;) {
      const batch = await new Promise((res) => reader.readEntries(res, () => res([])));
      if (!batch || !batch.length) break;
      ents.push(...batch);
    }
    const subFolder = folder ? folder + '/' + entry.name : entry.name;
    for (const sub of ents) await walkEntryAll(sub, subFolder, out);
  }
}

// ------------------------------------------------------------ 事件绑定
// ------------------------------------------------------------ 侧边面板按需加载
const PANEL_SCRIPTS = { transfer: '/js/transfer.js', dsh: '/js/dsh.js', reader: '/js/reader.js' };
const panelLoading = {};

function loadPanelScript(name) {
  if (panelLoading[name]) return panelLoading[name];
  panelLoading[name] = new Promise((resolve, reject) => {
    const el = document.createElement('script');
    el.src = PANEL_SCRIPTS[name];
    el.async = true;
    el.onload = () => resolve();
    el.onerror = () => { panelLoading[name] = null; reject(new Error('面板脚本加载失败：' + name)); };
    document.head.appendChild(el);
  });
  return panelLoading[name];
}

/** 第一次点击时才加载脚本；脚本里的绑定函数会自己接管后续点击 */
/**
 * 设置面板里的入口：面板脚本可能已经加载过，每次点都要把面板打开。
 * （lazyPanel 那个是给顶栏按钮用的——首次点击后由面板自己的监听接管开/关）
 */
function bindPanelEntry(btnSel, name, openFn) {
  const btn = $(btnSel);
  if (!btn) return;
  btn.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    loadPanelScript(name)
      .then(() => {
        const fn = window[openFn];
        if (typeof fn === 'function') fn();
      })
      .catch(() => {});
  });
}

function lazyPanel(btnSel, name, openFn) {
  const btn = $(btnSel);
  if (!btn) return;
  btn.addEventListener('click', (e) => {
    if (btn.__panelReady) return;          // 已初始化，交给面板自己的监听器
    e.preventDefault();
    e.stopImmediatePropagation();
    btn.__panelReady = true;
    loadPanelScript(name)
      .then(() => {
        const fn = window[openFn];
        if (typeof fn === 'function') fn();
      })
      .catch(() => { btn.__panelReady = false; });
  }, true);
}

function bindEvents() {
  // 顶栏菜单展开/折叠
  $('#btnMenu').addEventListener('click', () => {
    if (window.innerWidth <= 900) {
      const open = $('#sidebar').classList.toggle('open');
      $('#scrim').classList.toggle('on', open);
    } else {
      const hiding = document.body.classList.toggle('side-hide');
      scheduleReflow();
    }
  });

  $('#scrim').addEventListener('click', () => {
    $('#sidebar').classList.remove('open');
    $('#scrim').classList.remove('on');
  });

  // 搜索相关：输入防抖 120ms，避免每个字符都全量重建 DOM
  let searchTimer = 0;
  const onSearch = (val, immediate) => {
    S.q = val;
    const qc = $('#qClear');
    if (qc) qc.hidden = !val;
    if (searchTimer) { clearTimeout(searchTimer); searchTimer = 0; }
    if (immediate) { render(); return; }
    searchTimer = setTimeout(() => { searchTimer = 0; render(); }, 120);
  };

  const qi = $('#q');
  if (qi) {
    qi.addEventListener('input', (e) => onSearch(e.target.value));
  }
  const qc = $('#qClear');
  if (qc) {
    qc.addEventListener('click', () => {
      qi.value = '';
      onSearch('', true);
      qi.focus();
    });
  }

  // 移动端搜索弹出
  const btnSearchM = $('#btnSearchM');
  const mSearchWrap = $('#mSearchWrap');
  const qMobile = $('#qMobile');
  if (btnSearchM && mSearchWrap) {
    btnSearchM.addEventListener('click', () => {
      mSearchWrap.hidden = false;
      qMobile.focus();
    });
    $('#btnMSearchClose').addEventListener('click', () => {
      mSearchWrap.hidden = true;
      qMobile.value = '';
      onSearch('', true);
    });
    qMobile.addEventListener('input', (e) => onSearch(e.target.value));
  }

  // 侧边栏搜索筛选
  const sf = $('#sideFilterInput');
  if (sf) {
    let treeTimer = 0;
    sf.addEventListener('input', (e) => {
      S.folderFilter = e.target.value.trim();
      if (treeTimer) clearTimeout(treeTimer);
      treeTimer = setTimeout(() => { treeTimer = 0; renderTree(true); }, 120);
    });
  }

  // 侧边栏选项卡切换
  $$('.side-tab').forEach((tab) => {
    tab.addEventListener('click', () => {
      $$('.side-tab').forEach((t) => t.classList.remove('on'));
      tab.classList.add('on');
      const target = tab.dataset.tab;
      S.activeTab = target;
      $$('.side-panel').forEach((p) => p.classList.remove('on'));
      if (target === 'tree') { $('#tree').classList.add('on'); renderTree(); }
      if (target === 'fav') { $('#favList').classList.add('on'); renderFavList(); }
      if (target === 'hist') { $('#histList').classList.add('on'); renderHistList(); }
    });
  });

  // 根目录快捷按钮
  $('#btnRoot').addEventListener('click', () => openDir(''));

  // 排序下拉菜单
  const btnSort = $('#btnSort');
  const sortMenu = $('#sortMenu');
  if (btnSort && sortMenu) {
    btnSort.addEventListener('click', (ev) => {
      ev.stopPropagation();
      sortMenu.hidden = !sortMenu.hidden;
    });
    document.addEventListener('click', () => { sortMenu.hidden = true; });
    $$('#sortMenu .dd-item').forEach((item) => {
      item.addEventListener('click', () => {
        S.ui.sort = item.dataset.sort;
        sortMenu.hidden = true;
        syncSettingsUI();
        render();
        autoSave();
      });
    });
  }

  // 视图切换
  $('#btnGrid').addEventListener('click', () => setView('grid'));
  $('#btnSingle').addEventListener('click', () => setView('single'));
  longPress(
    $('#btnTwo'),
    () => openSpeedPop($('#btnTwo')),
    () => setView('two')
  );
  // PC 鼠标右键直接触发调节面板
  $('#btnTwo').addEventListener('contextmenu', (e) => {
    e.preventDefault();
    openSpeedPop($('#btnTwo'));
  });
  const bd = $('#btnDual');
  if (bd) bd.addEventListener('click', () => setView('dual'));

  // 移动端视图切换按钮
  const mv = $('#mViewToggle');
  if (mv) {
    mv.addEventListener('click', () => {
      const views = ['grid', 'two', 'single', 'dual'];
      const curIdx = views.indexOf(view());
      const nextView = views[(curIdx + 1) % views.length];
      setView(nextView);
      toast('已切换为: ' + (nextView === 'grid' ? '网格' : nextView === 'two' ? '瀑布流' : nextView === 'single' ? '条漫' : '双页'));
    });
  }

  // 移动端底栏翻屏
  $('#mPrev').addEventListener('click', () => pageScroll(-1));
  $('#mNext').addEventListener('click', () => pageScroll(1));

  // 旋转
  $('#btnRot').addEventListener('click', () => rotateBy(90));
  $('#mRot').addEventListener('click', () => rotateBy(90));

  // 自动滚动
  longPress(
    $('#btnAuto'),
    () => openSpeedPop($('#btnAuto')),
    () => setAuto(!S.autoOn)
  );
  $('#btnAuto').addEventListener('contextmenu', (e) => {
    e.preventDefault();
    openSpeedPop($('#btnAuto'));
  });
  longPress(
    $('#mAuto'),
    () => openSpeedPop($('#mAuto')),
    () => setAuto(!S.autoOn)
  );

  // 幻灯片
  $('#btnSlideshow').addEventListener('click', toggleSlideshow);

  // 收藏当前相册
  $('#btnFavCurrent').addEventListener('click', () => toggleFolderFav(S.path));

  // 删除当前相册（本地删除）
  const btnDeleteAlbum = $('#btnDeleteAlbum');
  if (btnDeleteAlbum) {
    btnDeleteAlbum.addEventListener('click', () => {
      if (S.path && !S.local) confirmAndDeleteAlbum(S.path);
    });
  }

  // 通用确认弹窗事件
  const confirmModal = $('#confirmModal');
  if (confirmModal) {
    confirmModal.addEventListener('click', (e) => {
      if (e.target === confirmModal) resolveConfirmModal(false);
    });
  }
  const btnCloseConfirm = $('#btnCloseConfirm');
  if (btnCloseConfirm) btnCloseConfirm.addEventListener('click', () => resolveConfirmModal(false));
  const btnConfirmCancel = $('#btnConfirmCancel');
  if (btnConfirmCancel) btnConfirmCancel.addEventListener('click', () => resolveConfirmModal(false));
  const btnConfirmOk = $('#btnConfirmOk');
  if (btnConfirmOk) {
    btnConfirmOk.addEventListener('click', () => {
      btnConfirmOk.disabled = true;
      resolveConfirmModal(true);
    });
  }

  // 局域网 QR 码
  $('#btnQrCode').addEventListener('click', openQrModal);
  $('#btnDrawerQr').addEventListener('click', openQrModal);
  $('#btnCloseQr').addEventListener('click', closeQrModal);
  $('#btnCopyQrUrl').addEventListener('click', () => {
    const inp = $('#qrUrlInput');
    inp.select();
    navigator.clipboard.writeText(inp.value).then(() => toast('已复制局域网链接'));
  });

  // 全屏
  $('#btnFullscreen').addEventListener('click', toggleFullscreen);
  $('#fsExit').addEventListener('click', toggleFullscreen);

  // 快捷键帮助
  $('#btnHelp').addEventListener('click', openHelpModal);
  $('#btnCloseHelp').addEventListener('click', closeHelpModal);

  // 设置面板
  $('#btnSettings').addEventListener('click', openSettings);
  $('#btnCloseSettings').addEventListener('click', closeSettings);
  $('#drawerScrim').addEventListener('click', closeSettings);
  $('#btnSaveSettings').addEventListener('click', () => {
    doSave().then(() => toast('设置已成功写入 config.json')).catch(() => {});
  });

  // 主题切换
  $('#btnTheme').addEventListener('click', () => {
    S.ui.theme = S.ui.theme === 'dark' ? 'light' : 'dark';
    applyTheme();
    syncSettingsUI();
    autoSave();
  });

  // 目录更改与子目录读取
  $('#btnRootPick').addEventListener('click', () => openPicker(''));
  $('#btnChangeRoot').addEventListener('click', () => openPicker(''));
  $('#btnRecursive').addEventListener('click', () => {
    S.ui.recursive = !S.ui.recursive;
    $('#btnRecursive').classList.toggle('on', S.ui.recursive);
    autoSave();
    openDir(S.path);
  });

  // 目录/文件选择器弹窗按钮
  $('#pickerCancel').addEventListener('click', () => setOpen('#picker', false));
  $('#pickerGo').addEventListener('click', () => browse($('#pickerPath').value.trim()));
  $('#pickerPath').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      browse($('#pickerPath').value.trim());
    }
  });
  $('#pickerUp').addEventListener('click', (ev) => {
    if (ev.currentTarget.__parent) browse(ev.currentTarget.__parent);
  });
  $('#pickerUse').addEventListener('click', usePickedFolder);
  const btnPickerAddDir = $('#pickerAddDir');
  if (btnPickerAddDir) {
    btnPickerAddDir.addEventListener('click', async () => {
      const dir = S.pickerCur || $('#pickerPath').value.trim();
      if (!dir) { toast('当前没有有效文件夹'); return; }
      const res = await addToStaging([dir]);
      if (res && res.added && res.added.length) setOpen('#picker', false);
    });
  }

  // 继续阅读横条
  const btnResume = $('#btnResume');
  if (btnResume) {
    btnResume.addEventListener('click', (e) => {
      e.stopPropagation();
      const rBar = $('#resumeBar');
      if (rBar) {
        rBar.hidden = true;
        rBar.style.display = 'none';
      }
      const hist = S.history[S.path];
      if (hist && hist.page > 0) {
        revealCell(hist.page - 1);
        openLB(hist.page - 1);
      }
    });
  }

  const btnDismissResume = $('#btnDismissResume');
  if (btnDismissResume) {
    btnDismissResume.addEventListener('click', (e) => {
      e.stopPropagation();
      dismissedResumePath = S.path;
      const rBar = $('#resumeBar');
      if (rBar) {
        rBar.hidden = true;
        rBar.style.display = 'none';
      }
    });
  }

  // 关闭 speedPop 按钮
  const btnClosePop = $('#btnClosePop');
  if (btnClosePop) {
    btnClosePop.addEventListener('click', (e) => {
      e.stopPropagation();
      closeSpeedPop();
    });
  }

  // 灯箱内部按钮
  $('#lbClose').addEventListener('click', closeLB);
  const quickExit = $('#lbQuickExit');
  if (quickExit) quickExit.addEventListener('click', closeLB);

  // 移动端侧边栏关闭按钮
  const btnCloseSidebar = $('#btnCloseSidebar');
  if (btnCloseSidebar) {
    btnCloseSidebar.addEventListener('click', () => {
      $('#sidebar').classList.remove('open');
      $('#scrim').classList.remove('on');
    });
  }
  $('#lbPrev').addEventListener('click', () => lbStep(-1));
  $('#lbNext').addEventListener('click', () => lbStep(1));
  $('#lbRot').addEventListener('click', () => {
    S.lbRot = (S.lbRot + 90) % 360;
    fitLB();
    applyLBTransform();
  });
  $('#lbZoomIn').addEventListener('click', () => {
    S.zoom = Math.min(4, S.zoom * 1.25);
    applyLBTransform();
  });
  $('#lbZoomOut').addEventListener('click', () => {
    S.zoom = Math.max(0.5, S.zoom / 1.25);
    if (S.zoom <= 1) { S.panX = 0; S.panY = 0; }
    applyLBTransform();
  });
  $('#lbZoomReset').addEventListener('click', () => {
    if (S.zoom === 1) S.zoom = 2; else { S.zoom = 1; S.panX = 0; S.panY = 0; }
    applyLBTransform();
  });
  $('#lbPlay').addEventListener('click', toggleSlideshow);
  $('#lbFull').addEventListener('click', toggleFullscreen);
  $('#lbInfo').addEventListener('click', toggleLBInfo);
  $('#btnCloseInfo').addEventListener('click', () => { toggleLBInfo(); });
  $('#lbSave').addEventListener('click', () => {
    const it = S.list[S.lbIndex];
    if (!it) return;
    const a = el('a');
    a.href = srcOf(it);
    a.download = it.n;
    a.click();
  });
  $('#lbDual').addEventListener('click', () => {
    const isNowDual = view() !== 'dual';
    setView(isNowDual ? 'dual' : 'grid');
    showLB();
  });

  // 绑定抽屉设置各选项卡
  bindDrawerSettingsEvents();

  // 两个侧边面板改成「第一次点开才下载并初始化」：
  // 省掉 71KB 脚本与 60 个监听器，不点开就永远不加载。
  lazyPanel('#btnTransfer', 'transfer', '__openTransfer');
  lazyPanel('#btnDshStatus', 'dsh', '__openDsh');

  // 移动端顶栏只留最常用的：这两个入口挪到设置里（桌面端这两个按钮是隐藏的）
  bindPanelEntry('#btnTransferM', 'transfer', '__openTransfer');
  bindPanelEntry('#btnDshM', 'dsh', '__openDsh');

  // 绑定全局键盘快捷键
  bindKeyboardShortcuts();

  // 绑定灯箱触控手势
  bindLightboxGestures();

  // 拖入导入
  window.addEventListener('dragover', (e) => e.preventDefault());
  window.addEventListener('drop', (e) => {
    e.preventDefault();
    const t = e.target;
    // 落在互传/DSH/设置抽屉里的拖放由各自处理，别被图库的「拖入浏览」抢走
    if (t && t.closest && (t.closest('#transferDrawer') || t.closest('#dshDrawer') || t.closest('#settings'))) return;
    if (e.dataTransfer) handleDrop(e.dataTransfer);
  });
}

function bindDrawerSettingsEvents() {
  const btnRefreshStats = $('#btnRefreshStats');
  if (btnRefreshStats) btnRefreshStats.addEventListener('click', () => loadSelfStats());

  $$('#fitRow .segb').forEach((b) => {
    b.addEventListener('click', () => {
      S.ui.fit = b.dataset.fit;
      syncSettingsUI();
      applyBoxes();
      autoSave();
    });
  });

  $$('#viewRow .segb').forEach((b) => {
    b.addEventListener('click', () => setView(b.dataset.view));
  });

  $$('#themeRow .segb').forEach((b) => {
    b.addEventListener('click', () => {
      S.ui.theme = b.dataset.theme;
      applyTheme();
      syncSettingsUI();
      autoSave();
    });
  });

  $$('#dualRtlRow .segb').forEach((b) => {
    b.addEventListener('click', () => {
      S.ui.dualRtl = (b.dataset.rtl === '1');
      syncSettingsUI();
      if (view() === 'dual') render();
      autoSave();
    });
  });

  $$('#dualCoverRow .segb').forEach((b) => {
    b.addEventListener('click', () => {
      S.ui.dualCover = (b.dataset.cover === '1');
      syncSettingsUI();
      if (view() === 'dual') render();
      autoSave();
    });
  });

  $$('#sortRow .segb').forEach((b) => {
    b.addEventListener('click', () => {
      S.ui.sort = b.dataset.sort;
      syncSettingsUI();
      render();
      autoSave();
    });
  });

  $$('#indexRow .segb').forEach((b) => {
    b.addEventListener('click', () => {
      S.ui.showIndex = (b.dataset.index === '1');
      syncSettingsUI();
      applyLayoutVars();
      autoSave();
    });
  });

  $$('#autoModeRow .segb').forEach((b) => {
    b.addEventListener('click', () => {
      S.ui.autoMode = b.dataset.mode;
      syncSettingsUI();
      autoSave();
    });
  });

  $$('#playModeRow .segb').forEach((b) => {
    b.addEventListener('click', () => {
      S.ui.playMode = b.dataset.play;
      syncSettingsUI();
      autoSave();
    });
  });

  $('#btnAutoInDrawer').addEventListener('click', () => setAuto(!S.autoOn));

  // 滑块事件
  const bindRng = (id, targetProp, labelId, suffix, updateFn) => {
    const r = $('#' + id);
    if (!r) return;
    r.addEventListener('input', (e) => {
      const v = Number(e.target.value);
      S.ui[targetProp] = v;
      if (labelId) $('#' + labelId).textContent = v + ' ' + (suffix || '');
      if (updateFn) updateFn();
      autoSave();
    });
  };

  bindRng('setCols', 'cols', 'vCols', '列', applyLayoutVars);
  bindRng('setGap', 'gap', 'vGap', 'px', applyLayoutVars);
  bindRng('setTwoCols', 'twoCols', 'vTwoCols', '列', applyLayoutVars);
  bindRng('setTwoH', 'twoH', 'vTwoH', '%', applyBoxes);
  bindRng('setSpeed', 'autoSpeed', 'vSpeed', 'px/s');
  bindRng('setStep', 'autoStep', 'vStep', '秒');
  bindRng('setSlide', 'slideSec', 'vSlide', '秒');

  // 浮层滑块
  bindRng('popSpeed', 'autoSpeed', 'popSpeedV', 'px/s');
  bindRng('popStep', 'autoStep', 'popStepV', 's');
  bindRng('popSlide', 'slideSec', 'popSlideV', 's');
  bindRng('popTwoH', 'twoH', 'popTwoHV', '%', applyBoxes);

  $$('#popColsSeg .pseg').forEach((b) => {
    b.addEventListener('click', () => {
      S.ui.twoCols = Number(b.dataset.c);
      syncSpeedPop();
      applyLayoutVars();
      autoSave();
    });
  });
}

// ------------------------------------------------------------ 快捷键体系
function bindKeyboardShortcuts() {
  window.addEventListener('keydown', (e) => {
    const tag = (e.target && e.target.tagName) || '';
    if (tag === 'INPUT' || tag === 'TEXTAREA') {
      if (e.key === 'Escape') e.target.blur();
      return;
    }

    switch (e.key) {
      case '1': setView('grid'); break;
      case '2': setView('single'); break;
      case '3': setView('two'); break;
      case '4': setView('dual'); break;
      case '-': nudgeCols(-1); break;
      case '=': case '+': nudgeCols(1); break;
      case 'r': case 'R': rotateBy(90); break;
      case 'f': case 'F': toggleFullscreen(); break;
      case ' ':
        e.preventDefault();
        if (inLB()) toggleSlideshow(); else setAuto(!S.autoOn);
        break;
      case 'ArrowLeft':
        if (inLB()) lbStep(-1); break;
      case 'ArrowRight':
        if (inLB()) lbStep(1); break;
      case 'i': case 'I':
        if (inLB()) toggleLBInfo(); break;
      case '?':
        openHelpModal(); break;
      case '/':
        e.preventDefault();
        const qi = $('#q');
        if (qi) { qi.focus(); qi.select(); }
        break;
      case 'm': case 'M':
        $('#btnMenu').click(); break;
      case 'Escape':
        hideFolderContextMenu();
        hideItemContextMenu();
        if (isOpen('#confirmModal')) resolveConfirmModal(false);
        else if ($('#speedPop') && !$('#speedPop').hidden && $('#speedPop').style.display !== 'none') closeSpeedPop();
        else if (isOpen('#dshDrawer')) {
          if (window.__closeDsh) window.__closeDsh();
          else {
            setOpen('#dshDrawer', false);
            const ds = $('#dshScrim');
            if (ds) ds.classList.remove('on');
            const bd = $('#btnDshStatus');
            if (bd) bd.classList.remove('on');
            if (window.__closeDshSse) window.__closeDshSse();
          }
        }
        else if ($('#sortMenu') && !$('#sortMenu').hidden) $('#sortMenu').hidden = true;
        else if (isOpen('#helpModal')) closeHelpModal();
        else if (isOpen('#qrModal')) closeQrModal();
        else if (isOpen('#picker')) setOpen('#picker', false);
        else if (isOpen('#transferDrawer')) {
          setOpen('#transferDrawer', false);
          const ts = $('#transferScrim');
          if (ts) ts.classList.remove('on');
          const bt = $('#btnTransfer');
          if (bt) bt.classList.remove('on');
        }
        else if (isOpen('#settings')) closeSettings();
        else if (inLB()) closeLB();
        else if (S.immersive) toggleFullscreen();
        break;
      default: break;
    }
  });

  // 同步原生全屏退出状态 (用户按 Esc 退出原生全屏时触发)
  const syncFsState = () => {
    const nativeFs = !!(document.fullscreenElement || document.webkitFullscreenElement);
    if (!nativeFs && S.immersive) {
      document.body.classList.remove('fs-mode');
      S.immersive = false;
      const bf = $('#btnFullscreen');
      if (bf) bf.classList.remove('on');
      const fe = $('#fsExit');
      if (fe) fe.setAttribute('aria-hidden', 'true');
    }
  };
  document.addEventListener('fullscreenchange', syncFsState);
  document.addEventListener('webkitfullscreenchange', syncFsState);

  // 页面滚动时自动收起调节浮层
  window.addEventListener('scroll', () => {
    if ($('#speedPop') && !$('#speedPop').hidden && $('#speedPop').style.display !== 'none') {
      closeSpeedPop();
    }
  }, { passive: true });

  // 页面隐藏/切后台时补发存盘
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flushSave();
    else unlockScroll();
  });
  window.addEventListener('pagehide', flushSave);
  window.addEventListener('beforeunload', flushSave);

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
      if (inLB()) {
        fitLB();
        applyLBTransform();
      }
    }, 140);
  });
}

function setView(v) {
  S.ui.view = v;
  applyLayoutVars();
  syncSettingsUI();
  scheduleReflow();
  autoSave();
}

function nudgeCols(d) {
  if (view() === 'two') {
    S.ui.twoCols = Math.max(2, Math.min(6, (S.ui.twoCols || 2) + d));
  } else {
    S.ui.cols = Math.max(1, Math.min(8, (S._cols || S.ui.cols) + d));
  }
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
  if (inLB()) {
    S.lbRot = S.ui.rot;
    fitLB();
    applyLBTransform();
  }
}

function pageScroll(dir) {
  const step = Math.round(window.innerHeight * 0.88);
  window.scrollBy({ top: dir * step, behavior: 'smooth' });
}

let reflowTimer = 0;
function scheduleReflow() {
  clearTimeout(reflowTimer);
  reflowTimer = setTimeout(() => {
    applyBoxes();
  }, 40);
}

// ------------------------------------------------------------ 启动
async function loadConfig() {
  try {
    const c = await api('/api/config');
    if (!c || typeof c !== 'object') throw new Error('服务端返回配置异常');
    S.rootPath = c.root || '';
    S.configuredRoot = c.configuredRoot || '';
    S.rootMissing = !!c.rootMissing;
    S.ui = Object.assign({}, DEFAULT_UI, c.ui || {});
    if (S.ui.sort === 'name') S.ui.sort = 'name_asc';
    S.favorites = c.favorites || { folders: [], items: [] };
    S.history = c.history || {};
    S.books = c.books || {};
    S.cfgPath = c.configPath || '';
    S.cfgLoaded = true;
    S.cfgError = c.configError || '';
  } catch (e) {
    S.cfgLoaded = false;
    S.cfgError = e.message || String(e);
  }
}

async function boot() {
  bindEvents();
  await loadConfig();
  applyAll();

  if (window.innerWidth <= 900) {
    document.body.classList.remove('side-hide');
    $('#sidebar').classList.remove('open');
    const scrim = $('#scrim');
    if (scrim) scrim.classList.remove('on');
  }

  if (!S.cfgLoaded) { renderEmpty('cfg-error', S.cfgError); return; }
  if (S.cfgError) { renderEmpty('cfg-error', S.cfgError); return; }

  // 优先加载图库内容，绝不被状态/网络探测阻塞首屏
  if (!S.rootPath) {
    renderEmpty(S.rootMissing ? 'root-missing' : 'no-root');
  } else {
    let start = '';
    try { start = new URLSearchParams(location.search).get('p') || ''; } catch (e) { }
    await openDir(start, { replace: true });
  }

  // 中转区角标要显示数量、DSH 按钮上的小圆点要显示状态：
  // 这里只各拉一次很轻的接口；SSE 长连接与轮询等面板真正打开再建立
  loadStaging();
  setTimeout(() => {
    if (!document.hidden) loadDshStatus();
    // 深链：?dsh=1 直接打开 DSH 监控抽屉（按需加载脚本后再开）
    try {
      if (/[?&]dsh=1\b/.test(location.search)) {
        loadPanelScript('dsh').then(() => { if (window.__openDsh) window.__openDsh(); }).catch(() => {});
      }
    } catch (e) {}
  }, 500);

  setInterval(() => {
    if (document.hidden) return;
    if (isOpen('#transferDrawer')) loadStaging();
    if (isOpen('#dshDrawer')) loadDshStatus();
  }, 15000);
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
else boot();
