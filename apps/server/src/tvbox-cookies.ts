/**
 * `#893` TVBox 网盘 Cookie 配置 / `#896` 扫码登录后的按平台注入。
 *
 * ## 背景（来自参考项目的实证）
 * TVBox 的 Spider **只读自己的 `ext`**，没有「全局 cookie 存储」——
 * （`tvbox-source-aggregator` 的《网盘扫码登录与 Cookie 统一管理》把这条写得最清楚：
 *  「TVBox 没有全局 cookie 存储，每个 Spider 只读自己的 ext 参数，不同 Spider 的 ext
 *   格式不统一（字段名、结构各异）」）。
 * 所以 PC 端做扫码登录之后，cookie **必须按源写回 ext**，而且要写进**这个 spider 认识的字段名**。
 *
 * ## 字段名是因 spider 而异的（实测本仓 33 个源）
 * | 源 | api | ext 形态 | cookie 字段 |
 * |---|---|---|---|
 * | 玩偶 | `csp_WoggSite` | **base64(JSON)** | `quarkCookie` / `ucCookie` |
 * | 花卷 | `csp_HjZhenCai` | JSON | `cookie`（默认） |
 * | 木偶/多多/快映/虎斑 | `csp_PanCms` | JSON | `cookie`（默认） |
 * | 至臻 | `csp_PanCms` | JSON | `cookie`（默认） |
 *
 * ⇒ 注入不靠「猜站点属于哪个网盘」，而是**看 ext 里已经有哪些 cookie 键**：
 *   · `quarkCookie` 只吃夸克 cookie，`ucCookie` 只吃 UC，`baiduCookie`/`bdCookie` 只吃百度；
 *   · 键名里没有平台标识（就是 `cookie`）⇒ 写「该源适用的那一条」（站点覆盖 > 全局 > 任一平台）。
 * 这样同一个源既能装夸克又能装 UC，且不会把百度的 cookie 塞进夸克的字段。
 *
 * ## ext 的四种形态都支持
 * JSON 对象 / JSON 字符串 / **base64(JSON)**（玩偶就是这么写的，旧实现完全不认）/ 其它（URL、脚本）
 * —— 前三种就地改写并**按原形态还原**（base64 出来的还是 base64，否则 spider 解析失败）。
 */
import fs from 'node:fs';
import path from 'node:path';
import { openJsonFile, sealJsonFile } from '@yuedu/facade';

/**
 * `#1052` 网盘平台标识与 Cookie 形状的唯一声明在 `@yuedu/core/contract`（前端同一份）；
 * 这里 re-export，`tvbox-pan-login.ts` / `tvbox-pan-cleanup.ts` / 路由的 import 都不用改。
 */
import type { PanCookies, PanPlatform, TvboxCookies } from '@yuedu/core/contract';
export type { PanCookies, PanPlatform, TvboxCookies };

const FILE = 'tvbox-cookies.json';

/** 平台关键词 → 平台（用于匹配 ext 里的键名） */
const KEY_HINTS: Array<{ re: RegExp; pan: PanPlatform }> = [
  { re: /quark|夸克/i, pan: 'quark' },
  { re: /\buc\b|ucCookie|uc_cookie/i, pan: 'uc' },
  { re: /baidu|bd|pan\.baidu|百度/i, pan: 'baidu' },
  // `#955` 115 / 阿里云盘（键名形态各异：115Cookie / pan115 / aliyun / alipan / 阿里）
  { re: /115|cookie115|pan115/i, pan: '115' },
  { re: /ali(yun|pan)?|阿里/i, pan: 'aliyun' },
];

