/**
 * 「应用内浏览器是否开着」的**唯一注册点**（用户 2026-12-06）。
 *
 * 为什么需要：桌面端 `InAppBrowser` 走 `WebContentsView`（**原生层**，永远画在 HTML 之上），
 * 于是导入对话框（`z-index:1400`）/ 播放器浮层都会被它盖住 —— `z-index` 对原生层无效。
 * 唯一可靠的处置是**在交棒前把浏览器关掉**（卸载 ⇒ `webviewDetach`）。
 *
 * 但深链可能从三条路进来：
 *  · 阅读页壳的导航桥（`yueduNav`，`InAppBrowser` 自己能收）；
 *  · 真视图的 `window.open`（主进程 `setWindowOpenHandler` → `yuedu:scheme-url` ⇒ `SchemeImportHost`）；
 *  · 系统级协议唤起。
 * 后两条不经过 `InAppBrowser`，所以这里做一个极简的全局注册：谁开着谁登记，导入前统一关掉。
 */
type Closer = () => void;

let closer: Closer | null = null;

/** 由 `InAppBrowser` 在挂载时登记（卸载时清空） */
export function registerInAppBrowserCloser(fn: Closer | null): void {
  closer = fn;
}

/** 交棒前调用：关掉应用内浏览器（没开着就是空操作） */
export function closeInAppBrowser(): void {
  try {
    closer?.();
  } catch {
    /* 关闭失败不影响导入本身 */
  }
}
