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

---

## 5. `#564` 挑战页改走**有头**浏览器（用户 2026-10-22 拍板：138阅读网就是这么过的）

我上一版写的是「自动拉浏览器（无头）→ 过不去 → 诚实报 CHALLENGE_PAGE」。
用户指出：**有头** Chromium 才过得去 —— 138阅读网的发现页正是靠它出正文。
查了一圈发现仓里早就有这条成熟通路（引擎的 `antibotReplay`：`acquireSession` 有头常驻会话 +
`renderWithSession` 等 CF 的 JS 挑战跑完 + 回收会话 cookie），只是**试跑探针没接上**。

### 6.1 改法（实现只留一份）

- 把 `antibotReplay` 的 175 行主体抽成 `antibotPassPage(url, sourceId, opts)`（模块级唯一实现）；
  hub 的 `antibotReplay` 退化成薄封装（只补「撞盾后要不要开内嵌验证窗」这一条差异）。
- 试跑探针的挑战页分支：**先无头**（便宜、看不见）⇒ 仍是挑战页则**上有头** `antibotPassPage()`
  （`--window-position=-3200,-2400` + `bringToFront:false` + `activate:false` ⇒ 用户全程看不见窗口）。
- `/api/doctor/material` 的取页同样接这一条 ⇒ 详情/目录/正文物料也过得了盾。

### 6.2 两个「过盾成功却被判失败」的坑（都是静默的）

| # | 现象 | 真因 | 改法 |
|---|---|---|---|
| ① | 日志里明明已回收 4 条 cookie（过盾成功），界面仍报 `CHALLENGE_PAGE` | 过盾后的正文里**残留盾方脚本引用**（CF `challenge-platform`）⇒ 用「全量特征」复查把它判回挑战页 | `isChallengePage(html, onlyVia?)`：**只复查最初命中那一条**特征 |
| ② | 热路径拿到 **39 字节**的半截 DOM，被当成成功 ⇒ 前端 0 卡 | 清关会话 1.2s 快路径渲出半截页，**它不是挑战页**（无特征词）⇒ 只按特征复查抓不到 | 与引擎 antibot 同一判据：`!h \|\| h.length < 500` 视为没渲出来 ⇒ 按冷启动重来 |

顺带把 `isChallengePage` 里过于宽泛的「人机验证 / 安全验证」降掉（普通站点的验证码输入框、
安全中心文案里到处都是 ⇒ 误报代价远大于漏报）。

### 6.3 实测（138阅读网🌟，`https___www.13txt.net_`）

| 场景 | 改前 | 改后 |
|---|---|---|
| 发现试跑（冷启动，无会话） | `CHALLENGE_PAGE`，0 物料 | **33624 字节正文**，26.1s（有头过盾） |
| 发现试跑（热，同主机已清关） | 39 字节半截页 | **32489 字节**，3.9s |
| 物料链 详情 | 链断 | **31977 字节**（`/420/420069/`） |
| 物料链 目录 | 链断 | **98106 字节**（`/416/416615/`） |
| 物料链 正文 | 链断 | **22874 字节**（`/413/413498/134243007.html`） |

★ 用户口径（本次新增，写进判据）：**无头（chrome-headless-shell 的 `--dump-dom`）会被 CF 认出来；
有头完整 Chrome 才跑得完 CF 的 JS 挑战。** 以后遇盾先想「有头能不能过」，别急着报不可达。

## 6. 踩坑

- **我的 `/api/run` 调用姿势错了**（用 `extra:{explore}`）。引擎契约是 `filters:{explore:...}`
  （见 `engine-legado/src/__tests__/explore.test.ts`）⇒ 姿势错 ⇒ 一次 HTTP 都没发 ⇒ 假的「0 项」。
  写引擎级对照测试时才暴露出来 —— **端到端断言之前先确认调用契约**。
- **worker 模板改了宿主也要改**：`Jsoup.parse` 的第二参在 L1 / worker 两条路都要传，漏一条就是
  「工坊能跑、真跑不行」这类半通状态。
- `#563` 的判例提醒：**用户报「App 正常、PC 不行」时，优先怀疑我们这侧的仿真缺口**，而不是源/站点。

---

## 7. `#565` 工坊试跑收尾：搜索/取页接过盾 · init 链 · 空 bookList 回落

