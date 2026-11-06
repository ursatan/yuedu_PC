/**
 * SPDX-License-Identifier: GPL-3.0-only
 *
 * 桌面朗读歌词窗的渲染脚本（仅 Electron）。
 * 设计参考：byl669/legado-lyrics-overlay（GPL-3.0）
 *   `app/src/main/java/io/legado/app/service/ReadAloudLyricsWindow.kt`
 * 修改：三段式 + 句内进度改为直接消费主窗口上报的 `index`/`innerPos`；
 * 透明度只写背景 CSS 变量，文字/图标始终保持不透明。
 */
(() => {
  const el = {
    prev: document.getElementById('lyPrev'),
    read: document.getElementById('lyRead'),
    unread: document.getElementById('lyUnread'),
    next: document.getElementById('lyNext'),
    toggle: document.getElementById('lyToggle'),
  };

  function setText(node, text, show) {
    node.textContent = show ? text : '';
    node.style.display = show ? '' : 'none';
  }

  function render(payload) {
    if (!payload || !payload.state || !payload.prefs) return;
    const { state, prefs } = payload;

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

    // 播放中显示「暂停」图标；暂停态通常会被主进程立即隐藏，这里仍按状态渲染
    el.toggle.innerHTML = state.playing
      ? '<svg viewBox="0 0 24 24"><path d="M7 5h4v14H7zm6 0h4v14h-4z"/></svg>'
      : '<svg viewBox="0 0 24 24"><path d="M8 5v14l11-7z"/></svg>';
    el.toggle.title = state.playing ? '暂停' : '继续';
  }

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

  window.yueduLyrics.onUpdate(render);
})();
