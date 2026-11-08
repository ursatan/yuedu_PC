/**
 * SPDX-License-Identifier: GPL-3.0-only
 *
 * 浮条渲染脚本（仅 Electron）：同一扇窗的两种形态。
 * · `lyrics`：朗读当前句（既有行为，参考 byl669/legado-lyrics-overlay，GPL-3.0）；
 * · `reading`：小窗·条形档的阅读正文流（不朗读，当前行大字 + 前后行小字 + 向上滚动）。
 *
 * 滚动实现：视口只露 3 行（上/当前/下），轨道多放 1 行；每推进一行把轨道
 * translateY(-25%) 做一次动画，动画结束后把轨道数据整体前移一格并复位 —— 观感连续。
 */
(() => {
  const el = {
    prev: document.getElementById('lyPrev'),
    read: document.getElementById('lyRead'),
    unread: document.getElementById('lyUnread'),
    next: document.getElementById('lyNext'),
    toggle: document.getElementById('lyToggle'),
    track: document.getElementById('barTrack'),
    speedLabel: document.getElementById('barSpeedLabel'),
    ignoreBtn: document.getElementById('barIgnoreBtn'),
    controls: document.querySelector('[data-bar-controls]'),
  };

  let mode = 'lyrics';
  let lines = [];
  let index = 0;
  let speedMs = 2600;
  let clickThrough = true;
  let lastReadingStamp = 0;
  let timer = null;
  let animating = false;

  function setText(node, text, show) {
    node.textContent = show ? text : '';
    node.style.display = show ? '' : 'none';
  }

  /* ------------------------------------------------------------------ *
   * 歌词形态（保持原行为）
   * ------------------------------------------------------------------ */
  function renderLyrics(payload) {
    const { state, prefs } = payload;
    if (!state || !prefs) return;

    const root = document.documentElement;
    root.style.setProperty('--ly-bg-opacity', String(prefs.bgOpacity));
    root.style.setProperty('--ly-font-size', `${prefs.fontSize}px`);
    root.style.setProperty('--ly-text', prefs.textColor);
    root.style.setProperty('--ly-read', prefs.readColor);

    const showNeighbors = prefs.showNeighbors === true;
    setText(el.prev, state.prev || '', showNeighbors && !!state.prev);
    setText(el.next, state.next || '', showNeighbors && !!state.next);

    const current = state.current || '';
    const pos = Math.max(0, Math.min(current.length, Number(state.innerPos) || 0));
    el.read.textContent = current.slice(0, pos);
    el.unread.textContent = current.slice(pos);

    el.toggle.innerHTML = state.playing
      ? '<svg viewBox="0 0 24 24"><path d="M7 5h4v14H7zm6 0h4v14h-4z"/></svg>'
      : '<svg viewBox="0 0 24 24"><path d="M8 5v14l11-7z"/></svg>';
    el.toggle.title = state.playing ? '暂停' : '继续';
  }

  /* ------------------------------------------------------------------ *
   * 条形档（阅读正文流）
   * ------------------------------------------------------------------ */
  const SPEED_LABEL = { 1: '慢', 2: '中', 3: '快' };

  function applyAppearance(prefs) {
    const root = document.documentElement;
    root.style.setProperty('--ly-bg-opacity', String(prefs.bgOpacity));
    root.style.setProperty('--ly-font-size', `${prefs.fontSize}px`);
    root.style.setProperty('--ly-text', prefs.textColor);
    root.style.setProperty('--ly-read', prefs.readColor);
    const anim = Math.min(900, Math.max(260, Math.round(speedMs * 0.55)));
    root.style.setProperty('--bar-anim-ms', `${anim}ms`);
  }

  function rowText(i) {
    if (!lines.length) return i === index ? '（正文加载中…）' : '';
    return lines[i] || '';
  }

  /** 轨道 = [index-1, index, index+1, index+2]；视口露出前 3 行 */
  function renderRows() {
    const track = el.track;
    if (!track) return;
    track.classList.remove('slide');
    track.innerHTML = '';
    const offsets = [-1, 0, 1, 2];
    for (const off of offsets) {
      const i = index + off;
      const row = document.createElement('div');
      row.className = 'bar-row' + (off === 0 ? ' is-cur' : '');
      row.textContent = rowText(i);
      track.appendChild(row);
    }
    // 空章时不滚动
    if (!lines.length) track.classList.add('bar-empty-track');
  }

  function clearTimer() {
    if (timer) { clearTimeout(timer); timer = null; }
  }

  function schedule() {
    clearTimer();
    if (mode !== 'reading' || !lines.length) return;
    if (index >= lines.length - 1) return;
    timer = setTimeout(tick, speedMs);
  }

  function tick() {
    timer = null;
    if (mode !== 'reading' || animating || !lines.length || index >= lines.length - 1) return;
    animating = true;
    const animMs = Math.min(900, Math.max(260, Math.round(speedMs * 0.55)));
    el.track.classList.add('slide');
    setTimeout(() => {
      animating = false;
      if (mode !== 'reading') { renderRows(); return; }
      index = Math.min(lines.length - 1, index + 1);
      renderRows();
      // 下一次推进按「速度 - 动画时长」补齐节奏
      clearTimer();
      if (index < lines.length - 1) timer = setTimeout(tick, Math.max(120, speedMs - animMs));
    }, animMs);
  }

  function updateIgnoreLabel() {
    if (!el.ignoreBtn) return;
    el.ignoreBtn.textContent = clickThrough ? '🔒' : '🔓';
    el.ignoreBtn.title = clickThrough ? '点击穿透：开（点击关闭）' : '点击穿透：关（可拖动浮条）';
  }

  function renderReading(reading, prefs) {
    if (!prefs) return;
    speedMs = Number(prefs.barSpeedMs) || 2600;
    clickThrough = prefs.barClickThrough === true;
    applyAppearance(prefs);
    updateIgnoreLabel();

    const incoming = reading && Array.isArray(reading.lines) ? reading.lines : [];
    const stamp = Number(reading && reading.updatedAt) || 0;
    if (stamp !== lastReadingStamp) {
      // 新章节 / 新正文：回到阅读页给的起始行
      lastReadingStamp = stamp;
      lines = incoming;
      index = Math.max(0, Math.min(Math.max(0, lines.length - 1), Number(reading && reading.index) || 0));
      animating = false;
      renderRows();
      schedule();
      return;
    }
    // 仅速度/穿透变化：不重置进度，只刷新节奏
    lines = incoming.length ? incoming : lines;
    if (el.speedLabel) el.speedLabel.textContent = SPEED_LABEL[prefs.barSpeed] || '中';
    schedule();
  }

  function setMode(next) {
    mode = next === 'reading' ? 'reading' : 'lyrics';
    document.body.dataset.mode = mode;
    if (mode !== 'reading') clearTimer();
  }

  function render(payload) {
    if (!payload) return;
    setMode(payload.mode);
    if (mode === 'lyrics') {
      renderLyrics(payload);
      return;
    }
    renderReading(payload.reading, payload.prefs);
    if (el.speedLabel) el.speedLabel.textContent = SPEED_LABEL[payload.prefs?.barSpeed] || '中';
  }

  /* ------------------------------------------------------------------ *
   * 交互
   * ------------------------------------------------------------------ */
  document.querySelectorAll('.ly-actions button').forEach((btn) => {
    btn.addEventListener('click', () => {
      const cmd = btn.dataset.cmd;
      if (cmd === 'close') {
        window.yueduLyrics.close();
        return;
      }
      window.yueduLyrics.command(cmd);
    });
  });

  el.controls?.querySelectorAll('[data-bar]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const cmd = btn.dataset.bar;
      if (cmd === 'speed') {
        const next = speedMs >= 3600 ? 2 : speedMs >= 2100 ? 3 : 1;
        window.yueduLyrics.floatCommand({ cmd: 'speed', value: next });
        return;
      }
      if (cmd === 'click-through') {
        clickThrough = !clickThrough;
        updateIgnoreLabel();
        window.yueduLyrics.floatCommand({ cmd: 'click-through', value: clickThrough });
        return;
      }
      if (cmd === 'tier') {
        window.yueduLyrics.floatCommand({ cmd: 'tier', value: 'regular' });
        return;
      }
      if (cmd === 'close') {
        window.yueduLyrics.floatCommand({ cmd: 'close' });
      }
    });
  });

  // 点击穿透时，只有鼠标移入右上角控制区才临时接收点击（主进程 setIgnoreMouseEvents 切换）
  if (el.controls) {
    el.controls.addEventListener('mouseenter', () => window.yueduLyrics.hover(true));
    el.controls.addEventListener('mouseleave', () => window.yueduLyrics.hover(false));
  }

  window.yueduLyrics.onUpdate(render);
})();
