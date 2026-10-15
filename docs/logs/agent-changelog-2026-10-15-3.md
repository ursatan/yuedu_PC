# Agent 变更日志 · 2026-10-15（卷 3）

> 卷 1（`-`）/ 卷 2（`-2`）已封存（单卷 ≤8000 非空白字符即开新卷）。本卷从「第七十一批」开始。

## 第七十一批（用户 9 条复测）：口径纠正（toast 逐条回滚 / 通道归位）· V7 登录浮层 · 18AV「获取网址」两处真因 · `#463②` 启动 splash · `#466`/`#467` 立项

用户报（web/PC）：① V7 登录浮层点浮层外/点源列表就关；③ 18AV 登录页「🌐获取网址」点击不弹页、toast 说「已填写最新网址」而网址框仍空；
④ 18AV luoyacheng 嗅探 `mediaError/fragParsingError`（问是不是站点侧）；⑤ **推翻上一批的 toast 改法**「无需修改只弹最后一条，防止错误信息；按原正常 toast 通路走」并追问「为什么有时底部居中、有时右上角」；
⑥ CDP screencast **进本期基线**；⑦ 问页内跳转是否必须靠 screencast；⑧ 问「同一判据只做一条路径」是什么缺陷类；⑨ `#463` 三条开工。

### (A) toast：**回滚 + 通道归位**（口径纠正）
· 回滚 `api.ts:showRunToasts` 与 `SourceLoginDialog.post` 的「一批只弹最后一条」⇒ 回**逐条**（用户：那样会吞掉错误信息）。
· 追问的答案＝**两条通道**：`android-toast.ts`（底部居中，**源脚本** `java.toast/longToast`：runAction / SSE / 登录对话框）与 `toast.ts`（右上角，**应用自身**反馈）。
  登录对话框此前把脚本 toast 混进「应用反馈」通道 ⇒ 已归位到 `androidToast`（同一句脚本话不再两处出现）。写进 `notes-conventions-ui.md`。
### (B) V7：登录浮层「只认关闭按钮 + Esc」
· 真因：`<div class="lg-mask" @click.self="emit('close')">` —— 遮罩是 `position:fixed;inset:0`，**用户点的「源列表」其实点在遮罩上**
  ⇒ 一次点击既关对话框又看见「Chrome 窗口仍在」（窗口是 `pinned` 会话，**按设计不随对话框关**）。
· 修：去掉 `@click.self`（照 `#459` 三浮层口径）+ **补 Esc 监听**（子层内置浏览器开着时让位，避免一次 Esc 关两层）。
### (C) 18AV「🌐获取网址」——两处**真因**，都在我们这边
· 现象复现（POST `/login {action:'fabuye()'}`）：旧行为 `action=server`（**不弹窗**）+ toast「已填写最新网址」+ 网址框空。
· 真因 ①：core **`java.upLoginData` 整条 API 未实现**（Proxy 兜底空函数）⇒ 脚本写的 `Info['网址']=surl` 静默丢弃。
  修：core 加 `onUpLoginData` 钩子（L1 `makeJavaStub` + worker host 分支 + worker 桩 `rpc('upLoginData')`）
  → 引擎落 `ctx.variables.__upLoginData` → 两引擎登录结果回传 `loginData` → 前端 `applyUpLoginData()` 回填
  （**并在 `loadPlan()` 之后二次回填**，否则「重新检测」把值冲掉）。锁 core 2 条 + engine-rss 1 条。
· 真因 ②：`java.head/get/post` 对**空串/相对地址**静默返回假响应，而上游是 `Jsoup.connect` **抛** `IllegalArgumentException`
  ⇒ 源作者的兜底分支永不触发：`fbyu=source.get('fbyu')+''`（空）→ `java.head(fbyu)` 本应抛→catch 写默认域名 `mm18vd.com`，
  我们却「成功」⇒ `fbyu` 恒空 ⇒ `startBrowserAwait('')`（空地址守卫：不渲染、**也不通知宿主**）⇒ 不弹窗 + `surl` 空 + toast 误报。
  修：core 加 `assertHttpUrl`（只在 `java.head/get/post/ajax/connect/getStrResponse` 出口；**不动** `renderOrFetch` 的 `data:` 兜底）；
  worker 侧 `httpRpcSpec` 同款。实测 `fabuye()` 现在 → **`action=browser` / url=`https://mm18vd.com` / kind=`cookie`**（会弹登录窗）。
