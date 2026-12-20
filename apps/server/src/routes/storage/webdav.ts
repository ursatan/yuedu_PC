/**
 * 系统代理 / WebDAV 同步路由簇（`#386` · `#208`；批4 C4-10：从 `app.ts` **原样搬移**）。
 *
 * 覆盖（`printRoutes()` 顺序，2 段）：
 *  · `#386` 系统代理：`GET/PUT /api/network-proxy`、`GET /api/network-proxy/active`
 *  · `#208` WebDAV：`GET/PUT/DELETE /api/webdav`、`POST /api/webdav/{test,sync}`
 *
 * 纪律：`mergeWebDavPassword`（空密码沿用已存密码）**PUT 与 test 共用同一份**的实现原样保留
 * ——两个端点各写一遍就是「保存成功但测试永远失败」那个已修缺陷的复发路径。
 */
import type { FastifyInstance, FastifyReply } from 'fastify';
import type { NetworkProxyState, WebDavCheckOutcome, WebDavState, WebDavSyncReport } from '@yuedu/core/contract';
import type { UserDataStore } from '@yuedu/core';
import { applySystemProxy, systemProxyState, validateProxyUrl, validateWebDavConfig } from '@yuedu/core';
import { clampBackupKeep, syncBookProgress } from '../../webdav-sync';
import type { WebDavConfigStore } from '../../webdav-sync';
// `#R36`：代理地址可能带 `?token=` 之类的查询串 ⇒ 落日志前打码
import { maskUrlQuery } from '../../proxy-failure-log';

export interface WebdavRoutesDeps {
  webdavConfig: WebDavConfigStore;
  /** 取用户数据存储；不可用时回 503 并返回 null（`app.ts` 的唯一实现） */
  userStoreOr503(reply: FastifyReply): Promise<UserDataStore | null>;
  loadNetworkProxyConfig(): { enabled: boolean; url: string };
  saveNetworkProxyConfig(cfg: { enabled: boolean; url: string }): void;
}

export interface WebdavRoutesHandle {
  registerNetworkProxy(): void;
  registerWebdav(): void;
}

