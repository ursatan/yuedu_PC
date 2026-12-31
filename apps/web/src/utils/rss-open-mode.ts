/**
 * 网页型订阅源（`singleUrl + webViewOnly`）的**打开方式偏好**（用户 2026-12-06 要求「增加开关」）。
 *
 * 背景：这类源整站就是一篇文章/一个页面，两种容器各有硬伤 ——
 *  · 阅读页壳（`reader.openWeb`）：点击/导入全都可用，但 SPA 页面的运行环境会被削弱（月見乃依加载不全）；
 *  · 应用内浏览器（`InAppBrowser`）：页面原生（SPA 正常），但 Web 端跨域点击不可见。
 * 因此**按源记忆一个偏好**，默认「自动」：桌面端走浏览器（原生点击可见）、Web 端走阅读页。
 *
 * 三个取值：`auto` | `reader` | `inapp`。存 localStorage，键带源 id（不串源）。
 */
export type RssOpenMode = 'auto' | 'reader' | 'inapp';

const PREFIX = 'yuedu-rss-open:';

export function rssOpenModeKey(sourceId: string): string {
  return `${PREFIX}${sourceId || ''}`;
}

export function getRssOpenMode(sourceId: string): RssOpenMode {
  if (!sourceId) return 'auto';
  try {
    const v = localStorage.getItem(rssOpenModeKey(sourceId));
    return v === 'reader' || v === 'inapp' ? v : 'auto';
  } catch {
    return 'auto';
  }
}

export function setRssOpenMode(sourceId: string, mode: RssOpenMode): void {
  if (!sourceId) return;
  try {
    if (mode === 'auto') localStorage.removeItem(rssOpenModeKey(sourceId));
    else localStorage.setItem(rssOpenModeKey(sourceId), mode);
  } catch {
    /* 隐私模式：本次会话内仍按内存值生效（调用方自己持有） */
  }
}

/**
 * `#1008` RSS 卡片是否该「加载原网页」，而不是执行正文规则。
 *
 * 上游 `resolveRssReadLoadTarget`（`ReadRssViewModel.kt:46-59`）的判据是**逐篇**的：
 *   ① 文章带内嵌 `description` ⇒ 直接当正文（CachedContent）；
 *   ② `ruleContent` 非空 ⇒ 执行正文规则（RuleContent）；
 *   ③ 否则（含 `singleUrl`）⇒ `loadUrl` 加载原网页。
 *
 * 12-06 的「RSS 卡片一律 openWeb」把 ② 整段跳过 ⇒ 有 `ruleContent` 的源（国产黑料 / 柚子短剧 /
 * 凹凸系列）退化到原网页、规则根本不执行。这里按上游三层判据恢复：
 *   · 文章内嵌 description ⇒ 引擎（命中 ①）；
 *   · 源无正文规则（`hasContentRule === false`）/ `singleUrl` ⇒ 原网页（命中 ③）；
 *   · 其余 ⇒ 引擎执行 `ruleContent`（命中 ②）。
 * 源级能力缺失（老 bundle / 未加载到源）按「有正文规则」处理，宁可走引擎也不误开原网页。
 */
export function rssNeedsRawPage(
  item: { payload?: unknown },
  src?: { webViewOnly?: boolean; hasContentRule?: boolean },
): boolean {
  const p = (item.payload ?? {}) as { description?: unknown; content?: unknown };
  const inline = String(p.description ?? '').trim() || String(p.content ?? '').trim();
  if (inline) return false;
  if (!src) return true;
  return src.webViewOnly === true || src.hasContentRule === false;
}
