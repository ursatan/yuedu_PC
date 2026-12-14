/**
 * `#1019` **写源 TDD 的断言/判定内核**（唯一实现，CLI 与工单/工坊共用）。
 *
 * 为什么要独立成纯函数：外部知识库的核心教训是「**零样本不算 PASS**」「本地不建模的语义
 * 一律 UNKNOWN」「工具自己会假绿」——判定必须可单测、可复现，不能埋在 CLI 输出里。
 *
 * 四态（与外部项目同口径，退出码 0/1/2/3）：
 *  · `PASS`    所有断言成立（**至少一条断言**才算）
 *  · `PARTIAL` 部分成立
 *  · `UNKNOWN` 没写断言 / 响应没有可判结构（不算通过）
 *  · `FAIL`    响应本身就是错误，或有断言不成立且一条都没过
 */

export type TddState = 'PASS' | 'PARTIAL' | 'UNKNOWN' | 'FAIL';
/** `net` 网络/证书/超时 · `anti-bot` 站点拦截/挑战页 · `engine` 引擎无此能力 · `rule` 规则/数据问题 */
export type FailReason = 'net' | 'anti-bot' | 'engine' | 'rule';

/** 挑战页判据（与取页 / 探针同一份：只看内容特征，不看状态码） */
import { isChallengePage } from './self-fetch';

export interface ExpectSpec {
  /** 原始写法（回显用） */
  raw: string;
  /** 取值路径：`items.length` / `items[0].title` / `media.headers.Referer` */
  path: string;
  op: '=' | '!=' | '~=' | '>=' | '<=';
  want: string;
}

export interface ExpectResult {
  spec: ExpectSpec;
  actual: unknown;
  ok: boolean;
}

export interface JudgeResult {
  state: TddState;
  results: ExpectResult[];
  reason?: FailReason;
  /** 给人看的一句话（CLI 直接打印） */
  note?: string;
}

const OPS: Array<ExpectSpec['op']> = ['!=', '~=', '>=', '<=', '='];

/** `a.b[0].c ~= m3u8` → `{path:'a.b[0].c', op:'~=', want:'m3u8'}` */
export function parseExpect(raw: string): ExpectSpec {
  const s = String(raw ?? '').trim();
  for (const op of OPS) {
    const i = s.indexOf(op);
    if (i > 0) {
      return { raw: s, path: s.slice(0, i).trim(), op, want: s.slice(i + op.length).trim() };
    }
  }
  // 没写运算符 ⇒ 当「真值断言」（`media.url` 就是「必须存在且非空」）
  return { raw: s, path: s, op: '=', want: '' };
}

/** 路径取值：`a.b[0].c`（只支持点号与数字下标，够写源验收用） */
export function getByPath(obj: unknown, path: string): unknown {
  let cur: unknown = obj;
  for (const seg of String(path).split('.')) {
    if (cur == null) return undefined;
    const m = /^([^[\]]*)((?:\[\d+\])*)$/.exec(seg);
    if (!m) return undefined;
    const key = m[1] ?? '';
    if (key) cur = (cur as Record<string, unknown>)[key];
    const idxs = m[2] ? m[2].match(/\d+/g) ?? [] : [];
    for (const ix of idxs) {
      if (!Array.isArray(cur)) return undefined;
      cur = cur[Number(ix)];
    }
  }
  return cur;
}

function asText(v: unknown): string {
  if (v === undefined || v === null) return '';
  if (typeof v === 'string') return v;
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  try {
    return JSON.stringify(v);
  } catch {
    return String(v);
  }
}

function num(v: unknown): number {
  const n = Number(asText(v));
  return Number.isFinite(n) ? n : NaN;
}

export function evalExpect(payload: unknown, spec: ExpectSpec): ExpectResult {
  const actual = getByPath(payload, spec.path);
  const a = asText(actual);
  let ok: boolean;
  switch (spec.op) {
    case '=':
      // 不写 want ⇒ 真值断言（存在且非空）
      ok = spec.want === '' ? actual !== undefined && actual !== null && a !== '' : a === spec.want;
      break;
    case '!=':
      ok = a !== spec.want;
      break;
    case '~=': {
      // `/re/` 当正则，否则当子串（大小写敏感，写源里够用）
      const m = /^\/(.*)\/([a-z]*)$/.exec(spec.want);
      if (m) {
        try {
          ok = new RegExp(m[1]!, m[2] || '').test(a);
        } catch {
          ok = a.includes(spec.want);
        }
      } else ok = a.includes(spec.want);
      break;
    }
    case '>=':
      ok = num(actual) >= num(spec.want) && !Number.isNaN(num(actual));
      break;
    case '<=':
      ok = num(actual) <= num(spec.want) && !Number.isNaN(num(actual));
      break;
  }
  return { spec, actual, ok };
}

