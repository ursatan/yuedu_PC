# Agent 变更日志 · 2026-10-14（三卷）

> 接 `agent-changelog-2026-10-14-2.md`（第五十九~六十一批）。★ 口径：只追加，不改历史。
> 本卷承接「第六十一批（`#450`/`#451`）与 Legado 对齐」的**逐条诊断与最终写法**（二卷已接近 8000）。

## 第六十一批 · 补正 2 —— 七猫封面 / 正文

· **封面**：`poster` 是**相对路径** `/data/cover/2026/*.jpg`；加主域 `www.92cabw.com` ⇒ **404**（1163 字节 text/html）⇒
  规则把图片当文本 `java.ajax` 抓，抓到的是 404 页 ⇒ 封面坏。实测真图在
  **`https://h1.ychbkj168.com` + 同路径 ⇒ 200 `image/jpeg` 22034 字节（JPEG 魔数 ff d8 ff e0）**（该主机取自 detail 的 `playUrl` 主机）；
  ⇒ `ruleImage` **应直接返回绝对图片 URL**（别再 `java.ajax` 抓下来当 data:）：
  `$.poster@js:/^https?:/.test(String(result)) ? String(result) : 'https://h1.ychbkj168.com' + String(result)`
· **正文**：`getDetail` 解密后是 `{data,errCode,msg}`，而 **`playUrl` 直接挂在 `data` 上**（`data.sourceInfoListVO` 条数 **0**）
  ⇒ 规则读 `d.sourceInfoListVO[0].playUrl` 恒 undefined ⇒ `<video>` 不产出 = 正文空。字段实测：`data` 有
  `playUrl`(host `h1.ychbkj168.com`，是 m3u8) / `playUrl2` / `mp4Url`(host `down.mm7878.com`) / `downloadUrl` / `duration`…
  ⇒ 改法：`var u = d.playUrl || d.mp4Url || d.downloadUrl || (((d.sourceInfoListVO || [])[0]) || {}).playUrl || '';`

## 第六十一批 · 补正 3 —— `@text` 在 `<script>` 上两引擎语义不同（91吃瓜 ruleImage 在 app 端不匹配的真因）

本地 Legado `AnalyzeByJSoup.kt:229-267`：`@text` → jsoup `element.text()`；而 script 的内容是 **DataNode**，
jsoup 的 `text()` **不包含它** ⇒ **`script@text` 在 Legado 恒为空** ⇒ 正则自然不匹配；本仓的 jsoup 仿真对 script
返回脚本体 ⇒ 我们这边能匹配 ⇒ 同一规则两边表现不同。**两端通用写法：`@html`**（Legado 走 `outerHtml()`
（`<script>…</script>` 含包体）、本仓走 innerHTML（就是脚本体）⇒ 两边都含脚本体，正则照常命中）。
实测（三种 UA：源 UA / 安卓 WebView / 裸 UA，页面 176242 字完全一致）：`.post-card=17`、`.post-card script=17`，
**17/17 命中** `loadBannerDirect` 正则 ⇒ 规则与正则本身没问题，唯一障碍就是 `@text` 的语义差。

**★ 补正 3b（用户报 `@html` 后「多匹配了」= 值不是干净 URL）**：用户看到的值形如
`https://air.bstbkkwk.cc/<script type="text/javascript">\n  <图片URL>` —— 这是**整段脚本没被替换掉**的形态：
`@html` 给的是 `<script …>…</script>`（Legado `outerHtml`），若 `##` 的**替换没把整段吃掉**，残段会原样留在值里；
而 Legado 对 `ruleImage` 这类结果会按「相对路径绝对化」**拼上站点域** ⇒ 就成了 `https://air.bstbkkwk.cc/<script…>`。
⇒ **替换正则前后都要有 `[\s\S]*` 把整段吃掉**，并把捕获锚到「图片后缀」上（实测 17/17 都能取到）。最终写法：
`.post-card script@html##[\s\S]*loadBannerDirect[\s\S]*?[`'"](https?:\/\/[^`'"]+?\.(?:jpe?g|png|webp|gif))[`'"][\s\S]*##$1`
另实测：每张卡 **img=0 / script=1**（17 张全同）⇒ 图片只能从脚本取，且**每卡 1 个 script** ⇒ 正常不会「多匹配」多行。

