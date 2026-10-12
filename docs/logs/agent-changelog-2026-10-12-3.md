# 第四十六批（同日追加）：`#411` 18AV 登录页正确渲染 + `D11=C` 闸页静默过闸（真源出卡片）

> 用户拍板：**① D11 选 C**（闸页静默过闸优先，失败回落「打开登录窗口」）② **做 #411**（18AV 登录页正确渲染）③ 重打 portable.exe。

## `#411`（`07681f5` / `0167c4f` / `44fc800`）

**根因**（上一批第四十五批已核）：18AV `loginUi` 是 `@js:` 模板串，第一个字段名就是
`"ArtPlayer V${java.importScript('https://unpkg.com/artplayer/dist/artplayer.js').match(/artplayer.js.*v(.+)/i)[1]}"`，
而本仓 java 桩 `importScript/cacheFile/readTxtFile/deleteFile` 四 key 零命中 ⇒ Proxy 兜底返回**函数**
⇒ `.match` 不存在 ⇒ TypeError ⇒ 整段求值失败、字段数组空 ⇒ 对话框静默退化。

**修复**
- 新增 `selector/js-file.ts`（判据唯一实现，L1 与 worker 宿主共用）：键算法 `md5Encode16(url)`、
  命中即不下载、空内容不写缓存、`importScript` 空即抛（对齐上游 `NoStackTraceException`）；
- L1 `makeScriptFileApi` 接同步 HTTP（`syncHttpSpec` = 与 `java.ajax` 同一出口）；
- worker 侧 `rpc('importScript'|'cacheFile'|...)` → 宿主 `hostRpc` 递归复用 `http` 分支
  （源级默认头 / Cookie / 超时 / 调试留痕全一致），文件层落 `javaScope.cache`（与 L1 同一份存储）；
- `HTTP_API_RE` 纳入 `importScript/cacheFile` ⇒ 含它们的脚本拿到「同步 HTTP 超时 + 5s」分级超时，
  不被 10s 池超时先 kill（表现 `JS_TIMEOUT`）；
- `parseLoginUiText` 改用 `parseJsonLoose`（GSON 宽松口径）：18AV 行文本含 `"layout_wrapBefore": flase`
  （作者笔误=裸标识符，JS eval 必抛 ReferenceError）与 `chars` 单引号 —— 旧的 `new Function` 兜底把
  整段打成 `[]`（App 里 GSON 能解析，故作者侧正常）；
- 两引擎（legado / rss）`resolveLoginFields` 求值失败/空产出 → **原因进结果 message**
  （`｜登录界面（loginUi）脚本求值失败：<原因>`，warnOnce 留痕），且**不**把 UI 失败升级成硬失败。

**回归锁**：`java-file-411.test.ts` 6/6（文本 / 空即抛 / 命中不重下 / deleteFile / L1↔worker 共存储 /
空内容错误可传回）· `login-flow.test.ts`（GSON 宽松解析 18AV 形态）· `login.test.ts` ⑮ · `engine-rss/login.test.ts`。

**真源复验**（`tmp/src-18AV.json`，worker 池 + L1 两条路径）：`login → action:'form'`、**fields=16**
（text/button/toggle/select 齐全）、第 3 行 `ArtPlayer V5.4.0`。

## `D11=C`（`5c5ce51` / `be8ef2c` / `c50054c`）

用户实测：18AV 分类下无内容卡片（`SELECTOR_MISS@parse`）。真因是站点首访回**闸页**（不是选择器错）：

```
GET /zh/chinese_list/all/ → 200 但正文 = 1814 字节「年满18岁声明」页
  <input id='fwin_dialog_submit' onclick='window.location="https://…/chinese_IamOverEighteenYearsOld/19/index.html"'>
过闸（GET 目标 URL）→ Set-Cookie: YES_Eighteen=IamOverEighteenYearsOld
带该 Cookie 重放原 URL → 200 / 44761 字节真列表
```

