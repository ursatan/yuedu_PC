# 2026-10-22（卷 2 · `#561`~`#563` 工坊试跑 v7：自取数链 · 挑战页 · jsoup `abs:`）

> 用户三条实测反馈（规则工坊 / 书院发现页），逐条结论先说：
>
> ① **「`bookList` 点匹配没响应」** = 自取数规则被「先给物料」挡死 ⇒ 服务端放行直接执行（`#561`）；
> ② **「遇挑战页也拉起 chromium？」** = 对，静态撞盾 ⇒ 自动走一次浏览器渲染层，过不去如实报（`#562`）；
> ③ **「黄金屋分类没卡片、App 正常」** = **不是规则错、也不是挑战页，是 jsoup 仿真的缺口**：
>    `attr('abs:href')` 未实现 ⇒ 恒空串 ⇒ 每项都被 `if(!u) continue` 跳过（`#563`）。

---

## 1. `#563` 真因：jsoup 仿真的 `abs:` 属性协议（引擎级缺陷）

**症状**：🄼黄金屋 - 在 PC 端发现页 0 卡片、工坊试跑 0 命中；用户明确说手机 App 正常。

**定位过程（四步，每步都有实测）**：

| 步 | 做了什么 | 结论 |
|---|---|---|
| ① | 直接 curl 分类页（带源的 UA） | **200 + 真实榜单页**（30 个 `book-card`），站点当时并未挑战 ⇒ 不是挑战页问题 |
| ② | node(undici) fetch 同一页 | 同样 200 + 真实页 ⇒ 不是 TLS/UA 指纹问题 |
| ③ | 探针跑 `bookList` 那段 `<js>` | 0 项，但**同规则单独拆开跑**：`es.size()=30`、`.book-title` 取到「开局一座神秘岛」 ⇒ 选择器没问题 |
| ④ | 打印 `e.attr('abs:href')` | **空串** ⇒ 规则里 `if(!u) continue` 每项跳过 ⇒ `out=[]` |

**真因**（两处，同一条链上）：

- `JsoupDom.parse(html)` **丢弃了第二参 baseUri**（真 jsoup 的 `Jsoup.parse(html, baseUri)` = 文档基址）；
- `attr()` **不认识 `abs:` 前缀**（真 jsoup `Element.absUrl` 语义：按文档基址把属性值绝对化）。

**改法**（均为唯一实现处）：

- `selector/jsoup-dom.ts`：`parse(html, baseUri?)` 收下基址并交给 `parseHtml`（jsdom 写进 `document.baseURI`，`<base href>` 由 jsdom 一并处理，与真 jsoup 的 `Document.baseUri` 同语义）；`attr()` 遇 `abs:` 前缀 ⇒ 用 `resolveUrl(baseURI, v)` 绝对化（空属性 / 无基址 / 解析失败 ⇒ `''`，同真 jsoup）。
- `selector/js.ts` 的 L1 `makeOrgStub.parseDoc(html, baseUri)` 与宿主 dom RPC `op==='parse'` 都传 baseUri。
- `sandbox/worker-pool.ts` 的 worker 模板 `parseDoc(html, baseUri)` 经 RPC 回传 baseUri（worker 侧 DOM 在宿主，走同一份 `JsoupDom`）。
- 新增 `packages/engine-legado/src/__tests__/huangjinwu-explore-563.test.ts`（引擎级，mock 页面 = 真实榜单页）：**30 项 + title + 封面绝对地址**。

★ **对照教训**：一开始我按「挑战页」方向查（用户给的 jsLib 就是过盾逻辑，很自然会往那边想），
但 curl 一测就排除了 —— **判据必须由实测给出，不能由「规则里写了什么」推出来**。

## 2. `#561` 自取数列表：不再被「先给物料」挡死

**症状**：七猫官方 v3.9.61 的 `bookList`（`<js>` + `java.ajax`）点「▶ 匹配」没反应；
发现试跑能自取数（10 项），但**字段级**不行 ⇒ 后续行内字段、详情/目录/正文物料全部连锁拿不到。

**真因**：`runProbe` 在**前端**就挡死（`if(!probeContent) → 弹物料面板`）；而七猫的分类页 HTTP 404
（自取数源的正常形态）⇒ 没有物料 ⇒ 永远挡死。

**改法**：