export function loadTvboxCookies(dataDir: string): TvboxCookies {
  const file = path.join(dataDir, FILE);
  try {
    // `#R35`：网盘 Cookie 等同登录态 ⇒ 落盘加密封套；旧明文就地迁移、解不开的改名留档
    const opened = openJsonFile<Partial<TvboxCookies>>(fs.readFileSync(file, 'utf8'));
    if (opened.failed || (!opened.sealed && opened.data === null)) {
      const bad = `${file}.corrupt-${new Date().toISOString().replace(/[:.]/g, '-').replace('T', '_').slice(0, 19)}`;
      try {
        fs.renameSync(file, bad);
      } catch {
        /* 留档失败也不阻断读取 */
      }
      console.warn(`[tvbox-cookies] ${file} 解不开（密钥不匹配/内容损坏）⇒ 已留档 ${bad}，按空配置继续`);
      return { global: '', bySite: {}, byPan: {} };
    }
    if (!opened.sealed) fs.writeFileSync(file, sealJsonFile(opened.data));
    const raw = opened.data ?? {};
    const bySite: Record<string, string> = {};
    if (raw.bySite && typeof raw.bySite === 'object') {
      for (const [k, v] of Object.entries(raw.bySite)) {
        if (typeof v === 'string' && v.trim()) bySite[k] = v.trim();
      }
    }
    const byPan: PanCookies = {};
    if (raw.byPan && typeof raw.byPan === 'object') {
      for (const [k, v] of Object.entries(raw.byPan)) {
        if (k === 'quark' || k === 'uc' || k === 'baidu') {
          if (typeof v === 'string' && v.trim()) byPan[k] = v.trim();
        }
      }
    }
    return { global: String(raw.global ?? '').trim(), bySite, byPan };
  } catch {
    return { global: '', bySite: {}, byPan: {} };
  }
}

export function saveTvboxCookies(dataDir: string, data: TvboxCookies): void {
  fs.mkdirSync(dataDir, { recursive: true });
  fs.writeFileSync(path.join(dataDir, FILE), sealJsonFile(data), 'utf8');
}

/**
 * 取该站点适用的 cookie：站点专属优先，其次全局。
 *
 * `key` 用站点的 `key` + `name` 双查——用户看到的通常是**名称**（「花卷┃4K」），
 * 而配置里的 key 是内部标识，两者都要能匹配上。
 */
export function cookieForSite(cfg: TvboxCookies, site: { key?: string; name?: string }): string {
  const k = String(site.key ?? '').trim();
  const n = String(site.name ?? '').trim();
  if (k && cfg.bySite[k]) return cfg.bySite[k]!;
  if (n && cfg.bySite[n]) return cfg.bySite[n]!;
  return cfg.global;
}

/** 平台 cookike 里第一个非空的（用于「键名没有平台标识」的兜底） */
function anyPanCookie(pan: PanCookies): { cookie: string; pan?: PanPlatform } {
  for (const p of ['quark', 'uc', 'baidu'] as PanPlatform[]) {
    const v = String(pan[p] ?? '').trim();
    if (v) return { cookie: v, pan: p };
  }
  return { cookie: '' };
}

/** ext 解码后的中间态：对象 + 原形态（决定还原方式） */
type DecodedExt =
  | { ok: true; obj: Record<string, unknown>; form: 'object' | 'json' | 'base64' }
  | { ok: false };

function tryJson(s: string): Record<string, unknown> | undefined {
  try {
    const o = JSON.parse(s) as unknown;
    if (!o || typeof o !== 'object' || Array.isArray(o)) return undefined;
    return o as Record<string, unknown>;
  } catch {
    return undefined;
  }
}

/** 把 ext 解成对象（支持 JSON 对象 / JSON 字符串 / base64(JSON)） */
export function decodeExt(ext: unknown): DecodedExt {
  if (ext && typeof ext === 'object' && !Array.isArray(ext)) {
    return { ok: true, obj: { ...(ext as Record<string, unknown>) }, form: 'object' };
  }
  const s = String(ext ?? '').trim();
  if (!s) return { ok: true, obj: {}, form: 'json' };
  if (s.startsWith('{')) {
    const o = tryJson(s);
    return o ? { ok: true, obj: o, form: 'json' } : { ok: false };
  }
  // base64(JSON)：玩偶（csp_WoggSite）的 ext 就是这个形态
  if (/^[A-Za-z0-9+/=\r\n]+$/.test(s) && s.length > 16) {
    try {
      const text = Buffer.from(s, 'base64').toString('utf8').trim();
      if (text.startsWith('{')) {
        const o = tryJson(text);
        if (o) return { ok: true, obj: o, form: 'base64' };
      }
    } catch {
      /* 不是 base64 就按「不认识的形态」处理 */
    }
  }
  return { ok: false };
}

