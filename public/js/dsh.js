// ------------------------------------------------------------ DeepSeek Harness 完整对话监控与交互抽屉事件
function bindDshEvents() {
  const btn = $('#btnDshStatus');
  const drawer = $('#dshDrawer');
  const scrim = $('#dshScrim');
  const btnClose = $('#btnCloseDshDrawer');
  const btnHistory = $('#btnToggleDshHistory');
  const historyPane = $('#dshHistoryPane');
  const btnNewChat = $('#btnDshNewChat');
  const btnMetrics = $('#btnToggleDshMetrics');
  const metricsPanel = $('#dshMetricsPanel');
  const btnRefresh = $('#btnDshRefresh');
  const btnFollow = $('#btnDshFollow');
  const followHint = $('#dshFollowHint');
  const displaySel = $('#dshDisplayMode');
  const newWsSel = $('#dshNewWorkspace');
  const wsFilter = $('#dshWorkspaceFilter');
  const histSearch = $('#dshHistorySearch');
  const archMode = $('#dshArchivedMode');
  const histCount = $('#dshHistoryCount');
  const sessionListEl = $('#dshSessionList');
  const chatScrollEl = $('#dshChatScroll');
  const chatMsgsEl = $('#dshChatMessages');
  const curTitleEl = $('#dshCurTitle');
  const curSubEl = $('#dshCurSub');
  const turnBadge = $('#dshTurnBadge');
  const permBar = $('#dshPermBar');
  const permText = $('#dshPermText');
  const btnPermAllow = $('#btnDshPermAllow');
  const btnPermDeny = $('#btnDshPermDeny');
  const btnModeToggle = $('#btnDshModeToggle');
  const modelSel = $('#dshModelSelect');
  const reasonSel = $('#dshReasoningSelect');
  const composerHint = $('#dshComposerHint');
  const composerInput = $('#dshComposerInput');
  const btnSend = $('#btnDshSend');
  const btnStop = $('#btnDshStop');

  let dshSse = null;
  let watchedSid = '';
  let pendingPermId = '';
  let currentWorkspaceDir = '';
  let pollTimer = 0;
  let busyLoading = false;
  let lastSig = '';
  let displayMode = 'brief';
  try { displayMode = localStorage.getItem('lg_dsh_display') || 'brief'; } catch (e) {}
  if (displayMode !== 'brief' && displayMode !== 'normal') displayMode = 'brief';
  const openTools = new Set();   // 记住哪些工具卡是展开的，重绘不丢状态
  const openSteps = new Set();   // 记住哪些工作步骤块是展开的

  function closeDshSse() {
    if (dshSse) {
      dshSse.close();
      dshSse = null;
    }
    watchedSid = '';
  }
  window.__closeDshSse = closeDshSse;
  window.__closeDsh = closeDsh;
  window.__openDsh = openDsh;

  // ---------------------------------------------------------- 宿主机硬件占用（CPU / 内存 / 显卡 / 温度）
  let hwTimer = 0;
  function hwBar(id, pct) {
    const b = document.getElementById(id);
    if (!b) return;
    const p = Math.max(0, Math.min(100, Number(pct) || 0));
    b.style.width = p + '%';
    b.className = p >= 90 ? 'hot' : (p >= 70 ? 'warm' : '');
  }
  function renderHardware(h) {
    if (!h) return;
    const cpu = h.cpu || {};
    const mem = h.mem || {};
    const gpu = (h.gpus && h.gpus[0]) || null;
    const set = (id, txt) => { const e = document.getElementById(id); if (e) e.textContent = txt; };

    set('hwCpuVal', (cpu.usagePct != null ? cpu.usagePct : 0) + '%');
    hwBar('hwCpuBar', cpu.usagePct);
    set('hwCpuSub', `${cpu.cores || '?'} 核 · ${cpu.speedMhz || '?'} MHz · ${cpu.tempC != null ? '温度 ' + cpu.tempC + '°C' : '温度不可用'}`);

    set('hwMemVal', (mem.usedPct != null ? mem.usedPct : 0) + '%');
    hwBar('hwMemBar', mem.usedPct);
    set('hwMemSub', `${mem.usedGb || 0} / ${mem.totalGb || 0} GB`);

    if (gpu) {
      set('hwGpuVal', (gpu.utilPct || 0) + '%');
      hwBar('hwGpuBar', gpu.utilPct);
      const memTxt = gpu.memTotalMb ? `显存 ${(gpu.memUsedMb / 1024).toFixed(1)}/${(gpu.memTotalMb / 1024).toFixed(1)} GB` : '';
      set('hwGpuSub', [gpu.name, memTxt, gpu.tempC != null ? gpu.tempC + '°C' : ''].filter(Boolean).join(' · '));
    } else {
      set('hwGpuVal', '-');
      hwBar('hwGpuBar', 0);
      set('hwGpuSub', '未检测到可监控显卡');
    }
  }
  async function loadHardware() {
    try { renderHardware(await api('/api/dsh/hardware')); } catch (e) {}
  }
  function stopHw() {
    if (hwTimer) clearInterval(hwTimer);
    hwTimer = 0;
  }
  function startHw() {
    stopHw();
    loadHardware();
    hwTimer = setInterval(() => {
      if (document.hidden) return;
      const mp = $('#dshMetricsPanel');
      if (mp && !mp.hidden) loadHardware();
    }, 3000);
  }

  // ---------------------------------------------------------- 顶栏 / 输入区状态
  function updateComposerUi() {
    const busy = !!S.dshStreaming;
    const det = S.dshSession;
    if (btnSend) btnSend.disabled = busy;
    if (btnStop) btnStop.hidden = !busy;
    if (btnModeToggle) {
      btnModeToggle.textContent = S.dshMode === 'new' ? '模式: 新建对话' : '模式: 续写当前';
    }
    if (btnFollow) {
      btnFollow.classList.toggle('on', !!S.dshFollow);
      btnFollow.textContent = S.dshFollow ? '● 跟随当前对话' : '○ 已固定历史会话';
    }
    if (followHint) {
      if (S.dshFollow) {
        followHint.textContent = det && det.sessionId
          ? ((det.isRunning ? '实时同步中' : '自动跟随最近会话') + ' · ' + String(det.sessionId).slice(0, 12))
          : '等待 DSH 会话…';
      } else {
        followHint.textContent = '已固定 · 点左侧按钮回到实时跟随';
      }
    }
    if (composerHint) {
      if (S.dshMode === 'new') {
        const wsPath = newWsSel && newWsSel.value ? newWsSel.value : '';
        composerHint.textContent = wsPath ? ('新会话 · ' + (newWsSel.options[newWsSel.selectedIndex] || {}).text) : '将在默认工作区启动新会话';
      } else if (det && det.sessionId) {
        composerHint.textContent = det.isRunning && !det.acpOwned
          ? 'Desktop 正在回答本轮，稍候或切为新建'
          : ('续写: ' + det.sessionId.slice(0, 8));
      } else {
        composerHint.textContent = '未选历史会话，发送将新建对话';
      }
    }
    if (newWsSel) newWsSel.hidden = S.dshMode !== 'new';
    if (displaySel && displaySel.value !== displayMode) displaySel.value = displayMode;
    if (turnBadge) {
      const running = busy || !!(det && det.isRunning);
      turnBadge.hidden = !running;
      turnBadge.textContent = busy ? 'ACP 输出中…' : (det && det.isRunning ? 'Desktop 运行中' : '');
    }
  }

  // ---------------------------------------------------------- 历史列表
  function renderDshSessionList() {
    if (!sessionListEl) return;
    sessionListEl.innerHTML = '';
    const list = S.dshSessions || [];
    const c = S.dshCounts || {};
    if (histCount) {
      histCount.textContent = list.length
        ? `共 ${c.total || list.length} 个会话 · 运行中 ${c.running || 0} · 归档 ${c.archived || 0} · 当前列出 ${list.length}`
        : '';
    }
    if (!list.length) {
      sessionListEl.innerHTML = '<div class="hint">没有匹配的 DeepSeek Harness 会话记录</div>';
      return;
    }
    for (const s of list) {
      const card = el('div', 'dsh-session-card');
      if (S.dshSession && S.dshSession.sessionId === s.sessionId) card.classList.add('active');

      const top = el('div', 'dsh-sc-top');
      top.appendChild(el('span', 'dsh-sc-title', s.title || s.sessionId));
      if (s.isRunning) top.appendChild(el('span', 'lan-tag', s.live ? '对话中' : '运行中'));
      else if (s.pinned) top.appendChild(el('span', 'lan-tag node', '置顶'));
      if (s.archived) top.appendChild(el('span', 'lan-tag node', '归档'));
      card.appendChild(top);

      if (s.lastPreview) {
        card.appendChild(el('div', 'dsh-sc-preview', s.lastPreview));
      }

      const meta = el('div', 'dsh-sc-meta mono');
      meta.appendChild(el('span', null, s.workspaceTitle || s.workspaceDir || ''));
      meta.appendChild(el('span', null, `${s.messageCount || 0} 条消息`));
      if (s.updatedAt) meta.appendChild(el('span', null, fmtTimeShort(s.updatedAt)));
      if (s.model && s.model.model) meta.appendChild(el('span', null, s.model.model));
      card.appendChild(meta);

      card.addEventListener('click', async () => {
        S.dshFollow = false;
        S.dshMode = 'resume';
        await loadDshSession(s.sessionId, s.workspaceDir);
        if (historyPane && window.innerWidth <= 900) historyPane.hidden = true;
        updateComposerUi();
      });
      sessionListEl.appendChild(card);
    }
  }

  // ---------------------------------------------------------- 消息渲染
  function renderToolCard(tool) {
    const key = tool.callId || (tool.name + ':' + tool.seq);
    const det = document.createElement('details');
    det.className = 'dsh-tool-card';
    if (openTools.has(key)) det.open = true;
    det.addEventListener('toggle', () => {
      if (det.open) openTools.add(key); else openTools.delete(key);
    });
    const sum = document.createElement('summary');
    const stCls = tool.isError ? 'err' : (tool.settled ? 'ok' : 'run');
    const stTxt = tool.isError ? '失败' : (tool.settled ? '完成' : '执行中');
    sum.innerHTML = `<span class="dsh-tool-status ${stCls}">${stTxt}</span><span class="mono">${escapeHtml(tool.name || 'tool')}</span>`;
    det.appendChild(sum);

    const body = el('div', 'dsh-tool-body');
    if (tool.argumentsText) {
      body.appendChild(el('pre', 'dsh-tool-pre', tool.argumentsText));
    }
    if (tool.resultText) {
      body.appendChild(el('pre', 'dsh-tool-pre', tool.resultText));
    }
    if (!tool.argumentsText && !tool.resultText) {
      body.appendChild(el('div', 'hint', tool.settled ? '（无输出）' : '执行中…'));
    }
    det.appendChild(body);
    return det;
  }

  function renderLiveTurnEl() {
    if (!chatMsgsEl) return;
    let liveEl = $('#dshLiveTurn');
    if (!S.dshStreaming) {
      if (liveEl) liveEl.remove();
      return;
    }
    if (!liveEl) {
      liveEl = el('div', 'dsh-msg-row assistant');
      liveEl.id = 'dshLiveTurn';
      chatMsgsEl.appendChild(liveEl);
    }
    const st = S.dshStreaming;
    liveEl.innerHTML = '';
    const hdr = el('div', 'dsh-msg-hdr', `DeepSeek Harness · 实时回复中 (${fmtTimeShort(st.startedAt)})`);
    liveEl.appendChild(hdr);

    const bubble = el('div', 'dsh-msg-bubble');
    if (st.reasoning) {
      const det = document.createElement('details');
      det.className = 'dsh-thinking';
      det.open = true;
      const sum = document.createElement('summary', null);
      sum.textContent = `思考过程 · ${st.reasoning.length} 字`;
      const pre = el('pre', 'dsh-thinking-pre', st.reasoning);
      det.append(sum, pre);
      bubble.appendChild(det);
    }
    if (st.text) {
      const md = el('div', 'dsh-md');
      md.innerHTML = renderMarkdownSafe(st.text);
      bubble.appendChild(md);
    } else if (!st.reasoning && !(st.tools && st.tools.length)) {
      bubble.appendChild(el('div', 'hint', '正在思考与生成回复…'));
    }
    liveEl.appendChild(bubble);
    for (const t of (st.tools || [])) {
      liveEl.appendChild(renderToolCard(t));
    }
    if (chatScrollEl) chatScrollEl.scrollTop = chatScrollEl.scrollHeight;
  }

  // 把「思考 / 工具调用」压缩成一行行的工作步骤（对齐 Harness 的简洁模式）
  function stepRowsOf(items) {
    const rows = [];
    for (const it of items) {
      if (it.kind === 'assistant' && it.reasoning) {
        rows.push({
          kind: 'think',
          len: it.reasoning.length,
          preview: it.reasoning.replace(/\s+/g, ' ').trim().slice(0, 120),
        });
      } else if (it.kind === 'tool') {
        rows.push({
          kind: 'tool',
          name: it.name || 'tool',
          status: it.isError ? 'err' : (it.settled ? 'ok' : 'run'),
          preview: String(it.argumentsText || it.resultText || '').replace(/\s+/g, ' ').trim().slice(0, 120),
        });
      }
    }
    return rows;
  }

  function renderStepsBlock(items) {
    const rows = stepRowsOf(items);
    if (!rows.length) return null;
    const thinkCount = rows.filter((r) => r.kind === 'think').length;
    const toolCount = rows.length - thinkCount;
    const running = rows.some((r) => r.kind === 'tool' && r.status === 'run');

    const det = document.createElement('details');
    det.className = 'dsh-steps';
    const key = 'steps:' + (items[0] && items[0].seq) + ':' + items.length;
    const forceOpen = false; // 只有简洁/标准两种模式，简洁默认折叠
    det.open = openSteps.has(key) || forceOpen;
    det.addEventListener('toggle', () => {
      if (det.open) openSteps.add(key); else openSteps.delete(key);
    });

    const sum = document.createElement('summary');
    const bits = [`工作步骤 · ${rows.length} 项`];
    if (thinkCount) bits.push(`思考 ${thinkCount}`);
    if (toolCount) bits.push(`工具 ${toolCount}`);
    sum.innerHTML = `<span class="dsh-step-tag ${running ? 'run' : 'ok'}">${running ? '进行中' : '已完成'}</span><span>${bits.join(' · ')}</span>`;
    det.appendChild(sum);

    const body = el('div', 'dsh-steps-body');
    rows.forEach((r, i) => {
      const row = el('div', 'dsh-step-row');
      row.appendChild(el('span', 'n', String(i + 1).padStart(2, '0')));
      if (r.kind === 'think') {
        row.appendChild(el('span', 'dsh-step-tag', '思考 ' + r.len + ' 字'));
      } else {
        row.appendChild(el('span', 'dsh-step-tag ' + r.status, r.status === 'err' ? '失败' : (r.status === 'run' ? '执行中' : '完成')));
        row.appendChild(el('span', 'mono', r.name));
      }
      if (r.preview) row.appendChild(el('span', 'txt', r.preview));
      body.appendChild(row);
    });
    det.appendChild(body);
    return det;
  }

  function renderAssistantBubble(item) {
    const row = el('div', 'dsh-msg-row assistant');
    row.appendChild(el('div', 'dsh-msg-hdr', `AI 助手 · ${fmtTimeShort(item.time)}`));
    const bubble = el('div', 'dsh-msg-bubble');
    if (item.reasoning && displayMode !== 'brief') {
      const det = document.createElement('details');
      det.className = 'dsh-thinking';
      det.open = false;
      const sum = document.createElement('summary');
      sum.textContent = `思考过程 · ${item.reasoning.length} 字`;
      det.append(sum, el('pre', 'dsh-thinking-pre', item.reasoning));
      bubble.appendChild(det);
    }
    const md = el('div', 'dsh-md');
    md.innerHTML = renderMarkdownSafe(item.text || '');
    bubble.appendChild(md);
    row.appendChild(bubble);
    return row;
  }

  function renderDshTimeline() {
    if (!chatMsgsEl) return;
    const nearBottom = !chatScrollEl || (chatScrollEl.scrollHeight - chatScrollEl.scrollTop - chatScrollEl.clientHeight) < 140;
    const prevTop = chatScrollEl ? chatScrollEl.scrollTop : 0;
    chatMsgsEl.innerHTML = '';

    const detail = S.dshSession;
    if (!detail) {
      chatMsgsEl.innerHTML = '<div class="dsh-empty-state">没有读到任何 DSH 会话。确认 DeepSeek Harness 桌面端已经创建过对话，然后点右上角 ↻ 刷新。</div>';
      updateComposerUi();
      return;
    }

    if (curTitleEl) curTitleEl.textContent = detail.title || detail.sessionId || '未命名会话';
    if (curSubEl) {
      const bits = [detail.workspaceTitle || '', detail.cwd || ''];
      if (detail.model && detail.model.model) bits.push(detail.model.model);
      if (detail.lastEventAt) bits.push('最近活动 ' + fmtTimeShort(detail.lastEventAt));
      curSubEl.textContent = bits.filter(Boolean).join(' · ');
    }

    const timeline = detail.timeline || [];

    // 按「用户消息」切块：每一块 = 一串工作步骤 + 最终回复
    const groups = [];
    for (const item of timeline) {
      if (item.kind === 'user' || item.kind === 'system' || item.kind === 'notice') {
        if (!item.text) continue;
        groups.push({ type: 'msg', item });
      } else if (item.kind === 'assistant' || item.kind === 'tool') {
        let g = groups[groups.length - 1];
        if (!g || g.type !== 'steps') { g = { type: 'steps', items: [] }; groups.push(g); }
        g.items.push(item);
      }
    }

    if (!groups.length) {
      chatMsgsEl.innerHTML = '<div class="dsh-empty-state">该会话还没有可显示的消息。</div>';
    }

    for (const g of groups) {
      if (g.type === 'msg') {
        const item = g.item;
        if (item.kind === 'user') {
          const row = el('div', 'dsh-msg-row user');
          row.appendChild(el('div', 'dsh-msg-hdr', `你 · ${fmtTimeShort(item.time)}`));
          row.appendChild(el('div', 'dsh-msg-bubble', item.text));
          chatMsgsEl.appendChild(row);
        } else if (item.kind === 'notice') {
          // 后台任务完成、审批策略变更等系统通知：压成一行，别占地方
          const det = document.createElement('details');
          det.className = 'dsh-notice';
          const sum = document.createElement('summary');
          const oneLine = String(item.text).replace(/\s+/g, ' ').trim();
          sum.textContent = `${fmtTimeShort(item.time)} · ${oneLine.slice(0, 90)}${oneLine.length > 90 ? '…' : ''}`;
          det.appendChild(sum);
          det.appendChild(el('pre', 'dsh-tool-pre', item.text));
          chatMsgsEl.appendChild(det);
        } else {
          const row = el('div', 'dsh-msg-row system');
          row.appendChild(el('div', 'dsh-msg-bubble', item.text));
          chatMsgsEl.appendChild(row);
        }
        continue;
      }

      const texts = g.items.filter((it) => it.kind === 'assistant' && it.text);
      const work = g.items.filter((it) => it.kind === 'tool' || (it.kind === 'assistant' && it.reasoning));

      if (displayMode === 'brief') {
        const block = renderStepsBlock(work);
        if (block) chatMsgsEl.appendChild(block);
        for (const t of texts) chatMsgsEl.appendChild(renderAssistantBubble(t));
      } else {
        for (const it of g.items) {
          if (it.kind === 'tool') {
            chatMsgsEl.appendChild(renderToolCard(it));
          } else if (it.kind === 'assistant') {
            if (it.reasoning && !it.text) {
              const det = document.createElement('details');
              det.className = 'dsh-thinking';
              det.open = false;
              const sum = document.createElement('summary');
              sum.textContent = `思考过程 · ${it.reasoning.length} 字`;
              det.append(sum, el('pre', 'dsh-thinking-pre', it.reasoning));
              chatMsgsEl.appendChild(det);
            } else if (it.text) {
              chatMsgsEl.appendChild(renderAssistantBubble(it));
            }
          }
        }
      }
    }

    if (S.dshStreaming) renderLiveTurnEl();
    if (chatScrollEl) {
      chatScrollEl.scrollTop = nearBottom ? chatScrollEl.scrollHeight : prevTop;
    }
    updateComposerUi();
  }

  // ---------------------------------------------------------- 数据加载
  function ensureDshSse(sessionId, workspaceDir) {
    const sid = sessionId || '';
    if (dshSse && watchedSid === sid) return;
    closeDshSse();
    watchedSid = sid;
    if (!sid) return;
    const qs = `?sessionId=${encodeURIComponent(sid)}&workspaceDir=${encodeURIComponent(workspaceDir || '')}`;
    dshSse = new EventSource('/api/dsh/events' + qs);

    dshSse.addEventListener('session-updated', () => {
      if (!S.dshStreaming) refreshView(true);
    });

    dshSse.addEventListener('acp-update', (ev) => {
      try {
        const msg = JSON.parse(ev.data);
        const targetSid = (S.dshSession && S.dshSession.sessionId) || (S.dshStreaming && S.dshStreaming.sessionId);
        if (targetSid && msg.sessionId && msg.sessionId !== targetSid) return;
        const u = msg.update || {};
        if (!S.dshStreaming) {
          S.dshStreaming = { sessionId: msg.sessionId, startedAt: Date.now(), reasoning: '', text: '', tools: [] };
        }
        if (u.sessionUpdate === 'agent_thought_chunk' && u.content && u.content.text) {
          S.dshStreaming.reasoning += u.content.text;
        } else if (u.sessionUpdate === 'agent_message_chunk' && u.content && u.content.text) {
          S.dshStreaming.text += u.content.text;
        } else if (u.sessionUpdate === 'tool_call') {
          S.dshStreaming.tools.push({
            callId: u.toolCallId,
            name: u.title || 'tool',
            argumentsText: typeof u.rawInput === 'string' ? u.rawInput : (u.rawInput ? JSON.stringify(u.rawInput, null, 2) : ''),
            resultText: '',
            settled: u.status === 'completed' || u.status === 'failed',
            isError: u.status === 'failed',
          });
        } else if (u.sessionUpdate === 'tool_call_update') {
          const hit = S.dshStreaming.tools.find((t) => t.callId === u.toolCallId);
          if (hit) {
            if (u.status === 'completed' || u.status === 'failed') {
              hit.settled = true;
              hit.isError = u.status === 'failed';
            }
            if (u.rawOutput) {
              hit.resultText = typeof u.rawOutput === 'string' ? u.rawOutput : JSON.stringify(u.rawOutput, null, 2);
            }
          }
        }
        renderLiveTurnEl();
        updateComposerUi();
      } catch (e) {}
    });

    dshSse.addEventListener('acp-permission', (ev) => {
      try {
        const req = JSON.parse(ev.data);
        pendingPermId = req.requestId || '';
        if (permText) {
          const tTitle = (req.toolCall && (req.toolCall.title || req.toolCall.kind)) || '工具执行请求';
          permText.textContent = `DSH 请求权限确认：${tTitle}`;
        }
        if (permBar) permBar.hidden = false;
      } catch (e) {}
    });

    dshSse.addEventListener('acp-done', async (ev) => {
      let info = {};
      try { info = JSON.parse(ev.data); } catch (e) {}
      if (info.error) toast('对话执行错误：' + info.error);
      S.dshStreaming = null;
      if (permBar) permBar.hidden = true;
      pendingPermId = '';
      updateComposerUi();
      await refreshView(true);
      loadDshSessions(false);
    });
  }

  // 手动/固定查看某个历史会话
  async function loadDshSession(sessionId, workspaceDir = '', silent = false) {
    try {
      const qs = `?id=${encodeURIComponent(sessionId || '')}&workspaceDir=${encodeURIComponent(workspaceDir || '')}`;
      const detail = await api('/api/dsh/session' + qs);
      S.dshSession = detail;
      currentWorkspaceDir = detail.workspaceDir || workspaceDir || '';
      lastSig = sigOf(detail);
      renderDshTimeline();
      renderDshSessionList();
      if (isOpen(drawer)) ensureDshSse(detail.sessionId, currentWorkspaceDir);
    } catch (e) {
      if (!silent) toast('读取会话详情失败：' + e.message);
    }
  }

  function sigOf(d) {
    if (!d) return '';
    return [d.sessionId || '', d.fileSize || 0, (d.timeline && d.timeline.length) || 0, d.isRunning ? 1 : 0].join('|');
  }

  // 跟随模式：永远读「当前窗口正在进行的对话」
  async function loadCurrent(silent = false) {
    if (busyLoading) return;
    busyLoading = true;
    try {
      const detail = await api('/api/dsh/current');
      if (!detail || detail.empty || !detail.sessionId) {
        S.dshSession = null;
        lastSig = '';
        renderDshTimeline();
        return;
      }
      const sig = sigOf(detail);
      const switched = !S.dshSession || S.dshSession.sessionId !== detail.sessionId;
      S.dshSession = detail;
      currentWorkspaceDir = detail.workspaceDir || '';
      if (sig !== lastSig || switched) {
        lastSig = sig;
        renderDshTimeline();
      } else {
        updateComposerUi();
      }
      if (switched || watchedSid !== detail.sessionId) ensureDshSse(detail.sessionId, currentWorkspaceDir);
    } catch (e) {
      if (!silent) toast('读取当前对话失败：' + e.message);
    } finally {
      busyLoading = false;
    }
  }

  async function refreshView(silent = false) {
    if (S.dshFollow) return loadCurrent(silent);
    if (S.dshSession && S.dshSession.sessionId) {
      return loadDshSession(S.dshSession.sessionId, currentWorkspaceDir, true);
    }
    return loadCurrent(silent);
  }

  async function loadDshSessions(autoSelect = false) {
    try {
      const ws = wsFilter ? wsFilter.value : '';
      const q = histSearch ? histSearch.value.trim() : '';
      const arch = archMode ? archMode.value : 'all';
      const data = await api(`/api/dsh/sessions?workspace=${encodeURIComponent(ws)}&q=${encodeURIComponent(q)}&archived=${encodeURIComponent(arch)}&days=3&limit=200`);
      S.dshSessions = data.sessions || [];
      S.dshWorkspaces = data.workspaces || [];
      S.dshCounts = data.counts || {};

      if (wsFilter && wsFilter.options.length <= 1 && S.dshWorkspaces.length) {
        const curVal = wsFilter.value;
        wsFilter.innerHTML = '<option value="">全部工作区</option>';
        for (const w of S.dshWorkspaces) {
          const opt = el('option', null, `${w.title || w.id} (${w.path || ''})`);
          opt.value = w.id;
          wsFilter.appendChild(opt);
        }
        wsFilter.value = curVal;
      }
      fillNewWorkspaceSelect();

      renderDshSessionList();
      if (autoSelect && !S.dshSession && data.activeSessionId) {
        S.dshMode = 'resume';
        await loadDshSession(data.activeSessionId, '', true);
      }
    } catch (e) {
      if (sessionListEl) sessionListEl.innerHTML = `<div class="hint">读取历史会话失败：${escapeHtml(e.message)}</div>`;
    }
  }

  // 新建对话时的目标工作区（跟随 DSH 桌面端的工作区列表）
  function fillNewWorkspaceSelect() {
    if (!newWsSel) return;
    const list = S.dshWorkspaces || [];
    const cur = newWsSel.value;
    newWsSel.innerHTML = '';
    const def = el('option', null, '工作区：默认');
    def.value = '';
    newWsSel.appendChild(def);
    for (const w of list) {
      if (!w.path) continue;
      const opt = el('option', null, `工作区：${w.title || w.id}`);
      opt.value = w.path;
      newWsSel.appendChild(opt);
    }
    if (cur) newWsSel.value = cur;
  }

  // 读取桌面端可选的模型 / 思考强度，填进下拉框（默认「跟随会话」）
  let modelsLoadedAt = 0;
  async function loadDshModels(force = false) {
    if (!modelSel || !reasonSel) return;
    if (!force && Date.now() - modelsLoadedAt < 5 * 60 * 1000) return;
    try {
      const cfg = await api('/api/dsh/models');
      modelsLoadedAt = Date.now();
      const savedModel = localStorage.getItem('lg_dsh_model') || '';
      const savedReason = localStorage.getItem('lg_dsh_reason') || '';

      modelSel.innerHTML = '';
      const defM = el('option', null, '模型：跟随会话');
      defM.value = '';
      modelSel.appendChild(defM);
      if (cfg && cfg.model && cfg.model.options.length) {
        const groups = new Map();
        for (const o of cfg.model.options) {
          const g = o.group || '';
          if (!groups.has(g)) groups.set(g, []);
          groups.get(g).push(o);
        }
        for (const [gName, opts] of groups) {
          const host = gName ? document.createElement('optgroup') : modelSel;
          if (gName) host.label = gName;
          for (const o of opts) {
            const opt = el('option', null, o.name);
            opt.value = o.value;
            if (o.desc) opt.title = o.desc;
            host.appendChild(opt);
          }
          if (gName) modelSel.appendChild(host);
        }
      }
      if (savedModel) modelSel.value = savedModel;

      reasonSel.innerHTML = '';
      const defR = el('option', null, '思考：跟随会话');
      defR.value = '';
      reasonSel.appendChild(defR);
      for (const o of ((cfg && cfg.reasoning && cfg.reasoning.options) || [])) {
        const opt = el('option', null, o.name);
        opt.value = o.value;
        if (o.desc) opt.title = o.desc;
        reasonSel.appendChild(opt);
      }
      if (savedReason) reasonSel.value = savedReason;
    } catch (e) {
      /* 读取失败时保持「跟随会话」，不影响续写 */
    }
  }

  function startPolling() {
    stopPolling();
    pollTimer = setInterval(() => {
      if (document.hidden || !isOpen(drawer)) return;
      refreshView(true);
      if (isOpen(historyPane)) loadDshSessions(false);
    }, 2500);
  }
  function stopPolling() {
    if (pollTimer) clearInterval(pollTimer);
    pollTimer = 0;
  }

  async function sendDshMessage() {
    if (!composerInput || S.dshStreaming) return;
    const text = composerInput.value.trim();
    if (!text) return;

    const mode = (S.dshMode === 'new' || !S.dshSession || !S.dshSession.sessionId) ? 'new' : 'resume';
    const sessionId = mode === 'resume' ? S.dshSession.sessionId : '';
    const cwd = mode === 'new'
      ? ((newWsSel && newWsSel.value) || (S.dshSession && S.dshSession.cwd) || '')
      : ((S.dshSession && S.dshSession.cwd) || '');
    const model = modelSel ? modelSel.value : '';
    const reasoningEffort = reasonSel ? reasonSel.value : '';
    try {
      localStorage.setItem('lg_dsh_model', model);
      localStorage.setItem('lg_dsh_reason', reasoningEffort);
    } catch (e) {}

    S.dshStreaming = {
      sessionId,
      startedAt: Date.now(),
      reasoning: '',
      text: '',
      tools: [],
    };
    if (mode === 'new') {
      S.dshSession = {
        sessionId: '',
        title: '新对话: ' + text.slice(0, 30),
        cwd,
        workspaceDir: '',
        model,
        timeline: [{ kind: 'user', seq: 0, time: Date.now(), text }],
      };
    } else {
      S.dshSession.timeline = (S.dshSession.timeline || []).concat([{ kind: 'user', seq: Date.now(), time: Date.now(), text }]);
    }
    composerInput.value = '';
    renderDshTimeline();

    try {
      const res = await api('/api/dsh/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionId, workspaceDir: currentWorkspaceDir, cwd, text, mode, model, reasoningEffort }),
      });
      if (res && res.sessionId) {
        if (S.dshStreaming) S.dshStreaming.sessionId = res.sessionId;
        if (S.dshSession) S.dshSession.sessionId = res.sessionId;
        S.dshMode = 'resume';
        ensureDshSse(res.sessionId, '');
      }
    } catch (e) {
      S.dshStreaming = null;
      composerInput.value = text;
      updateComposerUi();
      renderDshTimeline();
      if (e.status === 409) {
        S.dshMode = 'new';
        updateComposerUi();
      }
      toast('发送失败：' + e.message);
    }
  }

  function openDsh() {
    if (!drawer) return;
    closeSpeedPop();
    if (isOpen('#settings')) closeSettings();
    if (isOpen('#transferDrawer')) {
      setOpen('#transferDrawer', false);
      const ts = $('#transferScrim');
      if (ts) ts.classList.remove('on');
      const bt = $('#btnTransfer');
      if (bt) bt.classList.remove('on');
    }
    const sm = $('#sortMenu');
    if (sm) sm.hidden = true;

    setOpen(drawer, true);
    if (scrim) scrim.classList.add('on');
    if (btn) btn.classList.add('on');

    loadDshStatus();
    loadNetworkProbe();
    loadDshModels();
    if (metricsPanel && !metricsPanel.hidden) startHw();
    // 默认永远先看「当前正在进行的对话」，再并行拉历史列表
    S.dshFollow = true;
    lastSig = '';
    updateComposerUi();
    loadCurrent(true);
    loadDshSessions(false);
    startPolling();
  }

  function closeDsh() {
    if (!drawer) return;
    setOpen(drawer, false);
    if (scrim) scrim.classList.remove('on');
    if (btn) btn.classList.remove('on');
    closeDshSse();
    stopPolling();
    stopHw();
  }

  if (btn) {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (isOpen(drawer)) closeDsh();
      else openDsh();
    });
  }
  if (btnClose) btnClose.addEventListener('click', closeDsh);
  if (scrim) scrim.addEventListener('click', closeDsh);

  if (btnFollow) {
    btnFollow.addEventListener('click', async () => {
      S.dshFollow = !S.dshFollow;
      updateComposerUi();
      if (S.dshFollow) {
        lastSig = '';
        await loadCurrent(true);
        toast('已切换为跟随当前对话');
      } else {
        toast('已固定当前查看的会话');
      }
    });
  }

  if (btnHistory && historyPane) {
    btnHistory.addEventListener('click', () => {
      historyPane.hidden = !historyPane.hidden;
      if (!historyPane.hidden) loadDshSessions(false);
    });
  }
  if (btnMetrics && metricsPanel) {
    btnMetrics.addEventListener('click', () => {
      metricsPanel.hidden = !metricsPanel.hidden;
      if (!metricsPanel.hidden) {
        loadDshStatus();
        startHw();
      } else {
        stopHw();
      }
    });
  }
  if (btnNewChat) {
    btnNewChat.addEventListener('click', () => {
      S.dshMode = 'new';
      updateComposerUi();
      if (composerInput) composerInput.focus();
      toast('已切换为「新建对话」，输入内容后直接发送即可');
    });
  }
  if (btnModeToggle) {
    btnModeToggle.addEventListener('click', () => {
      S.dshMode = S.dshMode === 'new' ? 'resume' : 'new';
      updateComposerUi();
    });
  }
  if (btnRefresh) {
    btnRefresh.addEventListener('click', async () => {
      loadDshStatus();
      lastSig = '';
      await refreshView(false);
      loadDshSessions(false);
    });
  }
  if (wsFilter) wsFilter.addEventListener('change', () => loadDshSessions(false));
  if (archMode) archMode.addEventListener('change', () => loadDshSessions(false));
  if (displaySel) {
    displaySel.value = displayMode;
    displaySel.addEventListener('change', () => {
      displayMode = displaySel.value || 'brief';
      try { localStorage.setItem('lg_dsh_display', displayMode); } catch (e) {}
      openSteps.clear();
      renderDshTimeline();
    });
  }
  if (newWsSel) newWsSel.addEventListener('change', updateComposerUi);
  if (histSearch) {
    let tmr = 0;
    histSearch.addEventListener('input', () => {
      clearTimeout(tmr);
      tmr = setTimeout(() => loadDshSessions(false), 250);
    });
  }

  if (btnSend) btnSend.addEventListener('click', sendDshMessage);
  if (composerInput) {
    composerInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
        e.preventDefault();
        sendDshMessage();
      }
    });
  }
  if (btnStop) {
    btnStop.addEventListener('click', async () => {
      const sid = (S.dshStreaming && S.dshStreaming.sessionId) || (S.dshSession && S.dshSession.sessionId);
      if (!sid) return;
      await api('/api/dsh/cancel', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionId: sid }),
      }).catch(() => {});
    });
  }
  if (btnPermAllow) {
    btnPermAllow.addEventListener('click', async () => {
      if (!pendingPermId) return;
      await api('/api/dsh/permission', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ requestId: pendingPermId, allow: true }),
      }).catch(() => {});
      if (permBar) permBar.hidden = true;
      pendingPermId = '';
    });
  }
  if (btnPermDeny) {
    btnPermDeny.addEventListener('click', async () => {
      if (!pendingPermId) return;
      await api('/api/dsh/permission', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ requestId: pendingPermId, allow: false }),
      }).catch(() => {});
      if (permBar) permBar.hidden = true;
      pendingPermId = '';
    });
  }
}

// 被按需加载后立即初始化
if (document.readyState !== 'loading') bindDshEvents();
else document.addEventListener('DOMContentLoaded', bindDshEvents);