· 仍空的一段（**站点侧**）：该默认域今日 `200 / 25366B` 但 **`.list` 计数 0**（源选的是 `.list:nth-of-type(6) a`），
  带源 header 再取直接被 **reset** ⇒ 源作者写死的兜底域名已过期，非我们可修（按用户口径记录并忽略）。
### (D) `#463②` 桌面启动 splash（**本批交付**）
· 真因：主窗口是 `bootstrap()` 的**最后一步**才 `createWindow()`，而前面（渲染桥 / **拉起 bundled server** / 托盘 / 快捷键）要数秒 ⇒ 这段全黑。
· 修：`ensureServer()` **之前**就开 splash（`frame:false` + 置顶 + 不进任务栏），逐步 `splashStep('正在…')`；
  主窗口 `ready-to-show` 时 `closeSplash()`。内联 `data:` HTML（不新增 assets，`build.files` 无需改）。
### (E) 立项（编号已登记）
· **`#466`** CDP screencast **进本期基线**（用户 2026-10-15 改判，`D13` 记录同步改判）：服务端 `Page.startScreencast` + `Input.dispatch*` + 帧通路；
  web 端 screencast 模式（帧渲染 + 输入捕获 + 地址栏/`frameNavigated` 同步）；生命周期复用 `browser-session` 常驻会话与同键串行。
· **`#467`** 缺陷类治本：把源 `header` 求值抽 core **单一实现**（本批只在 RSS 侧补齐，仍是「同一判据写两处」）。
· **`#463③`（web 端 `legado://` 导入转应用内）并入 `#465`**：真因与 `#465` 同源 —— 跨域 iframe **接管不了点击**
  （阅读页/取页走 `fetchWebDoc → buildHtmlDoc` 已有导航桥；`InAppBrowser` 的 `src` 直连没有）⇒ 同一处方（同源壳层渲染 / screencast）。
· ⑦答案：**PC 端 innerBrowser 的 view 模式已是完整浏览器**（`WebContentsView`：原生导航/JS/cookie）；
  **web 端 iframe 不是**（跨域 DOM 读不到、popup 被沙箱拦、`legado://` 只能被 OS 接走）⇒ 「完整加载站点 + 页内跳转」在 web 端**确实要靠 `#466`**。
· ⑧答案：该缺陷类＝**「同一上游判据在两个引擎/两处各写一份 ⇒ 单边修好另一处漂移」**（先例：`#313` 规则桥、`#314`/`#315` 登录共享件抽到 core；
  本批 `header`：`engine-legado` 早有 `getSourceHeaders` 求值、`engine-rss` 只认纯 JSON ⇒ 正文 403）。治本＝抽 core 单实现（`#467`）。
### (F) ④ 归因（**待用户给失败 URL**）
· `18av.luoyacheng.ip-ddns.com` 本机 **DNS ENOTFOUND**（ip-ddns 动态域名，`#427` 已记过）⇒ 该源域本身不可达；
  但 `mediaError/fragParsingError` 说明**确有 m3u8 被喂进播放器**。判据：`networkError/manifestParsingError` ⇒ 多半是我们（取到播放器页/密文）；
  `mediaError + fragParsingError` ⇒ 多为**分片本身**（CDN 拦/字节非 TS）＝站点侧。**需用户给出 dock 里那条失败 m3u8 URL** 才能落锤。
**验证**：core **717/717**（+4）· engine-rss **125/125**（+1）· apps/desktop **48/48** · web `vue-tsc` 零错误 · `tsc`（core/两引擎）零错误 ·
docs-size 超标 **0**（backlog/project-status 已按纪律先折叠再加行）· bundle 已重打 + 3000 已重启（新 bundle）。
**未做（明说）**：`#463①`（RSS `@js:` 挪 worker 池 = V6 治本，需单独成批 + 看门狗复测）· `#465`/`#466`/`#467` 已立项待开工 ·
V8 未复现（用户确认暂未出现）· ④ 待 URL。
