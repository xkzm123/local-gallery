// ------------------------------------------------------------ 局域网极速互传与文件中转区事件
function bindTransferDrawerEvents() {
  const btn = $('#btnTransfer');
  const drawer = $('#transferDrawer');
  const scrim = $('#transferScrim');
  const btnClose = $('#btnCloseTransfer');

  function openTransfer(targetTab) {
    closeSpeedPop();
    if (isOpen('#settings')) closeSettings();
    if (isOpen('#dshDrawer')) {
      if (window.__closeDsh) window.__closeDsh();
      else {
        setOpen('#dshDrawer', false);
        const ds = $('#dshScrim');
        if (ds) ds.classList.remove('on');
        const bdsh = $('#btnDshStatus');
        if (bdsh) bdsh.classList.remove('on');
        if (window.__closeDshSse) window.__closeDshSse();
      }
    }
    const sm = $('#sortMenu');
    if (sm) sm.hidden = true;

    setOpen(drawer, true);
    if (btn) btn.classList.add('on');
    if (scrim) scrim.classList.add('on');
    if (targetTab) switchTransferTab(targetTab);
    loadStaging();
    loadNetworkProbe();
    checkSendToStatus();
    scanLanDevices(false);
    ensureTransferSse();
  }

  function closeTransfer() {
    setOpen(drawer, false);
    if (btn) btn.classList.remove('on');
    if (scrim) scrim.classList.remove('on');
  }

  function switchTransferTab(target) {
    $$('.drawer-tabs .dtab').forEach((t) => t.classList.toggle('active', t.dataset.tab === target));
    $$('#transferDrawer .tab-pane').forEach((p) => p.classList.remove('active'));
    if (target === 'staging') {
      const p = $('#tabContentStaging');
      if (p) p.classList.add('active');
    } else if (target === 'backup') {
      const p = $('#tabContentBackup');
      if (p) p.classList.add('active');
    } else if (target === 'speed') {
      const p = $('#tabContentSpeed');
      if (p) p.classList.add('active');
    }
  }

  if (btn) btn.addEventListener('click', () => {
    if (isOpen(drawer)) closeTransfer();
    else openTransfer();
  });
  if (btnClose) btnClose.addEventListener('click', closeTransfer);
  if (scrim) scrim.addEventListener('click', closeTransfer);

  // 选项卡切换
  $$('.drawer-tabs .dtab').forEach((tab) => {
    tab.addEventListener('click', () => switchTransferTab(tab.dataset.tab));
  });

  // 打包下载全部 ZIP
  const btnZip = $('#btnStagingZip');
  if (btnZip) {
    btnZip.addEventListener('click', () => {
      if (!S.staging || !S.staging.length) {
        toast('中转区为空，请先登记本机路径或在卡片上右键添加');
        return;
      }
      window.open('/api/staging/zip', '_blank');
      toast('正在按原始路径流式打包中转区文件...');
    });
  }

  // 清空中转区
  const btnClear = $('#btnStagingClear');
  if (btnClear) {
    btnClear.addEventListener('click', async () => {
      if (!S.staging || !S.staging.length) return;
      const ok = await showConfirmModal({
        title: '清空中转区索引',
        message: `确认清空中转区中的 ${S.staging.length} 项记录吗？`,
        detail: '只会清空中转区路径索引，不会删除电脑硬盘中的任何源文件。',
        confirmText: '确认清空',
        danger: false,
      });
      if (ok) clearStaging();
    });
  }

  // PC 零拷贝路径解析与登记
  function parsePathLines(raw) {
    const out = [];
    for (const line of String(raw || '').split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      // 兼容资源管理器 Ctrl+Shift+C 的多个带引号路径（如 "D:\a.png" "D:\b.png"）
      const quotedMatches = [...trimmed.matchAll(/"([^"]+)"/g)].map((m) => m[1].trim()).filter(Boolean);
      if (quotedMatches.length && /^("[^"]+"\s*)+$/.test(trimmed)) {
        out.push(...quotedMatches);
      } else {
        out.push(trimmed.replace(/^["']|["']$/g, ''));
      }
    }
    return [...new Set(out)];
  }

  function extractDroppedPaths(dt) {
    const found = [];
    if (!dt) return found;
    if (dt.files && dt.files.length) {
      for (const f of dt.files) {
        if (typeof f.path === 'string' && f.path.trim()) found.push(f.path.trim());
      }
    }
    if (found.length) return [...new Set(found)];

    const uriList = dt.getData && dt.getData('text/uri-list');
    if (uriList) {
      for (const line of uriList.split(/\r?\n/)) {
        const s = line.trim();
        if (!s || s.startsWith('#')) continue;
        if (/^file:\/\//i.test(s)) found.push(s);
      }
    }
    if (found.length) return [...new Set(found)];

    const plain = dt.getData && dt.getData('text/plain');
    if (plain) {
      for (const cand of parsePathLines(plain)) {
        if (/^([A-Za-z]:[\\/]|\\\\|file:\/\/|\/)/.test(cand)) found.push(cand);
      }
    }
    return [...new Set(found)];
  }

  const pathInput = $('#stagingPathInput');
  const btnAddPath = $('#btnAddStagingPath');
  async function submitTypedPaths() {
    if (!pathInput) return;
    const paths = parsePathLines(pathInput.value);
    if (!paths.length) {
      toast('请先粘贴或输入本机文件/文件夹完整路径');
      return;
    }
    const res = await addToStaging(paths);
    if (res && res.added && res.added.length) {
      pathInput.value = '';
    }
  }
  if (btnAddPath) btnAddPath.addEventListener('click', submitTypedPaths);
  if (pathInput) {
    pathInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        submitTypedPaths();
      }
    });
  }

  const btnBrowseStaging = $('#btnStagingBrowse');
  if (btnBrowseStaging) {
    btnBrowseStaging.addEventListener('click', () => openPicker(S.rootPath || '', 'staging'));
  }

  const btnInstallSendTo = $('#btnInstallSendTo');
  async function checkSendToStatus() {
    if (!btnInstallSendTo || !S.clientIsLocal) return;
    try {
      const st = await api('/api/staging/sendto-status');
      if (!st.supported) {
        btnInstallSendTo.hidden = true;
        return;
      }
      btnInstallSendTo.hidden = false;
      btnInstallSendTo.textContent = st.installed ? '✅ 已安装右键「发送到」' : '⚙️ 安装右键「发送到」';
    } catch (e) {}
  }
  if (btnInstallSendTo) {
    btnInstallSendTo.addEventListener('click', async () => {
      try {
        const res = await api('/api/staging/install-sendto', { method: 'POST' });
        btnInstallSendTo.textContent = '✅ 已安装右键「发送到」';
        toast('已添加 Windows 右键「发送到 → 本地图库中转站」');
        if (res.path) btnInstallSendTo.title = res.path;
      } catch (e) {
        toast('安装失败: ' + e.message);
      }
    });
  }

  // 文件上传（手机与本机通用）：浏览器拿不到磁盘路径时，把文件真正传进中转区
  const fileInput = $('#inputUploadFile');
  const dropzone = $('#uploadDropzone');

  function uploadOneFile(file, onProgress, folder) {
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      const album = folder ? ('_inbox/' + folder) : '_inbox';
      const url = '/api/upload?album=' + encodeURIComponent(album) + '&filename=' + encodeURIComponent(file.name);
      xhr.open('POST', url, true);
      xhr.setRequestHeader('x-filename', encodeURIComponent(file.name));
      xhr.upload.onprogress = (ev) => {
        if (ev.lengthComputable && onProgress) onProgress(ev.loaded, ev.total);
      };
      xhr.onload = () => {
        let j = null;
        try { j = JSON.parse(xhr.responseText); } catch (e) {}
        if (xhr.status >= 200 && xhr.status < 300) resolve(j);
        else reject(new Error((j && j.error) || ('HTTP ' + xhr.status)));
      };
      xhr.onerror = () => reject(new Error('网络传输中断'));
      xhr.onabort = () => reject(new Error('上传已取消'));
      xhr.send(file);
    });
  }

  async function handleFilesUpload(inputFiles) {
    const files = Array.from(inputFiles || []);
    if (!files.length) return;
    const progressWrap = $('#uploadProgress');
    const bar = $('#uploadBarFill');
    const statusTxt = $('#uploadStatusText');
    if (progressWrap) progressWrap.hidden = false;

    let success = 0;
    let lastErr = '';
    const total = files.length;
    const t0 = Date.now();
    let sentBytes = 0;
    const totalBytes = files.reduce((a, f) => a + (f.file ? f.file.size : f.size), 0);

    for (let i = 0; i < total; i++) {
      const entry = files[i];
      const file = entry.file || entry;
      const folder = entry.folder || '';
      if (statusTxt) {
        statusTxt.textContent = `正在传输 (${i + 1}/${total}): ${folder ? folder + '/' : ''}${file.name} (${fmtSize(file.size)})`;
      }
      if (bar) bar.style.width = Math.round((i / total) * 100) + '%';
      try {
        await uploadOneFile(file, (loaded) => {
          const pct = ((sentBytes + loaded) / Math.max(1, totalBytes)) * 100;
          if (bar) bar.style.width = Math.min(100, pct).toFixed(1) + '%';
        }, folder);
        success++;
        sentBytes += file.size;
      } catch (err) {
        lastErr = err.message || '上传失败';
        console.error('Upload error', err);
        sentBytes += file.size;
      }
    }

    if (bar) bar.style.width = '100%';
    if (success > 0) {
      const sec = Math.max(0.1, (Date.now() - t0) / 1000);
      const rate = ((totalBytes / (1024 * 1024)) / sec).toFixed(1);
      if (statusTxt) statusTxt.textContent = `传输完成！成功 ${success} / ${total} 个文件 · 平均 ${rate} MB/s`;
      toast(`已传送到 PC 中转区 (${success} 项)`);
      await loadStaging();
      if (S.path === '' || S.path === '_inbox') renderTree(true);
    } else {
      if (statusTxt) statusTxt.textContent = '上传失败：' + (lastErr || '未知错误');
      toast('上传失败：' + (lastErr || '未知错误'));
    }
    setTimeout(() => {
      if (progressWrap) progressWrap.hidden = true;
      if (bar) bar.style.width = '0%';
    }, 2500);
  }

  if (fileInput) {
    fileInput.addEventListener('change', (e) => {
      if (e.target.files && e.target.files.length) {
        handleFilesUpload(e.target.files);
        fileInput.value = '';
      }
    });
  }

  if (dropzone) {
    dropzone.addEventListener('click', () => {
      if (S.clientIsLocal) {
        openPicker(S.rootPath || '', 'staging');
      } else if (fileInput) {
        fileInput.click();
      }
    });
    dropzone.addEventListener('dragover', (e) => {
      e.preventDefault();
      dropzone.classList.add('dragover');
    });
    dropzone.addEventListener('dragleave', () => {
      dropzone.classList.remove('dragover');
    });
    dropzone.addEventListener('drop', async (e) => {
      e.preventDefault();
      e.stopPropagation();
      dropzone.classList.remove('dragover');
      const dt = e.dataTransfer;
      if (!dt) return;

      // 1) 能拿到真实磁盘路径（Electron / 资源管理器文本）→ 零拷贝登记
      const diskPaths = extractDroppedPaths(dt);
      if (diskPaths.length) {
        await addToStaging(diskPaths);
        return;
      }

      // 2) 普通浏览器拿不到路径 → 直接上传，任何类型都收（zip / exe / pdf / 文档…）
      const entries = [];
      if (dt.items && dt.items.length) {
        for (const item of dt.items) {
          if (item.kind !== 'file') continue;
          const entry = item.webkitGetAsEntry && item.webkitGetAsEntry();
          if (entry) await walkEntryAll(entry, '', entries);
          else {
            const f = item.getAsFile && item.getAsFile();
            if (f) entries.push({ file: f, folder: '' });
          }
        }
      }
      if (!entries.length && dt.files && dt.files.length) {
        for (const f of dt.files) entries.push({ file: f, folder: '' });
      }
      if (entries.length) {
        await handleFilesUpload(entries);
        return;
      }
      toast('没有识别到可传输的文件，试试点击此框选择文件');
    });
  }

  // 备份与备用机命令复制
  const btnCopyTermux = $('#btnCopyTermux');
  if (btnCopyTermux) {
    btnCopyTermux.addEventListener('click', () => {
      const input = $('#cmdTermuxDeploy');
      if (input) {
        navigator.clipboard.writeText(input.value)
          .then(() => toast('已复制 Termux 备用机部署命令'))
          .catch(() => toast(input.value));
      }
    });
  }

  const btnCopyPs = $('#btnCopyPs');
  if (btnCopyPs) {
    btnCopyPs.addEventListener('click', () => {
      const input = $('#cmdPsDeploy');
      if (input) {
        navigator.clipboard.writeText(input.value)
          .then(() => toast('已复制 PowerShell 备用节点命令'))
          .catch(() => toast(input.value));
      }
    });
  }

  // 备份包下载
  const btnDlCode = $('#btnDownloadCodeBundle');
  if (btnDlCode) {
    btnDlCode.addEventListener('click', () => {
      window.open('/api/backup/bundle?with_media=0', '_blank');
      toast('正在打包下载项目核心包...');
    });
  }

  const btnDlFull = $('#btnDownloadFullBackup');
  if (btnDlFull) {
    btnDlFull.addEventListener('click', async () => {
      const ok = await showConfirmModal({
        title: '全量备份下载',
        message: '全量备份包含程序源码和当前图库的所有照片与视频，将线速流式打包下载。',
        detail: '若图库体积较大，下载过程可能需要数分钟，请保持局域网连接稳定。',
        confirmText: '开始打包下载',
        danger: false,
      });
      if (!ok) return;
      window.open('/api/backup/bundle?with_media=1', '_blank');
      toast('正在线速流式打包全量备份...');
    });
  }

  // 局域网在线设备扫描 + 双端真实测速 + 缓存清理
  let isSpeedtesting = false;
  let pendingInvite = null;
  let transferSse = null;

  const btnScan = $('#btnScanLanDevices');
  const devListEl = $('#lanDeviceList');
  const btnPeerSpeed = $('#btnStartPeerSpeedtest');
  const inviteBanner = $('#speedtestInviteBanner');
  const inviteText = $('#speedInviteText');
  const btnAcceptInvite = $('#btnAcceptSpeedInvite');
  const btnRejectInvite = $('#btnRejectSpeedInvite');
  const chkAutoAccept = $('#chkAutoAcceptSpeed');
  const speedModeSel = $('#speedModeSelect');
  const speedSizeSel = $('#speedSizeSelect');
  const speedStreamsSel = $('#speedStreamsSelect');
  const meterVal = $('#speedMeterVal');
  const meterUnit = $('#speedMeterUnit');
  const meterMbps = $('#speedMeterMbps');
  const resRttEl = $('#speedResRtt');
  const resDownEl = $('#speedResDown');
  const resUpEl = $('#speedResUp');
  const speedStatus = $('#speedtestStatus');

  if (chkAutoAccept) {
    try { chkAutoAccept.checked = localStorage.getItem('lg_auto_accept_speed') === '1'; } catch (e) {}
    chkAutoAccept.addEventListener('change', () => {
      try { localStorage.setItem('lg_auto_accept_speed', chkAutoAccept.checked ? '1' : '0'); } catch (e) {}
    });
  }

  function renderLanDevices() {
    if (!devListEl) return;
    devListEl.innerHTML = '';

    const options = [];
    // 当从手机/远端设备访问时，图库主机是最直接的双端 Wi-Fi 测速目标
    if (!S.clientIsLocal) {
      const hostIp = (S.net && S.net.lan && S.net.lan[0] && S.net.lan[0].ip) || location.hostname;
      options.push({
        type: 'server',
        id: 'host',
        ip: hostIp,
        label: `图库主机 (${hostIp})`,
        sub: '当前设备 ↔ 电脑图库服务端直连测速',
        tag: '推荐目标',
        tagCls: 'lan-tag',
        disabled: false,
      });
    }

    for (const peer of (S.transferPeers || [])) {
      const isMe = peer.clientId === S.clientId;
      const bothLocal = !!(peer.isLocal && S.clientIsLocal);
      // 自己 / 同一台电脑上的其他窗口没有测速意义，直接不显示，免得列表又长又乱
      if (isMe || bothLocal) continue;
      options.push({
        type: 'peer',
        id: peer.clientId,
        ip: peer.ip,
        label: peer.deviceName || peer.ip,
        sub: `${peer.ip} · 在线网页端`,
        tag: '在线',
        tagCls: 'lan-tag',
        disabled: false,
      });
    }

    for (const node of (S.peerNodes || [])) {
      options.push({
        type: 'node',
        id: node.ip,
        port: node.port,
        ip: node.ip,
        label: `备用图库节点 (${node.ip}:${node.port})`,
        sub: node.root || '局域网对等节点服务',
        tag: '备用节点',
        tagCls: 'lan-tag node',
        disabled: false,
      });
    }

    // 自动选中第一个可用跨设备目标
    const validOpts = options.filter((o) => !o.disabled);
    if (!S.selectedSpeedTarget || !validOpts.some((o) => o.type === S.selectedSpeedTarget.type && o.id === S.selectedSpeedTarget.id)) {
      S.selectedSpeedTarget = validOpts.length ? validOpts[0] : null;
    }

    if (!options.length && !(S.lanDevices || []).length) {
      devListEl.innerHTML = '<div class="hint">暂未发现其他在线端。用手机打开当前局域网地址即可实时上线。</div>';
    } else {
      for (const opt of options) {
        const card = el('div', 'lan-dev-card');
        if (opt.disabled) card.classList.add('disabled');
        const isSel = S.selectedSpeedTarget && S.selectedSpeedTarget.type === opt.type && S.selectedSpeedTarget.id === opt.id;
        if (isSel) card.classList.add('selected');

        const info = el('div', 'lan-dev-info');
        const title = el('div', 'lan-dev-title');
        title.appendChild(document.createTextNode(opt.label + ' '));
        title.appendChild(el('span', opt.tagCls, opt.tag));
        info.appendChild(title);
        info.appendChild(el('div', 'lan-dev-sub mono', opt.sub));
        card.appendChild(info);

        card.addEventListener('click', () => {
          if (opt.disabled) {
            toast('同一台电脑回环测速没有物理意义，请选择手机端或局域网备用节点');
            return;
          }
          S.selectedSpeedTarget = opt;
          renderLanDevices();
        });
        devListEl.appendChild(card);
      }

      // 展示路由器 ARP/ICMP 扫出的其他局域网在线主机（网关、本机、已连接网页端都排除）
      const selfIps = new Set((((S.net || {}).lan) || []).map((x) => x.ip));
      const gw = (S.net || {}).gateway || '';
      const extraHosts = (S.lanDevices || []).filter((d) => !d.self
        && !(d.connectedClients && d.connectedClients.length)
        && d.ip !== gw
        && !selfIps.has(d.ip));
      if (extraHosts.length) {
        const subHdr = el('div', 'hint', `局域网在线 IP（${extraHosts.length} 台，在设备上打开本网址即可测速）：`);
        subHdr.style.marginTop = '4px';
        devListEl.appendChild(subHdr);
        for (const d of extraHosts.slice(0, 12)) {
          const card = el('div', 'lan-dev-card disabled');
          const info = el('div', 'lan-dev-info');
          const title = el('div', 'lan-dev-title');
          title.appendChild(document.createTextNode(d.ip + ' '));
          title.appendChild(el('span', 'lan-tag self', d.randomMac ? '在线(随机MAC)' : '局域网在线'));
          info.appendChild(title);
          info.appendChild(el('div', 'lan-dev-sub mono', d.mac || 'ARP 在线'));
          card.appendChild(info);
          card.addEventListener('click', () => {
            toast(`请在设备 ${d.ip} 上打开本图库网页，即刻可互发测速请求`);
          });
          devListEl.appendChild(card);
        }
      }
    }

    const peerBadge = $('#stagingPeerBadge');
    if (peerBadge) {
      const onlineOthers = (S.transferPeers || []).filter((p) => p.clientId !== S.clientId && !(p.isLocal && S.clientIsLocal)).length;
      peerBadge.textContent = onlineOthers > 0 ? `· 在线跨端 ${onlineOthers}` : '';
    }
  }

  async function scanLanDevices(manual = false) {
    if (btnScan && manual) {
      btnScan.disabled = true;
      btnScan.textContent = '扫描中...';
    }
    try {
      const data = await api('/api/network/devices?scan=' + (manual ? '1' : '0'));
      S.transferPeers = data.peers || [];
      S.peerNodes = data.peerNodes || [];
      S.lanDevices = data.devices || [];
      if (typeof data.clientIsLocal === 'boolean') S.clientIsLocal = data.clientIsLocal;
      if (data.clientIp) S.clientIp = data.clientIp;
      syncClientRoleUi();
      renderLanDevices();
      if (manual) toast(`扫描完成：发现 ${S.lanDevices.length} 台在线设备，${S.transferPeers.length} 个在线网页端`);
    } catch (e) {
      if (manual) toast('设备扫描失败: ' + e.message);
    } finally {
      if (btnScan && manual) {
        btnScan.disabled = false;
        btnScan.textContent = '🔍 扫描设备';
      }
    }
  }

  if (btnScan) btnScan.addEventListener('click', () => scanLanDevices(true));

  // 执行实际网络测速并严格即时释放所有分块与 Blob 内存
  // 执行实际网络测速：多流并行才能压满 Wi-Fi / 千兆链路，单流经常只能跑到一半
  async function runNetworkSpeedMeasurement({ mode, sizeMb, onProgress, streams }) {
    const N = Math.max(1, Math.min(8, Number(streams) || 4));
    const rttSamples = [];
    for (let i = 0; i < 3; i++) {
      const t0 = performance.now();
      await fetch('/api/network/speedtest/ping?nonce=' + Date.now() + '_' + i, { cache: 'no-store' });
      rttSamples.push(performance.now() - t0);
    }
    const rttMs = Number((rttSamples.reduce((a, b) => a + b, 0) / rttSamples.length).toFixed(1));
    let downRes = null;
    let upRes = null;

    if (mode === 'down' || mode === 'both') {
      const totalMb = Math.max(N, Math.min(128, Number(sizeMb) || 32));
      const perMb = Math.max(1, Math.round(totalMb / N));
      const expectedTotal = perMb * N * 1024 * 1024;
      let received = 0;
      const t0 = performance.now();
      let lastReport = t0;

      const one = async (idx) => {
        const res = await fetch('/api/network/speedtest/download?size=' + perMb + '&nonce=' + Date.now() + '_' + idx, { cache: 'no-store' });
        if (!res.ok) throw new Error('下行测速接口返回 HTTP ' + res.status);
        const reader = res.body.getReader();
        try {
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            received += value.length;
            const now = performance.now();
            if (now - lastReport >= 150) {
              const dtSec = Math.max(0.01, (now - t0) / 1000);
              const mBps = Number(((received / (1024 * 1024)) / dtSec).toFixed(1));
              const mbps = Math.round((received * 8) / (dtSec * 1000000));
              if (onProgress) onProgress({ phase: 'down', mBps, mbps, bytes: received, totalBytes: expectedTotal, streams: N });
              lastReport = now;
            }
          }
        } finally {
          try { await reader.cancel(); } catch (e) {}
        }
      };

      await Promise.all(Array.from({ length: N }, (_, i) => one(i)));
      const dtSec = Math.max(0.01, (performance.now() - t0) / 1000);
      downRes = {
        mBps: Number(((received / (1024 * 1024)) / dtSec).toFixed(1)),
        mbps: Math.round((received * 8) / (dtSec * 1000000)),
        bytes: received,
        streams: N,
      };
      if (onProgress) onProgress({ phase: 'down', ...downRes, totalBytes: expectedTotal });
    }

    if (mode === 'up' || mode === 'both') {
      const totalMb = Math.max(N, Math.min(64, Number(sizeMb) || 32));
      const perMb = Math.max(1, Math.round(totalMb / N));
      const perBytes = perMb * 1024 * 1024;
      const payloadBytes = perBytes * N;
      let buf = new Uint8Array(perBytes);
      const blob = new Blob([buf], { type: 'application/octet-stream' });
      buf = null;

      let loadedTotal = 0;
      const t0 = performance.now();
      let lastReport = t0;
      const bump = (loaded) => {
        loadedTotal += loaded;
        const now = performance.now();
        if (now - lastReport >= 150) {
          const dtSec = Math.max(0.01, (now - t0) / 1000);
          const mBps = Number(((loadedTotal / (1024 * 1024)) / dtSec).toFixed(1));
          const mbps = Math.round((loadedTotal * 8) / (dtSec * 1000000));
          if (onProgress) onProgress({ phase: 'up', mBps, mbps, bytes: loadedTotal, totalBytes: payloadBytes, streams: N });
          lastReport = now;
        }
      };

      const one = (idx) => new Promise((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        let last = 0;
        xhr.open('POST', '/api/network/speedtest/upload?nonce=' + Date.now() + '_' + idx, true);
        xhr.upload.onprogress = (ev) => {
          if (!ev.lengthComputable) return;
          const delta = ev.loaded - last;
          last = ev.loaded;
          if (delta > 0) bump(delta);
        };
        xhr.onload = () => (xhr.status >= 200 && xhr.status < 300) ? resolve() : reject(new Error('上行测速失败 HTTP ' + xhr.status));
        xhr.onerror = () => reject(new Error('上行测速网络中断'));
        xhr.send(blob);
      });

      await Promise.all(Array.from({ length: N }, (_, i) => one(i)));
      const dtSec = Math.max(0.01, (performance.now() - t0) / 1000);
      upRes = {
        mBps: Number(((payloadBytes / (1024 * 1024)) / dtSec).toFixed(1)),
        mbps: Math.round((payloadBytes * 8) / (dtSec * 1000000)),
        bytes: payloadBytes,
        streams: N,
      };
      if (onProgress) onProgress({ phase: 'up', ...upRes, totalBytes: payloadBytes });
    }

    return { rttMs, down: downRes, up: upRes, streams: N };
  }

  function applySpeedUiState(phase, mBps, mbps) {
    if (meterVal) meterVal.textContent = String(mBps != null ? mBps : 0);
    if (meterUnit) meterUnit.textContent = 'MB/s';
    if (meterMbps) meterMbps.textContent = (mbps != null ? mbps : 0) + ' Mbps';
    if (speedStatus && phase) {
      const label = phase === 'down' ? '正在测试真实下行流速 (PC → 设备)' : '正在测试真实上行流速 (设备 → PC)';
      speedStatus.textContent = `${label} · ${mBps} MB/s (${mbps} Mbps)`;
    }
  }

  async function executePeerSpeedtestAsResponder(invite) {
    if (isSpeedtesting) return;
    isSpeedtesting = true;
    if (btnPeerSpeed) btnPeerSpeed.disabled = true;
    if (speedStatus) speedStatus.textContent = `已接受来自 ${invite.fromIp} 的测速请求，正在执行真实传输...`;
    try {
      const res = await runNetworkSpeedMeasurement({
        mode: invite.mode || 'both',
        sizeMb: invite.sizeMb || 32,
        streams: invite.streams || 4,
        onProgress: (p) => {
          applySpeedUiState(p.phase, p.mBps, p.mbps);
          fetch('/api/network/speedtest/session/progress', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ testId: invite.testId, ...p }),
          }).catch(() => {});
        },
      });
      if (resRttEl) resRttEl.textContent = res.rttMs + ' ms';
      if (resDownEl) resDownEl.textContent = res.down ? `${res.down.mBps} MB/s` : '-';
      if (resUpEl) resUpEl.textContent = res.up ? `${res.up.mBps} MB/s` : '-';
      const showMain = res.down || res.up;
      if (showMain) applySpeedUiState(null, showMain.mBps, showMain.mbps);
      await api('/api/network/speedtest/session/finish', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ testId: invite.testId, status: 'done', ...res }),
      });
      await api('/api/network/speedtest/session/cleanup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ testId: invite.testId }),
      }).catch(() => {});
      if (speedStatus) speedStatus.textContent = `测速完成 (${invite.fromIp} ↔ 本设备)，临时传输缓冲已全部清理！`;
    } catch (e) {
      await api('/api/network/speedtest/session/finish', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ testId: invite.testId, status: 'error', error: e.message }),
      }).catch(() => {});
      if (speedStatus) speedStatus.textContent = '响应测速失败：' + e.message;
    } finally {
      isSpeedtesting = false;
      if (btnPeerSpeed) btnPeerSpeed.disabled = false;
    }
  }

  if (btnAcceptInvite) {
    btnAcceptInvite.addEventListener('click', async () => {
      if (!pendingInvite) return;
      const inv = pendingInvite;
      pendingInvite = null;
      if (inviteBanner) inviteBanner.hidden = true;
      await api('/api/network/speedtest/session/respond', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ testId: inv.testId, accepted: true }),
      }).catch(() => {});
      executePeerSpeedtestAsResponder(inv);
    });
  }

  if (btnRejectInvite) {
    btnRejectInvite.addEventListener('click', async () => {
      if (!pendingInvite) return;
      const inv = pendingInvite;
      pendingInvite = null;
      if (inviteBanner) inviteBanner.hidden = true;
      await api('/api/network/speedtest/session/respond', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ testId: inv.testId, accepted: false, reason: '对方拒绝了测速请求' }),
      }).catch(() => {});
      toast('已拒绝本次测速请求');
    });
  }

  if (btnPeerSpeed) {
    btnPeerSpeed.addEventListener('click', async () => {
      if (isSpeedtesting) return;
      const target = S.selectedSpeedTarget;
      if (!target) {
        toast('请先在上方在线设备中选择一个跨端设备（手机或备用节点）');
        return;
      }
      const mode = speedModeSel ? speedModeSel.value : 'both';
      const sizeMb = speedSizeSel ? Number(speedSizeSel.value) : 32;
      const streams = speedStreamsSel ? Number(speedStreamsSel.value) : 4;
      isSpeedtesting = true;
      btnPeerSpeed.disabled = true;
      if (resRttEl) resRttEl.textContent = '-';
      if (resDownEl) resDownEl.textContent = '-';
      if (resUpEl) resUpEl.textContent = '-';
      if (speedStatus) speedStatus.textContent = `正在向 ${target.label} 发起测速请求...`;

      try {
        const res = await api('/api/network/speedtest/session/start', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            targetType: target.type,
            targetId: target.id,
            port: target.port,
            mode,
            sizeMb,
            streams,
            initiatorClientId: S.clientId,
          }),
        });

        if (res.direct) {
          // 远端设备直连 PC 主机测速
          const m = await runNetworkSpeedMeasurement({
            mode,
            sizeMb,
            streams,
            onProgress: (p) => applySpeedUiState(p.phase, p.mBps, p.mbps),
          });
          if (resRttEl) resRttEl.textContent = m.rttMs + ' ms';
          if (resDownEl) resDownEl.textContent = m.down ? `${m.down.mBps} MB/s` : '-';
          if (resUpEl) resUpEl.textContent = m.up ? `${m.up.mBps} MB/s` : '-';
          const main = m.down || m.up;
          if (main) applySpeedUiState(null, main.mBps, main.mbps);
          await api('/api/network/speedtest/session/cleanup', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ testId: res.testId }),
          }).catch(() => {});
          if (speedStatus) {
            const cap = (S.net && S.net.linkSpeedMbps) ? ` · 本机链路 ${S.net.linkSpeed} ≈ ${Math.round(S.net.linkSpeedMbps / 8)} MB/s 上限` : '';
            speedStatus.textContent = `测速完成 ${m.rttMs}ms 延迟${cap}`;
          }
          isSpeedtesting = false;
          btnPeerSpeed.disabled = false;
        } else if (res.waitingAccept) {
          if (speedStatus) speedStatus.textContent = `邀请已送达 ${res.targetName} (${res.targetIp})，等待对方点击接收...`;
        } else {
          if (speedStatus) speedStatus.textContent = `正在执行 PC ↔ 备用节点 (${target.ip}) 真实测速...`;
        }
      } catch (e) {
        if (speedStatus) speedStatus.textContent = '测速失败：' + e.message;
        isSpeedtesting = false;
        btnPeerSpeed.disabled = false;
      }
    });
  }

  function ensureTransferSse() {
    if (transferSse) return;
    const url = '/api/transfer/events?clientId=' + encodeURIComponent(S.clientId) + '&name=' + encodeURIComponent(detectDeviceName());
    transferSse = new EventSource(url);

    transferSse.addEventListener('hello', (ev) => {
      try {
        const d = JSON.parse(ev.data);
        S.clientIsLocal = !!d.isLocal;
        S.clientIp = d.ip || '';
        syncClientRoleUi();
        renderLanDevices();
      } catch (e) {}
    });

    transferSse.addEventListener('peers-updated', (ev) => {
      try {
        const d = JSON.parse(ev.data);
        S.transferPeers = d.peers || [];
        renderLanDevices();
      } catch (e) {}
    });

    transferSse.addEventListener('staging-updated', (ev) => {
      try {
        const d = JSON.parse(ev.data);
        S.staging = d.items || [];
        S.stagingCount = d.count || 0;
        S.stagingBytes = d.totalBytes || 0;
        updateStagingBadge();
        renderStagingList();
      } catch (e) {}
    });

    transferSse.addEventListener('speedtest-invite', async (ev) => {
      try {
        const inv = JSON.parse(ev.data);
        if (chkAutoAccept && chkAutoAccept.checked) {
          await api('/api/network/speedtest/session/respond', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ testId: inv.testId, accepted: true }),
          }).catch(() => {});
          executePeerSpeedtestAsResponder(inv);
          return;
        }
        pendingInvite = inv;
        if (inviteText) inviteText.textContent = `收到来自 ${inv.fromIp} 的真实局域网测速请求 (${inv.sizeMb} MB)`;
        if (inviteBanner) inviteBanner.hidden = false;
        if (!isOpen(drawer)) openTransfer('speed');
        else switchTransferTab('speed');
      } catch (e) {}
    });

    transferSse.addEventListener('speedtest-state', (ev) => {
      try {
        const d = JSON.parse(ev.data);
        if (speedStatus) speedStatus.textContent = `对方 (${d.targetName || ''}) 已接收测速请求，正在开始真实传输...`;
      } catch (e) {}
    });

    transferSse.addEventListener('speedtest-progress', (ev) => {
      try {
        const p = JSON.parse(ev.data);
        applySpeedUiState(p.phase, p.mBps, p.mbps);
      } catch (e) {}
    });

    transferSse.addEventListener('speedtest-done', (ev) => {
      try {
        const d = JSON.parse(ev.data);
        isSpeedtesting = false;
        if (btnPeerSpeed) btnPeerSpeed.disabled = false;
        if (d.status === 'done') {
          if (resRttEl && d.rttMs != null) resRttEl.textContent = d.rttMs + ' ms';
          if (resDownEl) resDownEl.textContent = d.down ? `${d.down.mBps} MB/s` : '-';
          if (resUpEl) resUpEl.textContent = d.up ? `${d.up.mBps} MB/s` : '-';
          const main = d.down || d.up;
          if (main) applySpeedUiState(null, main.mBps, main.mbps);
          if (speedStatus) speedStatus.textContent = `双端测速完成 (${d.targetName || d.targetIp})，服务端与端侧临时缓冲已全部清理！`;
        } else {
          if (speedStatus) speedStatus.textContent = d.error || '测速未完成';
        }
      } catch (e) {}
    });

    transferSse.addEventListener('error', () => {
      // EventSource 会自动重连，无需手动轮询
    });
  }

  window.__ensureTransferSse = ensureTransferSse;
  window.__openTransfer = openTransfer;
  window.__closeTransfer = closeTransfer;
  syncClientRoleUi();
}

// 被按需加载后立即初始化
if (document.readyState !== 'loading') bindTransferDrawerEvents();
else document.addEventListener('DOMContentLoaded', bindTransferDrawerEvents);
