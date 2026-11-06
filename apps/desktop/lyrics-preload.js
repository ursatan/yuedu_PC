/**
 * SPDX-License-Identifier: GPL-3.0-only
 *
 * 桌面朗读歌词窗的预加载桥（仅 Electron）。
 * 设计参考：byl669/legado-lyrics-overlay（GPL-3.0）
 *   `app/src/main/java/io/legado/app/service/ReadAloudLyricsWindow.kt`
 * 修改：Android 悬浮窗改为 Electron 独立 BrowserWindow；只保留「状态下发 + 三个命令 + 关闭」。
 */
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('yueduLyrics', {
  /** 主进程下发 `{ state, prefs }` → 返回退订函数 */
  onUpdate: (cb) => {
    const handler = (_e, payload) => cb(payload);
    ipcRenderer.on('yuedu:lyrics-update', handler);
    return () => ipcRenderer.off('yuedu:lyrics-update', handler);
  },
  /** 上一句 / 播放暂停 / 下一句 */
  command: (cmd) => ipcRenderer.send('yuedu:lyrics-command', cmd),
  /** 只关悬浮窗，不退出应用，也不停止朗读 */
  close: () => ipcRenderer.send('yuedu:lyrics-close'),
});
