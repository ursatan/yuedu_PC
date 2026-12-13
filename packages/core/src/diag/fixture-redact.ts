/**
 * `#1021` 回归夹具的**脱敏 + 期望推导**（唯一实现）。
 *
 * 为什么必须脱敏：夹具要进仓（否则 CI 用不了），而引擎输出里带站点标题/正文/封面地址；
 * 本仓守「社区规范 979」——文档与夹具里不能出现成人站站名与片名。
 *
 * 脱敏规则（**只保留结构，不保留内容**）：
 *  · URL → `origin + '/<path.<ext>>'`（保留域名与媒体扩展名；路径里的标题 slug 丢掉）
 *  · 其它字符串 → `<str:长度>`（长度保留，「非空断言」仍可跑）
 *  · 数组只留前 3 条（够证明「有多条」）；数字/布尔原样（`items.length>=20` 才有意义）
 *  · 深度上限 6（防异常对象把夹具撑爆）
 *
 * `deriveExpects` 从**脱敏后**的输出推导一份结构断言（列表条数 / 首条标题非空 / URL 域名 /
 * 媒体扩展名），落盘到夹具的 `expects` 里 —— 断言与夹具同源，不会「夹具变了断言没变」。
 */

import { createHash } from 'node:crypto';

export interface FixtureSnapshot {
  id: string;
  action: string;
  kind?: string;
  recordedAt: string;
  /** 结构断言（`items.length>=20` / `media.url~=.m3u8` …） */
  expects: string[];
  /** 脱敏后的引擎输出 */
  payload: unknown;
}

