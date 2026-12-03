/**
 * `#931` 直播清单响应字节 → 文本。
 *
 * 两个真实缺陷都出在「字节 → 字符串」这一步：
 *  · **gzip 没解**：`.m3u.gz` 常以 `Content-Type: application/gzip` 返回、
 *    且**不带** `Content-Encoding`，fetch 不会自动解压 ⇒ 二进制被当 UTF-8 解码，
 *    清单自然一个频道都认不出来；
 *  · **GBK 没识别**：中文老清单（尤其地方台 txt）没有 charset 头、也没有 `<meta>`，
 *    既有口径一律 UTF-8 ⇒ 整份清单 `����`，频道名全乱。
 *
 * 这里只做「解压 + 解码」两件事，不做内容类型判断（那个在 `live-playlist.ts`）。
 */
import { gunzipSync } from 'node:zlib';

import { decodeBytes, decodeText } from '@yuedu/core';

/** 解压后上限：与 EPG 的 64MB 口径不同，直播清单通常几十 KB，给 32MB 足够且不会拖死内存 */
export const LIVE_PLAYLIST_MAX_DECOMPRESSED_BYTES = 32 * 1024 * 1024;

/** gzip 魔数 `1f 8b`（`.gz` 文件即使响应头没写 Content-Encoding 也能认出来） */
export function hasGzipMagic(buf: Uint8Array): boolean {
  return buf.byteLength > 1 && buf[0] === 0x1f && buf[1] === 0x8b;
}

/** gzip 就解压，否则原样返回；解压失败抛出可读原因（路由层统一转 502） */
export function gunzipIfNeeded(
  buf: Uint8Array,
  maxOutputLength = LIVE_PLAYLIST_MAX_DECOMPRESSED_BYTES,
): Uint8Array {
  if (!hasGzipMagic(buf)) return buf;
  try {
    const out = gunzipSync(buf, { maxOutputLength });
    return out instanceof Uint8Array ? out : new Uint8Array(out);
  } catch (e) {
    throw new Error(`内容像 gzip 压缩文件，但解压失败：${e instanceof Error ? e.message : String(e)}`);
  }
}

/**
 * 解码清单文本：
 *  ① 响应头显式 charset ⇒ 按它解（作者声明最可信）；
 *  ② 否则先按**严格 UTF-8** 解（合法就一定是 UTF-8，避免 GBK 误判）；
 *  ③ 严格 UTF-8 失败 ⇒ 按 GBK 兜底（兼容 GB2312/GBK 语料；Node 的 gbk 解码器是超集）。
 */
export function decodeLiveText(buf: Uint8Array, contentType = ''): string {
  if (/charset=["']?[\w-]+/i.test(contentType)) return decodeText(buf, contentType);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buf);
  } catch {
    // 不是合法 UTF-8：按中文清单最常见的 GBK 兜底（decodeBytes 内部对未知标签会退回 UTF-8）
    return decodeBytes(buf, 'gbk');
  }
}

/** 解压 + 解码（导入与刷新清单共用同一口径） */
export function decodeLivePayload(
  buf: Uint8Array,
  contentType = '',
  maxOutputLength = LIVE_PLAYLIST_MAX_DECOMPRESSED_BYTES,
): string {
  return decodeLiveText(gunzipIfNeeded(buf, maxOutputLength), contentType);
}

/**
 * `#935` 本地文件（前端用 `FileReader` / `arrayBuffer` 读成 base64）→ 文本。
 *
 * 浏览器 `File.text()` 一律按 UTF-8 解：GBK 清单会变成 `�`、`.gz` 会变成二进制乱码。
 * 本地导入改传原始字节，服务端复用与在线清单完全相同的「gzip + GBK」口径。
 */
export function decodeLivePayloadBase64(b64: string, contentType = ''): string {
  const raw = String(b64 ?? '').replace(/^data:[^,]*,/, '').replace(/\s+/g, '');
  if (!raw) return '';
  return decodeLivePayload(new Uint8Array(Buffer.from(raw, 'base64')), contentType);
}
