/**
 * 预加载脚本：向 Web 应用暴露受控的桌面端能力。
 *
 * 分两块：① 登录窗（既有）；② `#209` 桌面端专属（托盘 / 全局快捷键 / 文件关联 / 开机自启）。
 * ★ 所有能力都经 `contextBridge` 收在白名单里 —— 页面拿不到 `require`、拿不到 ipcRenderer 本体，
 *   只能调下面这些具名方法（渲染进程被源里的恶意脚本影响时，能做的也只有这些）。
 */
const { contextBridge, ipcRenderer } = require('electron');

/** 把「事件订阅」包成返回退订函数的形式（调用方在组件卸载时能干净地退订） */
function subscribe(channel, cb) {
  const handler = (_e, payload) => cb(payload);
  ipcRenderer.on(channel, handler);
  return () => ipcRenderer.off(channel, handler);
}

contextBridge.exposeInMainWorld('yuedu', {
  /** 是否桌面端环境 */
  isDesktop: true,

  /* ---- 登录窗（既有） ---- */
  /** 仅桌面端可用：打开登录窗，完成登录后返回 Cookie 串（"a=b; c=d"） */
  login: (sourceId, url, bookSourceUrl) => ipcRenderer.invoke('yuedu:login', { sourceId, url, bookSourceUrl }),
  /** 离线页兜底：确保服务在跑 */
  ensureServer: () => ipcRenderer.invoke('yuedu:ensure-server'),

  /* ---- `#209` 桌面端 ---- */

  /**
   * ★ 渲染进程握手。主进程**攒着**「双击打开」的书文件不发给未就绪的页面
   * （页面启动时要先对齐用户数据，那几百毫秒里发过来会丢），
   * 所以界面挂好监听后**必须**调一次这个，主进程才开始发。
   */
  rendererReady: () => ipcRenderer.send('yuedu:renderer-ready'),

  /** 一次性取回桌面端真实状态：托盘 / 快捷键（含独立复核）/ 开机自启 / 文件关联 / 路径版本 */
  desktopStatus: () => ipcRenderer.invoke('yuedu:desktop-status'),
  getDesktopPrefs: () => ipcRenderer.invoke('yuedu:desktop-prefs-get'),
  /** 只传要改的项；非法值由主进程归一后**如实回报**告警，不会静默吞掉 */
  setDesktopPrefs: (patch) => ipcRenderer.invoke('yuedu:desktop-prefs-set', patch),

  /** 打开系统文件对话框挑 txt/epub → 交回主进程走「双击打开」同一条导入路径 */
  openLocalBook: () => ipcRenderer.invoke('yuedu:open-local-book'),
  /** 注册/注销文件关联（HKCU，当前用户，不劫持默认程序）；开发态会返回 supported:false + 原因 */
  setFileAssoc: (enable) => ipcRenderer.invoke('yuedu:file-assoc-set', enable),
  /**
   * `#347` 注册/注销**导入链接协议**（`yuedu://` / `legado://`）。
   * 缺它 ⇒ 分享页里点链接时系统不知道该唤起谁（用户看到「点了没反应」）。
   */
  setProtocolAssoc: (enable) => ipcRenderer.invoke('yuedu:protocol-assoc-set', enable),
  /** 只读查询协议注册状态（两个 scheme 是否都指向本 exe） */
  getProtocolAssoc: () => ipcRenderer.invoke('yuedu:protocol-assoc-get'),
  /** 开机自启；开发态同样返回 supported:false + 原因 */
  setAutoLaunch: (enable) => ipcRenderer.invoke('yuedu:auto-launch-set', enable),
  /** 显示/隐藏主窗口（`visible=false` 收进托盘） */
  toggleWindow: (visible) => ipcRenderer.invoke('yuedu:toggle-window', visible),

  /** 主进程送来「要打开的本地书」（双击 txt/epub 或托盘菜单挑的）→ 返回退订函数 */
  onOpenFiles: (cb) => subscribe('yuedu:open-files', cb),
  /**
   * `#347` 主进程送来「一键导入深链」（点 `yuedu://…` / `legado://…` 唤起）→ 返回退订函数。
   * 载荷 = 原始 URL 字符串；判型在渲染进程（`utils/scheme-import.ts`）。
   */
  onSchemeUrl: (cb) => subscribe('yuedu:scheme-url', cb),
  /** 主进程要求界面跳到某个路由（托盘菜单「桌面端设置…」） */
  onNavigate: (cb) => subscribe('yuedu:navigate', cb),
});
