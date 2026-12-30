/**
 * 验证窗 / 验证码 / 常驻会话路由簇（批4 C4-9：从 `app.ts` **原样搬移**）。
 *
 * 覆盖（`printRoutes()` 顺序，3 段）：
 *  · `#482` Web 端内嵌验证窗：`POST /api/sources/:id/verify/start`、`GET /api/sources/:id/verify`、
 *    `GET /api/verify/:id/stream`（SSE：15s 心跳 + 10 分钟寿命上限 + 写失败即退订）、
 *    `POST /api/verify/:id/{input,navigate,harvest}`、`DELETE /api/verify/:id`
 *  · `#727` `java.getVerificationCode`（桌面端内置窗口）：`/api/verify-code/*` 共 8 条
 *  · `#453` 常驻浏览器会话：`/api/sessions/render`、`GET/DELETE /api/sessions/:key`
 *
 * 为什么不一次注册：这三组在 `app.ts` 里被「清除浏览器登录数据」与源库其它段落隔开，
 * 集中注册会改变 `printRoutes()` 顺序（inject 基线含路由树）。
 *
 * 纪律：
 *  · 逐字搬移，判据/状态码/错误码/文案全部保留；
 *  · 三个 sink（`setVerifyUaSink` / `setVerifyCookieSink` / `setVerificationCodeSink`）
 *    **不搬**——它们是「桌面端验证码 / 验证窗」共用的全局接线，与路由注册无关，仍在 `app.ts`；
 *  · 清关指纹（`verificationFingerprint`）与 Cookie 落盘（`persistSourceCookies`）由 `app.ts` 注入，
 *    保证与登录窗 / `/api/proxy` 读写同一份凭据。
 */
import type { FastifyInstance } from 'fastify';
import type { EngineHub } from '@yuedu/facade';
import { harvestHosts } from '@yuedu/core';
import {
  closeVerification,
  getVerification,
  navigateVerification,
  openVerification,
  subscribeVerification,
  verificationForSource,
  verificationInput,
} from '../../verification';
import {
  cancelVerificationCode,
  captureVerificationCodeFrame,
  claimVerificationCode,
  getVerificationCodeMeta,
  normalizeVerifyCodeConsumer,
  pendingVerificationCodes,
  refreshVerificationCode,
  renderVerificationCodePage,
  submitVerificationCode,
} from '../../verification-code';
import {
  getSession,
  hasLiveSession,
  release,
  render as renderWithSession,
  sessionKeyOf,
} from '../../browser-session';
import { harvestLoginCookies } from '../../browser-login';

export interface VerifyRoutesDeps {
  hub: EngineHub;
  /** `#658` 清关指纹（UA + Accept-Language，与引擎请求同一份判据） */
  verificationFingerprint(sid: string): Promise<{ ua?: string; acceptLanguage?: string }>;
  /** Cookie 落盘（与登录窗同一条：内存合并 → 加密落盘） */
  persistSourceCookies(): void;
}

export interface VerifyRoutesHandle {
  registerVerifyStart(): void;
  registerVerifyWindow(): void;
  registerSessions(): void;
}

