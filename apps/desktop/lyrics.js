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
    actions: document.querySelector('.ly-actions'),
    settings: document.querySelector('[data-settings]'),
    fontVal: document.getElementById('lyFontVal'),
    opacity: document.getElementById('lyOpacity'),
    opacityVal: document.getElementById('lyOpacityVal'),
    lockBtn: document.getElementById('lyLockBtn'),
  };

  /** 词色 / 背景色候选（不需要系统取色器：这个窗口 `focusable:false`，原生对话框拿不到焦点） */
  const TEXT_COLORS = ['#F2F2F2', '#E8DCC8', '#A8C7A1', '#9ECBFF', '#FFD6A5', '#FF9AA2'];
  const BG_COLORS = ['#0C0E12', '#1B1B1F', '#0F1A14', '#141A26', '#2A1E18', '#000000'];
  const FONT_MIN = 14;
  const FONT_MAX = 40;

  let mode = 'lyrics';
  let lines = [];
  let index = 0;
  let speedMs = 2600;
  let clickThrough = true;
  let lastReadingStamp = 0;
  let timer = null;
  let animating = false;
  /** 最近一次主进程下发的外观偏好（设置面板 & 拖动锁定都读它） */
  let prefsCache = null;
  /** 设置面板是否敞着（敞着时主进程已临时加高，别再按正文高度缩回去） */
  let settingsOpen = false;
  let fitPending = false;

  /** `#RRGGBB` + alpha → `rgba(...)`；非法值退回默认底色（透明度只作用于背景） */
  function bgRgba(hex, alpha) {
    const m = /^#([0-9a-f]{6})$/i.exec(String(hex || ''));
    const a = Math.min(1, Math.max(0, Number(alpha)));
    if (!m) return `rgba(12, 14, 18, ${Number.isFinite(a) ? a : 0.72})`;
    const n = parseInt(m[1], 16);
    return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${Number.isFinite(a) ? a : 0.72})`;
  }

  function setText(node, text, show) {
    node.textContent = show ? text : '';
    node.style.display = show ? '' : 'none';
  }

  /**
   * 按**真实内容高度**请求主进程调整歌词窗（长句换行后行数会变）。
   * 只量可见行的 offsetHeight，不依赖 scrollHeight —— 后者不会比当前窗口矮，
   * 内容变少时窗口永远缩不回去。窗口宽度不变 ⇒ 换行结果稳定，不会来回跳。
   */
  function requestFitHeight() {
    if (mode !== 'lyrics' || settingsOpen || fitPending) return;
    fitPending = true;
    requestAnimationFrame(() => {
      fitPending = false;
      if (mode !== 'lyrics' || settingsOpen) return;
      const cur = document.getElementById('lyCur');
      const lines = [el.prev, cur, el.next].filter((node) => node && node.style.display !== 'none');
      let h = 10 + 8 + 2; // .ly-card 上下 padding（10/8）+ 亚像素取整余量
      if (lines.length > 1) h += (lines.length - 1) * 2; // flex gap: 2px
      for (const node of lines) h += node.offsetHeight;
      window.yueduLyrics.fitHeight(Math.ceil(h));
    });
  }

  /** `#RRGGBB` + alpha → `rgba(...)`；非法值退回当前文字色默认值（只用于前后句的「同色系降透明」） */
  function textRgba(hex, alpha) {
    const m = /^#([0-9a-f]{6})$/i.exec(String(hex || ''));
    const a = Math.min(1, Math.max(0, Number(alpha)));
    if (!m) return `rgba(242, 242, 242, ${Number.isFinite(a) ? a : 0.55})`;
    const n = parseInt(m[1], 16);
    return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${Number.isFinite(a) ? a : 0.55})`;
  }

  /* ------------------------------------------------------------------ *
   * 外观（两种形态共用）
   * ------------------------------------------------------------------ */
  function applyAppearance(prefs) {
    if (!prefs) return;
    prefsCache = prefs;
    const root = document.documentElement;
    root.style.setProperty('--ly-bg-opacity', String(prefs.bgOpacity));
    root.style.setProperty('--ly-bg-rgba', bgRgba(prefs.bgColor, prefs.bgOpacity));
    root.style.setProperty('--ly-font-size', `${prefs.fontSize}px`);
    root.style.setProperty('--ly-text', prefs.textColor);
    root.style.setProperty('--ly-read', prefs.readColor);
    // 前后句颜色 = 当前文字色的同色系降透明度（改文字色时跟着变，不再写死深灰）
    root.style.setProperty('--ly-dim', textRgba(prefs.textColor, 0.55));
    const anim = Math.min(900, Math.max(260, Math.round(speedMs * 0.55)));
    root.style.setProperty('--bar-anim-ms', `${anim}ms`);
    renderSettings(prefs);
  }

  /** 设置面板：把当前偏好回填到控件（字号 / 色块选中态 / 透明度 / 锁定文案） */
  function renderSettings(prefs) {
    if (!prefs) return;
    document.body.classList.toggle('ly-locked', prefs.dragLocked === true);
    if (el.fontVal) el.fontVal.textContent = String(prefs.fontSize);
    if (el.opacity) el.opacity.value = String(prefs.bgOpacity);
    if (el.opacityVal) el.opacityVal.textContent = `${Math.round(Number(prefs.bgOpacity) * 100)}%`;
    if (el.lockBtn) {
      el.lockBtn.textContent = prefs.dragLocked === true ? '🔒 拖动已锁定' : '🔓 拖动未锁定';
      el.lockBtn.title = prefs.dragLocked === true ? '点一下解除锁定，整块歌词可拖动' : '点一下锁定，防止误拖';
    }
    markSwatch('text', prefs.textColor);
    markSwatch('bg', prefs.bgColor);
  }

  function markSwatch(kind, value) {
    const box = document.querySelector(`[data-swatches="${kind}"]`);
    if (!box) return;
    box.querySelectorAll('button').forEach((b) => {
      b.classList.toggle('sel', (b.dataset.color || '').toLowerCase() === String(value).toLowerCase());
    });
  }

  /** 色块按钮只在第一次构建；点击即落盘（与设置页同一份 prefs） */
  function buildSwatches() {
    for (const [kind, colors, key] of [['text', TEXT_COLORS, 'lyricsTextColor'], ['bg', BG_COLORS, 'lyricsBgColor']]) {
      const box = document.querySelector(`[data-swatches="${kind}"]`);
      if (!box) continue;
      box.textContent = '';
      for (const color of colors) {
        const b = document.createElement('button');
        b.type = 'button';
        b.dataset.color = color;
        b.title = color;
        b.style.background = color;
        b.addEventListener('click', () => window.yueduLyrics.setPrefs({ [key]: color }));
        box.appendChild(b);
      }
    }
  }

  /* ------------------------------------------------------------------ *
   * 歌词形态（保持原行为）
   * ------------------------------------------------------------------ */
  function renderLyrics(payload) {
    const { state, prefs } = payload;
    if (!state || !prefs) return;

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

    // 长句换行后行数会变 ⇒ 让主进程按真实内容高度调整窗口（多行完整可见，不截断）
    requestFitHeight();
  }

  /* ------------------------------------------------------------------ *
   * 条形档（阅读正文流）
   * ------------------------------------------------------------------ */
  const SPEED_LABEL = { 1: '慢', 2: '中', 3: '快' };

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
    else if (el.settings?.classList.contains('on')) {
      // 条形档没有设置面板入口；切过去时收起并让主进程缩回原高度
      el.settings.classList.remove('on');
      window.yueduLyrics.panel(false);
    }
  }

  function render(payload) {
    if (!payload) return;
    setMode(payload.mode);
    applyAppearance(payload.prefs);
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
  document.querySelectorAll('.ly-actions [data-cmd]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const cmd = btn.dataset.cmd;
      if (cmd === 'close') {
        window.yueduLyrics.close();
        return;
      }
      window.yueduLyrics.command(cmd);
    });
  });

  /* ---- 浮条设置面板（外观全部写回主进程 prefs，与设置页共用） ---- */
  function patchPrefs(patch) {
    window.yueduLyrics.setPrefs(patch);
  }

  document.querySelectorAll('[data-act="settings"]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const open = !el.settings?.classList.contains('on');
      el.settings?.classList.toggle('on', open);
      settingsOpen = open;
      // 三行高的歌词窗装不下面板：让主进程临时加高（关掉再按内容缩回）
      window.yueduLyrics.panel(open);
      if (!open) requestFitHeight();
    });
  });

  document.querySelectorAll('.ly-settings [data-set]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const act = btn.dataset.set;
      const prefs = prefsCache;
      if (!prefs) return;
      if (act === 'font-') {
        patchPrefs({ lyricsFontSize: Math.max(FONT_MIN, Number(prefs.fontSize) - 1) });
        return;
      }
      if (act === 'font+') {
        patchPrefs({ lyricsFontSize: Math.min(FONT_MAX, Number(prefs.fontSize) + 1) });
        return;
      }
      if (act === 'lock') {
        patchPrefs({ lyricsDragLocked: prefs.dragLocked !== true });
      }
    });
  });

  if (el.opacity) {
    // 拖动滑块时先本地预览（不写盘），松手才落盘：避免每像素一次 JSON 写
    el.opacity.addEventListener('input', () => {
      const value = Number(el.opacity.value);
      if (el.opacityVal) el.opacityVal.textContent = `${Math.round(value * 100)}%`;
      const bg = prefsCache ? prefsCache.bgColor : '#0C0E12';
      document.documentElement.style.setProperty('--ly-bg-rgba', bgRgba(bg, value));
    });
    el.opacity.addEventListener('change', () => patchPrefs({ lyricsBgOpacity: Number(el.opacity.value) }));
  }

  buildSwatches();

  /* ---- 拖动：整块歌词可拖；主进程按增量 setBounds（不用 app-region，避免吞点击） ---- */
  const DRAG_IGNORE = 'button, input, .ly-settings, .ly-actions, .bar-controls';
  let drag = null;

  function onPointerDown(e) {
    if (e.button !== 0) return;
    if (prefsCache && prefsCache.dragLocked === true) return;
    const target = e.target;
    if (target && target.closest && target.closest(DRAG_IGNORE)) return;
    drag = { id: e.pointerId, x: e.screenX, y: e.screenY };
    document.body.classList.add('ly-dragging');
  }

  function onPointerMove(e) {
    if (!drag || e.pointerId !== drag.id) return;
    const dx = e.screenX - drag.x;
    const dy = e.screenY - drag.y;
    if (dx === 0 && dy === 0) return;
    drag.x = e.screenX;
    drag.y = e.screenY;
    window.yueduLyrics.moveBy(dx, dy);
  }

  function onPointerUp(e) {
    if (!drag || (e && e.pointerId !== drag.id)) return;
    drag = null;
    document.body.classList.remove('ly-dragging');
  }

  document.addEventListener('pointerdown', onPointerDown, true);
  document.addEventListener('pointermove', onPointerMove, { passive: true });
  document.addEventListener('pointerup', onPointerUp);
  document.addEventListener('pointercancel', onPointerUp);
  // 拖动中不要在文字上选中
  document.addEventListener('dragstart', (e) => e.preventDefault());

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
