# 2026-11-02-17 · `#732` RSS 外链 jsLib 本地镜像 / 离线缓存（Movieffm 定性 + 落地）

> 编号：`rounds-index --next` 本轮返回 **`#732`**（`#731` 已被另一会话占用：backlog 第 88 行「验证→收割三断点」，见 §6 冲突说明）。
> 写权限：`packages/core/src/net/{jslib-mirror.ts,index.ts}`、`packages/core/src/selector/js.ts`（仅镜像相关行）、
> `packages/engine-rss/src/{env.ts,env.test.ts}`、`packages/engine-legado/src/engine.ts`、对应测试、`data/jslib-mirror/**`、本文档。
> **未改** `docs/live/backlog.md`；**未改**他人正在写的 `apps/server/**`、`packages/facade/**`、`packages/core/src/diag/**`、
> `packages/core/src/contract/engine.ts`。
> 用户 `3000` 未动；验证实例 `31231` 已停。

## 一句话结论

**根因不是代理、不是 UA/Referer、不是 TLS/JA3 指纹，而是 `qyyuapi.com` 在本机直连极不稳定**
（Cloudflare 出口线路抖动，失败全部发生在 TCP/TLS 阶段、无任何状态码）。

因此按「镜像/离线为主路径」落地：`data/jslib-mirror/<host>/<path…>` 统一出口（**先镜像 → 未命中回源 → 成功回写**），
覆盖 jsLib 预下载、`loginUrl`/`sortUrl` 的 `Reload(url)`、`java.head` 的 etag 探测。
放入用户下载的 3 个文件后，**引擎对 5 个外链脚本全部命中镜像**，`URL 非法` 消失。

**但 Movieffm 仍出不了条目**：列表源站本身不可达（见 §3.2），属站点侧拦截，不是外链 JS 下载问题。

---

## 1. 定性：同一台机器的对照实测

### 1.1 观测表

| # | 观测项 | 结果 |
|---|---|---|
| 1 | `Resolve-DnsName qyyuapi.com` | A `104.21.63.182`、`172.67.171.154`；AAAA `2606:4700:3033::ac43:ab9a`、`2606:4700:3036::6815:3fb6`（Cloudflare） |
| 2 | 系统代理（`HKCU\…\Internet Settings`） | `ProxyEnable=0`；`ProxyServer=127.0.0.1:31181` 但**该端口无监听**、无本地代理进程 |
| 3 | 环境变量 | 无 `HTTP_PROXY` / `HTTPS_PROXY` / `ALL_PROXY` |
| 4 | 本仓网络配置 | `data/network-proxy.json` 不存在；无 `YUEDU_HTTP_PROXY` 生效 |
| 5 | `curl.exe -I -m 20 loginUrl.js` | 首次 **200**（~1.4s），随后同命令 **20s 超时** |
| 6 | `curl.exe -m 30 -o NUL loginUrl.js` | **30s 超时**，仅收到 **3,246 B**（连接建立但传输中途挂死） |
| 7 | `curl.exe -4 common.js` | **200** · **179,699 B** · **8.16s** |
| 8 | `curl.exe -6 common.js` | **200** · **179,699 B** · **9.21s** |
| 9 | Node `https.request`（4 URL × fam 0/4/6 × 2 轮 = 24 次） | **8 次 200**，其余 timeout / ECONNRESET；`fam=0`（IPv6-first）多次 **30~50s** 超时；`fam=4` 成功 5/8；`fam=6` 成功 2/8 |
| 10 | Node 全局 `fetch`（undici，`autoSelectFamily=true`） | **0/4 成功**，每次约 **10.6~11.1s** 报 `fetch failed`（10s connectTimeout 打满） |
| 11 | 浏览器 UA + `Referer: https://www.movieffm.net/` + HTTP/1.1 | **20s 超时**、**0 B**（不是 UA/Referer 门槛） |
| 12 | 失败响应特征 | 全部**无 HTTP 状态码**（`code=000` / `code=20` curl 超时），不是 403/404/5xx |

### 1.2 判定表（哪种条件通、哪种不通）

| 假设 | 实测 | 判定 |
|---|---|---|
| **代理未接管** | 系统代理关闭且端口无监听；无代理环境变量；`curl --proxy 127.0.0.1:31181` 直接连接失败（无进程） | ❌ **不成立**（没有可用的本地代理可接管） |
| **TLS / JA3 / SNI 指纹** | 带浏览器 UA + Referer + HTTP/1.1 仍超时，且失败**无状态码**（连 TLS 握手后的响应都没有） | ❌ 不成立（指纹门槛会以 403/挑战页回，不会静默挂死） |
| **UA / Referer 校验** | 同上，0 B | ❌ 不成立 |
| **IP 频控** | `curl -4` / `curl -6` 均出现 200（同 IP），失败时也无 429/403 | ❌ 不是主因 |
| **线路抖动（连接建立后挂死）** | 同一 URL 首测 200、30s 复测超时；`-4`/`-6` 都能通但耗时 8~9s；`https.request` 8/24 成功 | ✅ **根因** |

