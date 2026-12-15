/**
 * TVBox 配置外壳解开（`config/壳`）
 *
 * 一份「配置地址」经常不是明文 JSON，而是下面五种之一（顺序即判定优先级）：
 *   ① `plain`        —— 直接是 JSON（**允许注释/尾逗号**，见下方 JSONC 说明）
 *   ② `hex-dollar`   —— `2423…2324…` 包裹的十六进制，AES-128-CBC（上游 `ApiConfig.FindResult`）
 *   ③ `base64-star`  —— `xxxxxxxx**`（8 个字母/数字 + `**`）标记后接 base64
 *   ④ `hex`          —— 纯十六进制，解出来就是 JSON 文本
 *   ⑤ `pk`           —— `<url>;pk;<key>`：抓 URL 拿 hex，AES-128-ECB 解（**需要网络，单独函数**）
 *
 * 三个必须守住的细节（都是上游实测结论，别自作聪明）：
 *
 * 1. **key/IV 用 ASCII `'0'` 右补齐到 16 字节**（`AES.rightPadding`）。Java 侧 `getBytes()` 取的是
 *    平台默认字符集，这些 key 全是 ASCII，所以 Node 用 `latin1` 等价。
 * 2. **`hex-dollar` 的 IV 不写在 JSON 里**：它藏在「解出来的明文字符串」的最后 13 个字符里，
 *    再右补 3 个 `0` 成 16 字节；key 则在 `$#` 与 `#$` 之间，且整串先 `toLowerCase()`。
 * 3. **未知外壳要显式失败**，绝不依次试 MD5/SHA256/裸 key 去「碰」。把「协议不兼容」伪装成
 *    「随机失败」是排障噩梦（`free-new-desk` 的 `SRC_CONFIG_DECRYPT_FAIL` 就是这个立场）。
 *
 * JSONC：**本文件不自己实现宽松解析**。`@yuedu/core` 的 `parseJsonLoose` 已经覆盖
 * 「`//` 与 `/* *\/` 注释、尾逗号、无引号键、单引号、BOM」，并用真实语料验证过：
 * `data/TVBox` 里 1046 个含 `{` 的文件中，strict `JSON.parse` 只过 618 个，
 * `parseJsonLoose` 过 1034 个（**救回 416 个**，剩下 10 个是 README/说明/直播 txt）。
 */

import { createDecipheriv } from 'node:crypto';
import { parseJsonLoose } from '@yuedu/core';

export type ShellKind = 'plain' | 'base64-star' | 'hex' | 'hex-dollar' | 'pk';

export interface ShellUnwrap {
  ok: boolean;
  kind: ShellKind;
  /** 解开后的文本（`ok=false` 时为空串） */
  text: string;
  /** 文本若是 JSON 则给出解析结果（宽松解析；不是 JSON 时 undefined） */
  json?: unknown;
  /** 失败原因（给人看的短句，别放堆栈） */
  reason?: string;
}

/** `random**` 的标记：8 个字母/数字 + `**`。
 * 上游正则写的是 `[A-Za-z0]{8}\*\*`（只认字母与字符 `0`），这里**放宽到 `[A-Za-z0-9]`**：
 * 标记是「解密的锚点」不是密文的一部分，放宽只会多认出几种别人造的外壳，
 * 不会把明文误判成外壳（明文永远先被 ① 判掉）。 */
const BASE64_STAR = /[A-Za-z0-9]{8}\*\*/;

function stripBom(s: string): string {
  return s.charCodeAt(0) === 0xfeff ? s.slice(1) : s;
}

function isPureHex(s: string): boolean {
  return s.length >= 4 && s.length % 2 === 0 && /^[0-9a-fA-F]+$/.test(s);
}

/** 对齐上游 `AES.rightPadding(str, "0", 16)`：超长截断、不足右补 */
function rightPad(input: string, ch: string, len: number): string {
  const t = input.trim();
  if (t.length >= len) return t.slice(0, len);
  return t + ch.repeat(len - t.length);
}

