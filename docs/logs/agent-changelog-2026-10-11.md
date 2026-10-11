# agent changelog · 2026-10-11

> 命名约定见 backlog §9；只追加，同日多批用 -2/-3。

## AI. 2026-10-11（第三十一批）：`#388` 登录 ✓ 成功关窗 · `#389` 正文链接⇒换集 · `#390` `java.head` + 桩去重

### ① `#388` 登录对话框「✓ 保存并登录」成功后不关窗

**上游口径（唯一判据，`F:\legado\...\ui\login\SourceLoginDialog.kt:832-862` 的 `login(source)`）**：

```
loginData = getLoginData(rowUis)            // 收集表单值（空串也存）+ 与已存 loginInfo 合并
if (loginData.isEmpty()) { source.removeLoginInfo(); dismiss() }        // 空表 ⇒ 清登录信息 + 关
else if (source.putLoginInfo(json)) {
    runScriptWithContext { source.evalJS("$loginJS\nif (typeof login=='function'){ login.apply(this); } …") }
    toastOnUi(R.string.success); dismiss()                              // ★ 成功 ⇒ toast「成功」+ 关窗
} catch (e) { toastOnUi("登录出错…") }                                   // ★ 失败 ⇒ **不关**（留着让用户改）
```

**我们此前**：保存 ✓（`hub.login` 在调引擎前就 `setSourceLoginInfo`）、执行 `login()` ✓，
但**从不主动关窗** —— 只有 LoginUiV2 的 `{close:true}` 命令会关。

**修**（`SourceLoginDialog.vue` 的 `post()` ok 分支）：本次**没有 `action`**（= 那个全局 ✓ 按钮，
而不是某个行按钮）⇒ `emit('changed')` 之后 `emit('close')`。
⚠️ **行按钮不关**：用户可能还要接着点别的行（禁漫天堂切线路、`˃̶͈ ꇴ ˂̶͈` 的「密钥」等）。
⚠️ **未对齐的部分（有意保留）**：上游「空表 ⇒ `removeLoginInfo()` + 关」这条**没做** ——
对「只有按钮、没有 text 行」的源它意味着**点 ✓ 就清空登录信息**，破坏性太强，先留着观察。

### ② `#389` 阅读页正文链接**命中本书章节 ⇒ 换集**（不是页内跳转）

**用户报障**：「点击线路下的选集，应该是上方播放区域换集播放；目前会跳转解析云播放器页面，不停留在当前页面。」

**真数据（2026-10-11 curl 实测）**：

- 章节页 `https://www.agedm.io/play/20260335/1/2`（51KB）里：
  - 播放器 = `<iframe id="iframeForVideo" src="https://jx.wuzhoupai.com:8443/vip/?url=age_…">` ← 第三方**解析**播放页；
  - 选集 = `<a href="/play/20260335/1/1" class="video_detail_spisode_link">`；
- 详情页 `https://www.agedm.io/detail/20260335` 的线路 tab = `data-bs-target="#playlist-source-xigua|ffm3u8|bfzym3u8|wjm3u8|lzm3u8"`，
  章节 href = `/play/<bookId>/<线路>/<集>` —— **与章节页选集 href 同形**（源 `ruleToc.chapterUrl` = 这些 href）。

**根因**：壳层**页内导航桥**（`utils/html-shell.ts buildNavBridge`）把所有 `<a>` 点击 `preventDefault`
+ `postMessage` 给宿主，宿主一律 `navGo(url)` ⇒ **整页换成那个地址**（重抓 + 换 srcdoc）。
对选集链接这是错的语义：它本来就该**换章**。

**修**：新增 `apps/web/src/utils/chapter-link.ts`（判据**唯一实现**）：

- `chapterUrlOf(ch)` —— 取章节地址，口径与 `stores/reader.ts:1240`（续读定位）**同一套**：
  `url ?? payload.chapterUrl ?? payload.url`；
- `findChapterIndexByUrl(chapters, url)` —— 归一化比较：**不看 scheme**（站点详情页写 `http://`、
  `https` 页里写相对路径 ⇒ 两边都会出现）、host 小写、path 去尾斜杠、忽略 `#fragment`、
  章节目录是相对路径时按候选 origin 补全；同 host+path 多章时用 query 打破歧义，对不上**返回 -1（不猜）**。