> 结论：**「本机 ↔ Cloudflare LAX 出口」的直连质量不稳定**（不是被拒绝，而是连接/传输挂死）。
> 任何「多试几次」的策略（`#636` 重试 + `#708` 预算）都只能碰运气，**镜像/离线才是主路径**。
> 这也是为什么不复制浏览器 JA3（`C` 分支不适用）：目标站点并没有判定指纹。

---

## 2. 落地：外链脚本本地镜像 / 离线缓存

### 2.1 目录约定

| 项 | 约定 |
|---|---|
| 默认根 | `data/jslib-mirror/`（跟随 `YUEDU_DATA_DIR`） |
| 覆盖根 | `YUEDU_JSLIB_MIRROR_DIR=<dir>` |
| 关闭开关 | `YUEDU_JSLIB_MIRROR=0`（`false`/`off`/`no`/`disable` 同义） |
| 映射 | `<host>/<pathname>`，例如 `https://qyyuapi.com/dy/js/Movieffm/loginUrl.js` → `qyyuapi.com/dy/js/Movieffm/loginUrl.js` |
| query | 追加 `.__q<sha8>`（同路径不同查询串不互相覆盖） |
| 空 path | `index.js` |
| 旁挂元数据 | `<文件>.meta.json`：`url` / `fetchedAt` / `bytes` / `sha256` / `source`（`network`=引擎回写，`manual`=手工放置） |
| 校验口径 | 有 meta ⇒ 校验 `bytes + sha256`，不一致**按未命中回源**；无 meta（用户直接丢文件）⇒ **信任内容**；空文件 ⇒ 未命中 |
| 路径安全 | 逐段净化（拒绝 `..`、Windows 保留名、非法字符），并二次校验落在镜像根内 |

### 2.2 接入点（一个实现、多处共用）

| 出口 | 位置 | 行为 |
|---|---|---|
| 唯一实现 | `packages/core/src/net/jslib-mirror.ts` | `readJsMirror` / `writeJsMirror` / `jsMirrorEtag` / `jsMirrorRoot` / `jsMirrorRelPath` / `jsMirrorEnabled` |
| RSS 异步预下载 | `packages/engine-rss/src/env.ts` `primeJsLib` | 内存 → **镜像** → 持久层 `jslib:<md5>` → 失败负缓存 → 网络；网络成功回写镜像 |
| RSS 同步兜底 | 同上 `resolveJsLib` | 内存 → **镜像** → `curlSyncFetch` → 成功回写 |
| 阅读引擎 | `packages/engine-legado/src/engine.ts` `primeJsLibCached` / `resolveLib` | 同上（优先于持久层，手工更新镜像立即生效） |
| L1 `java.cacheFile` | `packages/core/src/selector/js.ts` | **镜像 → 文件层 → 网络**；网络成功回写 |
| L1 `java.importScript(url)` | 同上 | **镜像 → 文件层 → 网络**；空内容 notice 带「本地镜像未命中」 |
| worker RPC `importScript`/`cacheFile` | 同上 | 文件层命中后**镜像优先**（排在「重试 + 预算」之前）；网络成功回写 |
| `java.head`（L1 + worker） | 同上 | 镜像命中 ⇒ 合成响应：`etag = 内容 sha256`、`x-yuedu-mirror:1`、`code=200`，**零网络**（不再吃 8~20s HEAD 超时） |

### 2.3 日志口径（失败不再只有 `HTTP 0 空响应`）

| 场景 | 日志 |
|---|---|
| 命中镜像 | `[jslib-mirror] 命中本地镜像：qyyuapi.com/dy/js/Movieffm/loginUrl.js ← https://…` |
| 网络成功回写 | `[jslib-mirror] 已回写镜像（network）：… ← https://…` |
| 镜像损坏 | `[jslib-mirror] 镜像与 .meta.json 不一致（bytes …≠… 或 sha256 不符），按未命中回源：<rel>` |
| 两者都失败 | `[rss] jsLib 预下载失败（本地镜像未命中；网络：请求超时（>12000ms）），按无该库处理：<url>` |
| worker 失败 | `… 本地镜像未命中；网络：第 1 次：HTTP 0 空响应；第 2 次：aborted …` |