用户本轮三条反馈（138阅读网 + 🄼黄金屋 -），逐条闭环：

### 7.1 「搜索试跑撞 CF 盾不过，发现试跑能过」——同机两路，说不通

**真因**：`#562`/`#564` 只把过盾链接进了**发现试跑**与 `/api/doctor/material`，
**搜索试跑与取页没接** ⇒ 同源同机，发现能过、搜索不能。

**改法**：把过盾链提为模块级共用 `passChallengeViaBrowser(url, via, sid?)`
（静态撞盾 ⇒ 无头 `webRenderer` ⇒ 有头 `antibotPassPage`），search-probe /
explore-probe / fetch-page **三处同调**，口径只有一份：

- 自取数源（黄金屋 `bookList` 自带内联过盾）浏览器没过盾时**不报错**，给软文案
  「浏览器未过盾，但列表规则自取数可自行过盾」——它自己种 cookie 重抓，照样跑得出；
- 前端「取页 / 动态取页」：静态撞盾 ⇒ 自动 POST `/api/doctor/fetch-page` 换物料，
  成功/失败都有文案；fetch-page 加有头兜底，回 `passedVia` 标明真实来路。

### 7.2 「过盾后能否直接访问？」——能，cookie 回收进源 CookieJar 并落盘

有头过盾成功即 `readCookiesViaCdp` ⇒ `hub.mergeSourceCookies` ⇒ 写 `COOKIES_FILE`
⇒ 后续请求（静态 / L3 常驻会话）直接带上。实测（本轮，新 bundle）：

| 源 | 场景 | 结果 |
|---|---|---|
| 黄金屋 | 搜索试跑 | `via: 静态` · 30391 字节 · 13 条 · 首条「补天记」 |
| 138阅读网 | 搜索试跑 | `via: 有头 Chromium 过盾` · 128370 字节 · 50 条 |
| 黄金屋 | 物料链详情 | 33145 字节（`/novel/13378`《以神通之名》） |

★ 标签诚实性：`passChallengeViaBrowser` 里 webRenderer 成功时原写死「无头浏览器渲染」，
但它实际可能命中 **L3 常驻（有头会话，带着已回收的过盾 cookie）** —— 138 搜索正是这条路
出的 115KB 正文 ⇒ 改成中性的「浏览器渲染层」，别让用户按提示排查一个不存在的「无头」问题。

### 7.3 黄金屋搜索试跑「过了盾却 0 卡」的真因：39 字节半截 DOM 被当成功

`antibotPassPage` 的清关会话 1.2s 快路径会渲出 **39 字节的半截 DOM**
（`<html><head></head><body></body></html>`）—— 它**不是**挑战页（无盾方特征词），
只按特征复查就会当成功 ⇒ 回收了 cookie 却给出空壳 ⇒ 前端 0 卡。
**改法**：`tooSmall`（`!h || h.length < 500`，与引擎 antibot 同口径）进入**重试条件与最终判败**。

### 7.4 详情字段 init 链（黄金屋 `@js:JSON.parse(result).x`）

该源 `ruleBookInfo.name/author/intro/lastChapter/coverUrl` 全是 `@js:JSON.parse(result).x`，
而 `result` 是 **init 从详情页 og:meta 挖出来又 stringify 的 JSON**（引擎
`BookInfo.kt:58`：`setContent(analyzeUrl.getElement(it))`）。探针此前没有 init 棒
⇒ 这些字段对着**整页 HTML** 做 `JSON.parse` ⇒ 必抛错 ⇒ 用户看到「规则错」的假象。

- `probeField` 加 `initRule`：init 先跑，结果**替换**后续字段的求值内容；
  抛错 / 解出空 ⇒ **沿用原内容**（引擎同口径，不报错）；
- 服务端 `/api/doctor/probe`：`ruleBookInfo.*`（非 init 自己）缺省从 `raw.ruleBookInfo.init` 补
  （老前端不传也能对上）；草稿态前端显式传；
- 四个返回分支都回显 `initApplied` + `initRule`（截断 120 字）；
- 锁 `probe-565.test.ts` 9/9（含「没有 init 链时同一条规则必失败」的反证用例）。

实测：`ruleBookInfo.name` ⇒ **以神通之名**（`initApplied: true`）。