/** 按原形态还原 */
function encodeExt(obj: Record<string, unknown>, form: 'object' | 'json' | 'base64'): unknown {
  const text = JSON.stringify(obj);
  if (form === 'object') return obj;
  if (form === 'base64') return Buffer.from(text, 'utf8').toString('base64');
  return text;
}

export interface InjectResult {
  ext: unknown;
  injected: boolean;
  /** 实际写进去的字段名（诊断/日志用） */
  fields: string[];
  /** 跳过的原因（给人话，不是错误） */
  note?: string;
}

/**
 * 把 cookie 合进 ext（`#896` 支持按平台字段名 + base64 形态）。
 *
 * @param ext 源配置里的 ext
 * @param cookie 站点专属/全局的那一条（写进「无平台标识」的 cookie 键）
 * @param pan 扫码登录得到的按平台 cookie（写进 `quarkCookie`/`ucCookie`/`baiduCookie` 这类键）
 */
export function injectCookieIntoExt(ext: unknown, cookie: string, pan: PanCookies = {}): InjectResult {
  // `#891` 平台 cookie **只**属于网盘源：不能再拿来当通用 `cookie` 的兜底。
  // 曾经的写法（`cookie || anyPanCookie(pan)`）会把夸克 cookie 塞进每个 ext 为空的
  // jar 站点（如音乐源「库库」），spider 可能把它当自己的配置/登录态用，行为被污染。
  const primary = cookie.trim();
  const panFilled = (['quark', 'uc', 'baidu'] as PanPlatform[]).filter((p) => String(pan[p] ?? '').trim());
  if (!primary && !panFilled.length) return { ext, injected: false, fields: [] };

  const dec = decodeExt(ext);
  if (!dec.ok) {
    return {
      ext,
      injected: false,
      fields: [],
      note: 'ext 不是 JSON/JSON 字符串/base64(JSON)，塞 cookie 会让 spider 解析失败，已保持原样',
    };
  }
  const obj = dec.obj;
  // ext 为空/缺省、又没有站点/全局 cookie ⇒ 平台 cookie 无处安放，静默跳过
  // （这正是「站点「」已注入字段：cookie」+ 音乐源被污染的来源）。
  if (!primary && !Object.keys(obj).length) return { ext, injected: false, fields: [] };
  const fields: string[] = [];

  /** 该键该写哪条 cookie：键名带平台标识就只写那一条，否则写 primary */
  const valueFor = (key: string): string | undefined => {
    const hit = KEY_HINTS.find((h) => h.re.test(key));
    if (hit) {
      const v = String(pan[hit.pan] ?? '').trim();
      return v || undefined;
    }
    return primary || undefined;
  };

  let touched = false;
  for (const key of Object.keys(obj)) {
    if (!/cookie/i.test(key)) continue;
    const v = valueFor(key);
    if (!v) continue;
    if (obj[key] !== v) {
      obj[key] = v;
      touched = true;
    }
    fields.push(key);
  }
  if (!fields.length) {
    // ext 里压根没有 cookie 键 ⇒ 加一个通用的。
    // 对象本身带配置（如 PanCms 的 `{"site":[…]}`）时仍允许用平台 cookie 兜底（网盘源靠它起播）；
    // ext 为空的情况已在上面拦掉，避免把网盘 cookie 注入无关站点。
    const v = primary || anyPanCookie(pan).cookie;
    if (v) {
      obj['cookie'] = v;
      fields.push('cookie');
      touched = true;
    }
  }
  if (!touched) return { ext, injected: false, fields, note: 'ext 里没有与当前 cookie 匹配的字段（可能该源不用 cookie）' };
  return { ext: encodeExt(obj, dec.form), injected: true, fields };
}
