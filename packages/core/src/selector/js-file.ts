/**
 * `#411`：`java.importScript / cacheFile / readTxtFile / deleteFile` 的**共享判据**。
 *
 * ## 上游语义（`JsExtensions.kt:455-493` / `:826-851`）
 * ```kotlin
 * fun importScript(path) = when { path.startsWith("http") -> cacheFile(path); else -> readTxtFile(path) }
 *     .also { if (it.isBlank()) throw NoStackTraceException("$path 内容获取失败或者为空") }
 * fun cacheFile(urlStr, saveTime) = 命中 CacheManager(路径) 且文件在 → readTxtFile；否则 downloadFile → 缓存 → readTxtFile
 * fun readTxtFile(path) = 文件不存在 → ""      fun deleteFile(path) = FileUtils.delete(file, true)
 * ```
 *
 * ★ **为什么必须实现**：18AV 的 `loginUi`（`@js:` 模板串）**第一个字段名**就是
 * `"ArtPlayer V${java.importScript('https://unpkg.com/artplayer/dist/artplayer.js').match(/artplayer.js.*v(.+)/i)[1]}"`
 * —— 本仓 java 桩此前没有这四个 key，落到 `Proxy` 的「未实现 → 返回空串」兜底：
 * `importScript(...)` 返回的是那个兜底**函数**而不是文本 ⇒ `.match` 不存在 ⇒ TypeError
 * ⇒ **整个 loginUi 求值失败、字段数组为空** ⇒ 对话框静默退化成「打开登录窗口」（违反铁律 4）。
 *
 * ★ **空内容必须抛**（不是返回空串）：上游就是抛；源作者的写法依赖它（`.match(...)[1]` 直接下标）。
 * 静默返回空串只会把「脚本没取到」伪装成「后续规则拿到空值」，排查成本极高。
 *
 * ## 本仓的落点（有意偏离，已在注释里写清）
 * Legado 是「CacheManager 记**磁盘路径** + 磁盘存内容」；本仓没有「阅读私有数据目录」，
 * 文件层落点 = `CacheOps` 的**文件层**（`cache.getFile/putFile`，键带 `file:` 前缀、**按源持久**）：
 * 一层文本存储等价于「路径 + 内容」，且天然跨请求可见（下载过的脚本不会每次重下）。
 * 键算法与上游一致 = `md5Encode16(url)`（32 位 hex 的第 8~23 位）。
 *
 * ⚠️ **拉取文本的传输由调用方注入**（L1 = 同步 `syncHttp`；worker 宿主 = 异步 fetch），
 * 因为两边的传输本就不同（与 `java.ajax` 同一分工）。真正共享的是**四条判据**：
 * 键算法 / 「命中即不下载」/「内容空则不写缓存」/「空则抛」——它们只在本文件里写一次。
 */

import { createHash } from 'node:crypto';

/** 文件层的最小面（= `CacheOps` 的 getFile/putFile/remove，L1 与 worker 共用同一份存储） */
export interface ScriptFileLayer {
  getFile: (k: string) => string | null;
  putFile: (k: string, v: string, saveTime?: number) => void;
  /** `cache.delete(k)`：内存 + 持久 + 文件三层全删（`java.deleteFile` 用它清文件层） */
  remove: (k: string) => void;
}

/** `MD5Utils.md5Encode16(url)` —— 上游 `cacheFile` 的缓存键（32 位 hex 的第 8~23 位） */
export function fileCacheKey(url: string): string {
  return createHash('md5').update(String(url), 'utf-8').digest('hex').slice(8, 24);
}

/**
 * `deleteFile(path)` 的键：URL 用 `md5Encode16`（与 `cacheFile` 对称），否则当字面键
 * （上游这里是**相对路径**；本仓的文件层没有目录概念，故非 URL 一律按字面键处理）。
 */
export function fileKeyOf(path: string): string {
  return /^https?:\/\//i.test(String(path)) ? fileCacheKey(String(path)) : String(path);
}

/** 读文件层（未命中 → null，与 `CacheOps.getFile` 同语义） */
export function readScriptFile(cache: ScriptFileLayer | undefined, key: string): string | null {
  return cache?.getFile(key) ?? null;
}

/**
 * 写文件层并返回文本。
 * ⚠️ **空内容不写**：上游 `downloadFile` 失败时也会 `CacheManager.put`（记了个不存在的路径），
 * 于是「首次下载失败」会被缓存成「永久空」——源作者改了网络环境也不会恢复。
 * 这里改成「只有拿到非空内容才缓存」，失败下次仍会重试（有意偏离，对用户更有利）。
 */
export function writeScriptFile(
  cache: ScriptFileLayer | undefined,
  key: string,
  text: string,
  saveTime: number,
): string {
  if (text) cache?.putFile(key, text, saveTime);
  return text;
}