export function createVerifyRoutes(app: FastifyInstance, deps: VerifyRoutesDeps): VerifyRoutesHandle {
const { hub, verificationFingerprint, persistSourceCookies } = deps;

function registerVerifyStart(): void {
/** 开一个验证会话（同一源复用；浏览器启动在后台跑，本端点**不阻塞**） */
app.post<{ Params: { id: string }; Body: { url?: string; offscreen?: boolean } }>(
  '/api/sources/:id/verify/start',
  async (req, reply) => {
    const src = hub.sources.get(req.params.id);
    const raw = (src?.raw ?? {}) as Record<string, unknown>;
    const siteRoot = String(raw['bookSourceUrl'] ?? '').split('#')[0] ?? '';
    const url = String(req.body?.url ?? '').trim() || siteRoot;
    if (!/^https?:\/\//i.test(url)) {
      return reply
        .code(400)
        .send({ ok: false, error: 'BAD_URL', message: '需要一个 http/https 地址（可传 url，或让源自带 bookSourceUrl）' });
    }
    const meta = await openVerification({
      sourceId: req.params.id,
      url,
      ...(await verificationFingerprint(req.params.id)),
      ...(req.body?.offscreen === false ? { offscreen: false } : {}),
    });
    return { ok: true, ...meta };
  },
);
}

function registerVerifyWindow(): void {
/** 该源当前有没有在跑的验证会话（前端据此决定是否弹浮层） */
app.get<{ Params: { id: string } }>('/api/sources/:id/verify', async (req) => {
  return { id: req.params.id, session: verificationForSource(req.params.id) };
});

/**
 * 帧流（SSE）：`frame` 事件带 JPEG base64（前端直接塞 `<img>` / canvas），`phase` 事件带验证进度。
 *
 * **类CC（2026-10-26）为什么必须加心跳与寿命上限**：用户实测服务端里堆了 8 条
 * `/api/verify/:id/stream` 挂着 **8000+ 秒**（2.2 小时）没关，同时 `[stall] inflight=` 把它们全列出来
 * ——页面刷新/关标签后浏览器悄悄丢掉连接，而我们**从不写任何东西**（帧停了、阶段不变），
 * 于是 `res.on('close')` 永远不触发、socket 一直占着，前端每次重试再开一条 ⇒ 线性增长。
 *
 * 三条收口：
 *  ① 15s 心跳注释行 —— 既能穿透代理的 idle 超时，又能让**死连接的写失败**暴露出来；
 *  ② 写失败即退订 + 结束（比等 TCP keepalive 的 2 小时快得多）；
 *  ③ 绝对寿命上限 10 分钟 —— 兜住「对端半开」这类无法靠写失败发现的情况。
 */
const SSE_HEARTBEAT_MS = 15_000;
const SSE_MAX_LIFETIME_MS = 10 * 60_000;
app.get<{ Params: { id: string } }>('/api/verify/:id/stream', async (req, reply) => {
  const meta = getVerification(req.params.id);
  if (!meta) return reply.code(404).send({ error: 'VERIFY_NOT_FOUND' });
  const res = reply.raw;
  reply.hijack();
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    // 关掉 Nagle：帧是低频小包，攒包会让画面一顿一顿
    'X-Accel-Buffering': 'no',
  });
  let closed = false;
  let unsub: (() => void) | undefined;
  let beat: ReturnType<typeof setInterval> | undefined;
  let life: ReturnType<typeof setTimeout> | undefined;
  const teardown = (): void => {
    if (closed) return;
    closed = true;
    if (beat) clearInterval(beat);
    if (life) clearTimeout(life);
    beat = undefined;
    life = undefined;
    try {
      unsub?.();
    } catch {
      /* 忽略 */
    }
    try {
      res.end();
    } catch {
      /* 已断开 */
    }
  };
  res.on('close', teardown);
  res.on('error', teardown);
  const send = (e: unknown): void => {
    if (closed) return;
    try {
      res.write(`data: ${JSON.stringify(e)}\n\n`);
    } catch {
      // 写不出去 = 对端已死（半开连接靠这一条识别，别等 TCP keepalive）
      teardown();
    }
  };
  send({ type: 'hello', ...meta });
  beat = setInterval(() => {
    if (closed) return;
    try {
      res.write(': ping\n\n');
    } catch {
      teardown();
    }
  }, SSE_HEARTBEAT_MS);
  // 定时器不该把进程钉住（SSE 是长连接，但默认的 ref 会让测试/退出挂住）
  beat.unref?.();
  life = setTimeout(() => {
    send({ type: 'phase', phase: 'closed', error: 'STREAM_LIFETIME_EXCEEDED' });
    teardown();
  }, SSE_MAX_LIFETIME_MS);
  life.unref?.();
  /**
   * ★ 订阅即起 screencast、退订即停（`subscribeVerification` 内部按订阅者计数）：
   * 浮层一关就停帧，不把带宽与 Chrome 的编码开销白烧在没人看的画面上。
   */
  unsub = subscribeVerification(req.params.id, (e) => {
    send(e);
    if (e.type === 'closed') teardown();
  });
});

/** 输入回灌：鼠标（click/move/wheel）· 文本 · 按键；坐标是**页面 CSS 像素**（前端按显示尺寸换算） */
app.post<{
  Params: { id: string };
  Body: { type?: string; x?: number; y?: number; text?: string; key?: string; code?: string; deltaY?: number };
}>('/api/verify/:id/input', async (req, reply) => {
  const t = String(req.body?.type ?? '');
  if (!['click', 'move', 'wheel', 'text', 'key'].includes(t)) {
    return reply.code(400).send({ ok: false, error: 'BAD_INPUT_TYPE' });
  }
  const ok = await verificationInput(req.params.id, {
    type: t as 'click' | 'move' | 'wheel' | 'text' | 'key',
    ...(req.body?.x !== undefined ? { x: Number(req.body.x) } : {}),
    ...(req.body?.y !== undefined ? { y: Number(req.body.y) } : {}),
    ...(req.body?.text !== undefined ? { text: String(req.body.text) } : {}),
    ...(req.body?.key !== undefined ? { key: String(req.body.key) } : {}),
    ...(req.body?.code !== undefined ? { code: String(req.body.code) } : {}),
    ...(req.body?.deltaY !== undefined ? { deltaY: Number(req.body.deltaY) } : {}),
  });
  if (!ok) {
    /**
     * `#710` **把真实原因带回前端**：老实现恒定一句「验证会话已结束或浏览器不可用」，
     * 而实际可能是「验证浏览器启动失败（CDP 连接超时）」。用户看到的两个错误自相矛盾
     * （浮层标题说启动失败，输入框又说会话结束），日志里也分不清是哪一类。
     */
    const meta = getVerification(req.params.id);
    const message =
      meta?.phase === 'failed' && meta.error
        ? `${meta.error}（点「刷新」会重新拉起浏览器）`
        : '验证会话已结束或浏览器不可用';
    return reply.code(400).send({ ok: false, error: 'VERIFY_INPUT_FAILED', message });
  }
  return { ok: true };
});