宿主（`ReaderOverlay.onHtmlFrameMessage` 的 nav 分支）：命中 ⇒ `resetNav()` + `reader.openChapter(ch)`
（与目录点击同一条路）；命中当前章 ⇒ 什么都不做；未命中 ⇒ 保持原 `navGo` 行为。
⚠️ 换章必须 `resetNav()`：`frameDoc = 栈顶 doc ?? htmlDoc`，栈不清会**继续显示旧页**。

**锁**：`apps/web/tests/chapter-link.test.ts` **5/5**（含真数据 4 集 + 归一化 4 例 + 相对路径 +
**对偶 6 例**（站内其它页 / 解析播放页 / 同站不存在的集 / 别的域名 / mailto / 空目录 ⇒ 一律 -1）+
query 歧义）。

### ③ `#390` 补 `java.head` + **worker java 桩重复键去重**（本轮最值钱的发现）

- **`java.head`**：上游 `JsExtensions.kt:600-620` = `HEAD` + `.followRedirects(false)`（不取 body、js 自己拦 3xx）。
  本仓 **L1 早就有**（`js.ts` 的 `base.head = …`，还支持 timeout 第三参）但**没带 `noRedirect`**；
  worker java 桩里也有一份（自足实现、同样没带）。修：两处都补 `noRedirect`；worker 那份改用
  `httpRpcSpec`（同一实现）。**顺手发现我自己第一版把 `head` 加进了 L1 的对象字面量 ⇒ 又被 `base.head` 覆盖 —— 死代码。**
- ★★ **worker java 桩存在重复键**（`ajax` / `connect` / `post` 各**两份**，**后写覆盖前写**）：
  ⇒ 上一批 `#387c` 给「前一份 `post`」加的 `noRedirect` 是**死代码**（改一处不生效）。
  修：删掉死的那份、把语义（`noRedirect` / 注释）落到**生效的那份**，并在原处留警告注释。
- **锁的写法（可复用）**：`java-redirect-nofollow.test.ts` 里走 **worker→宿主 http 分支**
  同时断言 `java.get` / `java.post` / `java.head` 都带 `redirect=manual`、`java.ajax` 不带 ——
  「同一键写两处」这类**结构性问题**因此有了**运行时**护栏（写死代码就红）。
- ⚠️ **踩坑**：`worker-pool.ts` 的 java 桩在 `String.raw` 模板里，**注释里不能出现反引号** ——
  我写 `` `ajax`/`connect`/`post` `` 把模板截断，`tsc` 报 TS1005（本仓已知坑，见 MEMORY）。

### ④ 回答（未改码）：「能否在系统/引擎层面支持 m3u8/mp3/mp4？artplayer 默认支持吗？」

- **引擎层已支持**：`core/content/media-extract.ts#inferPlayFormat` —— `.m3u8`→m3u8 · `.mp4/.mpd`→mp4 ·
  `.mp3/.m4a/.aac/.flac/.wav`→audio（路径无扩展名时再看**整串含 query**，如麻豆的
  `/api/v1/m3u8/proxy?path=…/x.m3u8`）。
- **前端**：`mp4`/`mp3` 等**原生格式**由浏览器 `<video>` 直接解码 —— **不需要任何库**；
  `m3u8` 在 **Chromium 无原生 HLS** ⇒ 必须 MSE 解封装 ⇒ **必须 hls.js**（Safari/iOS 才有原生）。
- **artplayer 本身不含解码器**（实测：`dist/artplayer.js` 里 `hls` 命中 **0** 次；
  `types/option.d.ts` 的 `customType` 是**留给调用方的钩子** `Record<CustomType, (video,url,art)=>…>`）
  ⇒ 「artplayer 默认支持」只对原生格式成立，m3u8 必须自己注册 `customType`。
- **结论**：`hls.js` **已经打包进我们的产物**（`MediaPlayer.vue` 的 `customType` + 壳层按需注入
  `hlsAssetUrl` 给源作者脚本）⇒ **用户侧不需要再引入任何东西**；服务端那份（`/api/proxy` +
  播放列表相对地址重写 + 取址阶梯）也早已就位。