**本轮无内核改动**（结论均为源侧写法/契约差异）⇒ 未重打 bundle、未重启 3000。诊断脚本与改法已交用户。

## 第六十二批（`#452`）· 图片链接正则 & 图片解密「兼容 Legado 写法」

> 用户口径（原话）：「以上关于图片链接正则和图片解密的规则方面，**我们要兼容 legado 写法**」= 改**内核**，不再让源迁就我们。

**(A) 图片链接正则 / 选择器 —— 本仓本已兼容，无需改动**
· `##匹配##替换`：`packages/core/src/selector/analyze.ts` 的 `applyClean` 已按 Legado `replaceRegex/replacement/replaceFirst`
  实现（默认 replaceAll、`replaceFirst` 才只替首个；正则走 `compileKotlinRegex`）⇒ 与 Legado 逐字同语义。
· 取值名：`selector/css.ts` 支持 `text/textNodes/ownText/all/outerHtml` ⇒ **`@html`/`@all` 是两端通用写法**。
· 唯一差异（超集，不破坏任何 Legado 写法）：`@text` 对 `<script>` —— Legado 的 jsoup `text()` **不含 DataNode** ⇒ 恒空；
  本仓 jsoup 仿真返回脚本体 ⇒ 能匹配。故脚本取图应写 `@html`（见本卷「补正 3」）。

**(B) 图片解密 —— 补齐 Legado 的 Hutool 方法面**
`coverDecodeJs` 的 `result` 上游是 **`java.io.InputStream`**（`ImageUtils.decode`），源用 hutool `SymmetricCrypto`
（`help/JsEncodeUtils.kt`），其 `decrypt(data)` 的 data 可为 **byte[] / InputStream / String**（String 走 `SecureUtil.decode`：
全 hex 按 hex，否则 base64）。本仓原先只接 `Uint8Array`、且把字符串当 UTF-8 明文 ⇒ 两类 Legado 写法都解出垃圾。
· `packages/core/src/selector/image-bytes.ts`：新增 **非枚举** `read()`（独立游标，读到尾 -1）/ `skip(n)` / `readNBytes(n)`
  （`readAllBytes()` 仍**非破坏性** —— 语料实证源常先取副本再切片、之后还要用 `result`）。
· `packages/core/src/selector/js.ts`（`createSymmetricCrypto` 内）：`toBytes` 增「任何带 `readAllBytes()`/`read()` 的对象」兜底；
  `decrypt(d)` 改为**字符串走 `decodeAutoCipher`（全 hex 按 hex，否则 base64）**。
· 回归锁：`__tests__/image-bytes.test.ts` ⑥（read/skip/readNBytes + 与 readAllBytes 独立）+ ③ 扩列；
  `__tests__/java-bridge.test.ts` 新增 2 条（`decrypt(String)` 的 base64/hex 两分支 · `decrypt(流对象)` 的 readAllBytes/read 两路）。

**验证**：core **717**（+3）· engine-legado **236** · `tsc --noEmit` 零错误；已重打 server bundle 并重启 3000（mode=bat）。
**未做**：无源侧改动（全在内核）；`@text`↔`@html` 差异**不给两端做统一**（`@html` 即通用写法）。

## 第六十三批（`#453`~`#456`）· `D13` = **A+B** 真浏览器常驻会话

> 用户拍板（原话）：「**D13 选 A+B**」。硬要求：**保留现有 web 与 PC 实现**；不改任何源文件（内核侧兼容）。
> 三个诉求：① cookie 升级为**会话级**；② 人机验证 / 验证码能在应用内**就地过关**；③ 千白羽式「启动页 → 内容页 → 返回 + 各页脚本加载」走真实浏览器原生能力。
> 两个范围点已定：web 端 screencast **不做**（可选增量）；内容页渲染**要**带该源浏览器会话。

**(A) 服务端常驻会话（`#453`）**
· 新 `apps/server/src/browser-session.ts`：把 `browser-login` 的底层（`CdpClient`（**加事件订阅** —— `sourceRegex`
  拦截靠它）/ `cdpAlive` / `DevToolsActivePort` 接管 / `prepareProfile` / `spawnBrowser` / `killSession` 等）整体迁出，
  新增 `acquire` / `getSession` / `openTemp` / `release` / `idleReap(TTL 5min)` / `render`（**同键串行**）。
