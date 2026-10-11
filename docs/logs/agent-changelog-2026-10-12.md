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

## 挂账

- **`#406`**（快看漫画目录 0 章）：已定位为 `java.setContent(x)` 后脚本里 `$` 仍是旧内容
  （`l1Eval` 把 bindings 拷成全局值；实例 `setContent` 不重绑 `$`）。修法需动**求值内核**语义
  ⇒ **等用户在 A/B/C 拍板**（A 判源侧写法 / B 内核让 `$` 动态重绑 / C 先搁置）。
- `#405③`（咚漫全量不分页，需 WebView）· `#407`（漫神/永远正文占位图，站点侧 JS）
  —— 均属「站点侧 / 需 WebView」范畴，维持挂账。