/** `deleteFile(path)`：命中才删（对齐上游 `FileUtils.delete` 的布尔返回） */
export function deleteScriptFile(cache: ScriptFileLayer | undefined, path: string): boolean {
  if (!cache) return false;
  const key = fileKeyOf(path);
  const existed = cache.getFile(key) != null;
  cache.remove(key);
  return existed;
}

/**
 * `importScript` 的收尾判据：**内容为空即抛**（上游 `NoStackTraceException`）。
 * 返回原文，方便调用方 `return importScriptEnsure(text, path)` 一行收口。
 */
export function importScriptEnsure(text: string, path: string): string {
  if (!String(text ?? '').trim()) throw new Error(`${path} 内容获取失败或者为空`);
  return text;
}

/**
 * `downloadFile` 的文件后缀（上游 `AnalyzeUrl.type ?: UrlUtil.getSuffix(url)`）。
 *
 * 三处来源，按优先级：
 *  ① url 尾部选项 `,{"type":"html"}` 的 `type`（千白羽/番茄短剧都靠它，**不是**靠后缀）；
 *  ② `data:` URI 的 mime 子类型（`data:text/html;base64,…` ⇒ `html`）；
 *  ③ 路径后缀（去掉 query/fragment 后最后一个 `.xxx`）。
 * 都没有 ⇒ `bin`（上游此时给空串，会让文件名变成 `md5.` —— 反而不如 `bin` 可用）。
 */
export function downloadFileType(url: string): string {
  const u = String(url ?? '');
  const opt = /,\s*(\{[\s\S]*\})\s*$/.exec(u);
  if (opt) {
    try {
      const o = JSON.parse(opt[1] as string) as { type?: unknown };
      const t = String(o.type ?? '').trim().replace(/^\./, '');
      if (t) return t;
    } catch {
      /* 选项不是合法 JSON（源里手写常见）→ 退回后缀 */
    }
  }
  if (/^data:/i.test(u)) {
    const meta = u.slice(5, Math.max(5, u.indexOf(',')));
    const sub = /^[a-z]+\/([A-Za-z0-9.+-]+)/i.exec(meta)?.[1];
    if (sub) return sub.toLowerCase().replace(/^x-/, '');
  }
  const base = u.replace(/,\s*\{[\s\S]*$/, '').split('?')[0]!.split('#')[0]!;
  const dot = /\.([A-Za-z0-9]{1,8})$/.exec(base);
  return dot ? (dot[1] as string).toLowerCase() : 'bin';
}

/** 后缀 → mime（只覆盖语料出现的；其余 octet-stream，与上游 FileUtils 的粗粒度一致） */
const MIME_BY_TYPE: Record<string, string> = {
  html: 'text/html',
  htm: 'text/html',
  txt: 'text/plain',
  json: 'application/json',
  js: 'application/javascript',
  css: 'text/css',
  mp4: 'video/mp4',
  m4a: 'audio/mp4',
  mp3: 'audio/mpeg',
  m3u8: 'application/vnd.apple.mpegurl',
  ts: 'video/mp2t',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  gif: 'image/gif',
  webp: 'image/webp',
  bmp: 'image/bmp',
};

export function mimeOfType(type: string): string {
  return MIME_BY_TYPE[String(type ?? '').toLowerCase()] ?? 'application/octet-stream';
}

/**
 * `downloadFile` 的**内容载荷**解码 —— 上游第一个参数既可以是十六进制字符串，
 * 也可以是 `data:` URI（千白羽论坛的兜底分支就写 `downloadFile('data:text/html;base64,'+b64+',{...}')`）。
 *
 * · `data:` ⇒ 按 `;base64` 与否分别 base64 / URL 解码；
 * · 纯十六进制（含空白）⇒ hex 解码（奇数长度截掉末位，与源作者「精确 hex」的预期一致）；
 * · 其余 ⇒ 当 UTF-8 文本（源偶尔直接传文本；上游 `HexUtil.decodeHex` 会抛，这里更宽松，
 *   因为本仓的失败面已经够大，不值得为这种形态再打挂整段规则）。
 */
export function decodeDownloadPayload(payload: unknown): Buffer {
  const s = String(payload ?? '');
  if (/^data:/i.test(s)) {
    const comma = s.indexOf(',');
    if (comma < 0) return Buffer.from('', 'utf-8');
    const meta = s.slice(5, comma);
    const data = s.slice(comma + 1);
    return /;base64/i.test(meta) ? Buffer.from(data, 'base64') : Buffer.from(decodeURIComponent(data), 'utf-8');
  }
  const hex = s.replace(/\s+/g, '');
  if (hex && /^[0-9A-Fa-f]+$/.test(hex)) {
    return Buffer.from(hex.length % 2 ? hex.slice(0, -1) : hex, 'hex');
  }
  return Buffer.from(s, 'utf-8');
}