/** 错误文本 → 失败归因（「站点封机房 IP」不能被算成「源写错」） */
export function classifyFail(text: string): FailReason {
  const t = String(text ?? '');
  if (/UNSUPPORTED|未实现|not implemented|未支持|能力不支持/i.test(t)) return 'engine';
  if (/https?:\/\/.*(4\d\d|5\d\d)|403|401|429|cloudflare|challenge|访问验证|人机|拦截|安全验证|Attention Required/i.test(t)) return 'anti-bot';
  if (/ENOTFOUND|ECONN|ETIMEDOUT|EAI_AGAIN|ENETUNREACH|fetch failed|getaddrinfo|timeout|timed out|socket|TLS|certificate|EPROTO|502|连接中断|连接失败|超时|DNS|解析失败/i.test(t)) return 'net';
  return 'rule';
}

/**
 * **失败归因（payload 级）** —— `#1030`（P1-2）。
 *
 * 为什么不能只看 `error`：引擎的很多失败是「成功返回但内容为空」（`{items: []}`、
 * `{html: ''}`），错误信息在 `errors[]` / `hint` 里，甚至只在 `html` 是挑战页这一事实上。
 * 只看 `error` 会把它们一律算成 `rule`（源写错）—— 用户就会去改一条本来就对的规则。
 *
 * 判据只用**明确是诊断信息**的字段，**不全文扫**：正文里出现 `timeout` / `403` 这种词
 * 是正常内容（章节标题、简介），扫全文会把合格结果误判成网络问题。
 */
export function classifyPayload(payload: unknown): FailReason {
  const p = payload as Record<string, unknown> | null | undefined;
  if (!p || typeof p !== 'object') return 'rule';
  if (p['error']) return classifyFail(String(p['error']));
  // 引擎的能力提示（`hint`）与逐条问题（`errors` / `problems`）才是诊断文本
  const diag = [p['hint'], ...(Array.isArray(p['errors']) ? p['errors'] : []), ...(Array.isArray(p['problems']) ? p['problems'] : [])]
    .filter((x) => x != null)
    .map((x) => String(x))
    .join('\n');
  if (diag.trim()) {
    const r = classifyFail(diag);
    if (r !== 'rule') return r;
  }
  // 挑战页判据与取页/探针同一份（只看内容特征，不看状态码）
  const html = typeof p['html'] === 'string' ? p['html'] : '';
  if (html && isChallengePage(html).challenge) return 'anti-bot';
  return 'rule';
}

/**
 * 判定一次运行结果。
 * `expects` 为空 ⇒ `UNKNOWN`（**零样本不算 PASS**）；payload 带 `error` ⇒ `FAIL`。
 */
export function judge(payload: unknown, expects: string[]): JudgeResult {
  const specs = expects.map(parseExpect).filter((x) => x.path);
  const err = (payload as { error?: unknown } | null)?.error;
  if (err) {
    const msg = String(err);
    return { state: 'FAIL', results: [], reason: classifyFail(msg), note: msg };
  }
  if (!specs.length) return { state: 'UNKNOWN', results: [], note: '没有写 --expect（零样本不算通过）' };
  const results = specs.map((s) => evalExpect(payload, s));
  const okN = results.filter((r) => r.ok).length;
  if (okN === results.length) return { state: 'PASS', results };
  /**
   * `#1030`（P1-2）**全败时按 payload 归因**，不再一律 `rule`。
   *
   * 为什么：`{items: []}` 与「挑战页 + 0 条」在断言层长得一样，但一个是源写错、
   * 一个是站点没让进门。把后者算进「规则失败率」，用户会去改一条本来就对的规则。
   */
  if (okN === 0) return { state: 'FAIL', results, reason: classifyPayload(payload) };
  return { state: 'PARTIAL', results };
}

/** 四态 → 退出码（与外部项目一致） */
export function exitCodeOf(state: TddState): number {
  return state === 'PASS' ? 0 : state === 'PARTIAL' ? 1 : state === 'UNKNOWN' ? 2 : 3;
}

/** 覆盖率提示：这些常用路径里有多少「有值」（帮人发现「断言写太浅」） */
export const COVERAGE_PATHS = [
  'items.length',
  'items[0].title',
  'items[0].url',
  'detail.name',
  'chapters.length',
  'html',
  'media.url',
  'media.headers.Referer',
] as const;

export function coverageOf(payload: unknown): Array<{ path: string; present: boolean }> {
  return COVERAGE_PATHS.map((path) => {
    const v = getByPath(payload, path);
    return { path, present: v !== undefined && v !== null && asText(v) !== '' && asText(v) !== '0' };
  });
}
