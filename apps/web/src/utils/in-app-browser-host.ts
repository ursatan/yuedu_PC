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
export interface InAppBrowserHost {
  /** 挂起（桌面端 = `webviewDetach`，页面与滚动位置都保留） */
  suspend(): void;
  /** 恢复（重新 attach，页面继续在原处） */
  resume(): void;
}

let host: InAppBrowserHost | null = null;
/** 是否处于「因浮层而挂起」状态（恢复时只处理挂起过的） */
let suspended = false;

/** 由 `InAppBrowser` 在挂载时登记（卸载时清空） */
export function registerInAppBrowserHost(h: InAppBrowserHost | null): void {
  host = h;
}

/**
 * 交棒前调用：**挂起**应用内浏览器（不是关掉）。
 *
 * 用户 2026-12-06：桌面端点「导入源」后浏览器被整个关掉，导入完还得重新找回来。
 * 真视图是原生层，`z-index` 无效 ⇒ 必须把它从窗口上摘下来，但**不必销毁**：
 * `webviewDetach` 只是挂回后台（页面/滚动/登录态都还在），导入结束 `attach` 即回到原处。
 */
export function suspendInAppBrowser(): void {
  if (!host) return;
  suspended = true;
  try {
    host.suspend();
  } catch {
    /* 挂起失败不影响导入本身 */
  }
}

/** 浮层关闭后调用：恢复挂起过的浏览器（没挂起过就是空操作） */
export function resumeInAppBrowser(): void {
  if (!host || !suspended) return;
  suspended = false;
  try {
    host.resume();
  } catch {
    /* 恢复失败：用户仍可从发现页重新打开 */
  }
}

/** 兼容旧调用点：等价于「挂起」 */
export const closeInAppBrowser = suspendInAppBrowser;