· 会话键 = **`'src:' + sourceId`**（匿名 `'anon'`）；`profileDirForKey('src:<id>')` 仍落 `<id>` 目录 ⇒ **与既有磁盘
  profile 兼容（老用户不用重登）**。`pinned`（登录窗）不参与 TTL 回收与退出钩子（用户可能正在里头做验证）。
· `browser-login.ts` 改为**薄封装**（`acquire` + `pinned:true`），登录专属语义原样保留（`createTarget({url})` 开页 /
  page 会话读 cookie / **harvest 不关窗** / 关窗保留 profile）；`login-window.test.ts` 单跑与整跑**均绿**。
· `renderer.ts`：加 **L3:常驻**（有会话走它；无会话**立即返回 `''`** ⇒ 无副作用回落）；`layer()` 增 `L3:常驻(n)`；
  L4 桌面桥查询串加可选 `sourceId`。
· 契约（**唯一注入点**）：`WebRendererHook` / `RenderRequest` 加**可选** `sourceId?`，`hub.makeContext` 包一层
  `(url, opts) => webRenderer(url, {...opts, sourceId})` ⇒ 三引擎 / worker **一行不改**。
· 路由：`POST /api/sessions/render` + `GET|DELETE /api/sessions/:key`；回归锁：新 `browser-session.test.ts` 3 条。

**(B) 桌面 `WebContentsView` 常驻池（`#454`）**
· 新 `apps/desktop/lib-webview-pool.js`（**纯逻辑，不 require electron**）：`normalizeKey` / `partitionFor`
  （`src:abc` ⇒ `persist:src_abc`）/ `clampBounds` / `WebViewPool`（TTL + LRU + **pinned 不回收**，只给回收计划）。
· `main.js`：渲染桥改为**按会话键复用 `WebContentsView`**（挂隐藏 host 窗口，取 `outerHTML` 契约不变）；新增内嵌浏览
  IPC `webview-open/attach/detach/nav/exec/status/close` + 事件 `yuedu:webview-ev`；`will-navigate` /
  `setWindowOpenHandler` **只 preventDefault + 上报，不自行判同站**；主窗口 `closed` ⇒ 销毁其上的 view。
  **回落**：Electron < 30 / 无会话键 ⇒ 原一次性隐藏窗口。
· `preload.js`：白名单补 7 个方法 + `onWebviewEvent`（`contextIsolation`/`nodeIntegration` 边界不动）。
· 回归锁：新 `tests/webview-pool.test.mjs` 7 条 + `main-smoke.test.mjs` 补 `WebContentsView`/`contentView` 桩与
  1 条「开 → 挂 → 导航 → 状态 → 关」的主进程侧接线用例（含 bounds 夹取断言）。

**(C) 前端接入 + 回落（`#455`）**
· 新 `apps/web/src/utils/embedded-webview.ts`：能力探测 + 全部 IPC 封装 + 事件订阅；**不 import Electron API**。
· `InAppBrowser.vue` 加 **view 模式**：占位量 bounds（`getBoundingClientRect` + ResizeObserver）⇒ 挂真 view；
  前进/后退/刷新走**原生历史**；`legado:`/`yuedu:` 深链交 `dispatchSchemeImport`（保住「页面里点导入书源就生效」），
  其余 http(s) **放行**；卸载只 `detach`（**不销毁**）。
  **回落**：`src` / `srcdoc` 两份 iframe 原样保留（sandbox 规格一字未改）。
· 调用点带 `source-id`：`DiscoverView` 启动页外链、`SourceLoginDialog` 的内置浏览器（⇒ 与源登录共用同一 partition）。
· 取页：`fetchWebDoc` 在**有该源会话**时先试 `POST /api/sessions/render`（登录态/cookie/TLS 指纹都在真浏览器里），
  失败或无会话回落既有 `/api/proxy`。★ **没有**把整页塞进 `WebContentsView`：本会话显示靠 `buildHtmlDoc` 壳
  （正文工具/导航桥/懒加载/源规则排版），塞进去会全丢。
