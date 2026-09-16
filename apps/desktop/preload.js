/**
 * 预加载脚本：向 Web 应用暴露受控的桌面端能力（登录窗）。
 */
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('yuedu', {
  /** 仅桌面端可用：打开登录窗，完成登录后返回 Cookie 串（"a=b; c=d"） */
  login: (sourceId, url, bookSourceUrl) => ipcRenderer.invoke('yuedu:login', { sourceId, url, bookSourceUrl }),
  /** 是否桌面端环境 */
  isDesktop: true,
  /** 离线页兜底：确保服务在跑 */
  ensureServer: () => ipcRenderer.invoke('yuedu:ensure-server'),
});
