# `#658` 发现页也走动态取页（webView 撞盾 ⇒ 有头重放/验证窗）+ 138阅读网正文 403 取证

> 2026-10-28 早 · 用户追问两件事：①「发现页也应支持动态取页吧？138阅读网以前可以」；
> ②「已经过闸了还反复弹内置浏览器，点内容卡片/目录都弹，正文 403」。

---

## 0. 一句话结论

①**发现页的 webView 分支此前根本不经过反爬重放**（`#643 §3.1` 记下、一直没合上）——现在接上了：
无头渲染撞盾 ⇒ 宿主有头重放 ⇒ 仍不过才开验证窗。
②138阅读网的正文 403 不是「弹窗卡住」造成的：**带着 `cf_clearance` 用 Node 直连，Cloudflare 仍回
`Just a moment`**（同一份 jar、桌面 UA 也一样 403）⇒ 该站按 **TLS 指纹**判，正文只能走浏览器会话。

---

## 1. 两条源的规则差异（先排除「源没声明」）

| 源 | exploreUrl 里 `webView` | 发现页表现 |
|-|-|-|
| 138阅读网🌟 | **0 处**（纯 `名称::url`） | 走 `ctx.http`；撞盾会被 hub 的 antibot 接管（能弹浏览器） |
| 刺猬书库 | **13 处** `{"webView":true}` | 走 `ctx.webRenderer`；撞盾**什么也不发生**（旧行为） |

所以用户记忆里的「138阅读网发现页能弹浏览器」是对的 —— 它走 HTTP 那条路，被 antibot 兜住了；
而带 `webView` 的源反而**绕过了 antibot**。这是结构缺口，不是配置问题。

## 2. 修法（三处，互不依赖）

### 2.1 渲染撞盾 ⇒ 交回宿主过闸（`EngineContext.renderChallenge`）

- `contract/engine.ts` 新增 `renderChallenge(url, html, via)` 钩子；
- `engine.ts` 的 webView 分支：`isChallengePage(html)` 为真时调用它，**返回非空 HTML 就用它**
  （`html` 从 `const` 改 `let`），返回空 ⇒ 行为与修前完全一致（不抛错、不重试）；
- `hub.ts` 实现该钩子：复用 HTTP 侧**同一套护栏**（成功缓存 `antibotHtml`、每 URL 冷却
  `antibotTried`、后台任务不起有头），调用 `antibotReplay`（= 有头过盾 + 必要时开验证窗）。

实测（刺猬书库 category，临时实例）：

```
[hub] 无头渲染撞盾（Cloudflare（Just a moment））⇒ 走有头重放：http___m.ciweiku.com · http://m.ciweiku.com/?board=rec
[hub] antibot 触发来源：http___m.ciweiku.com · act=category
[hub] antibot-replay 渲染后仍是挑战页（需人工过验证）
[hub] antibot-replay ⇒ 已开内嵌验证窗 9e72e5c6…（前端弹浮层让用户在页内过验证）
```

（该站 CF 仍需人工过一次 —— 这台机器上没有人过闸，所以物料仍是源自己那条「被 Cloudflare 拦截」提示。）

### 2.2 过闸 UA 一起收割（`cf_clearance` 与 UA 绑定）

- `verification.ts`：新增 `setVerifyUaSink`，清关时用 CDP 读 `navigator.userAgent` 一并交出
  （先 UA 后 Cookie，保证下一次请求两者一致）；
- `index.ts`：`sessionUaBySource` + `HubOptions.sessionUaOf`；
- `hub.ts` `makeContext`：注入 `variables['__sessionUa']`；
- `engine.ts` `getSourceHeaders()`：**会话 UA 优先级最高**（压过源 header 的 UA），覆盖时留痕。

理由（实测数字）：138阅读网源 header 声明**移动 UA**，而验证窗里过闸的是**桌面 Chrome**
⇒ 收割回来的 `cf_clearance` 带着也白搭。这一条修的是「明明过了闸却 403」。

### 2.3 验证窗按源冷却 2 分钟（治弹窗风暴）

用户描述的体验是：点内容卡片弹一次、点目录又弹一次，页面被反复盖住 ⇒ 进不去详情。
旧实现按 **URL** 去重（`antibotTried`），而一本书的「详情/目录/正文」是**三个不同 URL** ⇒ 等于没去重。
新增 `VERIFY_POPUP_COOLDOWN_MS = 120s` + `verificationPopupAt`（按 sourceId）：冷却期内不再抢焦点开窗，
只打一行 `验证窗冷却中（Ns 内不重复弹）`，调用方照旧降级（返回空 HTML）。

实测：同一源连跑两次 category —— 第一次 30.4s（撞盾→有头重放→开窗），第二次 **11ms**、无新窗。

## 3. 138阅读网正文 403 的取证（不是弹窗的锅）

直接用用户机上**已收割的 jar**（含 `cf_clearance=M2wgFKw…-1793144207`）请求那条 403 的正文页：

| UA | 结果 |
|-|-|
| 移动 UA（源 header 声明的） | `403` · 5787 字节 · `<title>Just a moment...</title>` |
| 桌面 UA（过闸浏览器那只） | `403` · 5787 字节 · `<title>Just a moment...</title>` |

⇒ Cookie 与 UA 都对，仍然被 CF 挑战。这与 `index.ts` 里既有注释完全一致
（「Node fetch 对 13txt 恒 403，curl 同期 200 —— 差异是 TLS 指纹」）⇒ **正文必须走浏览器会话**。
所以：`antibotPreflight`（该 host 30 分钟内渲染成功过 ⇒ 跳过注定 403 的直连）才是正文的正确入口；
2.1/2.3 保证这条路上「该等一下的时候等、不需要人工的时候不弹」。

## 4. 验证

`tsc`：core / facade / engine-legado / server 四包干净；bundle 18.9MB。
临时实例（`tmp/r657` 独立库 + vault.key）实测：刺猬书库 category ×2（首轮撞盾开窗、次轮 11ms 无弹窗）、
renderChallenge 留痕、`[render]` 判据仍生效。core **1121** / engine-legado **279** 全绿（本轮未改测试）。

> 遗留（下一轮候选）：`ctx.http` 对**已知需要 TLS 指纹**的 host 仍会先发一次直连（preflight 只覆盖
> 「本进程渲染成功过」的 host，重启即失效）⇒ 可考虑把 `clearedHosts` 落到磁盘/源级缓存。
