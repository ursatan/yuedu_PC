# 2026-10-18（`#515` 设置页开关 + P1-3 凭证持久化）

用户 2026-10-18 23:32 批准两项：「设置页开关（持久化）」+「P1-3 凭证持久化」。

## 一、设置页开关（不用再设环境变量）

| 层 | 改动 |
|---|---|
| `browser-session` | `setBrowserContextMode(v)` 运行时覆盖（`null` = 跟随 env）；`browserContextEnabled()` 作为**唯一判据**（设置页与路由共用，防口径漂移） |
| `server` | `GET/PUT /api/browser/context`；配置落盘 `data/browser-config.json`（**不污染**引擎 kv）；启动时读配置覆盖 env |
| `web` | `api.ts` 两个函数 + 设置页「服务与网络」分区一个开关（乐观更新，失败回滚） |

路径：**设置 → 服务与网络 → 渲染共享宿主浏览器**。

## 二、P1-3 凭证持久化（消掉「cf_clearance 不能复用」的风险）

**为什么不塞进源 CookieStore**：CookieStore 的接口是 `{get,set,header}`，只存 `name=value`
且 `header()` 会把内容拼进请求头 —— 塞完整 cookie 对象（domain/path/expires）会污染 Cookie 头。

**做法**：存在 `profileDir/ctx-cookies.json`
- 回收前：`Storage.getCookies({browserContextId})` → 过滤成 CDP 认得的字段 → 落盘；
- 下次建 context：`Storage.setCookies({cookies, browserContextId})` 灌回（在导航**之前**，页面首帧就带登录态/clearance）；
- 只在 context 会话生效（独立进程模式本来就有 profile 落盘，不需要）。

⚠️ 只回传 `name/value/domain/path/expires/httpOnly/secure/sameSite/priority/sameParty/sourceScheme/sourcePort`
—— `partitionKey`/`size`/`session` 这类**返回字段**塞回 `setCookies` 会报错。

## 验证

1. **凭证跨会话**（`.tmp-515/ck.mts`）：

```
第一次 cookie: who=persist
killSession（落盘）→ 重建
重建后 cookie: who=persist   ✅
contextId 变了: ✅ 是新 context
```

2. **设置路由**（隔离实例 4017）：

```
初始      {"enabled":false,"persisted":null,"env":false}
PUT true  {"enabled":true}
再 GET    {"enabled":true,"persisted":true,"env":false}
落盘      { "context": true }
重启后    {"enabled":true,...}   ✅ 持久化生效
PUT false {"enabled":false} → 落盘 { "context": false }
```

3. `apps/server` / `apps/web` 的 tsc、`vue-tsc` 全过；bundle 与 web dist 已重建。

## 默认仍然关（有意）

设置页开关的意义就是「让用户自己控制」，所以默认不替用户打开。想用：

**设置 → 服务与网络 → 渲染共享宿主浏览器**（打开即落盘，对新渲染会话生效，已在跑的不受影响）。

⚠️ 仍需真机观察一点：「cookie 能保留」不等于「Cloudflare 一定认这张 clearance」
（CF 还会校验 UA/指纹/IP）。如果开启后撞 CF 的源仍反复要验证，把它关掉即可 ——
开关是即时生效的，不需要重启。