- **判据外移到叶子模块** `core/diag/self-fetch.ts`（`isSelfFetchingRule` / `SELF_FETCH_PLACEHOLDER` / `isChallengePage`），
  新增 core 子路径导出 `./self-fetch` —— 因为**Web 前端也要用同一份判据**，而主出口连着 `node:*`
  （同 `highlight-rule-matcher` 的既有处理）。`explore-probe.ts` 改为 re-export，既有导入面不变。
- `/api/doctor/probe`：没物料时由**服务端**判 —— `isSelfFetchingRule(rule) || isSelfFetchingRule(scopeRule)`
  ⇒ 用统一占位内容真跑，回体带 `selfFetch: true`；否则照旧 `NO_CONTENT`。
- 前端 `runProbe`：不再挡死（服务端是唯一裁判），`NO_CONTENT` 时才弹物料面板；自取数命中时给说明。
- `material-chain.ts` 详情链：入口页 4xx/取不到 + 列表规则自取数 ⇒ **直接执行列表规则**取第 1 项的
  `bookUrl` 继续取详情页（否则详情/目录/正文三个 tab 全断）。
- 状态码措辞分档：401/403 = 鉴权 / 5xx = 站点侧 / 其他 = 路由（不再一律说「地址不对」）。

## 3. `#562` 挑战页：自动拉浏览器，过不去如实报

`isChallengePage()` 只看内容特征（`__sc_clearance` / 正在检查您的浏览器 / Cloudflare / DDoS-Guard / 人机验证），
**不看状态码**。命中后分两路：

- 列表规则**自取数** ⇒ 直接执行列表规则（黄金屋这条 JS 自己种 `__sc_clearance` 后重抓，能自愈）；
- 否则 ⇒ **自动走一次 `webRenderer`**（L4 桌面桥 → L3 常驻会话 → L2 无头 → L1 静态）；
  过盾成功 ⇒ 用渲染后的页当物料并在 `pageNote` 说明；过不去 ⇒ `CHALLENGE_PAGE` 问题，
  指引「动态取页」或「登录」窗口过一次盾（cookie 会存下来）。
- 同一回落也接进 `/api/doctor/material` 的取页（详情/目录/正文物料同样受益）；
  `probeField` 的 0 命中文案按「挑战页」说事（不再让用户去改本没错的规则）。

**实测（138阅读网🌟）**：静态取页 403 + Cloudflare 挑战页 ⇒ 自动拉浏览器后仍未过盾
（本机只有 chrome-headless-shell，Cloudflare 认得它）⇒ 报 `CHALLENGE_PAGE` 并给两条出路。**这是诚实结果，不是回归。**

## 4. 数字

- 黄金屋：引擎 `category` **0 → 30 项**（title / 封面绝对地址全有）；工坊探针同样 30 项。
- 七猫：`bookList` 无物料自取数 **10 项**（`selfFetch:true`）；行内字段 `name` 作用域自取数 **10 个书名**；
  物料链详情/目录/正文：从「链直接断」到 `explore→fetch(404)→bookUrl(自取数第 1 项)→fetch(401)` ——
  链走通了，最后 401 是站点鉴权门槛（app 令牌），措辞已按 401 = 鉴权报。
- 锁：core 全量 **902/902** · 新增 `jsoup-abs-href-563` 4 + `jsoup-abs-href-worker-563` 1 + `self-fetch-561` 4 + 引擎 `huangjinwu-explore-563` 1；
  core/server `tsc` 0 · web `vue-tsc` 0 · bundle & dist 已重建。

## 5. 踩坑

- **我的 `/api/run` 调用姿势错了**（用 `extra:{explore}`）。引擎契约是 `filters:{explore:...}`
  （见 `engine-legado/src/__tests__/explore.test.ts`）⇒ 姿势错 ⇒ 一次 HTTP 都没发 ⇒ 假的「0 项」。
  写引擎级对照测试时才暴露出来 —— **端到端断言之前先确认调用契约**。
- **worker 模板改了宿主也要改**：`Jsoup.parse` 的第二参在 L1 / worker 两条路都要传，漏一条就是
  「工坊能跑、真跑不行」这类半通状态。
- `#563` 的判例提醒：**用户报「App 正常、PC 不行」时，优先怀疑我们这侧的仿真缺口**，而不是源/站点。
