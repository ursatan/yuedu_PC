# Agent Changelog · 2026-10-12（第三十九批：`#408` 18AV WebView 型 RSS 收尾）

> 上一批（第三十八批）为 `#405`~`#407` 归因取证 + `#406` 定位（只读、未改码）。
> 本批落地 `#408` 两项；`#406` 待用户在 A/B/C 间拍板（不擅自改求值内核，见文末）。

## `#408(a)` engine-rss：URL 选项 `type` ⇒ 响应体按「字节 hex」

- 上游依据（逐行）：`AnalyzeUrl.kt:461-463`
  `if (type != null) return StrResponse(url, HexUtil.encodeHexStr(getByteArrayAwait()))`
  —— 该分支**先于** WebView / charset 解码；`data:` URL 走 `getByteArrayIfDataUri()`
  （`:683-694`，正则 `^data:.*?;base64,(.*)`）⇒ **解出的字节就是「响应体」**。
- 18AV 用法：分类/搜索/链接的值形如 `data:;base64,<b64(路径)>,{"type":"18av"}`，
  base64 里是**路径字符串**（`startJs` 自己 `java.base64Encode("/zh/chinese_list/all/"+page+".html")`）；
  源规则再 `java.hexDecodeToString(result)` 还原路径、拼 `surl()` 后自行请求。
- 修：
  - `env.ts` `FeedRequest` 新增 `type`；`buildFeedRequest` 从 URL 选项透出 `type`
    （**从「不处理的渲染层字段」名单移除** —— 它是响应体编码开关，不是渲染层）。
  - `engine.ts` `fetchText`：`bodyAsHex` 时请求带 `responseType:'arraybuffer'`，
    正文 = `Buffer.from(bytes).toString('hex')`（hex 分支不走「响应非文本」闸门）。
- 依赖确认：HTTP 层是 undici `fetch`，**原生支持 `data:` URL**（实测
  `fetch('data:;base64,...')` → 200 + 解出字节）⇒ 无需在引擎侧再实现 base64 解码。
- 锁 `packages/engine-rss/src/data-uri-type.test.ts` **4/4**：
  ① 模板求值 + `data:` 原样 + `type` 透出；② 无 `type` 对偶（不产生 type）；
  ③ `category()` 端到端：请求取 arraybuffer、规则收到纯 hex、`hexDecodeToString` 还原出路径；
  ④ 无 `type` 的普通列表不取 arraybuffer、body 原样文本。

## `#408(b)` web：正文页 `java` 垫片（`buildContentJavaShim`）

- 缺陷类别：18AV 的 `ruleContent` 是**源作者写的整页播放器脚本**：
  `eval(await window.importScriptAwait('…/artplayer.js'))`、`await playu(url)`、
  `java.openVideoPlayer(u,title,true)`、`source.get/put(...)`。上游 `preloadJs` 把这些符号
  注入 WebView 全局；本仓正文 iframe 是 opaque origin 且 `makeJavaStub` 只覆盖规则求值面
  ⇒ 页面脚本 ReferenceError ⇒ 卡在播放器占位。
- 修（内容侧垫片 + `postMessage` 回宿主，与 `buildStartPageJavaShim` 同型号）：
  - `java.openVideoPlayer` / `openUrl` / `longToast|toast` ⇒ `postMessage({yueduReaderJava})`；
  - `playu` / `webViewGetSourceAwait` ⇒ **RPC**（带 `id`，15s 超时兜底回空）；
  - `importScriptAwait` ⇒ 壳内 `fetch`（NET 桥已把 http(s) 改写到 `/api/proxy`）；
  - `source` / `cache` ⇒ 壳内**内存态**（opaque origin 无持久存储，单次会话语义）。
  - `buildHtmlDoc` **按内容特征自门控**注入（`importScriptAwait|webViewGetSourceAwait|openVideoPlayer|playu`），
    普通正文一字不改；位置在 NET 之后。
- 宿主（`ReaderOverlay`）：`openVideoPlayer` → **本仓播放器**（`player.openDirect`，HLS 由我们处理）；
  `openUrl` → 新标签；`toast` → 全局提示；`resolve` → `#394` 的 `/api/media-resolve` 二级解析后
  **定向回填**正文 iframe（`contentWindow.postMessage`，不广播）。
- 锁 `apps/web/tests/html-reader-java.test.ts` **8/8**（真跑垫片：报文形状 / RPC 回填回路 /
  source·cache 内存语义 / 自门控 / 无反射引号与字面 script 闭合标签）。
- ⚠️ 已知边界：源的「默认」播放器档走页面内 Artplayer（需页面自带的 hls 能力）；
  「阅读/外部」档走 `java.openVideoPlayer`/`openUrl`（**本仓播放器，路径最稳**）。

## 验证与交付

- 基线：engine-rss **100/100** · web **439/439** · server **120/120** · `pnpm -r typecheck` 全绿 ·
  `node scripts/docs-size.mjs` 超标 **0**。
- 提交 `0976711`（6 文件，+435/-3）。
- `apps/desktop/server-bundle.mjs` 已重打（esbuild + 后置补丁 **3/3**）· `apps/web/dist` 已重建。
- ⇒ **改过服务端 ⇒ 需重启 3000；刷新页面。**

### 构建备注（本机环境）

- `bash` 在本机是 **WSL**（无 node、无 binfmt 互操作）⇒ `sh apps/desktop/build-server.sh` **静默不产出**。
  本轮改用 **Windows node 逐步执行同一脚本的步骤**（esbuild → `mkdir/拷 patch.json` →
  拷 `xhr-sync-worker.js` → `node apps/desktop/patch-bundle.mjs`）。
  esbuild 0.28 的 ESM 输出已保留 `import.meta.url` ⇒ 脚本里那两处 `sed`（`import_meta`）本就是 no-op
  （grep `import_meta` = 0）。