### 7.5 空 bookList 点匹配无响应（黄金屋发现 tab）

`listTargetOf`：`ruleExplore.bookList` 空 ⇒ 回落 `ruleSearch.bookList` + note 说明
「发现页没写列表规则，先用搜索页的」，不再无响应。

### 7.6 物料链口径（回答「详情/目录/正文物料从哪来」）

**链式，不是各自重跑**：详情 ← 发现首个分类首页 → 首个 `bookUrl`（无发现规则 ← 搜索第 1 页）；
目录 ← 详情 `tocUrl`（空则共用详情页）；正文 ← 目录首章。要不到时按 tab 指路上游 tab
+ 提示可粘地址/内容。

### 7.7 数字

`probe-565` 9/9 · material-558 + self-fetch-561 + probe-551/555/559 共 59/59 ·
server tsc 0 · web vue-tsc 0 · bundle 18.6MB（补丁 3/3）· web dist 与服务资产哈希一致。


---

## 8. `#554` 登录窗进程竞态 + `#566` 引擎锁自包含化（全量验证暴露，当轮闭环）

### 8.1 #554：三种失败形态，一个病根

10-20 `#551` 回归时首报「`clearLoginBrowserData` 返回 `removed=true` 间歇失败」；
本日复跑 `login-window.test.ts` 5 连 **4 败**，失败形态三种：
① 复开失败（`浏览器未在预期时间内开启调试端口`）② 关窗后补读失败（同左）
③ `Preferences.exit_type='Crashed'`（硬杀标记泄到下一步）。

插桩实况（killSession 末尾按 profile 路径查 CIM 拿占锁 PID）：**两条路径都留占锁进程** ——
① 优雅退出（`Browser.close` 后 exitCode=0）：storage/utility 子进程慢半拍，仍开着 leveldb 句柄
（`Default/Collaboration/MessageDB`、`commerce_subscription_db/LOCK` 等）；
② 硬杀（4s race 超时 → `child.kill()`）：只终结父进程，renderer 被孤儿化。
这些进程多数几秒内自灭，但「下一秒」就是雷区：同 profile 重开抢不到 Chromium 单例锁
⇒ 20s 等不到端口；删 profile 撞 EPERM ⇒ `removed=false`。

修法：`reapProfileProcesses(profileDir)`（browser-session.ts）—— 按 **profile 路径**匹配
命令行拿 PID → `taskkill /T /F` 逐个收 → 循环到清零（有界 6s；非 Windows / 查询失败
best-effort 退回原行为）。两处调用：`killSession` 收尾（覆盖优雅/硬杀/接管三条路，
原来只有硬杀路有动作）+ `spawnBrowser` 起前（3s 有界，覆盖服务重启后外来残留）。
按 profile 匹配而非 PID ⇒ 无复用误伤。

防空转：修复前 5 连 4 败（三种形态都见过）⇒ 修复后 **5/5 全绿**（skipped=0，非假绿）；
server 全量 **155/156 ⇒ 156/156**。

### 8.2 #566：#563 的引擎锁在读两个不入库的文件

`huangjinwu-explore-563.test.ts` 读 `.tmp-hj-page.html`（`.tmp-*` 忽略）+
`data/imported-sources.json`（`data/*.json` 忽略）⇒ 清理/新克隆即假失败
（10-22 全量中招：快照已被 10-21 清理删掉）。修法：`fixtures/` 两份自包含快照
（当日实拉榜单页 30 卡 + 当日源规则）+ `import.meta.url` 相对路径；断言随快照稳定；
补 `payload.bookUrl` 的 `abs:href` 显式断言（旧版只数 30 条，没直接锁 URL）。

### 8.3 顺带纠正的两个误判（都值得记住）

- ★ **`--no-bail` 的写法**：`pnpm -r test --no-bail` 会被 pnpm 原样转交给脚本
  （日志里变成 `tsx --test … "--no-bail"`），pnpm 自己照样在第一个失败包处停跑
  ⇒ 正确写法 `pnpm -r --no-bail test`（flag 在命令**前**；两种写法今天都实测过）。
- 曾据「release 后 11 个 chrome 进程」误判 `taskkill /T /F` 无效 —— 它有效，
  但管不了**别的路径**（优雅退出）留下的进程；按 profile 收割才覆盖全路径。
