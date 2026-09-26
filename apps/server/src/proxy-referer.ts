/**
 * `/api/proxy` 的 **Referer 候选表**（抽取成纯函数以便回归锁定 —— 缺陷类BL）。
 *
 * ## 为什么需要「阶梯」而不是一个 Referer
 *
 * 上游防盗链的判据**没有统一约定**，两种相反的真实规则都存在于语料里：
 *
 *   · **认「源站点」**（CDN 图床）：图在 `xi.dzuxta.cn`、站点在 `51acgs.com`，
 *     必须带站点 Referer；带图片自身 origin 一定被拒（2026-09-23 实测，缺陷类…封面全 404）。
 *   · **认「自己」**（媒体直链）：🔊书音M 的音频直链在 `api.aikeu.com`，
 *     `Referer: https://m.shuyinfm.com/` → **403**；`Referer: https://api.aikeu.com/` → **200**。
 *
 * 两种规则都无法先验判定 ⇒ 只能**先试源站点、被拒再试资源自身 origin**。
 * 好在代价可控：图片（多数）第一段就成功，行为与修复前**完全一致**；
 * 只有第一段失败才多一次上游请求。
 *
 * ## 顺序与边界
 * ① 调用方显式 `?r=`、或**源 header 规则**里声明了 Referer → **权威，单次**（不猜、不试）；
 * ② 否则依次「源站点 origin」→「资源自身 origin」，只在 {@link REFERER_RETRY_STATUS}
 *    里的状态码上升级 —— 401/403/404 是防盗链的典型表现；5xx / 超时**不重试**
 *    （那是网络问题，换 Referer 无用，重试只会放大延迟）。
 */

/** 值得换 Referer 重试的上游状态码（防盗链的典型表现） */
export const REFERER_RETRY_STATUS: ReadonlySet<number> = new Set([401, 403, 404]);

/** `https://a.b/c?d` → `https://a.b/`（不可解析 → 空串） */
export function originOf(u: unknown): string {
  try {
    return new URL(String(u)).origin + '/';
  } catch {
    return '';
  }
}

/**
 * 生成 Referer 候选（按序尝试，后一个只在前一个被拒时使用）。
 * 返回值**至少一项**（可能为空串 = 不设 Referer）。
 */
export function refererChain(opts: {
  /** 调用方显式 `?r=` */
  explicit?: string;
  /** 源 header 规则里声明的 Referer */
  headerRef?: string;
  /** 源站点 origin（`bookSourceUrl`） */
  srcSite?: string;
  /** 资源自身 origin */
  assetOrigin?: string;
}): string[] {
  const explicit = opts.explicit && /^https?:\/\//i.test(opts.explicit) ? opts.explicit : '';
  const authoritative = explicit || (opts.headerRef ?? '');
  // 权威来源不给阶梯：源作者/调用方最清楚，猜错反而更难排查
  if (authoritative) return [authoritative];
  const chain = [...new Set([opts.srcSite ?? '', opts.assetOrigin ?? ''].filter(Boolean))];
  return chain.length ? chain : [''];
}
