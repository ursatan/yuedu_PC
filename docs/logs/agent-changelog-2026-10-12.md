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

## 第四十一批（同日追加）：`#406` **内核修复** —— 规则桥 JSON 列表跨 worker 边界丢形状（`67626b0`）

### 为什么上一轮的源侧改法没生效（两次误判的纠正）
1. 第一次：用户改的 `chapterList` **结尾是 `cache.delete('kkmh');`** ⇒ `<js>` 的返回值 = `true`
   ⇒ `java.getElements` 得到 1 个布尔元素 ⇒ `$.title` 全空 ⇒ 0 章。（补 `result;` 后 core 探针 = 176 ✅）
2. 第二次（补了 `result;` 仍 0 章）：**不是源的问题**。用 legado 引擎 + 真 HTTP 同一份源文件对照：
   - **L1（无 worker 池）→ chapters = 176** ✅
   - **真 worker 池（生产路径）→ chapters = 0** ❌
   `YUEDU_DEBUG_DETAIL=1` 显示 worker 侧 `[toc] els=1`（L1 为 `els=176`），且那 1 个元素是
   「第一个对象的 JSON 字符串」⇒ 定位到**跨 postMessage 那一步**。

### 真因
`makeRuleBridge` 的 `op='elements'` **一律**把元素 `describeRuleNode` 成
`{outerHTML: JSON.stringify(x), …}`。对 Json 段的 JSON 对象列表是错的，两重后果：
- ① 字段被塞进 `outerHTML` 的 JSON 串 ⇒ 两侧都取不到 `title`；
- ② 描述符元素带**可枚举函数**（worker `mkList` 挂的 `html/text/attr/select…`）⇒ `structuredClone`
  失败 ⇒ `__yueduSendable` 退化为 `String(v)`（元素 `toString` = outerHTML，逗号 join）
  ⇒ 宿主 `getElements` **只拿到 1 个字符串** ⇒ `chapterName` 全空 ⇒ 目录 0 章。

### 修法（对齐 L1，两侧逐字等价）
- `rule-bridge.ts`：`op='elements'` 判定「元素全非 DOM 节点（无 `outerHTML`）」⇒ 回
  `{kind:'values', list}`（**纯值下发**）。
- `worker-pool.ts`：`getElements` 收到 `kind:'values'` ⇒ 原样给回 JSON 数组，
  方法用 `__yueduAttachJsonMap` 挂（非枚举 ⇒ 可克隆），与 `java.getElement` 纯值分支同路。
- `js.ts`：新增类型 `RuleBridgeValueList`。
- ⚠️ 编辑 `worker-pool.ts` 时又踩「模板串内 `${`」：注释里写 `$.…[*]` 直接被当插值 ⇒ esbuild
  `Expected ";" but found "$"`。**worker-pool 的注释里禁止出现 `${` 与反引号**。

### 回归锁
`java-rule-bridge.test.ts` 新增 `#406` 用例：断言**跨回宿主的那个值**仍是数组、条数与字段都对，
并加 L1/worker 同形对偶。**旧锁 `#108` 只验了 worker 内部 `.size()`**，恰好漏掉「返回值形状」这一步
—— 这就是它能一直绿着的原因（新锁的注释里写明了这一点）。

### 验证
core **667/667**（新锁 14/14）· `pnpm -r typecheck` 0 · engine-rss 100 · web 439 ·
server 118/120（2 例环境/抖动：`login-window` 需真开 Chromium 调试端口（单跑必过）、
`#208 同步` flaky（复跑过）—— 已各自单独复跑确认与本次改动无关）。
bundle 已重打（补丁 **3/3**，含 `kind === 'values'` 新分支）⇒ **需重启 3000**。

### 快看漫画：用户侧还需保证（源侧）
`ruleToc.chapterList` 必须**以 `result;` 结尾**（`cache.delete` 不能放末尾）：

```js
<js>
java.setContent(cache.get('kkmh'));
result = java.getElements('$.data[0].comicList[*]');
cache.delete('kkmh');
result;
</js>
```

## 第四十二批（同日追加）：`#406` 正文「只有 2 张图」= **源侧懒加载**（内核无罪）

- **先排除内核**（同款 L1 vs worker 对照）：两条路径**都是 2 张** ⇒ 与上一批修的 `kind:'values'` 无关
  （`ruleContent` 的 `<js>` 返回的是**字符串**，本来就可克隆）。
- **站点取证**（`m.kuaikanmanhua.com/mobile/comics/<id>/`）：静态 HTML 里只有 **2 个** `<img data-src>`
  （懒加载占位），而**整章图片表内嵌在页面 JS 里**：
  `images:[p,q,"https://hs1-p1.v3mh.com/image/c…webp-c.w750?sign=…", …]`（`\u002F` 转义、部分 `&amp;`）
  ⇒ 与 `#407`（boodo）同类「真图不在静态 DOM 里」，但这里**页面内自带整表**，无需额外 API/WebView。
- **候选改法实测**（正则抓 `images:[…]` → 去重 → 拼 `,{headers}` 尾巴）：
  序章 21 · 第1话 **167** · 第2话 157 · 第4话 145 · 第5话(下) 110 · 特典 18 张。
  而 `#12/#20/#30/#40/#60/#100/#150` 恒 **1 张** —— 这些章 `is_pay_comic:c`/`locked:c`
  （`locked_code:10103`），**站点侧本就只给 1 张**（付费锁），不是规则缺陷。
- 结论：**源侧**问题；改法文本已交用户自行应用（按用户要求**未代改源文件**）。