/** 换一个 URL（同一源切分类/点卡片时复用同一只浏览器，不重开进程） */
app.post<{ Params: { id: string }; Body: { url?: string } }>('/api/verify/:id/navigate', async (req, reply) => {
  const ok = await navigateVerification(req.params.id, String(req.body?.url ?? ''));
  if (!ok) return reply.code(400).send({ ok: false, error: 'VERIFY_NAV_FAILED' });
  return { ok: true };
});

/** 收尾抓 Cookie（**与登录窗同一套**过滤/合并/落盘，不新写判据）⇒ 抓完重放就能带上清关凭据 */
app.post<{ Params: { id: string }; Body: { hosts?: string[]; close?: boolean } }>(
  '/api/verify/:id/harvest',
  async (req, reply) => {
    const meta = getVerification(req.params.id);
    if (!meta) return reply.code(404).send({ ok: false, error: 'VERIFY_NOT_FOUND' });
    const sourceId = meta.sourceId;
    const src = hub.sources.get(sourceId);
    const raw = (src?.raw ?? {}) as Record<string, unknown>;
    const siteRoot = String(raw['bookSourceUrl'] ?? '').split('#')[0] ?? '';
    const hosts = req.body?.hosts?.length
      ? req.body.hosts.map((h) => String(h).trim().toLowerCase()).filter(Boolean)
      : harvestHosts([siteRoot, meta.url]);
    const h = await harvestLoginCookies(sourceId, hosts, {});
    if (!h.ok) return reply.code(400).send({ ok: false, error: h.error });
    const map: Record<string, string> = {};
    for (const c of h.cookies) map[c.name] = c.value;
    if (Object.keys(map).length) {
      hub.mergeSourceCookies(sourceId, map);
      try {
        persistSourceCookies();
      } catch {
        /* 落盘失败不影响内存态 */
      }
    }
    if (req.body?.close === true) await closeVerification(req.params.id);
    return {
      ok: Object.keys(map).length > 0,
      count: Object.keys(map).length,
      picked: h.cookies.map((c) => `${c.name}@${c.domain}`),
      hosts,
      total: h.total,
      phase: meta.phase,
    };
  },
);

/** 关闭验证会话（**保留浏览器进程与 profile**：后续反爬重放还要用同一只） */
app.delete<{ Params: { id: string } }>('/api/verify/:id', async (req) => {
  const closed = await closeVerification(req.params.id);
  return { id: req.params.id, closed };
});

// ---------------------------------------------------------------------------
// `#727` `java.getVerificationCode`：桌面端内置窗口的取画面 / 提交 / 取消
// ---------------------------------------------------------------------------
// 服务端负责「拉起/复用 Chromium + 抓画面 + 收 Cookie」；桌面端只负责「把页面开成窗口 + 轮询」。
// 同一源串行、不同源互不串号（实现见 verification-code.ts）。

/** 轮询：当前有哪些验证码请求在等用户输入（`consumer=web|desktop` 决定过滤口径） */
app.get<{ Querystring: { consumer?: string } }>('/api/verify-code/pending', async (req) => {
  return { ok: true, pending: pendingVerificationCodes(normalizeVerifyCodeConsumer(req.query?.consumer)) };
});

/**
 * `#740` 认领：先认领者独占（Web 浮层 / 桌面端窗口都不会双开）。
 * 幂等：同一端重复认领成功；已被另一端认领 ⇒ 409。
 */
app.post<{ Params: { id: string }; Body?: { consumer?: string } }>(
  '/api/verify-code/:id/claim',
  async (req, reply) => {
    const r = claimVerificationCode(req.params.id, normalizeVerifyCodeConsumer(req.body?.consumer));
    if (!r.ok) {
      return reply.code(r.error === 'NOT_PENDING' ? 404 : 409).send(r);
    }
    return { ok: true, claimedBy: r.claimedBy };
  },
);

