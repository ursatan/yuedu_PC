/**
 * 网盘 Cookie / 扫码登录 / 转存清理路由（`#893`/`#896`/`#912`/`#944`；Task5 二次拆分：
 * `routes/tvbox.ts` → `routes/tvbox/{subscriptions,cookies,parse,jar-proxy,assets}.ts`）。
 *
 * 覆盖（`printRoutes()` 顺序，3 段，被其它簇隔开 ⇒ 三个注册函数，调用点各自留在 `app.ts` 原位置）：
 *  · `GET/PUT /api/tvbox/cookies`
 *  · `/api/tvbox/pan-login/{start,status,harvest}` + `DELETE /api/tvbox/pan-login`
 *  · `POST /api/tvbox/pan-cleanup`
 *
 * 三簇共用同一份 `<DATA_DIR>` 下的 cookie 文件，所以放同一个文件（错误码与文案逐字保留）。
 */
import type { FastifyInstance } from 'fastify';
import type { OkResult } from '@yuedu/core/contract';
import type { PanPlatform, TvboxCookies } from '../../tvbox-cookies';
import { loadTvboxCookies, saveTvboxCookies } from '../../tvbox-cookies';
import { cleanupPanWorkspaces, DEFAULT_MIN_AGE_MS } from '../../tvbox-pan-cleanup';
import {
  PAN_PLATFORMS,
  clearPanLogin,
  harvestPanLogin,
  isPanPlatform,
  panLoginStatus,
  startPanLogin,
} from '../../tvbox-pan-login';

export interface TvboxCookieRoutesDeps {
  /** `<DATA_DIR>`（cookies / profile 都在它下面） */
  dataDir: string;
}

export function registerTvboxCookieRoutes(app: FastifyInstance, deps: TvboxCookieRoutesDeps): void {
  const { dataDir: DATA_DIR } = deps;

/**
 * `#893` 网盘 Cookie 配置（夸克/百度/UC）。
 *
 * 立场：**不内置任何账号**，只存用户自己粘贴的登录态；空串 = 未配置
 * （网盘源的详情会如实报「该资源暂无可用网盘链接（需夸克/UC/百度）」）。
 * bySite 的键可以是站点 key 或显示名——用户看到的是名称，必须能按名称配。
 */
/** `#1052` 返回值标注契约形状（以前是裸对象，前端另写一份同名 interface） */
app.get('/api/tvbox/cookies', async (): Promise<TvboxCookies> => loadTvboxCookies(DATA_DIR));

app.put<{ Body: { global?: string; bySite?: Record<string, string>; byPan?: Record<string, string> } }>(
  '/api/tvbox/cookies',
  async (req) => {
    const bySite: Record<string, string> = {};
    for (const [k, v] of Object.entries(req.body?.bySite ?? {})) {
      if (String(k).trim() && String(v ?? '').trim()) bySite[String(k).trim()] = String(v).trim();
    }
    /**
     * `#896` `byPan` 是「扫码登录」写入的按平台 cookie —— **前端保存站点/全局 cookie 时不能把它冲掉**
     * （表单里根本没有这三个字段，旧实现直接覆盖整个文件 ⇒ 用户手改一次全局 cookie，
     *   扫码登录的成果全丢，还得重新扫）。
     */
    const prev = loadTvboxCookies(DATA_DIR);
    const byPan = { ...(prev.byPan ?? {}) };
    for (const [k, v] of Object.entries(req.body?.byPan ?? {})) {
      if (isPanPlatform(k)) {
        if (String(v ?? '').trim()) byPan[k] = String(v).trim();
        else delete byPan[k];
      }
    }
    const data: TvboxCookies = { global: String(req.body?.global ?? '').trim(), bySite, byPan };
    saveTvboxCookies(DATA_DIR, data);
    return { ok: true, ...data } satisfies TvboxCookies & OkResult;
  },
);
}