export function createWebdavRoutes(app: FastifyInstance, deps: WebdavRoutesDeps): WebdavRoutesHandle {
const { webdavConfig, userStoreOr503, loadNetworkProxyConfig, saveNetworkProxyConfig } = deps;

function registerNetworkProxy(): void {
// `#386` 系统代理开关（设置页「服务与网络」）：GET 回显 / PUT 保存并即时生效
app.get('/api/network-proxy', async (): Promise<NetworkProxyState> => loadNetworkProxyConfig());

app.put<{ Body: { enabled?: boolean; url?: string } }>('/api/network-proxy', async (req, reply) => {
  const b = req.body ?? {};
  const enabled = b.enabled === true;
  const url = typeof b.url === 'string' ? b.url.trim() : '';
  // URL 语法预检（人话报错回设置页；空 = 环境变量模式，合法）
  const v = validateProxyUrl(url);
  if (!v.ok) return reply.code(400).send({ error: 'BAD_PROXY_URL', detail: v.error });
  const r = applySystemProxy(enabled, url);
  if (!r.ok) return reply.code(400).send({ error: 'APPLY_FAILED', detail: r.error });
  const cfg = { enabled, url } satisfies NetworkProxyState;
  saveNetworkProxyConfig(cfg);
  console.log(`[yuedu] 系统代理${enabled ? `开启：${url ? maskUrlQuery(url) : '(环境变量)'}` : '关闭'}`);
  return cfg;
});

/** 实际生效状态（诊断用：与用户配置分开——apply 失败时两者不同） */
app.get('/api/network-proxy/active', async (): Promise<NetworkProxyState> => systemProxyState());
}

function registerWebdav(): void {
/** 当前状态（**密码已被抹掉**：`config.password` 恒为空串，只有 `hasPassword`） */
app.get('/api/webdav', async (): Promise<WebDavState> => webdavConfig.state());

/**
 * 「新密码为空 ⇒ 沿用已存密码」的合并。
 *
 * ★★ **PUT 与 test 必须共用这一份**（`#298` 探针抓出来的真缺陷）。
 * 背景：界面回显的密码**恒为空串**（`publicWebDavConfig` 抹掉的，回显密码是安全事故），
 * 所以下面这两种**日常动作**都会带着空密码过来：
 *   · 只改了「同步开关/子目录」就点保存；
 *   · 保存完之后点「测试连接」（表单里的密码框本来就是空的）。
 * 原先只有 PUT 做了合并 ⇒ 用户的体验是「保存成功，但测试连接永远失败」，
 * 而且报的还是「密码不能为空」—— 被前端归到「连不上这个地址（DNS/端口/证书）」，
 * 与真因完全不符（**这就是「同一判据写侧读侧各写一遍必然漂移」的实例**）。
 * ⇒ 抽成一份，两个端点都用；要改密码必须真的填一个新值。
 */
function mergeWebDavPassword(raw: unknown): unknown {
  const prev = webdavConfig.getConfig();
  if (!prev || typeof raw !== 'object' || raw === null) return raw;
  return (raw as Record<string, unknown>)['password'] ? raw : { ...(raw as object), password: prev.password };
}

/**
 * 保存配置。body 形态都收：配置本体 / `{config}` / `{config, syncProgress}` /
 * `{backupKeep}`（`B7` ④ 可单独改保留份数）。
 * 空密码的合并见 `mergeWebDavPassword`。
 */
app.put<{ Body: unknown }>('/api/webdav', async (req, reply) => {
  const body = (req.body ?? {}) as Record<string, unknown>;
  // `B7` ④：只改保留份数时允许 body 不带 config，沿用已存配置。
  // ⚠️ 不能只判「有没有 config 键」：本端点历来也收**裸配置**（body 直接是 url/username/…），
  // 那种形态要照旧走校验，否则老调用方会「保存成功但什么都没改」。
  const hasConfigKeys = ['url', 'username', 'password', 'dir', 'authEncoding'].some((k) => body[k] !== undefined);
  const raw = (body['config'] !== undefined ? body['config'] : body) as unknown;
  const prev = webdavConfig.getConfig();
  const onlyKeep = body['config'] === undefined && !hasConfigKeys && prev !== null;
  const merged = onlyKeep ? prev : mergeWebDavPassword(raw);
  const v = validateWebDavConfig(merged);
  if (!v.ok) return reply.code(400).send({ error: 'WEBDAV_CONFIG_INVALID', message: v.error });
  const syncProgress = body['syncProgress'] === undefined ? webdavConfig.syncProgressEnabled() : body['syncProgress'] !== false;
  const keep = body['backupKeep'] === undefined ? undefined : clampBackupKeep(body['backupKeep']);
  webdavConfig.put(v.config, syncProgress, keep);
  return webdavConfig.state() satisfies WebDavState;
});

/** 删除配置（连带关闭同步） */
app.delete('/api/webdav', async (): Promise<WebDavState> => {
  webdavConfig.del();
  return webdavConfig.state();
});

/**
 * 「测试连接」。body 可带 `config` 试一份尚未保存的配置；不带则试当前配置。
 * ⚠️ **失败也回 200**（`{ok:false,kind,detail}`）—— 语义是「报告结果」，不是「提交失败」；
 * 回 4xx/5xx 会让前端把它当网络错误，用户就看不到「密码不对」还是「连不上」。
 */
app.post<{ Body: { config?: unknown } }>('/api/webdav/test', async (req, reply) => {
  const body = (req.body ?? {}) as { config?: unknown };
  let cfg = webdavConfig.getConfig();
  if (body.config !== undefined) {
    // ★ 与 `PUT /api/webdav` 同一份空密码合并（见 `mergeWebDavPassword`）：
    //   界面回显的密码是空的，不合并的话「保存后点测试」必然报「密码不能为空」。
    const v = validateWebDavConfig(mergeWebDavPassword(body.config));
    if (!v.ok) return reply.code(400).send({ error: 'WEBDAV_CONFIG_INVALID', message: v.error });
    cfg = v.config;
  }
  if (!cfg) return { ok: false, kind: 'unconfigured', detail: '还没填账号密码' } satisfies WebDavCheckOutcome;
  const { WebDavClient } = await import('@yuedu/facade');
  const outcome = await new WebDavClient(cfg).check();
  return outcome satisfies WebDavCheckOutcome;
});

/**
 * 同步一次阅读进度。`?pull=1` ⇒ 只拉不传。
 * 失败分两类：配置类（400/409）与远端类（502），**响应体里都带 `message`**。
 */
app.post<{ Querystring: { pull?: string } }>('/api/webdav/sync', async (req, reply) => {
  const store = await userStoreOr503(reply);
  if (!store) return;
  try {
    const report = await syncBookProgress(store, webdavConfig, { downloadOnly: req.query.pull === '1' });
    return report satisfies WebDavSyncReport;
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    const code = /还没配置|已关闭/.test(msg) ? 409 : 502;
    return reply.code(code).send({ error: 'WEBDAV_SYNC_FAILED', message: msg });
  }
});
}

return { registerNetworkProxy, registerWebdav };
}