/** 输入页（由桌面端 BrowserWindow 加载；自包含，不依赖前端构建产物） */
app.get<{ Params: { id: string } }>('/api/verify-code/:id', async (req, reply) => {
  const meta = getVerificationCodeMeta(req.params.id);
  if (!meta || meta.state !== 'waiting') {
    return reply.code(404).type('text/plain; charset=utf-8').send('验证码请求已结束（可能已提交 / 已取消 / 超时）');
  }
  return reply.type('text/html; charset=utf-8').send(renderVerificationCodePage(meta));
});

/** 输入页轮询状态（等待中 / 已提交 / 取消 / 超时 / 失败 + 错误文案） */
app.get<{ Params: { id: string } }>('/api/verify-code/:id/state', async (req, reply) => {
  const meta = getVerificationCodeMeta(req.params.id);
  if (!meta) return reply.code(404).send({ ok: false, error: 'NOT_PENDING' });
  return { ok: true, ...meta };
});

/** 验证码画面（截图 data URL；1.2s 内复用缓存） */
app.get<{ Params: { id: string } }>('/api/verify-code/:id/frame', async (req) => {
  return captureVerificationCodeFrame(req.params.id);
});

/** 用户提交验证码（成功 = 已回收 Cookie + 已把 code 交给等待中的脚本） */
app.post<{ Params: { id: string }; Body: { code?: string } }>('/api/verify-code/:id', async (req, reply) => {
  const r = await submitVerificationCode(req.params.id, String(req.body?.code ?? ''));
  if (!r.ok) return reply.code(r.error === 'NOT_PENDING' ? 410 : 400).send(r);
  return r;
});

/** 取消（桌面端关窗必须调这个；否则 worker 会一直等到超时） */
app.delete<{ Params: { id: string } }>('/api/verify-code/:id', async (req) => {
  const cancelled = cancelVerificationCode(req.params.id);
  return { ok: true, cancelled };
});

/** 「换一张」：重新加载验证码地址（一次性验证码图） */
app.post<{ Params: { id: string } }>('/api/verify-code/:id/refresh', async (req) => {
  const ok = await refreshVerificationCode(req.params.id);
  return { ok };
});
}

function registerSessions(): void {
/**
 * `#453` 常驻浏览器会话 API（web / 纯服务端用；桌面端有自己的 `/render` 桥，不必经这里）。
 *
 * 为什么单开一组：登录窗那组端点（`/api/sources/:id/login/*`）只关心「人工登录 + 回传 cookie」，
 * 而这一组是**通用会话**——同一个会话键（`src:<sourceId>`）既给登录窗用、也给内容页渲染用，
 * 所以「登录过的 cookie 与后续抓取共用一只浏览器」这件事才成立。
 *
 * `key` 的写法：`src:<sourceId>` 或 `anon`（匿名渲染）。不传 `key` 时按 `sourceId` 推。
 */
function keyToSourceId(key: string, sourceId?: string): string {
  const k = String(key ?? '').trim();
  if (!k) return String(sourceId ?? '').trim();
  if (k === 'anon') return '';
  return k.startsWith('src:') ? k.slice(4) : k;
}

app.post<{ Body: { key?: string; sourceId?: string; url?: string; js?: string; sourceRegex?: string; delayMs?: number } }>(
  '/api/sessions/render',
  async (req, reply) => {
    const url = String(req.body?.url ?? '').trim();
    if (!/^https?:\/\//i.test(url)) return reply.code(400).send({ ok: false, error: 'BAD_URL' });
    const sourceId = keyToSourceId(String(req.body?.key ?? ''), req.body?.sourceId);
    const html = await renderWithSession(url, {
      sourceId,
      ...(req.body?.js ? { js: req.body.js } : {}),
      ...(req.body?.sourceRegex ? { sourceRegex: req.body.sourceRegex } : {}),
      ...(typeof req.body?.delayMs === 'number' ? { delayMs: req.body.delayMs } : {}),
    });
    return { ok: !!html, key: sessionKeyOf(sourceId), html };
  },
);

/** 会话状态（前端轮询/诊断用）；服务重启后靠 `DevToolsActivePort` 接管，返回的仍是同一只浏览器 */
app.get<{ Params: { key: string } }>('/api/sessions/:key', async (req) => {
  const key = req.params.key;
  const s = await getSession(key);
  return {
    key,
    open: !!s,
    live: hasLiveSession(key),
    ...(s ? { url: s.url, startedAt: s.startedAt, pinned: s.pinned, headless: s.headless, profileDir: s.profileDir } : {}),
  };
});

/** 关闭某会话（**保留 profile**：登录态在磁盘上，重开即复用） */
app.delete<{ Params: { key: string } }>('/api/sessions/:key', async (req) => {
  const key = req.params.key;
  await release(key, { keepProfile: true });
  return { key, closed: true };
});
}

return { registerVerifyStart, registerVerifyWindow, registerSessions };
}