### 全量

- core **657/657** · engine-legado **223/223** · engine-rss **90/90** · facade **75/75** ·
  web（含新增 chapter-link 5 条）· core/engine-legado/engine-rss/facade **typecheck 0** · web `vue-tsc` **0** · `check:docs` 超标 0。
- bundle 已重建（3/3 补丁）· web dist 已重建 ⇒ **需重启 3000 / 刷新页面**。

## 第三十二批（`#391`~`#393`）：页内 target 放行 · 应用内极简浏览器 · `browserKind` 两通道

> 完整论证见 [done-index §AJ](../archive/backlog-done-index.md)；此处只留结论。

- **`#391` 壳层放行「`target` 命中页内元素」**（用户实测 AGE动漫：点选集被换成解析云播放器页）。
  根因：`buildNavBridge` 对**所有** `<a>` 一律 preventDefault + 交宿主 `navGo`（整页换），
  吃掉了浏览器原生语义「命名 target ⇒ 导航页内那个 iframe」。修：`inDoc(t)`（非 `_` 开头且
  `document.getElementsByName(t)` 非空 ⇒ 放行），`<a>` 与 `window.open(u,name)` 两处。
  **真机 5/5**（`tmp/probe-391-nav.mts`）：`_blank`/名字不存在仍被拦；`target=ageplayer` 放行且
  **iframe 标题 EP1⇒EP2**。锁 `html-nav.test.ts` 9/9。
- **`#392` 应用内极简浏览器**（用户问：「能否…前进/后退/刷新，而不是跳转 Chrome？」）。
  · 「书源更新」按钮真身 = `update()` → `java.startBrowser('data:text/html;base64,'+nk,'更新')`
    —— 源作者**内联一整页 HTML**，页里带「导入书源」链接。
  · 新增 `InAppBrowser.vue`（`← → ⟳` + 可编辑地址栏 + 「本机 ↗」）：`data:` 页**自己解码**后
    走 `buildHtmlDoc` 再 **srcdoc**（直接给 `src` 是 opaque origin，注入不了导航桥 ⇒ 导入点不动）；
    `http(s)` 走 `src` 直连。两种 sandbox 有意不同（源可控 HTML 不给 `allow-same-origin`）。
  · 新增 `utils/data-url.ts`（唯一实现）+ 锁 3/3。
  · **真机 ALL PASS**（`tmp/probe-392-iab.mjs`）：点「✐密钥✐」⇒ 出现 `.iab`（不是服务端窗口）、
    地址栏 miyao.html、按钮 `← → ⟳ 本机 ↗ 关闭`；data: 页 ⇒ srcdoc 含解码中文 + `yueduNav`；
    模拟 `legado://` 上报 ⇒ **导入对话框弹出**。
- **`#392` 顺带修掉的真缺陷**：唤起导入宿主被 `ReaderOverlay` 根节点 `v-if="r.open"` 门控 ⇒
  阅读页没开时点导入链接**毫无反应**。修：抽常驻 `SchemeImportHost.vue` 挂 `MainLayout`，
  `ReaderOverlay` 只 `dispatchSchemeImport(nav.url)` 投递。锁 `in-app-browser.test.ts` 6/6。
- **`#393` 引擎区分两通道**：`BrowserOpenKind = 'show' | 'cookie'` —— `java.startBrowser`（fire-and-forget
  「给人看」/拿密钥/data:页）⇒ **应用内**；`startBrowserAwait`/`webView`/登录页型（在等浏览器里的结果）⇒
  **真浏览器**（跨域 cookie 取不回服务端）。落点在**两条 RPC 通道**（L1 `renderOrFetch(url,hooks,kind)` +
  worker `rpc('render'|'browser',{…,kind})` → `hostRpc` 兜底）；契约 `UnifiedLoginResult.browserKind`。
  实测（3266 真源）：`my()/M()/ck()` ⇒ `'show'`；`startBrowser(data:…)` ⇒ `'show'` + 完整 URL 回传。
  锁：core 5/5（全走 worker 通道）· engine-rss 9/9。
- **全量**：core 657 · legado 223 · rss 91 · facade 75 · web 422+6 · typecheck 0 · check:docs 0。
  bundle + web dist 均重建 ⇒ **需重启 3000 / 刷新**。