- `apps/web/dist` 由 `resolveWebDist()` 的候选 `apps/desktop/../web/dist` 命中 ⇒ 开发态无需再拷 `web-dist`。

## 第四十批（同日追加）：`#405` 结案 · `#406`/`#407` 定位与源侧修复

### `#405` 结案
用户 10-12 确认「咚漫已正常加载目录、正文」⇒ `#405①②`（封面 `,{headers}` 尾巴 + 剥离 `{,}` 可选段）
在真机生效；`#405③`（`genre` 页返回全站 3.34MB，按类过滤只对页面 JS 生效）维持「站点侧/需 WebView」。

### `#406` 快看漫画目录 0 章 —— 根因在**源侧写法**，已由其修正后实测通过
- 用户已把 `ruleToc.chapterList` 改为 `java.setContent(cache.get('kkmh')); result = java.getElements('$.data[*].comicList[*]')`。
- **本地真链路实测**（`tmp/probe-406c.mts`，legado 引擎 + 真 HTTP，不走 3000 的旧 bundle）：
  - 用户当前源 ⇒ `detail` **chapters = 176**（第一条「概念序章 …」）；
  - **对照**（改前的裸 `$` 写法）⇒ **chapters = 0**；
  - 诊断版 chapterList ⇒ `raw=85465 dataN=1 comicListN=176`；详情页 `htmlLen=97285 hasNUXT=yes/75224`。
- 另证：core 的 `java.setContent(json)` + `java.getElements('$.data[*].comicList[*]')` 链**本身是通的**
  （最小探针：26 项、逐项 `$.title`/`$.id` 正常）——前提是 `env.javaExtra` 与求值器 `hooks.javaExtra`
  是**同一个对象**（`analyze.ts:694` 的 `Object.assign(env.javaExtra, ruleApi())`）。
- 结论：**代码无需改动**；用户看到「还是 0 章」= **3000 仍是旧进程**（启动时加载的源文本 + 本次 `#408` 的旧 bundle）
  ⇒ **重启 3000 + 刷新**即可。
- 顺带留痕：该源 `ruleBookInfo.wordCount` 在 init 之后求值（`result` 已变成 NUXT JSON，不再含 `__NUXT__` 字面量）
  ⇒ 恒报 `Cannot read properties of null`，属**源侧写法问题**，引擎只留空不阻断（已有日志）。

### `#407` 漫神 / 永远漫画（优）正文占位图 —— 无通用引擎解，走**源侧** boodo 图片 API
- 站点取证（`m.mhkami.com/chapter/35355/883941.html`）：正文容器 `#imgsec` 里**只有 1 个**
  `<figure class="item reader-pic-slot" data-chapter-id="…" data-aid="…" data-pic-index="0">`，
  内含 `<img src="/static/boodo/img/load.gif">`；真图由 `/static/boodo/js/reader-pics.js`
  **滚动时** `POST /api/comic/read/pics`（`id` / `aid` / `offset` / `limit`）分页拉取，
  响应 `{code:1,data:{pic:[{pic,id}],offset,limit,total}}`（实测 `total:1`/`2`）。
- **通用渲染兜底不可行（实证）**：`ctx.webRenderer` 在本机走 L2（`chrome-headless-shell --dump-dom`），
  渲染该页得到 18 张图**全是百度广告静态资源**（`pss.bdstatic.com` 等），
  且页面本身只有 1 个槽（不滚动不会新增）⇒ 「渲染后重新取图」这条路对该类站点不成立。
- 修法（源侧，已写入 `data/sources/book-482/`）：
  - `🎨漫神`（`#imgsec@all`）与 `🎨永远漫画（优）`（`#imgsec@html`）的 `ruleContent.content`
    换成一段 `<js>`：从 `baseUrl` 取 origin、从 `.reader-pic-slot@data-chapter-id/@data-aid` 取参数，
    `java.post` 分页到 `total`，拼 `<img src>`；**取不到槽位时回落原规则**（降级不恶化）。
  - 实测（`tmp/probe-407.mts`）：漫神第 1/2/3 话 ⇒ `tuer.justpic01pt.com/.../0/cc5f2ac0….jpg`、`1/1.jpg`+`1/2.jpg`、`2/1.jpg`。
- 结论：`#407` 可解，但**属源侧**（站点私有分页 API）；引擎侧只保留「图片型正文按内容形态兜底」的既有语义。

### 交付与重启
- 本轮**无引擎/前端代码改动**（`#408` 之后未再改码）⇒ bundle / web dist 无需重打。
- 但 `data/sources/book-482/*.json` 已被改动（`#406` 由用户改、`#407` 由本批写入）⇒
  **必须重启 3000**（源在启动时加载）+ 刷新页面。

## 挂账

- `#405③`（咚漫 `genre` 页服务端返回全站、按类过滤只对页面 JS 生效）
  —— 属「站点侧 / 需 WebView」范畴，维持挂账（`#405` 其余两项已结案）。
- `#406`/`#407` 均已**源侧**解决并本地实测通过（见上）；`#406` 的原始定位
  （`java.setContent(x)` 后裸 `$` 仍指旧内容）不再需要改求值内核 —— 用户已把源改成
  `java.getElements(JSONPath 字符串)` 形态绕开 `$`。
  ⚠️ 保留结论备查：上游 `AnalyzeRule.evalJS` 的 bindings **没有 `$`**（`AnalyzeRule.kt:896-915`），
  所以在 `<js>` 里裸写 `$.data` 属源侧写法错误（上游同样是 ReferenceError）。