/**
 * AES 解密（PKCS7）。key/iv 都是「已按 16 字节组装好的 ASCII 串」，这里按字节原样取，
 * 不要用 utf8 —— 上游是 `String.getBytes()`，对 ASCII 而言等价于 latin1。
 */
function aesDecrypt(opts: {
  mode: 'cbc' | 'ecb';
  data: Buffer;
  key: string;
  iv?: string;
}): string | null {
  try {
    const key = Buffer.from(opts.key, 'latin1');
    if (opts.mode === 'cbc') {
      const iv = Buffer.from(opts.iv ?? '', 'latin1');
      if (iv.length !== 16) return null;
      const d = createDecipheriv('aes-128-cbc', key, iv);
      return Buffer.concat([d.update(opts.data), d.final()]).toString('utf8');
    }
    const d = createDecipheriv('aes-128-ecb', key, null);
    return Buffer.concat([d.update(opts.data), d.final()]).toString('utf8');
  } catch {
    // 填充错误 / key 长度不对——都算「这份外壳不是这种形态」，返回 null 让上层换判据
    return null;
  }
}

/**
 * `hex-dollar` 形态（上游 `ApiConfig.FindResult:106-120` 的逐字移植）：
 *
 *   raw = "2423" + hex("$#<key>#$<iv13>") + "2324" + hex(<密文>) + hex("<iv13>")
 *
 * 解出来的明文字符串里：key 在 `$#` 与 `#$` 之间（**整串已 toLowerCase**），
 * IV 取「整串最后 13 个字符」再右补 `0` 到 16 字节。
 *
 * ⚠️ 语料实测：`data/TVBox` 里 **没有一份**这种配置（`$#` 的 3 处命中全是 JS 库代码），
 * 所以这里只保证「按上游算法往返自洽」（见 `shell.test.ts` 的自造密文用例），
 * 不宣称在真实样本上验证过。
 */
function tryHexDollar(raw: string): { text: string } | { reason: string } {
  if (!raw.startsWith('2423')) return { reason: 'not-dollar' };
  const marker = raw.indexOf('2324');
  if (marker < 0) return { reason: '缺少 2324 分隔标记' };
  const end = raw.length - 26;
  if (end <= marker + 4) return { reason: '长度不足以切出密文' };

  const dataHex = raw.substring(marker + 4, end);
  if (!isPureHex(dataHex)) return { reason: '密文段不是十六进制' };

  let decoded: string;
  try {
    decoded = Buffer.from(raw, 'hex').toString('utf8').toLowerCase();
  } catch {
    return { reason: '外壳不是合法十六进制' };
  }

  const kStart = decoded.indexOf('$#');
  const kEnd = decoded.indexOf('#$');
  if (kStart < 0 || kEnd < 0 || kEnd <= kStart + 2) return { reason: '找不到 $#key#$ 段' };

  const key = rightPad(decoded.substring(kStart + 2, kEnd), '0', 16);
  const iv = rightPad(decoded.substring(Math.max(0, decoded.length - 13)), '0', 16);

  const plain = aesDecrypt({ mode: 'cbc', data: Buffer.from(dataHex, 'hex'), key, iv });
  if (plain === null) return { reason: 'AES-CBC 解密失败（key/iv 或密文不匹配）' };
  return { text: plain };
}

