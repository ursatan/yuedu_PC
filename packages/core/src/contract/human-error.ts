/**
 * R53（B10 剩余）**错误码 → 人话**：全仓唯一实现。
 *
 * ## 为什么要有它
 * 用户看到的失败文案此前是**内部标签**：`NETWORK@request`、`RULE_PARSE@parse`、`HTTP_404`、
 * 断网时的 `bad port` / `Failed to fetch`。这些串对排查有用、对用户无意义 ——
 * 用户要的是「连不上站点（域名解析失败）」这种能直接行动的句子。
 *
 * ## 放在契约层的理由
 * 服务端与 Web 端都要说同一句人话（服务端日志/回执、Web 上的 toast/错误面板），
 * 而契约层是**两端共用**的唯一出口（见 `contract/index.ts` 头注的放行规则）。
 * 本文件**只 `import type`**，无任何运行时依赖 ⇒ 不影响「浏览器零依赖」那条硬约束。
 *
 * ## 口径（三条，改动前先读）
 *  ① **只翻译，不改判定**：`code` 仍是 `EngineErrorCode` 的稳定串（`NETWORK`），
 *     阶段（`request`/`parse`…）仍保留在 `EngineError.detail` 里供诊断面板用；
 *     但**用户文案里不再出现 `@阶段`**（用户 2026-12-21：断网截图不该出现 `@request`/`bad port`）。
 *  ② **不认识的错误原样返回**：宁可露出原文，也不编一句可能是错的解释。
 *  ③ **证书类不给「忽略校验」开关**：这是安全妥协（`#226` 已有同样口径）。
 *
 * 回归锁：`packages/core/src/__tests__/human-error-53.test.ts`（码表 + 阶段 + 传输层串 + 原样返回）。
 */

import type { EngineErrorCode } from './error';
import type { PipelineStage } from './types';

/** 12 个 `EngineErrorCode` 的人话（与 `contract/error.ts` 的联合类型一一对应，缺一个就编译不过） */
const CODE_TEXT: Record<EngineErrorCode, string> = {
  SOURCE_INVALID: '源配置不合法',
  RULE_PARSE: '规则解析失败',
  NETWORK: '连不上站点',
  SELECTOR_MISS: '页面上找不到需要的内容（选择器没命中）',
  JS_ERROR: '源里的脚本报错',
  JS_TIMEOUT: '源里的脚本执行超时',
  DECODE: '内容解密失败',
  ANTI_BOT: '站点要求人机验证',
  UNSUPPORTED_ACTION: '该源不支持这个操作',
  SOURCE_NOT_FOUND: '源不存在（可能已被删除）',
  SOURCE_DISABLED: '源已被禁用',
  CANCELLED: '已取消',
};

/** 7 个 `PipelineStage` 的人话 —— **只在需要说「死在哪一步」时拼进括号**，不做前缀 */
const STAGE_TEXT: Record<PipelineStage, string> = {
  validate: '校验配置',
  preScript: '前置脚本',
  request: '请求站点',
  parse: '解析页面',
  clean: '清洗字段',
  paginate: '翻页',
  normalize: '整理结果',
};

/** 服务端 `errorEnvelope` 的 5 个 code（见 `apps/server/src/app.ts` 的 `SRV-05`） */
const ENVELOPE_TEXT: Record<string, string> = {
  BAD_JSON: '请求内容格式不对（不是合法 JSON）',
  PAYLOAD_TOO_LARGE: '请求内容太大',
  BAD_REQUEST: '请求不被接受',
  INTERNAL_ERROR: '服务端内部错误',
  NOT_FOUND: '接口不存在',
};

/**
 * 只在 `NETWORK` 后面补的「下一步该干什么」。
 *
 * ⚠️ 顺序有意义：证书判据排最前（`UNABLE_TO_VERIFY_LEAF_SIGNATURE` 里也含 `TLS`，
 * 而它恰恰是**最常被误判成「站点挂了」**的那一类）。
 */