**B 半（静默过闸）**
- 新增 `net/gate-pass.ts`（判据唯一实现）：`planAgeGatePass`（识别 + 取目标 URL —— 属性引号嵌套要
  **成对匹配**，`[^"']*` 会截在 `window.location=` 处）· `isAgeGatePage` · `sessionCookieOverride/applySessionCookie`；
- 三个 HTTP 出口接过闸（同判据、同序「过闸目标 → 重算请求头 → 重放」）：L1 `syncHttp`、
  worker `hostRpc('http')`、引擎出口 `createHttpClient.request`（`maybePassAgeGate`）；
  只在 GET 触发、只过一层；「重放仍为空 / 仍是闸页」都算失败（不把闸页当成功结果）；成败都 warnOnce；
- ★ **前置条件**：源 `header` 规则常写 `'Cookie': source.getLoginHeader()`（本次会话里是**空串**）
  ⇒ 空值头遮蔽源 CookieStore 的真会话 ⇒ 「过了闸也发不出去」。空串对 Cookie 只能是「未填写」，
  让位给 CookieStore（L1 `baseHeaders` 与 `hostRpc` 共用 `applySessionCookie`）；
- ★ **踩坑**：`gate-pass` 会被 **L1 eval 内**的调用链调用，而 L1 eval 期间把 `globalThis.URL` 换成
  Rhino shim（`function(u){return new URL(String(u))}`）⇒ `new URL(raw, base)` 自递归抛 RangeError、
  被 try 吞掉 ⇒ 闸页识别在 worker 正常、在 L1 **永远不触发**。修：模块加载期捕获 `RealURL`。

**第二半（类级判据错，`be8ef2c`）**：过闸修好后列表仍 0 条。`ruleArticles` 返回 24 个本仓
org.jsoup 仿真的**元素描述符**（`{outerHTML,…}`，无 nodeType）⇒ 旧 `isJsonValue()` 判成「JSON 对象」
⇒ `setContent(item)` 走 JSONPath 分支 ⇒ 逐条 `ruleTitle='.con a@text'` **恒空** ⇒ 24 条全被丢。
修：新增 `isElementDescriptor`（从严：非 DOM 节点 + `outerHTML` 非空）并在 `isJsonValue` 排除、
`asNodes` 还原成真 DOM 节点。

**A 半（失败回落）**：`emptyHintOf` 用 `isAgeGatePage` 识别闸页 ⇒
「站点返回『年满18岁声明』闸页（自动过闸未成功）⇒ 点该源『登录』打开登录窗口人工过闸后刷新」。

**真源复验**：`[gate] 已静默过闸 … 重放成功`、分类列表 **24 条出卡片**（worker 池 + 真 HTTP）。
回归锁 `age-gate.test.ts` 4/4 + `element-descriptor-node.test.ts` 3/3。

## 基线

core **688/688**（681 → 688）· engine-legado 236 · engine-rss 101 · web 439 · facade 75 ·
tsc 全仓 Done。server 118/120（`login-window` 需真开 Chromium 的环境例，非本批引入）。

## 构建

bundle 已重打（补丁 **3/3**，18.3MB）· **portable.exe 已重打**（`release/YueDu-portable.exe` 81.3MB，
包内 `app.asar.unpacked/server-bundle.mjs` 已 grep 验证含 `planAgeGatePass`/`isElementDescriptor`/
`importScriptEnsure`/`applySessionCookie`）⇒ **改 core ⇒ 需重启 3000**。

## 提交

