/**
 * 静态资源（`apps/web/dist`）的发送层 —— R42 从 `app.ts` **原样搬移**（不改编排语义）。
 *
 * 为什么单独成文件：`app.ts` 已 4,020 行，静态段（MIME 表 / ETag / 304 / 流式）是**与业务无关**
 * 的一整块；搬出来之后 `app.ts` 只剩「`/api/*` 404 → `/*` 交给 serveWeb」两条接线。
 *
 * ★ 纪律同 `app.ts` 头注释：这里是搬移，不是改写。要动缓存/ETag 语义请单独提交。
 */
import fs from 'node:fs';
import path from 'node:path';
import type { Stats } from 'node:fs';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { resolveWebDist, staticCacheControl } from './web-dist';

export const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  // ★ `#PDF-worker` `.mjs` 必须显式声明 JS 类型。缺了它 ⇒ `application/octet-stream`
  //   ⇒ 浏览器对 `import()` / `new Worker(..., {type:'module'})` 做严格 MIME 校验时会**直接拒绝**。
  //   实测症状：PDF 章节 canvas 恒 0，控制台只有一句
  //   「Setting up fake worker failed」（pdf.js 的 worker 加载失败后回落的提示），
  //   `pdf.worker.min-<hash>.mjs` 本身 `200` 但 content-type 是 octet-stream。
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  // ★ `#249` 补齐位图格式。**此前只有 png/svg/ico** ⇒ 任何 `.jpg` 资源都被发成
  //   `application/octet-stream`，浏览器**拒绝渲染**（`img.src` 加载成功但不解码，
  //   `naturalWidth=0`）而且**控制台只有一句 MIME 警告**，极难定位 ——
  //   探针实测 14 张内置背景图全部 `200` 但 `content-type: application/octet-stream`。
  //   ⚠️ 别只补 jpg：webp/gif/avif 在 Web 端同样是常见格式，一并补上。
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.avif': 'image/avif',
  '.bmp': 'image/bmp',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.eot': 'application/vnd.ms-fontobject',
  // `.wasm`：pdf.js 等库的可选 wasm 后端，类型错会被 `WebAssembly.instantiateStreaming` 拒载
  '.wasm': 'application/wasm',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
};

export type StaticStat = Stats;

/**
 * R93（优化项 O1）：**构建期 `.gz` 副本**的下发判据。
 *
 * 背景见 `apps/web/scripts/gzip-dist.mjs` 头注释：R92 实测弱网 LCP 25,924 ms ≈ 400 kbps
 * 对 1,280 kB 的传输下限（25.6 s），而服务端此前对静态资源**从不压缩**。
 *
 * 三条边界：
 *   · 只有**文本类**扩展名才找 `.gz`（图片/字体本身就是压缩格式）；
 *   · `.gz` 必须**比原文件新且更小**，否则当它不存在（陈旧副本比不压缩更糟）；
 *   · 协商缓存按**实际下发的表示**给 ETag（`…-gz`），否则「先拿 identity 再要 gzip」的
 *     客户端会永远命中 304 拿到未压缩内容；
 *   · 只要存在 `.gz` 副本就发 `Vary: Accept-Encoding`（同一 URL 有两份表示）。
 */
export const COMPRESSIBLE_EXT = new Set(['.html', '.js', '.mjs', '.css', '.json', '.svg', '.txt', '.md', '.map', '.webmanifest']);

/** `Accept-Encoding` 是否接受 gzip（`gzip;q=0` 表示明确拒绝；`*` 兜底） */
export function acceptsGzip(header: string | string[] | undefined): boolean {
  if (header === undefined) return false;
  const raw = Array.isArray(header) ? header.join(',') : header;
  let seenGzip = false;
  let gzipOk = false;
  let starOk = false;
  for (const part of raw.split(',')) {
    const [tokenRaw, ...params] = part.split(';');
    const token = (tokenRaw ?? '').trim().toLowerCase();
    if (!token) continue;
    let q = 1;
    for (const p of params) {
      const eq = p.indexOf('=');
      if (eq < 0 || p.slice(0, eq).trim().toLowerCase() !== 'q') continue;
      const n = Number(p.slice(eq + 1).trim());
      if (Number.isFinite(n)) q = n;
    }
    if (token === 'gzip' || token === 'x-gzip') {
      seenGzip = true;
      if (q > 0) gzipOk = true;
    } else if (token === '*' && q > 0) {
      starOk = true;
    }
  }
  return seenGzip ? gzipOk : starOk;
}

