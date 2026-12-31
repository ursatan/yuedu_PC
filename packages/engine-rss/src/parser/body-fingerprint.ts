/**
 * `#1024` **响应体指纹**：`SELECTOR_MISS` 的诊断补充。
 *
 * ## 为什么需要
 * 「列表规则解析为 0 条」这句本身**无法区分**下面四种完全不同的病因：
 *  · 站点改版，页面里没有规则要的片段（源侧要改）；
 *  · 抓到的根本不是内容页（入口是占位/hash 地址、被重定向到官网首页）；
 *  · 站点返回了 JS 挑战页（`var arg1=…` 算 cookie 那种）；
 *  · 请求头/UA 让它返回了另一套前端（同一 URL 新老两版并存）。
 * 2026-12-11 实测「软件库-岚揍云」就卡在最后这一层：人工同 UA 抓到的页面含 `var pgs`、
 * 规则正则也命中，可引擎报 null —— 没有这行指纹，只能靠人反复手抓猜。
 *
 * ## 口径
 * 只输出**结构**，不输出内容：总字数 + 首 40 字（压空白）+ 几个「片段是否存在」的标记。
 * 40 字上限是刻意的：`<!DOCTYPE html><html><head>…` 这类开头足够指认页面类型，
 * 又不会把正文/标题打进日志。
 */

/** 常见「这不是正常内容页」的特征（命中即写进指纹，帮人一眼分流） */
const MARKERS: Array<{ label: string; re: RegExp }> = [
  { label: 'var pgs', re: /var\s+pgs\b/ },
  { label: 'filemoreajax', re: /filemoreajax/i },
  { label: 'JS挑战', re: /var\s+arg1\s*=|__jsl_clearance|cf-chl-|Attention Required|acw_sc__v2/i },
  { label: '人机验证', re: /验证|人机|安全检测|滑动/ },
];

const HEAD_MAX = 40;

/**
 * 响应体指纹：`响应体 5524 字｜首 40 字="<!DOCTYPE html> <html> <head> <met…"｜script×6 var pgs✓ filemoreajax✓`
 *
 * - `script` 数是 `<script` 出现次数（0 说明是纯 JSON/纯文本响应）；
 * - 标记只报「有」，不报「无」，避免长串噪音（需要判断「无」时看总字数与首段即可）。
 */
export function bodyFingerprint(body: string): string {
  const b = String(body ?? '');
  const head = b.replace(/\s+/g, ' ').trim().slice(0, HEAD_MAX);
  const scripts = (b.match(/<script\b/gi) ?? []).length;
  const hits = MARKERS.filter((m) => m.re.test(b)).map((m) => `${m.label}✓`);
  const flags = [`script×${scripts}`, ...hits];
  return `响应体 ${b.length} 字｜首 ${head.length} 字="${head}"｜${flags.join(' ')}`;
}
