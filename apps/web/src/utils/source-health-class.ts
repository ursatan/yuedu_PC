/**
 * `#948` **体检失败原因分类**（用户要求把一坨错误文本按类归口）。
 *
 * 体检面板现在每条都打印一串 `校验失败:搜索失效:NETWORK@request`，用户看不过来；
 * 这里把「引擎错误码 + 常见中文摘要」映射成 5 个类，面板上只显示一个彩色小标签（hover 看原文）。
 *
 * 判据来源（真实输出，见 `rounds/2026-12-04-08`）：
 * ```
 * NETWORK@request                      → 网络/站点不可达
 * RULE_PARSE@parse                     → 规则解析（JSON 指针/脚本语法）
 * SELECTOR_MISS@parse                  → 选择器没命中
 * 搜索URL为空（订阅源未配置 searchUrl）    → 源没配置
 * 内容页解析失败:Get is not defined       → jsLib 缺失（归属规则类）
 * 正文页 HTTP 403                        → 站点侧（防盗链/风控）
 * ```
 *
 * 优先级：站点配置 → 网络 → 规则 → 选择器 → 其它。先判「没配置」是因为它最确定、
 * 且后续三条都会跟着它失败（否则会被误判成网络问题）。
 */
export type HealthFailureClass = 'config' | 'network' | 'rule' | 'selector' | 'site' | 'other';

export interface HealthFailureTag {
  cls: HealthFailureClass;
  label: string;
  /** 面板样式用（与 `.h-*` 一致的语义色） */
  tone: 'muted' | 'warn' | 'err' | 'info';
}

const RULES: ReadonlyArray<{ cls: HealthFailureClass; re: RegExp }> = [
  // ① 源没配置：最确定，必须最先判（否则会被后面的网络/解析类吃掉）
  { cls: 'config', re: /搜索URL为空|规则为空|未配置|没有配置|checkKeyWord|未设置搜索地址/ },
  // ② 网络/站点不可达
  {
    cls: 'network',
    re: /NETWORK@|NETWORK:|ECONN|ETIMEDOUT|EAI_AGAIN|ENOTFOUND|socket hang up|超时|域名不可达|网络不可达|fetch failed/i,
  },
  // ③ 规则本身（JSON 指针、脚本语法、jsLib 缺失导致的 XXX is not defined）
  {
    cls: 'rule',
    re: /RULE_PARSE@|is not defined|Cannot read propert|SyntaxError|JSON|规则解析|jsonpath|不合法/i,
  },
  // ④ 选择器没命中
  { cls: 'selector', re: /SELECTOR_MISS@|选择器|selector|解析不到|未匹配/ },
  // ⑤ 站点侧（防盗链/风控/404）
  { cls: 'site', re: /HTTP\s*40[13]|HTTP\s*5\d\d|403|404|风控|防盗链|被封|失效/ },
];

/** 把一条体检/校验失败信息归类；`ok` 或无信息时返回 null（正常源不该打标签） */
export function classifyHealthFailure(message: string | undefined, ok?: boolean): HealthFailureTag | null {
  const text = String(message ?? '').trim();
  if (!text) return null;
  if (ok === true && !/失败|失效|错误/.test(text)) return null;
  for (const { cls, re } of RULES) {
    if (!re.test(text)) continue;
    const map: Record<HealthFailureClass, HealthFailureTag> = {
      config: { cls: 'config', label: '未配置', tone: 'muted' },
      network: { cls: 'network', label: '网络', tone: 'warn' },
      rule: { cls: 'rule', label: '规则', tone: 'err' },
      selector: { cls: 'selector', label: '选择器', tone: 'info' },
      site: { cls: 'site', label: '站点', tone: 'warn' },
      other: { cls: 'other', label: '其它', tone: 'muted' },
    };
    return map[cls];
  }
  return { cls: 'other', label: '其它', tone: 'muted' };
}