---

## 3. 验证

### 3.1 镜像素材（用户 3 个 + 运行期发现的 1 个）

| URL | 落盘路径（相对 `data/jslib-mirror/`） | 字节 | sha256（前 8） | 来源 |
|---|---|---|---|---|
| `…/dy/js/Movieffm/loginUrl.js` | `qyyuapi.com/dy/js/Movieffm/loginUrl.js` | 8,901 | `67f8dd1d` | 用户浏览器下载 |
| `…/dy/js/Movieffm/sortUrl.js` | `qyyuapi.com/dy/js/Movieffm/sortUrl.js` | 21,592 | `44bd3c31` | `https.request` 多族重试下载 |
| `…/dy/js/Movieffm/jsLib.js` | `qyyuapi.com/dy/js/Movieffm/jsLib.js` | 2,295 | `44e9401b` | 用户浏览器下载 |
| `…/js/common.js` | `qyyuapi.com/js/common.js` | 179,699 | `f3b615ef` | 用户浏览器下载 |
| `https://qyyuapi.com/de.js` | `qyyuapi.com/de.js` | 7,399 | `3822b59e` | **运行期第 4 个依赖**：引擎首次抓到后回写，本轮已纳入镜像 |

> `de.js` 不在用户提供的三份里：`sortUrl.js` 求值时还会 `Reload('…/de.js')`（混淆 IIFE）。
> 若不纳入镜像，每次仍要赌一次网络 ⇒ 已把引擎回写的那份（`source=network`）一起提交。

### 3.2 端到端（临时实例 `31231` + `.tmp-731-data` 数据副本，未动用户 3000）

| 步骤 | 结果 |
|---|---|
| 启动 | `源库 763 条` · `server listening on http://127.0.0.1:31231` |
| 镜像命中 | `jsLib.js` / `common.js` / `sortUrl.js` / `loginUrl.js` / `de.js` **5/5 命中**（日志原样见 §2.3） |
| 首次未命中 | `de.js` 首次走网络：`[script] importScript 第 2 次尝试成功` 并回写镜像 |
| `home`（源变量为空） | 49s · `items=0`；日志 `loginUrl 跑完仍没写源变量（Get() 会缺值；该源可能需要先手动登录一次）` |
| `category`（源变量为空） | 3.35s · **`URL 非法`**（与用户原始日志一致） |
| `POST /api/sources/:id/variable` 写入源变量后 `category` | 13.6s · **`请求超时（>12000ms）`**（**`URL 非法` 已消失**），失败点在 `RssEngine.fetchText → listArticles` |
| 写入源变量后 `home` | 4.32s · `items=0` |
| 站点侧 `curl https://www.movieffm.net/cats/popular-movies/` | **21.76s** · `code=000` · **0 B**（TCP 连接失败） |
| 站点侧 `curl https://www.99dy.one/` | **HTTP 500** · 2,563 B · 5.15s |

**判断**：外链 JS 层已通（镜像命中、`URL 非法` 消失、分类不再退化为「整源」以外的新错误），
但**列表源站（movieffm.net / 99dy.one）本身不可达或 500** ⇒ `items=0` 属站点侧，本轮不可修复。

仍存在的源侧问题（与镜像无关）：`sortUrl` 脚本求值报 `Get is not defined`
（`eval(String(Reload('…sortUrl.js')))`，分类退化为「整源」）——该脚本依赖 jsLib 的 `Get` 全局，属于分类脚本的作用域注入问题，见 §6 backlog 建议。

### 3.3 测试与类型

| 项 | 结果 |
|---|---|
| `pnpm -r typecheck` | 8 个 workspace 全 `Done` |
| `packages/core` 全量 | **1268 pass / 0 fail**（约 796s） |
| `@yuedu/engine-rss` 全量 | **138 pass / 0 fail**（70s） |
| `jslib-mirror-732.test.ts` | **9 pass / 0 fail**（7.4s） |
| `java-file-411.test.ts`（受镜像影响最小回归） | **6 pass / 0 fail**（21s） |

新增的镜像判据锁（`packages/engine-rss/src/env.test.ts` 3 条 + core 9 条）：

1. **命中不回源**：镜像有内容 ⇒ `calls=0`，内容直接可用；
2. **未命中回源并回写**：`calls=1`，落盘 + `.meta.json` 字节数/sha256 正确；
3. **镜像损坏回退网络**：meta 与内容不一致 ⇒ 回源并**重写**镜像。

