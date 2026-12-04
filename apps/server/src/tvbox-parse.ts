/**
 * TVBox 外部解析接口设置（`#891`）
 *
 * ## 背景
 * 部分 jar/catvod 源的 `playerContent` 会返回 `parse > 0`，意思是「这条地址要经过一个外部
 * **解析接口**换成真实播放地址」。本仓**不内置、不预置**任何解析服务（见 NOTICE），
 * 但让用户填自己的地址是合理的 —— 否则这类源在我们这里永远是死路。
 *
 * ## 形态
 * ```
 * https://my-parse.example.com/jx/?url={url}     ← 推荐：显式占位符
 * https://my-parse.example.com/jx/               ← 无占位符：自动拼 ?url=<encoded>
 * ```
 * 占位符用 `{url}`（也接受 `${url}` 与 `%s`，来自不同脚本习惯）。
 *
 * ## 安全边界（重要）
 * - **只接受 http(s)**，且拒绝指向本机/内网地址（避免把用户机器当跳板）；
 * - 只存字符串，不主动请求、不校验可用性 —— 那是用户自己的服务。
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

export interface TvboxParseConfig {
  /** 解析接口模板；空串 = 关闭（遇到 parse>0 的源如实报错） */
  parseUrl: string;
}

const FILE_NAME = 'tvbox-parse.json';

export function tvboxParseFile(dataDir: string): string {
  return join(dataDir, FILE_NAME);
}

export function loadTvboxParse(dataDir: string): TvboxParseConfig {
  const file = tvboxParseFile(dataDir);
  try {
    const j = JSON.parse(readFileSync(file, 'utf-8')) as { parseUrl?: unknown };
    const url = typeof j.parseUrl === 'string' ? j.parseUrl.trim() : '';
    return { parseUrl: url };
  } catch {
    return { parseUrl: '' };
  }
}

export function saveTvboxParse(dataDir: string, cfg: TvboxParseConfig): void {
  const file = tvboxParseFile(dataDir);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify({ parseUrl: cfg.parseUrl }, null, 2), 'utf-8');
}

/** 本机/内网地址判定（拒绝作为解析接口，避免 SSRF 式的意外用途） */
export function isPrivateHost(hostname: string): boolean {
  const h = hostname.toLowerCase();
  if (h === 'localhost' || h.endsWith('.localhost')) return true;
  if (h === '0.0.0.0' || h === '::1' || h === '[::1]') return true;
  const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(h);
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])];
    if (a === 10) return true;
    if (a === 127) return true;
    if (a === 192 && b === 168) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 169 && b === 254) return true;
  }
  if (h.startsWith('fc') || h.startsWith('fd') || h.startsWith('fe80')) return true; // IPv6 ULA/link-local
  return false;
}

export interface ParseUrlCheck {
  ok: boolean;
  /** 规范化后的模板（去空白；无占位符时补默认形态） */
  value: string;
  error?: string;
}

/** 校验并规范化用户填的解析接口 */
export function normalizeParseUrl(raw: string): ParseUrlCheck {
  const s = String(raw ?? '').trim();
  if (!s) return { ok: true, value: '' }; // 空 = 关闭，合法
  let u: URL;
  try {
    u = new URL(s.replace(/\{url\}|\$\{url\}|%s/g, 'X'));
  } catch {
    return { ok: false, value: s, error: '地址格式不对（需要 http(s):// 开头）' };
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') {
    return { ok: false, value: s, error: '只支持 http(s) 地址' };
  }
  if (isPrivateHost(u.hostname)) {
    return { ok: false, value: s, error: '不能指向本机或内网地址' };
  }
  return { ok: true, value: s };
}

/**
 * 把原始播放地址套进解析模板。
 *
 * 有占位符 → 直接替换；没有 → 按常见约定拼 `?url=`（已有 query 时用 `&`）。
 */
export function buildParseUrl(template: string, target: string): string | undefined {
  const t = String(template ?? '').trim();
  const raw = String(target ?? '').trim();
  if (!t || !raw) return undefined;

  if (/\{url\}|\$\{url\}|%s/.test(t)) {
    return t.replace(/\{url\}|\$\{url\}|%s/g, encodeURIComponent(raw));
  }
  const sep = t.includes('?') ? '&' : '?';
  return `${t}${sep}url=${encodeURIComponent(raw)}`;
}

/** 确保目录存在（写之前调用；独立出来便于测试） */
export function ensureDirFor(file: string): void {
  if (!existsSync(dirname(file))) mkdirSync(dirname(file), { recursive: true });
}