/** 解开一份「非 `;pk;`」的配置文本。纯函数、不碰网络。 */
export function unwrapConfigShell(input: string): ShellUnwrap {
  const raw = stripBom(input ?? '').trim();
  if (!raw) return { ok: false, kind: 'plain', text: '', reason: '内容为空' };

  // ① 明文（含 JSONC）：**先宽松解析，不要只看首字符** ——
  //    真实语料里最常见的形态是「几行 `//` 公众号说明 + JSON」，首字符是 `/` 而不是 `{`，
  //    按首字符判会把这些全判成「不认识的外壳」（实测 `TVBox/本地仓库.json` 就是这样）。
  const asJson = parseJsonLoose(raw);
  if (asJson !== undefined && asJson !== null && typeof asJson === 'object') {
    return { ok: true, kind: 'plain', text: raw, json: asJson };
  }

  // ② hex-dollar（必须先于 ③④：它的整体也是一串十六进制，顺序反了会被当成裸 hex）
  if (raw.startsWith('2423')) {
    const r = tryHexDollar(raw);
    if ('text' in r) {
      return { ok: true, kind: 'hex-dollar', text: r.text, json: parseJsonLoose(r.text) };
    }
    return { ok: false, kind: 'hex-dollar', text: '', reason: r.reason };
  }

  // ③ base64-star：标记后面的整体是 base64
  const star = BASE64_STAR.exec(raw);
  if (star) {
    const body = raw.slice(star.index + star[0].length).trim();
    try {
      const text = Buffer.from(body, 'base64').toString('utf8');
      const json = parseJsonLoose(text);
      if (json === undefined) {
        return { ok: false, kind: 'base64-star', text, reason: 'base64 解出来的不是 JSON' };
      }
      return { ok: true, kind: 'base64-star', text, json };
    } catch {
      return { ok: false, kind: 'base64-star', text: '', reason: 'base64 解码失败' };
    }
  }

  // ④ 裸 hex：解出来必须是 JSON 文本，否则视为「不认识的外壳」（典型是截断/换行贴坏）
  if (isPureHex(raw)) {
    const text = Buffer.from(raw, 'hex').toString('utf8');
    const json = parseJsonLoose(text);
    if (json !== undefined) return { ok: true, kind: 'hex', text, json };
    return { ok: false, kind: 'hex', text, reason: 'hex 解出来的不是 JSON' };
  }

  return {
    ok: false,
    kind: 'plain',
    text: raw,
    reason: '无法识别配置外壳（明文/hex/base64**/hex-dollar 都不是）',
  };
}

export interface PkUnwrap extends ShellUnwrap {
  /** `;pk;` 前半段的真实地址（抓取用） */
  targetUrl?: string;
}

/**
 * `;pk;<key>` 形态：`<url>;pk;<key>` ⇒ 抓 `<url>` 得到 hex 文本 ⇒ AES-128-ECB 解（key 右补 `0`）。
 * 与其它四种不同，这一步**必须联网**，所以单独一个 async 函数，由调用方注入取文本能力。
 */
export async function unwrapPkShell(
  input: string,
  fetchText: (url: string) => Promise<string>,
): Promise<PkUnwrap> {
  const raw = stripBom(input ?? '').trim();
  const at = raw.indexOf(';pk;');
  if (at < 0) return { ok: false, kind: 'pk', text: '', reason: '不是 ;pk; 形态' };

  const targetUrl = raw.slice(0, at).trim();
  const keyRaw = raw.slice(at + 4).trim();
  if (!targetUrl || !keyRaw) return { ok: false, kind: 'pk', text: '', reason: ';pk; 两侧有空值', targetUrl };

  let body: string;
  try {
    body = (await fetchText(targetUrl)).trim();
  } catch (e) {
    return {
      ok: false, kind: 'pk', text: '', targetUrl,
      reason: `抓取配置失败：${(e as Error).message}`,
    };
  }

  if (!isPureHex(body)) {
    // 有的站点不回 404 而回一个 HTML 错误页，这里要点名，否则上层只会说「解密失败」
    return { ok: false, kind: 'pk', text: '', targetUrl, reason: '返回内容不是十六进制（可能是错误页）' };
  }

  const key = rightPad(keyRaw, '0', 16);
  const text = aesDecrypt({ mode: 'ecb', data: Buffer.from(body, 'hex'), key });
  if (text === null) return { ok: false, kind: 'pk', text: '', targetUrl, reason: 'AES-ECB 解密失败' };

  const json = parseJsonLoose(text);
  if (json === undefined) return { ok: false, kind: 'pk', text, targetUrl, reason: '解出来的不是 JSON' };
  return { ok: true, kind: 'pk', text, json, targetUrl };
}