### 追加：改后正文变 **0 张** —— 是**我给的文本被转义吃掉**，不是规则思路错
- 落盘实况（读源文件确认）：`h.match(/images:\s*$$([\s\S]*?)$$/)` —— 我给的 `\[` / `\]`
  被粘贴链路吃成了 **`$$`**（PowerShell 替换语义的典型痕迹）⇒ 正则永不匹配 ⇒ `out` 空 ⇒ 正文为空。
  引擎实测**复现** `[0, 0, 0]`。
- **改法（避开中括号转义）**：用 `indexOf('[')` / `indexOf(']')` 定位内嵌数组，
  正则里**不再出现 `\[` `\]`**。同一引擎实测：**157 / 145 / 167 张** ✅
- ★ 教训（写进给用户的规则时同样适用）：**规则文本要避开容易被粘贴链路吃掉的转义**；
  能用 `indexOf` 表达的边界就不要写成正则转义。

## 第四十三批（同日追加）：`#409` 内核修复 —— `StrResponse.headers()` 缺 okhttp 方法面

### 症状 → 真因（真源逐步取证，非推断）
用户真机：18AV 分类下**无内容卡片**，报 `SELECTOR_MISS@parse`（ruleArticles 整段跑出 0 条）。
引擎内复现（真 worker 池 + 真 HTTP）逐步执行源自己的 `rrcheck()`：

| 步骤 | 结果 |
|---|---|
| data-URI 分类 URL → hex → `java.hexDecodeToString` | `/zh/chinese_list/all/1.html` ✅（`#408(a)` 生效） |
| `surl()` + `java.ajax(full)` | **1814 字节「年满18岁声明」闸页**（`#fwin_dialog_submit` 的 onclick 带目标 URL） |
| `java.connect(url19).headers().values('Set-Cookie')` | **`TypeError: ....values is not a function`** ❌ |

⇒ rrcheck 崩 ⇒ 列表 0 条。根因是**类级**的：Legado 的 `java.ajax/connect/get/post/head` 返回
`StrResponse`，`headers()` 是 **okhttp `Headers`**（get/names/values/size/toMultimap）；
本仓只在「规则桥的 StrResponse 工厂」实现了该视图，**同步 HTTP 出口
（L1 `syncHttp` / worker `strResponse`）给的是普通对象**。语料面：3 处 / 2 源。

### 改法（唯一实现 + 两侧同面）
- 新增 `core/src/selector/ok-headers.ts`：`OK_HEADERS_SOURCE`（源码串，L1 与 worker 共用一份，
  同 `URL_PREP_SOURCE` / `JSON_MAP_METHODS_SOURCE` 先例）+ 宿主 `okHeaders()`。
- L1 `syncHttp` 用它；`StrResponse` 工厂里那份**第二实现**删除、改复用（顺带消除漂移）。
- worker `WORKER_SRC` 注入，`strResponse.headers()` 用它。
- 兼容面：视图**平铺小写键**（`headers()['content-type']` 旧写法照旧可用）、
  `toMultimap()` 保持既有口径 ⇒ 零回归。
- ⚠️ 又踩模板串陷阱：`WORKER_SRC` 注释里写了反引号 ⇒ `TS1127 Invalid character`（**第五次**）。
  worker-pool 注释：**禁反引号 + 禁美元花括号**。

### 回归锁
`ok-headers-409.test.ts` **3/3**：纯函数 + **L1** `java.connect(...).headers().values(...)` + **worker** 同句
（计数池断言真进 worker）。只测纯函数会漏掉「出口没接上」这个真断点。

### 18AV 剩余（未闭环，本修不可解）
补上 `values` 后 rrcheck 不再抛错，但**重放请求返回 0 字节**（站点对无「声明页会话」的重放不给内容，
首访恒是闸页）⇒ 需按站点头流程（登录信息「网址」填可用域名 + 站点会话），属**站点侧/需真实交互**。

### 其他三项（用户本轮清单）
- **咚漫其余分类「无内容」**：维持 `#405③`（站点侧：`genre` 页返回全站、按类过滤只对页面 JS 生效）。
- `#406` / `#407`：用户确认**正文已正常加载** ⇒ **结案**。
- **portable.exe 已重打**（含 `#409` 修复；`prepare-dist` + `electron-builder --win portable`）。

### 新登记
- **`#410`**：`cookie.setWebCookie(url, ck)` 本仓**未实现** ⇒ 落到 java Proxy 的「未实现返回空」兜底
  = **静默**（违反铁律 4；18AV `rrcheck` 用到）。非阻塞，待办。

## 挂账

- `#405③`（咚漫 `genre` 页服务端返回全站、按类过滤只对页面 JS 生效）
  —— 属「站点侧 / 需 WebView」范畴，维持挂账（`#405` 其余两项已结案）。
- `#406`：**内核已修**（`67626b0`，见第四十一批）；`#407`：**源侧已修**（boodo 图片 API）。
  ⚠️ 保留两条结论备查：
  ① 上游 `AnalyzeRule.evalJS` 的 bindings **没有 `$`**（`AnalyzeRule.kt:896-915`）⇒ 在 `<js>` 里
     裸写 `$.data` 属源侧写法错误（上游同样是 ReferenceError）；
  ② `<js>` 的返回值 = **最后一条表达式** —— `cache.delete('kkmh');` 收尾会把返回值变成 `true`
     （引擎侧症状就是「目录 0 章且**没有** tocError」：`parseChapters` 对 0 条返回 `undefined`，
     `engine.ts:2937`；`chapters` 字段直接消失）。