> 测试隔离：镜像默认写 `<cwd>/data/jslib-mirror`，会让 `#381`/`#708` 的「必须发网络」断言第二次跑变假失败 ⇒
> `env.test.ts` 顶部改用 `mkdtemp` 临时镜像目录；`java-file-411.test.ts` 顶部 `YUEDU_JSLIB_MIRROR=0`。

---

## 4. 变更清单

代码：

- 新增 `packages/core/src/net/jslib-mirror.ts`（唯一实现）
- `packages/core/src/net/index.ts`（导出 7 个函数 + 2 个类型）
- `packages/core/src/selector/js.ts`（L1 `cacheFile`/`importScript`/`head`、worker RPC `cacheFile`/`importScript`/`HEAD`）
- `packages/engine-rss/src/env.ts`（`primeJsLib` / `resolveJsLib`）
- `packages/engine-legado/src/engine.ts`（`primeJsLibCached` / `resolveLib`）
- 测试：新增 `packages/core/src/__tests__/jslib-mirror-732.test.ts`；追加 `packages/engine-rss/src/env.test.ts` 3 条；
  `packages/core/src/__tests__/java-file-411.test.ts` 顶部关闭镜像

数据（可直接 commit，体积合计约 208 KB）：

```
data/jslib-mirror/qyyuapi.com/dy/js/Movieffm/loginUrl.js (+ .meta.json)
data/jslib-mirror/qyyuapi.com/dy/js/Movieffm/sortUrl.js  (+ .meta.json)
data/jslib-mirror/qyyuapi.com/dy/js/Movieffm/jsLib.js    (+ .meta.json)
data/jslib-mirror/qyyuapi.com/js/common.js               (+ .meta.json)
data/jslib-mirror/qyyuapi.com/de.js                      (+ .meta.json)
```

文档：本文件。

> 提交避让：`packages/core/src/selector/js.ts` 里另有另一会话 `#731`（`kind='cookie'` 不许静默回落）的**已暂存**改动，
> 本轮用临时 index（`GIT_INDEX_FILE`）提交，**只带入本轮的镜像 hunk**，不把他人改动混进本提交；
> 提交后把工作区版本重新入暂存区，保持对方「已暂存」状态不变。

---

## 5. 用户操作：文件放哪里

**一句话：把下载好的 `.js` 按 URL 的「域名 + 路径」放进 `data/jslib-mirror/<域名>/<路径>`，
例如 `loginUrl.js` 放到 `data/jslib-mirror/qyyuapi.com/dy/js/Movieffm/loginUrl.js`，
`common.js` 放到 `data/jslib-mirror/qyyuapi.com/js/common.js` —— 不用写 `.meta.json`，重启服务即生效。**

补充：

- 已有 `jslib:<md5>` 持久缓存**不会**挡住镜像（镜像排在持久层之前）；
- 想临时关掉镜像：`YUEDU_JSLIB_MIRROR=0`；想换目录：`YUEDU_JSLIB_MIRROR_DIR=D:\…`；
- 同名 `.meta.json` 若存在会校验 `bytes + sha256`（手工改过内容就删掉 meta，或让引擎重新回写）。

---

## 6. backlog 建议（**不改** `docs/live/backlog.md`）

1. **【新建】镜像管理面**：源管理/诊断页展示「镜像命中了哪些 URL、最近回写时间、字节数」，支持导入目录/清理过期条目（当前只能看日志）。
2. **【新建】分类脚本作用域**：Movieffm `sortUrl` 的 `Get is not defined` —— 分类脚本 `eval(String(Reload(url)))` 拿不到 jsLib 定义的 `Get`；需在分类求值环境注入 jsLib 全局（与 `#732` 的取数链路独立）。
3. **【并入 `#636` 口径】** 源变量为空时 `category` 报 `URL 非法`：错误文案应指向「该源需先 loginUrl 登录/写源变量」，而不是笼统的「URL 非法」。
4. **编号冲突记录**：`#731` 已被另一会话（验证→收割三断点）占用，本轮按 `rounds-index --next` 改用 **`#732`**；
   代码注释与测试文件名已统一为 `#732`，不与 `#731` 的 WAF 改动混用。

---

## 7. 临时产物与进程

| 项 | 处理 |
|---|---|
| 临时实例 `31231`（PID 29264） | **已停**（`Stop-Process`，端口已释放） |
| 用户 `3000` | 未动 |
| `.tmp-731-data/`（数据副本 + 运行期镜像回写） | 用后删除，**不提交** |
| `tmp-mirror-seed.mjs` / `tmp-mirror-download/` / `tmp-*.log` | 用后删除，**不提交** |
| 本轮探针 | 无新增 `tmp/probe-*` |