const NETWORK_HINTS: ReadonlyArray<readonly [RegExp, string]> = [
  [
    /证书|certificate|UNABLE_TO_VERIFY|CERT_|TLS|SSL/i,
    '（多半是站点证书链不完整：浏览器会自动补全缺失的中间证书，应用不会 ⇒ 浏览器能开、这里打不开，属站点侧问题）',
  ],
  [/ENOTFOUND|EAI_AGAIN|域名解析|getaddrinfo/i, '（多半是域名失效或被 DNS 污染）'],
  [/ETIMEDOUT|timed? ?out|超时/i, '（多半是站点太慢，或本机网络被拦）'],
  [/ECONNREFUSED|ECONNRESET|socket hang up/i, '（多半是站点封了本机出口 IP）'],
];

/** `HTTP_403` / `HTTP 404` / `HTTP_502` —— 站点把请求回了什么状态 */
function httpText(status: number): string {
  if (status === 401 || status === 403) return `站点拒绝访问（${status}：可能需要登录或存在防盗链）`;
  if (status === 404) return '站点说页面不存在（404：链接可能已失效）';
  if (status === 429) return '请求太频繁（429：站点限流，稍后再试）';
  if (status >= 500) return `站点服务端出错（${status}：过一会儿再试）`;
  if (status >= 400) return `站点返回 ${status}（请求被拒绝）`;
  return `站点返回 ${status}`;
}

/**
 * 传输层原文 → 人话（只认「用户完全读不懂」的那几句）。
 *
 * 两处用到：① 整条错误就是传输层原文（`bad port`）；
 * ② 它作为 `detail.input` 的原因拼在标签后面（`NETWORK@request：bad port`）—— 后者若原样输出，
 * 用户界面上仍会看到 `bad port`（用户口径正是「断网截图里不该有它」）。
 * ⚠️ 只映射**通用**那几句；`ECONNREFUSED` 这类交给 `NETWORK_HINTS` 补「多半是…」，
 * 否则会出现「连不上站点：连不上站点」套娃。
 */
function transportText(s: string): string | null {
  if (/bad port/i.test(s)) return '地址里的端口不合法（被系统保留/禁用）';
  if (/^(Failed to fetch|fetch failed|network ?error)$/i.test(s.trim())) return '网络中断或域名失效';
  return null;
}

/** `CODE` / `CODE@stage` / `CODE@stage: 规则原文` 的拆解 */
const CODE_RE = /^([A-Z][A-Z0-9_]+)(?:@([A-Za-z]+))?(?:\s*[:：]\s*([\s\S]*))?$/;

/**
 * 把一个错误串翻成人话。
 *
 * 能翻的：`EngineErrorCode` 码表、`errorEnvelope` 的 5 个码、`HTTP_<状态>`、
 * 以及传输层原文（`bad port` / `Failed to fetch` / `fetch failed` / 各类 `ECONN*`）。
 * 翻不了的**原样返回**（包括已经是人话的文本 —— 幂等，重复调用不会套娃）。
 */