const MEDIA_EXT = /\.(m3u8|mp4|flv|mkv|mp3|m4a|aac|ts|webm|jpg|jpeg|png|webp|gif)(?=$|[?#>])/i;

export function redactUrl(u: string): string {
  try {
    const x = new URL(u);
    const last = x.pathname.split('/').filter(Boolean).pop() ?? '';
    const ext = MEDIA_EXT.exec(last)?.[1]?.toLowerCase();
    return `${x.origin}/<path${ext ? '.' + ext : ''}>`;
  } catch {
    return '<str>';
  }
}

export function redactValue(v: unknown, depth = 0): unknown {
  if (v === null || v === undefined) return v;
  if (typeof v === 'number' || typeof v === 'boolean') return v;
  if (typeof v === 'string') return /^https?:\/\//i.test(v) ? redactUrl(v) : `<str:${v.length}>`;
  if (Array.isArray(v)) return v.slice(0, 3).map((x) => redactValue(x, depth + 1));
  if (typeof v === 'object') {
    if (depth > 6) return '<obj>';
    const out: Record<string, unknown> = {};
    for (const [k, val] of Object.entries(v as Record<string, unknown>)) out[k] = redactValue(val, depth + 1);
    return out;
  }
  return `<${typeof v}>`;
}

function obj(v: unknown): Record<string, unknown> {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
}

function arrLen(v: unknown): number {
  return Array.isArray(v) ? v.length : -1;
}

function originOf(u: unknown): string {
  try {
    return new URL(String(u)).origin;
  } catch {
    return '';
  }
}

/**
 * 从脱敏后的输出推导结构断言。
 * 原则：**只断言「形状」**（条数下限、非空、域名、媒体扩展名），不断言任何文案。
 */
export function deriveExpects(payload: unknown, action: string): string[] {
  const p = obj(payload);
  const out: string[] = [];
  if (action === 'category' || action === 'search') {
    const n = arrLen(p['items']);
    if (n > 0) {
      out.push(`items.length>=${n}`, 'items[0].title');
      const origin = originOf(obj((p['items'] as unknown[])[0])['url']);
      if (origin) out.push(`items[0].url~=${origin}`);
    }
  } else if (action === 'detail') {
    const n = arrLen(p['chapters']);
    if (n > 0) {
      out.push(`chapters.length>=${n}`);
      // 标题断言分两种输出形状：RSS/影视把标题放顶层 `title`，书源放 `detail.name`。
      // 只在**真有值**时才断言 —— 夹具是「现状快照」，不断言它自己没有的东西。
      const name = obj(p['detail'])['name'];
      if (typeof name === 'string' && name) out.push('detail.name');
      else if (typeof p['title'] === 'string' && p['title']) out.push('title');
      const link = obj(obj((p['chapters'] as unknown[])[0])['payload'])['link'];
      if (typeof link === 'string' && /^https?:\/\//i.test(link)) out.push('chapters[0].payload.link~=http');
    }
  } else if (action === 'content') {
    const media = obj(p['media']);
    const url = typeof media['url'] === 'string' ? media['url'] : '';
    if (url) {
      out.push('media.url');
      const ext = MEDIA_EXT.exec(url)?.[1]?.toLowerCase();
      if (ext) out.push(`media.url~=.${ext}`);
    } else if (typeof p['html'] === 'string' && p['html']) {
      out.push('html');
    }
  }
  return out;
}

/** 源 id → 安全目录名（id 里可能有 `/`、`:`） */
export function fixtureDirName(id: string): string {
  return id.replace(/[^\w.-]+/g, '_').slice(0, 80);
}

/**
 * `#1039`（P1）**入库假名**：源 id → `src-<sha256 前 8 位>`。
 *
 * 为什么必须换 id：`source-regression/<目录名>` 的目录名本身就是源 id（`https___<域名>` 形态），
 * 只脱敏文件内容，目录名已经把站点泄露了。
 * 为什么用 hash 而不是序号：序号会随录制顺序漂移，改一次夹具就全改名；hash 稳定可复现，
 * 且 `tmp/fixture-id-map.json` 能反查回真实源（该文件不入库）。
 */
export function maskFixtureId(id: string): string {
  return `src-${createHash('sha256').update(id).digest('hex').slice(0, 8)}`;
}

/** `src-xxxxxxxx` 形态（`fixture-check` 用它提示「这份夹具还没脱敏」） */
export const MASKED_ID_RE = /^src-[0-9a-f]{8}$/;

/**
 * 把值里所有 URL 的 **host** 换成 `src-<hash>.test`，**保留** scheme / 端口 / 路径 / 查询串 / 扩展名。
 *
 * 为什么只换 host：夹具断言只认结构（`items[0].url~=https://…`、`media.url~=.m3u8`），
 * 换掉 host 后这些断言照样可判；把路径也抹掉反而会让「有没有带 token / 后缀对不对」看不出来。
 */
export function maskUrlsIn(value: unknown, maskId: string, depth = 0): unknown {
  if (typeof value === 'string') {
    // 用正则换 host 而不是 `new URL()` 再拼回去：后者会把 `<path.m3u8>` 这类占位符
    // 百分号编码成 `%3Cpath.m3u8%3E`，`media.url~=.m3u8` 就再也推不出来了。
    return value.replace(/^(https?:\/\/)([^/?#]+)/i, (_m, scheme: string, hostport: string) => {
      const port = /:(\d+)$/.exec(hostport)?.[1];
      return `${scheme}${maskId}.test${port ? ':' + port : ''}`;
    });
  }
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return depth > 6 ? value : value.map((v) => maskUrlsIn(v, maskId, depth + 1));
  if (depth > 6) return value;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) out[k] = maskUrlsIn(v, maskId, depth + 1);
  return out;
}

const TEXT_ORIGIN = /https?:\/\/[^\s/?#]+/gi;

/** 断言文案里手写的域名（`items[0].url~=https://<host>`）也要一起换掉，否则夹具照样泄露 */
export function maskExpects(expects: string[], maskId: string): string[] {
  return expects.map((s) => s.replace(TEXT_ORIGIN, (m) => `${m.slice(0, m.indexOf('://'))}://${maskId}.test`));
}