/** 可下发的 `.gz` 副本（不存在 / 空 / 不新鲜 / 不比原文件小 ⇒ null） */
function gzipVariant(file: string, ext: string, st: StaticStat): StaticStat | null {
  if (!COMPRESSIBLE_EXT.has(ext)) return null;
  const gz = statOrNull(`${file}.gz`);
  if (!gz || !gz.isFile() || gz.size === 0) return null;
  if (gz.size >= st.size) return null;
  // 构建脚本先写原文件再写 `.gz` ⇒ 正常情况 gz.mtimeMs >= st.mtimeMs；反过来说明 `dist` 被
  // 手工改过（原文件更新）⇒ 用陈旧副本会让用户拿到旧代码，宁可下发未压缩的新版本。
  if (gz.mtimeMs < st.mtimeMs) return null;
  return gz;
}

/** 按「实际下发的表示」算 ETag：gzip 变体加 `-gz` 后缀，与 identity 区分 */
export function staticEtagFor(st: StaticStat, gzip: boolean): string {
  const base = staticEtagOf(st).slice(1, -1);
  return gzip ? `"${base}-gz"` : `"${base}"`;
}

export function statOrNull(file: string): StaticStat | null {
  try {
    return fs.statSync(file);
  } catch {
    return null;
  }
}

export function staticEtagOf(st: StaticStat): string {
  return `"${st.size.toString(16)}-${Math.floor(st.mtimeMs).toString(16)}"`;
}

