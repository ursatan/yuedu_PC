/**
 * R76（D-13 第二档 S1.2）：`cookie` 桩的**工厂版**（真 TS）。
 *
 * ## 为什么全部走 RPC
 * 类CA（2026-10-26）：worker 里的 Map 既不影响任何一次请求（引擎注入头读的是宿主的
 * `ctx.cookies`），也不跨 eval 存活 —— 曾经的实现就是这样一个本地 Map，于是
 * `cookie.setCookie` 成了静默 no-op（Proxy 兜底返回空串），实测「笔趣阁·恋爱呀」设了
 * `waf_challenge` 也没带上，第二次请求仍 503、搜索 0 条。
 * 语料用量：`setCookie` 16 源 / `getCookie` 33 源 / `removeCookie` 71 源。
 *
 * ## 与宿主 L1 的关系
 * 简写 `get` / `set` / `remove` 与 Legado 的 `getCookie` / `setCookie` / `replaceCookie` /
 * `removeCookie` 统统走 RPC，判据与落点复用宿主那份（`selector/js.ts` 的 `makeCookieStub`），
 * 两边必须**零漂移**。改这里先看 L1。
 *
 * ## 为什么保留 Proxy 兜底
 * 源脚本会调 `cookie.xxx()` 任意名字（上游 `CookieStore` 面比我们实现的大）。兜底 `() => ''`
 * 与旧行为逐字一致 —— 这不是新设计，是**保持现状**。未知成员的可见性由
 * `worker-stub-contract`（D8）与语料回归兜，不靠这里抛错。
 */
import type { CookieStub, CookieStubDeps } from './worker-types';

/** 由模板提供（函数声明提升 ⇒ 装配行写在哪里都能调用） */
function createWorkerCookieStub(deps: CookieStubDeps): CookieStub {
  const rpc = deps.rpc;
  const impl: Record<string, unknown> = {
    get: (k: unknown) => String(rpc('getCookie', { key: String(k) }) ?? ''),
    set: (k: unknown, v: unknown) => {
      rpc('cookieSet', { cookie: String(k) + '=' + String(v == null ? '' : v) });
    },
    remove: (k: unknown) => {
      rpc('cookieRemoveKey', { key: String(k) });
    },
    header: () => String(rpc('getCookie', {}) ?? ''),
    getCookie: (_url: unknown) => String(rpc('getCookie', {}) ?? ''),
    setCookie: (_url: unknown, ck: unknown) => {
      rpc('cookieSet', { cookie: String(ck == null ? '' : ck) });
    },
    replaceCookie: (_url: unknown, ck: unknown) => {
      rpc('cookieSet', { cookie: String(ck == null ? '' : ck) });
    },
    removeCookie: () => {
      rpc('cookieClear', {});
    },
    getKey: (_url: unknown, key: unknown) => String(rpc('getCookie', { key: String(key) }) ?? ''),
    // [#410] cookie.setWebCookie(url, cookie)：回宿主写**源级 CookieStore**
    // （与 L1 的 makeCookieStub.setWebCookie 同一判据 + 同一落点；判据唯一实现在
    //  宿主 selector/web-cookie.ts，worker 只发 RPC）。
    setWebCookie: (url: unknown, cookie: unknown) => {
      rpc('cookieSetWeb', { url: String(url == null ? '' : url), cookie: String(cookie == null ? '' : cookie) });
      return '';
    },
  };
  return new Proxy(impl, {
    get: (t, p) => (p in t ? (t as Record<string, unknown>)[String(p)] : () => ''),
  }) as unknown as CookieStub;
}

/**
 * 本文件里没有调用点（由模板的装配行调用）⇒ 用一条纯类型声明让 `noUnusedLocals` 认可，
 * **不发射任何代码**。
 */
declare const __yueduWorkerPartsSurfaceCookie: readonly [typeof createWorkerCookieStub];
