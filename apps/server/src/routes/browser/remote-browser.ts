/**
 * 远程浏览器路由簇（批4 C4-9：从 `app.ts` **原样搬移**）。
 *
 * 覆盖（`printRoutes()` 顺序，2 段）：
 *  · 会话与画面：`/api/remote-browser/{open,frame,input,close,selection,upload,quality,stream,media,downloads,download}`
 *  · 会话计数：`GET /api/remote-browser/status`
 *
 * 为什么是 2 段：`status` 在 `app.ts` 里被段评（fixture + `/review/*`）隔开，集中注册会改变
 * `printRoutes()` 顺序（inject 基线含路由树）。
 *
 * 纪律：逐字搬移；会话实现（`remote-browser.ts`）一行未改，本文件只做接线。
 */
import fs from 'node:fs';
import type { FastifyInstance } from 'fastify';
import {
  closeSession, collectMedia as collectRemoteMedia, currentUrl, downloadPathOf, grabFrame, getSelection,
  listDownloads, openSession, remoteSessionCount, sendInput, setQuality, uploadFile,
} from '../../remote-browser';

export interface RemoteBrowserRoutesDeps {
  /** 上传落盘根（`<DATA_DIR>`，与 `remote-browser.ts` 的 `setRemoteDataDir` 同一份） */
  dataDir: string;
}

export interface RemoteBrowserRoutesHandle {
  registerRemoteBrowser(): void;
  registerRemoteBrowserStatus(): void;
}