export function humanizeErrorText(raw: string): string {
  const s = String(raw ?? '').trim();
  if (!s) return '';

  // ① `HTTP_404` / `HTTP 502`（api.ts 在拿不到 JSON 体时抛的就是这个形状）
  const http = /^HTTP[_ ]?(\d{3})$/.exec(s);
  if (http) return httpText(Number(http[1]));

  // ② `CODE[@stage][: 规则]`
  const m = CODE_RE.exec(s);
  if (m) {
    const code = m[1]!;
    const stage = m[2] as PipelineStage | undefined;
    const tail = (m[3] ?? '').trim();
    const known = (CODE_TEXT as Record<string, string>)[code];
    const envelope = ENVELOPE_TEXT[code];
    if (known || envelope) {
      const base = known ?? envelope!;
      const stageText = stage && STAGE_TEXT[stage] ? `（${STAGE_TEXT[stage]}这一步）` : '';
      const hint = code === 'NETWORK' && tail ? (NETWORK_HINTS.find(([re]) => re.test(tail))?.[1] ?? '') : '';
      const why = tail ? `：${transportText(tail) ?? tail}` : '';
      return `${base}${stageText}${why}${hint}`;
    }
  }

  // ③ 传输层原文（Node/浏览器 fetch 直接抛出来、用户完全读不懂的那几句）
  const tr = transportText(s);
  if (tr) return tr;
  if (/Failed to fetch|fetch failed|network ?error/i.test(s)) {
    return '连不上站点（网络中断、域名失效或被防火墙拦截）';
  }
  const net = NETWORK_HINTS.find(([re]) => re.test(s));
  if (net && /ECONN|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|socket hang up/i.test(s)) return `连不上站点${net[1]}`;

  // ④ 翻不了就原样（宁可露出原文，也不编解释）
  return s;
}

/** 从 `error` / `message` / `detail` 里取文本的三档优先级（对应调用点原来的 `??` 链） */
export type ApiErrorPrefer = 'error' | 'message' | 'detail';

/** 把任意字段值转成文本：字符串原样、数字/布尔转串、对象取其 `message`/`code`/`detail` */
function fieldText(v: unknown): string {
  if (typeof v === 'string') return v;
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  if (v && typeof v === 'object') {
    const o = v as { message?: unknown; code?: unknown; detail?: unknown };
    return fieldText(o.message) || fieldText(o.code) || fieldText(o.detail);
  }
  return '';
}

/**
 * **R67（B6）前端唯一的「从响应体取错误文本」出口** —— 取代散在 `api.ts` 里的 60+ 处
 * `String(j.error ?? r.status)`。
 *
 * ## 为什么必须收口
 * 这些手写拼接有三个真实缺陷：
 *  ① 服务端 `SRV-05` 的统一错误体是 `{ error: { code, message, detail? } }`（**对象**），
 *     `String({...})` 得到的是 `[object Object]` —— 用户界面上真的会出现这串；
 *  ② 优先级各处不一（`error` 优先 / `message` 优先 / `detail` 优先），同一份响应体在不同
 *     调用点给出不同文案，排查时无法判断「到底哪层坏了」；
 *  ③ 取不到字段时退化成裸状态码（`"502"`），换个地方又要重新想一遍要不要补 `HTTP_`。
 *
 * ## 口径
 * · 只**取文本**，不翻译（翻译仍归 `humanizeErrorText`，展示层再调，避免套娃）；
 * · 优先级由 `prefer` 指定，等价于原调用点的 `??` 链，其余两档作为兜底依次尝试；
 * · 全都取不到 ⇒ `String(fallback)`（传状态码或占位文案，与原行为逐字节一致）。
 *
 * 回归锁：`apps/web/tests/api-error-text-67.test.ts`（三档优先级 + 对象错误体 + 源码面归零）。
 */
export function apiErrorText(body: unknown, fallback: string | number, prefer: ApiErrorPrefer = 'error'): string {
  const o = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  const order: ApiErrorPrefer[] =
    prefer === 'message' ? ['message', 'error', 'detail'] : prefer === 'detail' ? ['detail', 'message', 'error'] : ['error', 'message', 'detail'];
  for (const k of order) {
    const t = fieldText(o[k]).trim();
    if (t) return t;
  }
  return String(fallback);
}

/**
 * 给 `catch (e)` 用：把任意异常转成一句人话（永远不会抛）。
 *
 * 与 `humanizeErrorText` 分开是因为调用点大多只有一个 `e`，
 * 而那些地方（详情/正文/播放）都要求「空错误也要有兜底文案」，不能返回空串。
 */
export function humanizeThrown(e: unknown, fallback = '未知错误'): string {
  const raw = e instanceof Error ? e.message : String(e ?? '');
  return humanizeErrorText(raw) || fallback;
}