/** 协商缓存判据：返回 true ⇒ 该回 304（只读头，不碰文件内容） */
export function staticNotModified(req: FastifyRequest, etag: string, mtimeMs: number): boolean {
  const inm = req.headers['if-none-match'];
  if (inm !== undefined) {
    const raw = Array.isArray(inm) ? inm.join(',') : inm;
    return raw.split(',').some((part) => {
      const tag = part.trim();
      return tag === '*' || tag.replace(/^W\//, '') === etag;
    });
  }
  const ims = req.headers['if-modified-since'];
  if (ims === undefined) return false;
  const since = Date.parse(Array.isArray(ims) ? String(ims[0]) : ims);
  // HTTP 日期精度只到秒：mtime 同样向下取整到秒再比，避免「同秒不同毫秒」被误判成更新
  return Number.isFinite(since) && Math.floor(mtimeMs / 1000) * 1000 <= since;
}

export function sendStaticFile(
  req: FastifyRequest,
  reply: FastifyReply,
  file: string,
  rel: string,
  st: StaticStat,
): FastifyReply {
  const ext = path.extname(file).toLowerCase();
  const gz = gzipVariant(file, ext, st);
  const useGz = gz !== null && acceptsGzip(req.headers['accept-encoding']);
  const served = useGz && gz ? gz : st;
  const etag = staticEtagFor(served, useGz);
  reply
    .header('etag', etag)
    .header('last-modified', new Date(Math.floor(st.mtimeMs / 1000) * 1000).toUTCString())
    .header('cache-control', staticCacheControl(rel));
  // 有 `.gz` 副本 ⇒ 同一 URL 有两种表示；不声明 Vary 会让共享缓存把 identity 发给 gzip 客户端
  if (gz !== null) reply.header('vary', 'accept-encoding');
  if (staticNotModified(req, etag, st.mtimeMs)) return reply.code(304).send();
  if (useGz) reply.header('content-encoding', 'gzip');
  return reply
    .type(MIME[ext] ?? 'application/octet-stream')
    // 显式给 content-length：流式 + 长度已知时才能让浏览器显示进度、也便于回归断言
    .header('content-length', String(served.size))
    .send(fs.createReadStream(useGz ? `${file}.gz` : file));
}

export const FALLBACK_HTML = `<!doctype html><html lang="zh"><head><meta charset="utf-8">
<title>EngineHub · 最小演示页</title>
<style>body{font-family:system-ui;margin:40px;background:#0f172a;color:#e2e8f0}input{padding:8px;width:320px}.card{background:#1e293b;padding:12px;margin:8px 0;border-radius:8px}button{padding:8px 16px;cursor:pointer}</style>
</head><body>
<h2>EngineHub 聚合搜索（最小演示页）</h2>
<p>说明：apps/web 尚未构建时显示此回退页。正式 UI 在 <code>apps/web</code> 构建后自动替换。</p>
<input id="kw" placeholder="输入关键词" value="剑来" />
<button onclick="run()">聚合搜索</button>
<div id="out"></div>
<script>
async function run(){
  const kw=document.getElementById('kw').value;
  const out=document.getElementById('out'); out.innerHTML='<p>搜索中…</p>';
  const es=new EventSource('/api/aggregate/search?_='+Date.now());
  // EventSource 仅支持 GET，这里改用 fetch 流式读取
  const resp=await fetch('/api/aggregate/search',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({keyword:kw,limit:8,concurrency:4})});
  const reader=resp.body.getReader(); const dec=new TextDecoder(); let buf='';
  while(true){const {done,value}=await reader.read(); if(done)break; buf+=dec.decode(value,{stream:true});
    let i; while((i=buf.indexOf('\\n\\n'))>=0){const line=buf.slice(0,i); buf=buf.slice(i+2);
      if(line.startsWith('data: ')){const ev=JSON.parse(line.slice(6));
        if(ev.type==='items'){ev.items.forEach(it=>{const d=document.createElement('div');d.className='card';d.textContent=it.kind+': '+it.title;out.appendChild(d);});}
      }}}
  const p=document.createElement('p'); p.textContent='—— 完成 ——'; out.appendChild(p);
}
</script></body></html>`;

/**
 * `/*` 兜底的完整实现（原 `app.ts` 的 `app.get('/*')` 函数体，逐行搬移）。
 *
 * 口径不变：每次请求重新探测 `apps/web/dist`（构建完无需重启）→ 命中文件走流式 + ETag/304；
 * 未命中回 `index.html`（同为 ETag/304，但 Cache-Control 仍是 `no-cache`）；再没有就回 `FALLBACK_HTML`。
 */
export async function serveWeb(req: FastifyRequest, reply: FastifyReply): Promise<FastifyReply> {
  // 每次请求重新探测（构建完成后无需重启即可切到正式 UI）
  const WEB_DIST = resolveWebDist();
  // `#323` 判例：index.html 必须 no-cache（否则浏览器启发式缓存旧 index ⇒ 引用旧 hash 资源 ⇒
  // 用户端整套前端停在旧版本）；带 hash 的 assets 才可 immutable 长缓存。判据唯一实现在 web-dist.ts。
  if (!WEB_DIST) return reply.type('text/html').header('cache-control', 'no-cache').send(FALLBACK_HTML);
  const rel = (req.params as { '*': string })['*'] || 'index.html';
  const file = path.join(WEB_DIST, rel);
  // 注意用 resolve 后比较：Windows 下 rel 会带反斜杠，直接 startsWith(WEB_DIST) 在相对/混合分隔符时恒 false
  const st = statOrNull(file);
  if (!st || !st.isFile() || !path.resolve(file).startsWith(WEB_DIST)) {
    // SPA fallback：入口也走同一套 ETag/304（只是 Cache-Control 仍是 no-cache）
    const idx = path.join(WEB_DIST, 'index.html');
    const idxStat = statOrNull(idx);
    if (idxStat?.isFile()) return sendStaticFile(req, reply, idx, 'index.html', idxStat);
    return reply.type('text/html').header('cache-control', 'no-cache').send(FALLBACK_HTML);
  }
  return sendStaticFile(req, reply, file, rel, st);
}