export function createRemoteBrowserRoutes(
  app: FastifyInstance,
  deps: RemoteBrowserRoutesDeps,
): RemoteBrowserRoutesHandle {
const { dataDir: DATA_DIR } = deps;

function registerRemoteBrowser(): void {
/**
 * **远程浏览器（方案 A 的 POC）** —— 用户 2026-12-07。
 * 页面在服务端 Chromium 里跑，前端只看画面、只发输入；解决 Web 端「点击不可见 / SPA 不全」。
 * POC 边界见 `remote-browser.ts` 头注（单会话、轮询取帧、5 分钟空闲回收）。
 */
app.post<{ Body: { sourceId?: string; url?: string } }>('/api/remote-browser/open', async (req, reply) => {
  const sourceId = String(req.body?.sourceId ?? '').trim();
  const url = String(req.body?.url ?? '').trim();
  if (!/^https?:\/\//i.test(url)) return reply.code(400).send({ error: '只支持 http(s) 地址' });
  try {
    return { ok: true, ...(await openSession(sourceId, url)) };
  } catch (e) {
    return reply.code(500).send({ error: e instanceof Error ? e.message : String(e) });
  }
});

app.get<{ Querystring: { id?: string } }>('/api/remote-browser/frame', async (req, reply) => {
  const id = String(req.query?.id ?? '');
  try {
    const f = await grabFrame(id);
    if (!f.jpeg) return reply.code(500).send({ error: '截图失败（页面可能还没渲染）' });
    return {
      ok: true, jpeg: f.jpeg, seq: f.seq, hover: f.hover, open: f.open, filePick: f.filePick,
      url: await currentUrl(id),
    };
  } catch (e) {
    return reply.code(404).send({ error: e instanceof Error ? e.message : String(e) });
  }
});

app.post<{ Body: { id?: string; ev?: unknown } }>('/api/remote-browser/input', async (req, reply) => {
  try {
    await sendInput(String(req.body?.id ?? ''), req.body?.ev as never);
    return { ok: true };
  } catch (e) {
    return reply.code(400).send({ error: e instanceof Error ? e.message : String(e) });
  }
});

app.post<{ Body: { id?: string } }>('/api/remote-browser/close', async (req) => {
  await closeSession(String(req.body?.id ?? ''));
  return { ok: true };
});

app.post<{ Body: { id?: string } }>('/api/remote-browser/selection', async (req, reply) => {
  try {
    return { ok: true, text: await getSelection(String(req.body?.id ?? '')) };
  } catch (e) {
    return reply.code(400).send({ error: e instanceof Error ? e.message : String(e) });
  }
});

app.post<{ Body: { id?: string; name?: string; data?: string } }>('/api/remote-browser/upload', async (req, reply) => {
  try {
    await uploadFile(
      String(req.body?.id ?? ''),
      String(req.body?.name ?? 'upload.bin'),
      String(req.body?.data ?? ''),
      DATA_DIR,
    );
    return { ok: true };
  } catch (e) {
    return reply.code(400).send({ error: e instanceof Error ? e.message : String(e) });
  }
});

app.post<{ Body: { id?: string; level?: 'hd' | 'sd' } }>('/api/remote-browser/quality', async (req, reply) => {
  try {
    await setQuality(String(req.body?.id ?? ''), req.body?.level === 'sd' ? 'sd' : 'hd');
    return { ok: true };
  } catch (e) {
    return reply.code(400).send({ error: e instanceof Error ? e.message : String(e) });
  }
});

/**
 * **帧推送（SSE）** —— `#975`：把「每 50ms 轮询一帧」换成服务端主动推。
 *
 * 为什么是 SSE 而不是 WebSocket：客户端只需**单向**收帧（输入走独立 POST），
 * SSE 复用 HTTP、无新依赖、断线由 EventSource 自己重连；WebSocket 还得引 `ws` 并自己管心跳。
 *
 * 帧内容与 `/api/remote-browser/frame` 完全一致（同一 `grabFrame`）⇒ 前端两条路可无缝切换：
 * 推送不可用（代理缓冲/旧浏览器）时自动退回轮询。
 */
app.get<{ Querystring: { id?: string } }>('/api/remote-browser/stream', async (req, reply) => {
  const id = String(req.query?.id ?? '');
  reply.hijack();
  const raw = reply.raw;
  raw.writeHead(200, {
    'content-type': 'text/event-stream; charset=utf-8',
    'cache-control': 'no-cache, no-transform',
    connection: 'keep-alive',
    'x-accel-buffering': 'no',
  });
  let closed = false;
  req.raw.on('close', () => { closed = true; });
  let lastSeq = -1;
  let lastSent = 0;
  const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
  try {
    while (!closed) {
      const f = await grabFrame(id);
      const now = Date.now();
      // 画面没变就少发（1s 一次心跳），变了立刻发 —— 这是「比轮询快」的关键
      if (f.seq !== lastSeq || now - lastSent > 1000) {
        lastSeq = f.seq;
        lastSent = now;
        raw.write(`data: ${JSON.stringify(f)}\n\n`);
      } else {
        await sleep(16);
      }
    }
  } catch (e) {
    try {
      raw.write(`event: error\ndata: ${JSON.stringify({ error: e instanceof Error ? e.message : String(e) })}\n\n`);
    } catch {
      /* 已断开 */
    }
  } finally {
    try { raw.end(); } catch { /* ignore */ }
  }
});

/**
 * **远程页面媒体直链**（`#973` 方案 B）：远程画面静音，声音由本机播放器出。
 * 返回 `{ok,pageUrl,items:[…]}`；`items` 为空表示「本页拿不到可播直链」（前端如实提示）。
 */
app.get<{ Querystring: { id?: string } }>('/api/remote-browser/media', async (req, reply) => {
  const id = String(req.query?.id ?? '');
  if (!id) return reply.code(400).send({ error: 'BAD_ID' });
  try {
    const r = await collectRemoteMedia(id);
    return { ok: true, ...r };
  } catch (e) {
    return reply.code(500).send({ error: e instanceof Error ? e.message : String(e) });
  }
});

app.get<{ Querystring: { id?: string } }>('/api/remote-browser/downloads', async (req, reply) => {
  try {
    return { ok: true, files: await listDownloads(String(req.query?.id ?? '')) };
  } catch (e) {
    return reply.code(400).send({ error: e instanceof Error ? e.message : String(e) });
  }
});

app.get<{ Querystring: { id?: string; name?: string } }>('/api/remote-browser/download', async (req, reply) => {
  try {
    const file = downloadPathOf(String(req.query?.id ?? ''), String(req.query?.name ?? ''));
    const name = file.split(/[\\/]/).pop() || 'download.bin';
    return reply
      .header('content-type', 'application/octet-stream')
      .header('content-disposition', `attachment; filename*=UTF-8''${encodeURIComponent(name)}`)
      .send(fs.createReadStream(file));
  } catch (e) {
    return reply.code(404).send({ error: e instanceof Error ? e.message : String(e) });
  }
});
}

function registerRemoteBrowserStatus(): void {
app.get('/api/remote-browser/status', async () => ({ ok: true, sessions: remoteSessionCount() }));
}

return { registerRemoteBrowser, registerRemoteBrowserStatus };
}