## 第三十三批（`#394`~`#395`）：解析云二级解析 · LIVE 桥可见性过滤

> 完整论证见 [done-index §AK](../archive/backlog-done-index.md)；此处只留结论。

- **`#394` `/api/media-resolve`**（用户实测 AGE：嗅探出的 60 集全部 `manifestParsingError`）。
  根因：选集 href = `jx…:8443/m3u8/?url=…` 是**解析云播放器页面**（HTML），路径 `/m3u8/`
  骗过「像媒体」判据 ⇒ 被当直链喂了 hls.js。jx 页是服务端渲染的，真直链就在源码里
  ⇒ 新模块 `media-resolve.ts`（不抛契约 + fetch 注入）：直链零网络直返 → 抓页 → 媒体
  Content-Type 直取 → HTML 跑 core `mediaFromRaw` → 否则 `ok:false`+原因。index.ts 薄接线。
- **core 顺带修**：`collectMediaCandidates` ② 号桶把 `src="…/hls.min.js"` 当媒体（`hls`
  提示词误伤脚本 URL，AGE 页实测会取错候选[0]）⇒ `.js/.css` 值跳过 + `mediaFromRaw`
  门槛再拦一道。core media-extract 13/13 无回归。
- **前端**（`stores/player.ts`）：direct 模式 `resolve`/`openDirect` 初始地址/`followDirect`
  对非直链扩展名地址先二级解析（seq 防竞态；结果回写 payload 防重复解析）。
- **`#395` LIVE 桥 `vis()`**：② 号通路跳过 `display:none` 容器 ⇒ 初始只收**当前线路**
  1-12（有序），页内切线路后 1200ms 轮询**按序追加**（=「线路1的1-12、线路2的1-12」）；
  媒体元素（video/audio/iframe）不过滤。锁 13/13。
- **验证**：media-resolve 锁 5/5 · 真实 jx 链接活体 ⇒ `vip.ffzy-plays.com/…/index.m3u8` ·
  冒烟 6/6（临时实例 3941）· server/core tsc 0 · vue-tsc 0 · core 658 · web 425。
  bundle（3/3 补丁）+ web dist 均重建 ⇒ **需重启 3000 / 刷新**。

## 第三十四批（`#396`~`#398`）：LIVE 桥替换语义 · 登录动作不误报 · {{}} 上游对齐

> 完整论证见 [done-index §AL](../archive/backlog-done-index.md)；此处只留结论。

- **`#396` LIVE 桥替换语义**（用户：切线路 tab = 清空列表、加载当前 tab 播放列表，不追加）：
  每次扫描重建可见集列表**整体替换** `seen`；video/audio 恒收，可见集列表非空时独占
  （iframe 旧挂载地址不混入）；整表签名比对变化才发。锁 14/14。
- **`#397` 登录动作不误报**：契约新增 `wroteLoginState`（本次 delta：Cookie/登录头/loginInfo
  内容变化，键序无关）；两引擎计算、前端 `onlySourceVars` 只认它（旧判据 hasLoginInfo/count
  是**状态**：ꇴ 源 TD() 每次重写「密钥」loginInfo ⇒ 纯动作必误报）。rss login.test 10/10。
- **`#398` `turn is not defined`**：上游逐行核对 —— makeUpRule 只在
  getString/getStringList/getElement，**getElements 无该调用** ⇒ 列表规则 Js 段整段不替换
  `{{}}`（`{{TD()}}` 按嵌套块执行副作用、值丢弃；getElement 路径上游有 makeUpRule ⇒ 维持
  `#387b`）。第二层：Rhino fork 无 let-TDZ ⇒ `let start=start()` 解析到 jsLib 全局函数 ⇒
  窄改写 `fixRhinoLetSelfRef`（仅 jsLib 全局名自引用；L1+worker 共用）。锁 7/7。
- **验证**：core 661（1 例并行抖动，隔离 5/5）· legado 223 · rss 92 · facade 75 · web 426 ·
  tsc/vue-tsc 0 · 真源冒烟 5/5（category 出 6 条；H 动作 wroteLoginState=false）。
  bundle + dist 均重建 ⇒ **需重启 3000 / 刷新**。