`07681f5`(#411 core 文件 API) · `0167c4f`(#411 legado 可见性) · `44fc800`(#411 rss 可见性) ·
`5c5ce51`(D11 静默过闸) · `be8ef2c`(元素描述符判据) · `c50054c`(闸页 hint)。

## 挂账

- `#405③` 咚漫 genre 页（站点侧 / 需 WebView）维持挂账；
- 18AV 详情/播放/正文链路未在本批复验（下一批做 `#412` 起可顺带）。

---

# 第四十七批（同日追加）：`#412`~`#415` 四项用户报障（登录 toast / 导入层叠 / RSS 卡阅读页 / LOFTER 归零）

> 用户一次报 6 条。本批解决 4 条（`#412`~`#415`）；`#416`（91视频镜像域）/`#417`（七猫 SPA）
> 需站点/环境侧决策，**挂账待用户拍板**。

## `#412`（`80cadac`）登录按钮 toast 不显示（只显「按钮动作已执行」）

- 症状：源脚本 `java.toast` 在**服务端 cmd 窗口**有 `[rss-toast]` 日志，**界面**却没弹。
- 根因：`engine-rss/src/env.ts` 的 `onToast` **只写 `ctx.toastSink`**（+打日志）；`hub.run` 建
  ctx 时给了 `toastSink`，而 **`hub.login` 没给** ⇒ 只有日志、结果丢弃。
- 修：[hub.ts](../../packages/facade/src/hub.ts) `login()` 里 `const loginToasts=[]; ctx.toastSink = loginToasts;`。
- 锁：facade `hub.test.ts` 末尾新增用例（**已反向验证**：注释掉修复该例失败 29/30）。

## `#413`（`0ec4b3d`）链接唤起导入时对话框被阅读浮层遮盖

- 根因：`ReaderOverlay` 是 `fixed z-index:1000`；`ImportSourcesDialog`/`ImportReplaceRulesDialog`
  （`SchemeImportHost` 常驻渲染）是 **90**、`ToastHost` 是 **300** ⇒ 从阅读页唤起导入被整块盖住。
- 修：两个导入对话框 mask → **1400**、`ToastHost` → **1500**。

## `#414`（`a74522d`）RSS 网页型订阅源点卡片落「书籍阅读页」

- 症状：XH发布页 / 源仓库(官方纯净)（均 `singleUrl=true`）点卡片后，工具栏是**书籍版**
  （三目录 / 换源 / 更多 / 按钮显示设置），不是订阅源的精简版。
- 根因：`openDetail` 的 `#356` 分支对网页型源走 `reader.openWeb`，而 `openWeb`
  只置了 `webDoc`、**没置 `rssArticle`** ⇒ `ReaderOverlay` 的 `pinnedTools`/目录/更多
  全部按 `rssArticle` 判定 ⇒ 回落书籍版。
- 修：[reader.ts](../../apps/web/src/stores/reader.ts) `openWeb` 补 `rssArticle.value = true`
  （本会话同样「无真实详情页」，语义与 `readFirstDirect` 一致；关闭/返回整关见 `closeTopLayer`）。

## `#415`（`a74522d`）LOFTER 分类 `SELECTOR_MISS@parse` + 卡片点开正文空白

真源 = yckceo `rss/json/id/901.json`（`ruleArticles` 里就是用户报的那段 `cleandTags/authors` 过滤脚本）。
**两条独立的内核缺陷**（都不是源侧问题）：

**① engine-rss `fetchText` 缺 Legado 的 POST 默认 `Content-Type`**（`AnalyzeUrl.kt:286-289`）
- 取证（直连真 API，2026-10-12）`POST https://api.lofter.com/recommend/domainPosts.json`：
  · 带 `Content-Type: application/x-www-form-urlencoded` ⇒ 200 + `data.list` 9~10 条；
  · **不带** ⇒ 200 但 `data.list: []`（服务端按非表单解析）⇒ 列表规则 0 条 ⇒ `SELECTOR_MISS@parse`。
- 同一源的**正文** `oldapi/post/detail.api`（POST，无显式头）也吃这个默认头 ⇒ 缺头时 API 不回正文 ⇒
  卡片点开空白（用户第二句症状）。
- 修：补在**请求出口** `fetchText` 的 `buildHeaders`（大小写不敏感；源显式声明不覆盖；
  体以 `{`/`[` 起头 ⇒ `application/json`，否则表单）——与 `engine-legado`（`engine.ts:2327-2328`）
  **同一条语义**。★ 手册（技能 §0x 查二）已写明「默认头必须在出口补」：在 `url-prep` 补会分不清
  「源显式声明」与「我们自动补的」。

**② core `jsonGetStringList` 的 `||` 短路把「命中空串」当命中**
- 取证（真源 + 真响应，逐层复现）：`collections = 10` 条，但**每条 `title` 都是空** ⇒ `parseRssByRule`
  的「title 空白即丢弃」把 10 条全滤掉 ⇒ 0 条。
- 根因：`ruleTitle` 是长 `||` 链 `$.postData.postView.title||…||$.postData.postView.digest||…`。
  图集类帖子 `postView.title` **命中空串**（不是 null）—— 旧实现 `if (strs.length) { …; if(type==='||') break; }`
  ⇒ 把「命中空串」当命中并 **break** ⇒ 后面的 `digest` 永远不被尝试。
- 修：`||` 的短路判据改为**「首个非空备选」**（`strs.some(s=>s.trim()!=='')` 才 break，否则 continue），
  且 `||` 分支**只返回胜出备选**（不 flat 累积 —— 否则 `jsonGetString` 会用 `\n` 拼接、多出前导换行）。
  与 `jsonGetList` 的 `#309`（「命中对象/标量 ≠ 命中数组」）**同一条纪律**。
- 依据：`docs/archive/01-开发计划-snapshot-20260928.md` §5.4「`||` 首个**非空**即 break（回退降级）」。

**端到端复验**（真源 + 真站点，临时实例 4151）
- 修前：发现 8 条 / 绘画·影视·二次元·娱乐 **全部 SELECTOR_MISS(0)** / 视频 4 条。
- 修后：**6/6 分类出卡片**（发现 10 · 绘画 9 · 影视 9 · 二次元 9 · 娱乐 9 · 视频 5），
  且每类首条 `content` 均 200 + `html` **46k~50k 字**（正文通路同时修好）。

**未修的子问题（本条第 3 句）**：「启动页按钮点击无法正确加载信息」。
LOFTER `startJs`（74KB）用了 `java.ajax / java.openUrl / java.androidId / java.timeFormatUTC`
等，而本仓启动页垫片（`buildStartPageJavaShim`）只垫了 `open('sort')/base64/toast` ⇒
按钮里的历史拉取类动作跑不动。**属「启动页 java 桥」能力缺口**，需离线 RPC 设计（`java.ajax` 是同步语义），
**单独立号**再做。

## 提交

`a74522d`(#414 web + #415 core/engine) —— 5 文件 +140/-4。

## 基线

core **692** · engine-rss **105** · engine-legado **236** · facade **76** · web **439** · server **120**；
`tsc`（core/rss/legado/facade/server）与 `vue-tsc` 全 **0**；`check:docs` 超标 **0**。

## 挂账（待用户拍板）

- **`#416` 91视频**：`cn1.91short.com` 本机 `dns.lookup` **ENOTFOUND**；直连又回 502
  「您的域名并未添加白名单」⇒ 站点按域白名单拒访。App/手机浏览器可访问（走的域名/网络不同）。
  ⇒ **需用户提供当前可用镜像域**（源侧改 `sourceUrl`/`sortUrl`），或本机接系统代理（`#386` 已有开关）。
- **`#417` 七猫高清**：`ruleArticles=".v-item"` 恒 0 条 —— 站点已改 **JS 单页应用**：
  静态 HTML（2363B）只有 `#list-root` 空壳，数据来自**加密 JSON API**
  `GET https://www.56jrhs.com/app/movie/getList?page=1&pageSize=40&cid=26`（响应 base64
  AES-CBC：key `NHboMHZerxFQ401E` / iv `i7JeCEIMVrj2W9xN`，实测可解出 `data.records`）。
  ⇒ 两条路：**A** 源侧改写成「`java.ajax` 拉 API + `Packages.javax.crypto.Cipher` 解密」的 `ruleArticles`
  （⚠️ 需 L1 同步 HTTP，本机 curl 下载器不稳）；**B** 内核加「RSS 列表 0 条时回落 `ctx.webRenderer`
  渲染一次再解析」（通用但改动面大）。**待用户选 A/B**。