· 回归锁：`tests/in-app-browser.test.ts` 的 sandbox 锁改认 `v-else-if` + 新增 1 条 `#453` 接线锁。

**验证**：core **717** · engine-rss **119** · engine-legado **236** · engine-maccms **40** · facade **78** ·
server **129**（+3）· web **514**（+1）· desktop **45**（+8）· 六个包 `tsc` / `vue-tsc` 零错误 ·
`node scripts/docs-size.mjs` 超标 **0**。
**未做（明说）**：web 端「应用内过关」的 CDP `Page.startScreencast` 帧方案**不进本期基线**；
`shouldOverrideUrlLoading` 的字段能力位**未变**（仍 UNSUPPORTED，同站判据兜底）。
（内嵌 view 的 cookie 回传已随 `#456` 补上，见下节 (D)。）
**真机清单（未跑，留给你）**：① 需验证码的源：应用内 view 就地过关；② PC：应用内打开目标页 → 点进内容页 → 返回，各页脚本生效；③ 千白羽「启动页 → 内容页 → 返回」；④ web 端确认 iframe 回落可用；⑤ `java.webView` 类源列表仍出数据。

**(D) `#456` 内嵌 view 的 cookie 回传（harvest 通道）—— 用户 2026-10-14 追加要求**

· **为什么必须显式搬一次**：内嵌 view 的 cookie 在 Electron 的 `persist:src-<id>` partition 里，服务端登录窗的 cookie
  在**另一只 Chromium 进程**的 profile 里 ⇒ `/login/harvest`（CDP）**看不见**桌面端这份 ⇒ 不搬则「登录完引擎仍是未登录态」。
· **主进程**：新 IPC `yuedu:webview-cookies`（**只读** `session.fromPartition(partitionFor(key)).cookies.get({})`）
  —— 桌面外壳只负责「读它自己拥有的 partition」，网络与业务判据不在这里重写。
· **渲染进程**：`utils/embedded-webview.ts` 加 `embeddedCookies()` + `embeddedHarvest(sourceId, hosts?)`
  （读 partition → `POST /api/sources/:id/login/cookies`）；**域过滤/去重/合并/落盘全在服务端**。
· **服务端**：新 `POST /api/sources/:id/login/cookies`（收 cookie → `pickLoginCookies`（双向后缀匹配，与登录窗
  同一份）→ `hub.mergeSourceCookies` → 落 `COOKIES_FILE`）；与 `/login/harvest` 只差「cookie 从哪来」一步。
· ★ **首次真机验证就抓到的坑**：`hostMatches` 在**候选为空**时按「全要」处理（那是给「调用方明确要全部」留的口子）
  ⇒ 该源 `bookSourceUrl` 是 `<js>` 这类推不出 host 时，会把浏览器里**任意站点**的 cookie（广告/统计域）写进源并与
  源站请求一起发出去（实测中招，已把那条噪声 cookie 从 `data/cookies.json` 清掉）。本端点因此**显式拒绝**
  （`NO_HOSTS`）：要么客户端给 `hosts`，要么先把源站地址填对 —— 宁可报错也不静默污染。
· **前端接线**：登录对话框加「**应用内登录（真浏览器）**」入口（仅桌面端有真 view 时显示）⇒ 应用内 view 里就地
  完成登录/验证码 ⇒ 回来点「✓ 完成并保存 Cookie」；`harvest()` **内嵌通道优先、无内嵌 cookie 自动回落既有
  服务端窗口通路**（老通路一字未改，web 端行为不变）。
· **回归锁**：desktop 桩 +1（partition 名 = `persist:src_abc`）；web +1（读/判/落盘三层不串位 + 服务端唯一收口）。

**验证（本轮增量）**：desktop **46**（+1）· web **515**（+1）· server **129** · `tsc` / `vue-tsc` 零错误 ·
docs-size 超标 **0**。桌面 portable.exe 已重打（80.9MB）。
⚠️ 打包告警照旧：`extraResources` 的 `book-482` / `cms` 在 `apps/desktop` 下不存在（与本轮无关，但内置源可能因此没进包）。
