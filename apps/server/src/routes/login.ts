/**
 * 登录窗 / 源登录 / Cookie 路由簇（批4 C4-12：从 `app.ts` **原样搬移**）。
 *
 * 覆盖（`printRoutes()` 顺序，6 段）：
 *  · 登录窗：`POST/GET/DELETE /api/sources/:id/login/window`、`POST /api/sources/:id/login/harvest`、
 *    `POST /api/sources/:id/login/cookies`（`#456` 内嵌浏览器回传：域过滤/合并/落盘与 harvest 同一套）
 *  · 登录数据：`DELETE /api/sources/:id/login/browser-data`、`DELETE /api/sources/:id/login`
 *  · Cookie 存储：`DELETE /api/cookies`（`#516` 连 `ctx-cookies.json` 一起清）、
 *    `GET/POST /api/sources/:id/cookies`
 *  · 源登录：`GET/POST /api/sources/:id/login`（`#753` B2 子进程求值 + 回落主进程）、
 *    `GET/POST /api/sources/:id/login-info`
 *
 * 为什么不一次注册：这 6 段在 `app.ts` 里被源排序、验证窗、会话、删源、站点定制等段落隔开，
 * 集中注册会改变 `printRoutes()` 顺序（inject 基线含路由树）。
 *
 * 纪律：
 *  · 逐字搬移，判据/状态码/错误码/文案全部保留；
 *  · 敏感字段判定（`isSecretLoginField`：`password` 优先、键名启发式兜底）与
 *    「能否下放子进程」判定（`loginNeedsBrowser` / `shouldOffloadLogin`）原样随本簇搬家 ——
 *    两份判据都必须只有一处实现；
 *  · `batchRunner` / `persistSourceCookies` / 两个落盘文件名由 `app.ts` 注入同一份，
 *    保证与 `#651` 源库、`/api/proxy` 看到的状态一致。
 */
import fs from 'node:fs';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { classifyLoginUrl } from '@yuedu/engine-legado';
import { LOGIN_UI_RENDER_ACTION, harvestHosts, pickLoginCookies } from '@yuedu/core';
import type { EngineHub } from '@yuedu/facade';
import {
  clearLoginBrowserData,
  closeLoginWindow,
  harvestLoginCookies,
  loginWindowStatus,
  openLoginWindow,
} from '../browser-login';
import { browserProfileDir } from '../browser-session';
import { b2ProcessEnabled, batchProcessEnabled, type BatchRunner } from '../batch-runner';
import type { BatchLoginResult } from '../batch-protocol';

export interface LoginRoutesDeps {
  hub: EngineHub;
  /** `<DATA_DIR>`（`browser-profiles` 在它下面） */
  dataDir: string;
  /** `cookies.json` 路径（`YUEDU_COOKIES_FILE` 可覆盖） */
  cookiesFile: string;
  /** `login-info.json` 路径（`YUEDU_LOGIN_INFO_FILE` 可覆盖） */
  loginInfoFile: string;
  /** Cookie 落盘（`app.ts` 的唯一实现：内存态 → 加密落盘） */
  persistSourceCookies(): void;
  batchRunner: BatchRunner;
}

export interface LoginRoutesHandle {
  registerLoginWindow(): void;
  registerLoginBrowserData(): void;
  registerLoginClear(): void;
  registerCookiesClear(): void;
  registerSourceCookies(): void;
  registerSourceLogin(): void;
}