export function registerTvboxPanLoginRoutes(app: FastifyInstance, deps: TvboxCookieRoutesDeps): void {
  const { dataDir: DATA_DIR } = deps;

/**
 * `#896` 网盘扫码登录（PC 端等效实现）。
 *
 * 三条路由对应一个交互循环，与「源登录」同一套浏览器基建：
 *   start   → 弹出有头 Chromium 打开网盘官网（手机扫码在这只窗口里完成）
 *   status  → 窗口还开着吗 / 该平台有没有存过 cookie
 *   harvest → 从浏览器上下文读 cookie → 白名单校验登录态 → 写 `byPan`
 *
 * 为什么用真浏览器而不是自己调网盘登录 API：见 `tvbox-pan-login.ts` 头注
 * （TVBX Win / FlyTV 两条路都有人走；接口方案随平台改版就失效）。
 */
app.post<{ Body: { platform?: string } }>('/api/tvbox/pan-login/start', async (req, reply) => {
  const platform = req.body?.platform;
  if (!isPanPlatform(platform)) return reply.code(400).send({ error: 'BAD_PLATFORM', platforms: Object.keys(PAN_PLATFORMS) });
  const r = await startPanLogin(platform);
  if (!r.ok) return reply.code(502).send(r);
  return r;
});

app.get<{ Querystring: { platform?: string } }>('/api/tvbox/pan-login/status', async (req, reply) => {
  const platform = req.query?.platform;
  if (!isPanPlatform(platform)) return reply.code(400).send({ error: 'BAD_PLATFORM' });
  return panLoginStatus(platform, DATA_DIR);
});

app.post<{ Body: { platform?: string } }>('/api/tvbox/pan-login/harvest', async (req, reply) => {
  const platform = req.body?.platform;
  if (!isPanPlatform(platform)) return reply.code(400).send({ error: 'BAD_PLATFORM' });
  const r = await harvestPanLogin(platform, DATA_DIR);
  if (!r.ok) return reply.code(502).send(r);
  if (r.saved) app.log.info(`[pan-login] ${r.label} 已登录，cookie 已保存（${r.cookieLen} 字）`);
  return r;
});

/**
 * `#944` **清除网盘登录**（换账号入口）：关窗 + 删浏览器 profile + 从 `byPan` 删除并落盘。
 * 旧语义只关窗 ⇒ 用户「清了还在」：下次扫码复用旧 profile，harvest 读回的还是旧账号 cookie。
 */
app.delete<{ Querystring: { platform?: string } }>('/api/tvbox/pan-login', async (req, reply) => {
  const platform = req.query?.platform;
  if (!isPanPlatform(platform)) return reply.code(400).send({ error: 'BAD_PLATFORM' });
  const r = await clearPanLogin(platform, DATA_DIR);
  app.log.info(`[pan-login] ${platform} 已清除（原 cookie=${r.hadCookie ? '有' : '无'}，profile=${r.profileCleared ? '已删' : '未删'}）`);
  return r;
});
}

export function registerTvboxPanCleanupRoutes(app: FastifyInstance, deps: TvboxCookieRoutesDeps): void {
  const { dataDir: DATA_DIR } = deps;

/**
 * `#912` 播放结束/失败后的网盘转存临时文件清理（两盘一致）。
 *
 * 网盘源把分享转存进自己网盘的 `/TV` 目录；spider jar 的播放路径不清理
 * （详见 `tvbox-pan-cleanup.ts` 头注与 `docs/rounds/2026-12-01-12-pan-transfer-cleanup.md`）。
 * 这里按**平台 + 时间窗**删：只碰 `/TV` 顶层视频、只删早于窗口的、保留最新一个。
 * 默认 30 分钟窗口 = 失败重试 / 换集续播留给用户的时间。
 */
app.post<{ Body: { platform?: string; minAgeMinutes?: number; dryRun?: boolean } }>(
  '/api/tvbox/pan-cleanup',
  async (req, reply) => {
    let platforms: PanPlatform[] | 'all' = 'all';
    const asked = req.body?.platform;
    if (asked != null && asked !== 'all') {
      if (!isPanPlatform(asked)) {
        return reply.code(400).send({ error: 'BAD_PLATFORM', platforms: [...Object.keys(PAN_PLATFORMS), 'all'] });
      }
      platforms = [asked];
    }
    const minAgeMinutes = Number(req.body?.minAgeMinutes ?? DEFAULT_MIN_AGE_MS / 60_000);
    if (!Number.isFinite(minAgeMinutes) || minAgeMinutes < 5 || minAgeMinutes > 7 * 24 * 60) {
      return reply.code(400).send({ error: 'BAD_MIN_AGE', detail: 'minAgeMinutes 取 5~10080' });
    }
    const results = await cleanupPanWorkspaces(platforms, {
      dataDir: DATA_DIR,
      minAgeMs: Math.round(minAgeMinutes * 60_000),
      dryRun: Boolean(req.body?.dryRun),
    });
    const deleted = results.reduce((n, r) => n + r.deleted.length, 0);
    if (deleted) {
      const detail = results.filter((r) => r.deleted.length).map((r) => `${r.platform}=${r.deleted.length}`).join(' ');
      app.log.info(`[pan-cleanup] 已删 ${deleted} 个转存临时文件（${detail}）`);
    }
    return { ok: results.every((r) => r.ok), results };
  },
);
}
