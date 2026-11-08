/**
 * SPDX-License-Identifier: GPL-3.0-only
 *
 * 浮条预加载桥（仅 Electron）。同一扇窗两种形态：
 * · `lyrics`：朗读当前句（既有 `onUpdate/command/close`）；
 * · `reading`：小窗·条形档，额外暴露 `floatCommand` / `hover`。
 */
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('yueduLyrics', {
  /** 主进程下发 `{ mode, state, reading, prefs }` → 返回退订函数 */
  onUpdate: (cb) => {
    const handler = (_e, payload) => cb(payload);
    ipcRenderer.on('yuedu:float-update', handler);
    return () => ipcRenderer.off('yuedu:float-update', handler);
  },
  /** 歌词形态：上一句 / 播放暂停 / 下一句 */
  command: (cmd) => ipcRenderer.send('yuedu:lyrics-command', cmd),
  /** 歌词形态：只关悬浮窗，不退出应用，也不停止朗读 */
  close: () => ipcRenderer.send('yuedu:lyrics-close'),
  /** 条形档：速度 / 穿透 / 切档 / 退出（主进程按当前形态处理） */
  floatCommand: (cmd) => ipcRenderer.send('yuedu:float-command', cmd),
  /** 条形档：鼠标进入/离开右上角控制区（穿透时临时接收点击） */
  hover: (active) => ipcRenderer.send('yuedu:float-hover', active === true),
});