export function createLoginRoutes(app: FastifyInstance, deps: LoginRoutesDeps): LoginRoutesHandle {
const {
  hub, batchRunner, persistSourceCookies,
  dataDir: DATA_DIR,
  cookiesFile: COOKIES_FILE,
  loginInfoFile: LOGIN_INFO_FILE,
} = deps;

/**
 * R123（F-25 二期）：登录判据一律要**完整** raw。
 *
 * `raw_boot` 自 R123 起不含 `loginUrl`/`loginUi`，直接读 `hub.sources.get(id).raw` 会让
 * 「登录页链接」「loginUi 表单」「browser 判据」全部退化成空 ⇒ 登录入口静默失效
 * （桌面端 `yuedu:login` 也走这条 HTTP，所以不是只有 Web 会中招）。
 * 补水是同步单行读库（~0.1 ms），登录本来就是低频人工动作，代价可忽略。
 */
function fullRawOf(id: string): Record<string, unknown> | undefined {
  const s = hub.fullSource(id) ?? hub.sources.get(id);
  return s ? ((s.raw ?? {}) as Record<string, unknown>) : undefined;
}

function registerLoginWindow(): void {
/** 打开交互式登录窗口（人工/安全验证）。同一源重复调用复用同一只浏览器（profile 持久），不会打断正在进行的验证 */
app.post<{ Params: { id: string }; Body: { url?: string } }>('/api/sources/:id/login/window', async (req, reply) => {
  const s = hub.sources.get(req.params.id);
  if (!s) return reply.code(404).send({ error: 'SOURCE_NOT_FOUND' });
  const raw = fullRawOf(req.params.id) ?? {};
  const plan = classifyLoginUrl(raw['loginUrl'], raw['loginUi']);
  // 未显式给 URL 时：登录页链接 > 源站根域名（「只填了网站域名」的源就是这一支）
  const siteRoot = String(raw['bookSourceUrl'] ?? '').split('#')[0] ?? '';
  const fallback = plan.url || siteRoot;
  const url = String(req.body?.url ?? '').trim() || fallback;
  const r = await openLoginWindow({ sourceId: req.params.id, url });
  if (!r.ok) return reply.code(400).send({ ok: false, error: r.error });
  return { ok: true, url: r.url, pid: r.pid, reused: r.reused };
});

/** 登录窗口状态（前端轮询/回显用）：按调试端口探活，服务重启后也能重新接管已开的窗口 */
app.get<{ Params: { id: string } }>('/api/sources/:id/login/window', async (req) => {
  const st = await loginWindowStatus(req.params.id);
  return { id: req.params.id, ...st };
});

/** 抓取登录窗口里的 Cookie → 写进源 CookieStore（人工登录的「自动回传」）。**默认不关窗** */
app.post<{ Params: { id: string }; Body: { hosts?: string[]; close?: boolean } }>(
  '/api/sources/:id/login/harvest',
  async (req, reply) => {
    const s = hub.sources.get(req.params.id);
    if (!s) return reply.code(404).send({ error: 'SOURCE_NOT_FOUND' });
    const raw = fullRawOf(req.params.id) ?? {};
    const plan = classifyLoginUrl(raw['loginUrl'], raw['loginUi']);
    const siteRoot = String(raw['bookSourceUrl'] ?? '').split('#')[0] ?? '';
    const loginUrl = plan.url || siteRoot;
    const hosts = req.body?.hosts?.length
      ? req.body.hosts.map(String)
      : harvestHosts([loginUrl, String(raw['bookSourceUrl'] ?? '')]);
    const h = await harvestLoginCookies(req.params.id, hosts, { close: req.body?.close === true });
    if (!h.ok) return reply.code(400).send({ ok: false, error: h.error });
    const map: Record<string, string> = {};
    for (const c of h.cookies) map[c.name] = c.value;
    if (Object.keys(map).length) hub.mergeSourceCookies(req.params.id, map);
    try {
      persistSourceCookies();
    } catch {
      /* 落盘失败不影响内存态 */
    }
    const cookie = hub.getSourceCookies(req.params.id);
    return {
      ok: Object.keys(map).length > 0,
      count: Object.keys(map).length,
      picked: h.cookies.map((c) => `${c.name}@${c.domain}`),
      hosts,
      total: h.total,
      fromProfile: h.fromProfile === true,
      cookie,
      ...(Object.keys(map).length ? {} : { message: '窗口里没有匹配该域名的 Cookie——确认已在窗口中登录成功' }),
    };
  },
);

/** 关闭登录窗口（不抓取；**profile 保留**，重开即复用登录态） */
app.delete<{ Params: { id: string } }>('/api/sources/:id/login/window', async (req) => {
  await closeLoginWindow(req.params.id);
  return { id: req.params.id, closed: true };
});

/**
 * `#456` **内嵌真浏览器回传 Cookie**（PC 端「应用内登录」的收口）。
 *
 * 为什么必须单开一条：桌面端内嵌 view 的 cookie 在 Electron 的 `persist:src-<id>` partition 里，
 * 而服务端的登录窗 cookie 在**另一只 Chromium 进程**的 profile 里 —— `readCookiesViaCdp` 读不到
 * 桌面端那份，只能由**客户端读出来送过来**。
 * 与 `/login/harvest` 的差别只有「cookie 从哪来」这一步：域过滤（`pickLoginCookies` 双向后缀匹配）、
 * 合并（`hub.mergeSourceCookies`）、落盘（`COOKIES_FILE`）**全部复用同一套**，不新写判据。
 */
app.post<{ Params: { id: string }; Body: { cookies?: Array<{ name?: string; value?: string; domain?: string; path?: string }>; hosts?: string[] } }>(
  '/api/sources/:id/login/cookies',
  async (req, reply) => {
    const s = hub.sources.get(req.params.id);
    if (!s) return reply.code(404).send({ error: 'SOURCE_NOT_FOUND' });
    const raw = fullRawOf(req.params.id) ?? {};
    const plan = classifyLoginUrl(raw['loginUrl'], raw['loginUi']);
    const siteRoot = String(raw['bookSourceUrl'] ?? '').split('#')[0] ?? '';
    const loginUrl = plan.url || siteRoot;
    const hosts = req.body?.hosts?.length
      ? req.body.hosts.map((h) => String(h).trim().toLowerCase()).filter(Boolean)
      : harvestHosts([loginUrl, String(raw['bookSourceUrl'] ?? '')]);
    const all = (req.body?.cookies ?? [])
      .map((c) => ({
        name: String(c?.name ?? '').trim(),
        value: String(c?.value ?? ''),
        domain: String(c?.domain ?? ''),
        path: String(c?.path ?? '/'),
      }))
      .filter((c) => c.name);
    if (!all.length) {
      return reply.code(400).send({ ok: false, error: 'NO_COOKIES', message: '没有收到任何 Cookie（内嵌浏览器里可能还没完成登录）' });
    }
    /**
     * ★ 实测踩到的坑（2026-10-14 首次真机验证就中招）：`pickLoginCookies` 的 `hostMatches` 在
     * **候选为空**时按「全要」处理（那是给「调用方明确要全部」留的口子）。本端点**不能**沿用这个退化：
     * 候选空 = 推导不出该源的域名（源 `bookSourceUrl` 是 `<js>` 这类）⇒ 一旦按「全要」，
     * 会把浏览器里**任意站点**的 cookie（广告/统计域的）写进该源并与源站请求一起发出去。
     * 所以这里显式拒绝：要么由客户端给 `hosts`，要么把源填对域名。
     */
    if (!hosts.length) {
      return reply.code(400).send({
        ok: false,
        error: 'NO_HOSTS',
        message: '推不出该源的域名（登录页与源站地址都取不到 host）——请在请求里显式给 hosts，或先把源的站地址填对',
      });
    }
    const { picked } = pickLoginCookies(all, hosts);
    const map: Record<string, string> = {};
    for (const c of picked) map[c.name] = c.value;
    if (Object.keys(map).length) hub.mergeSourceCookies(req.params.id, map);
    try {
      persistSourceCookies();
    } catch {
      /* 落盘失败不影响内存态 */
    }
    const cookie = hub.getSourceCookies(req.params.id);
    return {
      ok: Object.keys(map).length > 0,
      count: Object.keys(map).length,
      picked: picked.map((c) => `${c.name}@${c.domain}`),
      hosts,
      total: all.length,
      from: 'embedded',
      cookie,
      ...(Object.keys(map).length ? {} : { message: '内嵌浏览器里的 Cookie 都不匹配该源域名——确认已在页面里登录成功' }),
    };
  },
);
}

function registerLoginBrowserData(): void {
/** 清除该源的浏览器登录数据（删 profile 目录；下次需重新登录） */
app.delete<{ Params: { id: string } }>('/api/sources/:id/login/browser-data', async (req) => {
  const removed = await clearLoginBrowserData(req.params.id);
  return { id: req.params.id, removed, profileDir: browserProfileDir(req.params.id) };
});
}

function registerLoginClear(): void {
// 清除登录态（Legado 登录对话框「清除登录信息」）：登录信息 + 登录头 + Cookie 一起清
app.delete<{ Params: { id: string } }>('/api/sources/:id/login', async (req, reply) => {
  const ok = await hub.clearSourceLogin(req.params.id);
  if (!ok) return reply.code(404).send({ error: 'SOURCE_NOT_FOUND' });
  try {
    persistSourceCookies();
    fs.writeFileSync(LOGIN_INFO_FILE, JSON.stringify(hub.exportSourceLoginInfo(), null, 1));
  } catch {
    /* 落盘失败不影响内存态 */
  }
  return { id: req.params.id, cleared: true };
});
}

function registerCookiesClear(): void {
/**
 * `#516` **清空所有源的 Cookie**（设置页「清理缓存与 Cookie」的服务端一半）。
 *
 * 为什么要连渲染凭证一起清：`data/browser-profiles/<profile>/ctx-cookies.json`（`#515` 的 context
 * 凭证）也是「登录态 / CF clearance」的一部分 —— 只清 `cookies.json` 会留下**已经过期的**
 * clearance，下次渲染反而拿它去撞墙。
 */
app.delete('/api/cookies', async () => {
  let cleared = 0;
  // 用导出表遍历（SourceStore 不是 Map，只暴露 get/has/export）
  for (const id of Object.keys(hub.exportSourceCookies())) {
    if (hub.getSourceCookies(id)) {
      hub.setSourceCookies(id, '');
      cleared += 1;
    }
  }
  try {
    fs.mkdirSync(path.dirname(COOKIES_FILE), { recursive: true });
    persistSourceCookies();
  } catch {
    /* 持久化失败不影响内存态 */
  }
  // 渲染上下文里的凭证（`#515`）：逐个删掉，避免残留过期 clearance
  let ctxFiles = 0;
  try {
    const root = path.join(DATA_DIR, 'browser-profiles');
    if (fs.existsSync(root)) {
      for (const d of fs.readdirSync(root)) {
        const f = path.join(root, d, 'ctx-cookies.json');
        if (fs.existsSync(f)) {
          fs.rmSync(f, { force: true });
          ctxFiles += 1;
        }
      }
    }
  } catch {
    /* 目录被占用等：跳过的只是清理力度，不是正确性 */
  }
  return { cleared, ctxFiles };
});
}

function registerSourceCookies(): void {
// 源登录 Cookie（GET 读取 / POST 导入 "a=b; c=d" 或 JSON；持久化 data/cookies.json）

app.get<{ Params: { id: string } }>('/api/sources/:id/cookies', async (req, reply) => {
  if (!hub.sources.has(req.params.id)) return reply.code(404).send({ error: 'SOURCE_NOT_FOUND' });
  return { id: req.params.id, cookie: hub.getSourceCookies(req.params.id) };
});
app.post<{ Params: { id: string }; Body: { cookie?: string } }>(
  '/api/sources/:id/cookies',
  async (req, reply) => {
    const ok = hub.setSourceCookies(req.params.id, String(req.body?.cookie ?? ''));
    if (!ok) return reply.code(404).send({ error: 'SOURCE_NOT_FOUND' });
    try {
      fs.mkdirSync(path.dirname(COOKIES_FILE), { recursive: true });
      persistSourceCookies();
    } catch {
      /* 持久化失败不影响内存态 */
    }
    return { id: req.params.id, cookie: hub.getSourceCookies(req.params.id) };
  },
);
}

function registerSourceLogin(): void {
// 源登录（Legado BaseSource.login）：
//   GET  → 登录形态与当前状态（loginKind / needBrowser / 已存登录信息 / Cookie 条数）
//   POST → 执行登录脚本（body.info 可一并保存账号密码）；服务端跑不了时返回 action='browser'
/**
 * 判断某个登录信息字段是否**敏感**（不下发真值，只在表单里显示「已保存」占位）。
 *
 * 覆盖范围按用户 2026-09-25 的原话：「**账号密码框**用 `*` 代替，非敏感文本原样回填」——
 * 所以**账号类也在内**（它的 `type` 是 `text`，只看 type 会漏），另外把常见的凭据/token/密钥、
 * 以及手机号/邮箱这类身份标识一并算进来。
 *
 * 为什么倾向「宁可多判」：误判成敏感的代价只是「用户少看到一次回填」，
 * 而**漏判的代价是账号密码明文出现在浏览器内存与网络响应里**。两边不对称，所以偏保守。
 *
 * 判定顺序：先看 `uiFields` 的 `type === 'password'`，再按键名启发式
 * （v1 的信息可能是用户手填的、或来自更早的版本，未必有字段定义）。
 */
function isSecretLoginField(name: string, type?: string): boolean {
  if (type === 'password') return true;
  return /密码|口令|账号|帐号|登录名|用户名|user(name)?|account|pass(word|wd)?|pwd|secret|token|credential|凭据|密钥|api[-_]?key|手机号|邮箱|email|phone/i.test(
    name,
  );
}

/**
 * `#753` B2 **下放判据**：这个源的登录脚本能不能只靠 HTTP 跑完？
 *
 * 能（`false`）⇒ 求值搬子进程：`loginUrl` / `loginUi` 的 `@js:` / `<js>`、`java.*` 登录 API 全在
 * 子进程里跑，结果（toast/表单回填/变量袋/Cookie）经 IPC 回来。
 *
 * 不能（`true`）⇒ **留在主进程**，因为它要真浏览器：
 *  · 静态判据 `plan.needBrowser`（`loginUrl` 里 `"browser"` 段）；
 *  · 动态判据：`jsLib` / `loginUrl` / `loginUi` 里出现 `startBrowserAwait`（Legado 的登录脚本
 *    常把「打开浏览器让用户登录」封装在 jsLib 里，静态 `needBrowser` 看不出来）、`webView`、
 *    `getVerificationCode`、`showBrowser` —— 这些 API 的实现在主进程（CDP 会话 / 验证码认领）。
 *
 * 为什么必须挡：子进程**不注入** `webRenderer` / `verificationCode` / Cookie 收割，
 * 这类脚本下放只会得到「登录失败」而主进程完全不知道原因（静默劣化）。
 */
const BROWSER_LOGIN_API = /\b(startBrowserAwait|startBrowser|showBrowser|openBrowser|webView|getVerificationCode)\b/;
function loginNeedsBrowser(raw: Record<string, unknown>): boolean {
  try {
    if (classifyLoginUrl(raw['loginUrl'], raw['loginUi']).needBrowser) return true;
  } catch {
    /* 分类失败按「需要主进程」更安全 */
    return true;
  }
  const scripts = [raw['jsLib'], raw['loginUrl'], raw['loginUi']]
    .map((v) => (typeof v === 'string' ? v : ''))
    .join('\n');
  return BROWSER_LOGIN_API.test(scripts);
}

/**
 * `#753` B2：在子进程执行登录，并把「该源运行时状态」**只同步进主进程内存**。
 *
 * 单写者：落盘（`kv.json` 的 `login-info:*` / `source-var:*`、`cookies.json`）已由子进程以
 * `kv-write` / `cookie-write` 发起、主进程执行 —— 这里**绝不**再 `storage.set` / `persistSourceCookies()`。
 */
async function loginInBatch(
  sourceId: string,
  opts: { info?: Record<string, unknown>; action?: string; loginState?: string; loginForm?: string },
): Promise<Awaited<ReturnType<typeof hub.login>>> {
  const out = (await batchRunner.login({ sourceId, opts })) as BatchLoginResult;
  hub.setSourceLoginInfo(sourceId, out.loginInfo ?? {}, { persist: false });
  hub.setSourceVariable(sourceId, String(out.variable ?? ''), { persist: false });
  // Cookie 的**清空**走 `cookie-write`（null）；这里只做内存补值，避免登录失败时把已有 Cookie 冲掉
  if (out.cookie) hub.setSourceCookies(sourceId, out.cookie);
  return out.login as Awaited<ReturnType<typeof hub.login>>;
}

/** 是否满足「纯 HTTP 登录 + B2 开关 + B1 子进程可用」三条件 */
function shouldOffloadLogin(raw: Record<string, unknown>): boolean {
  return b2ProcessEnabled() && batchProcessEnabled() && !loginNeedsBrowser(raw);
}

app.get<{ Params: { id: string } }>('/api/sources/:id/login', async (req, reply) => {
  const s = hub.sources.get(req.params.id);
  if (!s) return reply.code(404).send({ error: 'SOURCE_NOT_FOUND' });
  const raw = s.raw as Record<string, unknown>;
  const plan = classifyLoginUrl(raw['loginUrl'], raw['loginUi']);
  const cookie = hub.getSourceCookies(req.params.id);
  const loginInfo = await hub.loadSourceLoginInfo(req.params.id);
  const loginHeader = await hub.loadSourceLoginHeader(req.params.id);
  /**
   * 登录信息**回填策略**（用户 2026-09-25 决策：「账号密码框用 `*` 代替，非敏感文本原样回填」）。
   *
   * · 非敏感字段 → 放进 `loginInfo` **原样下发**（设备名/接口地址这类，不回填就没意义）；
   * · 敏感字段 → 只把**键名**放进 `loginInfoMasked`，真值**永不出服务端** ——
   *   前端据此在输入框显示「已保存（•），留空则不修改」占位（原设计「值不下发」的安全属性保留）。
   *
   * 敏感判定优先用 `uiFields` 的 `type === 'password'`，否则按键名启发式（见 `isSecretLoginField`）。
   */
  /**
   * `#423` **脚本型 `loginUi` 在打开对话框时就渲染**（用户报 18AV「登录界面表单仍然未正确加载」）。
   *
   * `classifyLoginUrl` 只能解析**静态数组**形态的 `loginUi`；`@js:`/`<js>` 形态被判成
   * `uiIsScript=true`、`fields=[]` ⇒ 前端只显示一句「该源登录界面由脚本动态生成，直接点『登录』执行」
   * —— **空表单**，必须先手点一次「登录」才出现行；上游 Legado 是**打开即渲染**。
   *
   * 这里用一个显式伪动作让引擎**只求值 `loginUi`**：不执行任何登录脚本、不写状态（读接口零副作用，
   * 判据见 core `LOGIN_UI_RENDER_ACTION`）。渲染失败保持空 ⇒ 前端仍显示原提示，不静默变脸。
   */
  let uiFields = plan.fields;
  if (plan.uiIsScript) {
    // R123：`loginUi` 已不在启动读表里 ⇒ 用上面补水后的完整 raw
    const rawLogin = raw;
    try {
      /**
       * `#753` B2：脚本型 `loginUi` 的渲染（可能要跑几十 KB 的 JS）也走子进程；
       * 需要浏览器的源仍留主进程（判据见 `loginNeedsBrowser`）。
       * 子进程失败 ⇒ 回落主进程再渲染一次（GET 是读接口，宁可慢也不给空表单）。
       */
      let rendered: Awaited<ReturnType<typeof hub.login>> | null = null;
      if (shouldOffloadLogin(rawLogin)) {
        try {
          rendered = await loginInBatch(req.params.id, { action: LOGIN_UI_RENDER_ACTION });
        } catch (e) {
          console.warn(`[batch] 登录界面渲染子进程失败，回落主进程：${e instanceof Error ? e.message : String(e)}`);
        }
      }
      rendered ??= await hub.login(req.params.id, { action: LOGIN_UI_RENDER_ACTION });
      if (rendered.fields?.length) uiFields = rendered.fields;
    } catch {
      /* 渲染失败 → 保持空（前端原提示），不把 GET 打挂 */
    }
  }
  /** 敏感判定**优先用实际渲染出的行**的 `type === 'password'`（渲染前空 ⇒ 副作用同旧） */
  const fieldTypeOf = new Map((uiFields ?? []).map((f) => [String(f.name), String(f.type)] as const));
  const loginInfoPublic: Record<string, string> = {};
  const loginInfoMaskedKeys: string[] = [];
  for (const [k, v] of Object.entries(loginInfo)) {
    if (isSecretLoginField(k, fieldTypeOf.get(k))) loginInfoMaskedKeys.push(k);
    else loginInfoPublic[k] = v;
  }
  return {
    id: req.params.id,
    kind: plan.kind,
    needBrowser: plan.needBrowser,
    url: plan.url || null,
    /** loginUi 行（text/password 表单 + button/toggle 动作）；脚本型已在上面渲染好（`#423`） */
    uiFields,
    uiIsScript: plan.uiIsScript,
    /** 是否存在 `login()` 登录脚本：决定前端按钮文案（「保存并登录」 vs 仅「保存登录信息」） */
    hasLoginScript: Boolean(String(plan.js ?? '').trim()),
    /** 已保存登录信息里的**非敏感字段**（原样回填表单 —— 用户 2026-09-25 决策） */
    loginInfo: loginInfoPublic,
    /** 有值但**不下发真值**的敏感字段键名（前端输入框显示「已保存（•），留空则不修改」） */
    loginInfoMasked: loginInfoMaskedKeys,
    /** 已保存的登录信息键名（保留：前端「信息：账号/密码」这类只读展示在用） */
    loginInfoKeys: Object.keys(loginInfo),
    hasLoginInfo: Object.keys(loginInfo).length > 0,
    // LoginUiV2：前端看到它就知道「行要等 loginUi(state) 渲染出来」（不是空表单，也不要提示去写表单）
    uiV2: plan.uiV2 === true,
    loginHeaderKeys: loginHeader ? Object.keys(JSON.parse(loginHeader) as Record<string, unknown>) : [],
    hasCookie: !!cookie,
    cookieCount: cookie ? cookie.split(';').filter((x) => x.includes('=')).length : 0,
  };
});

app.post<{
  Params: { id: string };
  Body: {
    info?: Record<string, unknown>;
    action?: string;
    /** LoginUiV2 会话状态（回传引擎，别在服务端解释） */
    loginState?: string;
    /** LoginUiV2 表单快照 JSON（`{key: value}`），动作脚本的第三参 */
    loginForm?: string;
  };
}>('/api/sources/:id/login', async (req, reply) => {
  if (!hub.sources.has(req.params.id)) return reply.code(404).send({ error: 'SOURCE_NOT_FOUND' });
  // R123：登录脚本要完整 raw（`loginUrl`/`loginUi`/`jsLib` 都不在启动读表里）
  const rawLogin = fullRawOf(req.params.id) ?? {};
  /**
   * `#753` B2：纯 HTTP 登录脚本 → 子进程求值（主线程不再被几十 KB 的登录 JS / 同步 HTTP 拖住）。
   * 子进程失败 ⇒ **回落主进程**（登录是用户点按钮的显式动作，宁可多跑一次也不能给假失败）。
   *
   * ★ 落盘分工：`handledByBatch=true` 时子进程已经用 `kv-write` / `cookie-write` 发起过写入，
   * 本路由**不再**自己 `persistSourceCookies()` / `setSourceLoginInfo()` —— 同一键只有一条写入发起路径。
   */
  let handledByBatch = false;
  let result: Awaited<ReturnType<typeof hub.login>> | null = null;
  if (shouldOffloadLogin(rawLogin)) {
    try {
      result = await loginInBatch(req.params.id, {
        info: req.body?.info,
        action: req.body?.action,
        loginState: req.body?.loginState,
        loginForm: req.body?.loginForm,
      });
      handledByBatch = true;
    } catch (e) {
      console.warn(`[batch] 登录子进程失败，回落主进程：${e instanceof Error ? e.message : String(e)}`);
    }
  }
  result ??= await hub.login(req.params.id, {
    info: req.body?.info,
    action: req.body?.action,
    loginState: req.body?.loginState,
    loginForm: req.body?.loginForm,
  });
  if (!handledByBatch) {
    // 登录脚本写入的 Cookie 落盘（与 /cookies 端点同一份存储）
    if (result.cookie) {
      try {
        fs.mkdirSync(path.dirname(COOKIES_FILE), { recursive: true });
        persistSourceCookies();
      } catch {
        /* 持久化失败不影响内存态 */
      }
    }
    if (req.body?.info) {
      try {
        fs.mkdirSync(path.dirname(LOGIN_INFO_FILE), { recursive: true });
        fs.writeFileSync(LOGIN_INFO_FILE, JSON.stringify(hub.exportSourceLoginInfo(), null, 1));
      } catch {
        /* 同上 */
      }
    }
  } else if (req.body?.info) {
    // 旧镜像文件（启动时会载回）仍由主进程刷新；KV 的权威写入已由子进程发起
    try {
      fs.mkdirSync(path.dirname(LOGIN_INFO_FILE), { recursive: true });
      fs.writeFileSync(LOGIN_INFO_FILE, JSON.stringify(hub.exportSourceLoginInfo(), null, 1));
    } catch {
      /* 同上 */
    }
  }
  return { id: req.params.id, ...result };
},
);

// 源登录信息（账号/密码）读写——免浏览器登录脚本靠 source.getLoginInfoMap() 读取
app.get<{ Params: { id: string } }>('/api/sources/:id/login-info', async (req, reply) => {
  if (!hub.sources.has(req.params.id)) return reply.code(404).send({ error: 'SOURCE_NOT_FOUND' });
  return { id: req.params.id, info: hub.getSourceLoginInfo(req.params.id) };
});
app.post<{ Params: { id: string }; Body: { info?: Record<string, unknown> } }>(
  '/api/sources/:id/login-info',
  async (req, reply) => {
    const ok = hub.setSourceLoginInfo(req.params.id, req.body?.info ?? {});
    if (!ok) return reply.code(404).send({ error: 'SOURCE_NOT_FOUND' });
    try {
      fs.mkdirSync(path.dirname(LOGIN_INFO_FILE), { recursive: true });
      fs.writeFileSync(LOGIN_INFO_FILE, JSON.stringify(hub.exportSourceLoginInfo(), null, 1));
    } catch {
      /* 持久化失败不影响内存态 */
    }
    return { id: req.params.id, info: hub.getSourceLoginInfo(req.params.id) };
  },
);
}

return {
  registerLoginWindow, registerLoginBrowserData, registerLoginClear, registerCookiesClear,
  registerSourceCookies, registerSourceLogin,
};
}
