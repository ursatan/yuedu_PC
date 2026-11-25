# 交接文档 §4「当前状态」历次批次记录（第 1~23 批 · 历史 · 只读）

> 抽取自 docs/02-交接文档.md 重构前快照（2026-09-28）。
> 属**变更记录**：每批改了什么、真因、实测数字。当前有效状态见 ../live/project-status.md。

## 4. 当前状态

### 4.1 基线数字

| 基线                          | 说明                                                                        | search            | detail            | toc                | content           |
| --------------------------- | ------------------------------------------------------------------------- | ----------------- | ----------------- | ------------------ | ----------------- |
| `2026-09-17-post2.json`     | 上一轮对照                                                                     | 308/557           | —                 | —                  | —                 |
| **`2026-09-19-post5.json`** | 修复前（干净跑）                                                                  | **326/557 (59%)** | 302/326 (93%)     | **263/263 (100%)** | 228/263 (87%)     |
| `2026-09-20-post7.json`     | （类N/O/P/O2 + 诊断面之后）                                                       | 320/557 (57%)     | 304/320 (95%)     | 264/304 (87%)      | 229/264 (87%)     |
| **`2026-09-23.json`**       | ✅ **当前有效基线**（614 源 / **分段跑合并**（`--offset`）/ 服务端失联无效样本 **0** / 累计 40.1 分钟） | **373/614 (61%)** | **361/373 (97%)** | **328/361 (91%)**  | **256/328 (78%)** |
| `2026-09-21-post8c.json`    | （历史）类T 加固后；609 源 / 2106s                                                  | 359/609 (59%)     | 347/359 (97%)     | 304/304 (100%)     | 234/304 (77%)     |

> 注（2026-11-25）：上表所列 `2026-09-17-post2.json`、`2026-09-19-post5.json`、`2026-09-20-post7.json`、`2026-09-23.json`、`2026-09-21-post8c.json` 原文件已删除（现行保留 `bn*` / `r21..r28` / `bz*`）；数字为当时快照，未改。

- ⛔ **`2026-09-21-post8.json` / `post8b.json` 勿直接引用通过率**（当时引擎**自己在打满本机连接能力**，  
  样本被自身污染）。（原文件已于 2026-11-25 删除，现行保留 `bn*` / `r21..r28` / `bz*`）**根因已定位（2026-09-21 第二轮，见 §4.2 类T 与 §4.6）**：
  - **指纹**：post8b 里 `NETWORK@request:连接超时` **200 起**，覆盖 **209 个不同主机**，  
    且这些源耗时**精确落在 10.1–10.6s** —— 正是 **undici `connectTimeout` 默认 10s** 的指纹；  
    跨 200+ 主机"同时"连不上 ⇒ **本机侧**（站点不可能同时坏），与用户观察到的「整局域网卡死」同因。
  - **真回归**：post7 通过 → post8b 失败的 search 有 **135 个**（其中 112 是连接超时）。
  - ⚠️ **上一轮的错误结论**：曾用「curl 直连这些主机 0.07–1.4s 就响应」推断"网络没问题、是环境降级窗口"。  
    该推论**不成立** —— 本机有 `http_proxy` 时 **curl 走代理、Node 的 fetch 直连**，两者可达性不可互推  
    （`/api/diag` 的 `env.proxyMismatch` 就标这个状态）。已写进 §4.6 与技能。
  - **护栏下复跑**（并发 6 / 单主机 2 / 带宽 30%）：真回归样本（135 里抽 20）**0/24 → 22/24 通过**  
    （`data/baseline/recheck-cto2.json`）；另 6 个仍 10s 失败的逐个验后确认是**真不可达**（原文件已于 2026-11-25 删除，现行保留 `bn*` / `r21..r28` / `bz*`）  
    （DNS 被污染到 Facebook/Twitter IP，且经代理也 502），不是回归。
  - **结论**：无界并发把**本机连接能力（NAT/端口表）**&#x6253;满 → 合法连接也建不起来 → 10s 超时。  
    **限速解决不了它，必须同时限连接数**；加固见 §4.2 类T 与 `net/index.ts` 顶部注释。
  - ✅ **`post8c` 重跑（加固后，2026-09-21）验证了结论**：**每一段都超过 post7**  
    （search 320→**359** · detail 304→**347** · toc 264→**304** · content 229→**234**，源数还多了 52 个）；  
    运行期 `/api/diag`：**峰值在飞 6（= 上限）· 尝试 3266 · 重试 28（恢复 3）· 流量 118.6MB · 截断 0**；  
    **连接超时 200 → 11（↓95%）**。`--diff post7 post8c` = **转好 56 / 回归 12**，12 处逐条定性：  
    6 处单并发复跑**完全恢复**、2 处**部分恢复**、**3 处是本机 DNS 把域名解析成空地址**（`::`，环境侧）、  
    1 处是已知的 worker 桥 4MB 上限（#105）→ **零代码回归**。
  - **与本题无关的 2 处代码类**（勿混）：`聚合书库` 复跑全通（站点间歇）；  
    `枫叶音乐盒` 的 `rpc result exceeds SAB` = worker 桥 4MB 上限被媒体体触发（旧代码逐字复现，见 #105）。
- post7 ⇄ post5：**转好 55 处 / 回归 18 处**；18 处经**两轮单并发复跑 + 原始响应取证**定性为**全部站点侧/网络波动**：  
  复跑②（干净）下 **9 源恢复满段**、2 源仅 content 失败（其中 `5shk` = 站点改版，页面已无 `id="nr1"`）、  
  5 源 search 恒 0 条（站点限流间歇：同源同参数不同时刻 `新书本网` 100↔0、`红牛资源` 50↔0）、2 源网络超时。  
  **两轮结果不同本身就是证据**（引擎缺陷会确定性复现）。**无代码回归**；`Invalid or unexpected token` 10 → **0 例**。  
  ⚠️ 逐源口径别看「toc 100% → 87%」这类比值 —— 分母（上一段通过数）同时变了，要看 `--diff` 的逐源结论。


- post5 ⇄ post2：**转好 129 处 / 回归 14 处**；14 处逐条定性后**全部非代码问题**（详见提交 `8c5e6e6`）。
- post7 是**本轮三类求值语义修复（类N/O/P/O2）的回归门禁**：跑完必须 `--diff` 出「由通过变失败」清单，  
  可疑项按单并发定性（见 §8 收尾）。
- 语料口径（2026-09-20 实测）：桌面语料 `data/sources/book-482/` **484 源**（文本 394/图片 58/音频 14/视频 10/文件 8），  
  其中带 `exploreUrl` **365**；导入叠加净新增 **76**；**服务端可服务 556**（带 `hasExplore` **431**）。


### 4.2 已修类别清单（**勿重复报**，每条都有回归测试）

| 类别 | 症状判据 | 提交 | 关键文件 |
| **类AY：`BitmapFactory` 缺 webp 解码** | 🎨🔞禁漫天堂**「图片还是切条的，没有解密」**（用户连报两轮）；`imageDecode` 脚本确实执行了却看不到效果 | 切条还原脚本要拿像素才能重排（`var img = BitmapFactory.decodeByteArray(result,…)`），而站点正文图已是 **webp（有损 VP8，实测 `…/photos/303036/00001.webp` 首 chunk = `VP8 `）**；`BitmapFactory` 原本只实现 JPEG/PNG ⇒ 抛 `不支持的图片格式「webp」` ⇒ **回退原图**（铁证：直连与经代理字节 **sha1 全等**，216924 字节） | 本轮 | 新增 `core/selector/webp.ts` + `webp-wasm.ts`：把 libwebp 的 wasm（95,255 字节，取自 `@cwasm/webp@0.1.5`，MIT）**base64 内联**，`WebAssembly.Module/Instance` **同步**实例化 ⇒ `decodeByteArray` 走 webp 分支。★ **不 require 那个包**：它在模块顶层 `readFileSync(__dirname + '/webp.wasm')`，而 esbuild 打的是 **ESM 单文件**（没有 `__dirname`）⇒ 会让**服务端起不来**；内联后零外部文件依赖（与 jsdom 内联策略一致），**未新增任何 npm 依赖**。回归锁 `android-graphics.test.ts` 第⑤例（用无头 Chrome 生成的合成有损 webp 样本，避开站点素材） |
| **类AZ：`java.toast` 只接了登录流程** | 用户报「`java.toast` / `java.longToast` **未正确接管、未正确弹出提示信息**」 | 两处**静默丢弃**：① **worker 沙箱里 `toast/longToast` 就是 `() => undefined`**（而绝大多数源走 worker —— 判定含 `java.ajax` 即进池）；② 引擎只在**登录流程**传了 `toastSink`，搜索/详情/目录/正文四处 `makeEnv` 都没传 ⇒ 这些阶段的 toast 全丢。语料实测 **69 个源**用 toast（其中 **31 个**用在搜索/详情/目录/正文），而这类源的反馈往往**只有 toast**（动作不改任何字段）⇒ 用户看到的就是「点了没反应」 | 本轮 | ① `EngineContext` 加 **`toastSink`**（宿主注入的收集槽，引擎 `onToast` 缺省回落到它 ⇒ 四个阶段不必逐个改调用点）；② worker 侧 toast 走**同步** `rpc('toast')`（**不能用 `rpcNoWait`**：它是「发完就走」，宿主处理晚一个 tick，引擎返回后尾部 toast 会丢 —— 正是旧缺陷的形状），且宿主 rpc 分支**短路**不进 `hostRpc`；③ `hub.run` 把收集到的原话附加为响应的 `toasts`；④ **聚合搜索是 SSE，结果对象挂不住 toasts** ⇒ 新增 `EngineEvent{type:'toast'}` 随流逐条下发；⑤ 前端新增 **Android 风格 toast 通道**（`apps/web/src/android-toast.ts` + `components/AndroidToastHost.vue`：底部居中、半透明深色胶囊、**向下渐隐**），并在 `api.ts` **集中消费**（`runAction` + SSE 事件两处）⇒ 所有页面自动生效。回归锁 `java-toast-bridge.test.ts` 3 例 |
| **类BC：文本源正文是媒体直链 ⇒ 前端不渲染播放器** | 用户报「🎬🔞麻豆传媒AI：**点击目录，未唤起播放器**」 | 该源 `bookSourceType=0`（文本）⇒ `detail.kind='book'`；**但 `content` 产出的是一条 m3u8 直链**（引擎早已按「内容形态」把它归到 `media`）。而前端 `isMedia` **只看 `detail.kind`** ⇒ 整块媒体区**根本不渲染**，用户点完目录**什么都看不到**（连「未取到媒体地址」都没有）。★ 这是上一轮「类型标记不可信，看内容形态」那条原则**只落到了引擎侧、没落到 UI 侧** | 本轮 | ① 前端 `isMedia` 改为「`kind` 命中媒体类 **或** 本章真的带 `media.url`」（内容形态驱动）；② 新增通用播放器组件 `components/MediaPlayer.vue`（artplayer + hls.js），替换原来的裸 `<video>`；③ **顺带修**：媒体章节 `paragraphs` 本来就空，而 `openChapter` 只看 paragraphs 就报「正文为空」⇒ 播放器上方永远挂一条像报错的文案（改为 `!paragraphs && !media` 才报）。验收：无头浏览器端到端（见探针表 `probe-media-player.mjs`） |
| **类BD：m3u8 在浏览器里放不了（CORS + 无原生 HLS）** | 承接类BC —— 换成播放器后**仍然不动**：`readyState=0`、且没有任何错误提示 | 两个独立原因，**`node` 里一个都验不到**（node 没有同源策略）：① **播放列表直连被 CORS 拦掉**（页内 `fetch` → `Failed to fetch`；而分片/密钥直连是 200）⇒ 只有服务端能绕过；② **Chromium 没有原生 HLS**，裸 `<video src=…m3u8>` 只会报 `no supported source`（错误信息完全指不到原因）。语料里 **10 个源**的直链是 m3u8 | 本轮 | ① 播放列表**一律走 `/api/proxy`**；② 代理回传前**把相对地址改写成绝对**（`apps/server/src/hls.ts` 的 `rewriteHlsPlaylist`：`#EXT-X-KEY/#EXT-X-MAP/#EXT-X-MEDIA` 的 URI 属性 + 裸地址行）—— 因为 hls.js 是按「它拿到的列表 URL」解析相对分片的，列表一旦是 `/api/proxy?u=…`，相对分片会被解析成 `/api/proxy?u=…/seg1.ts` 这种垃圾地址；③ 前端用 **hls.js**（已是本仓依赖；它走 MSE ⇒ `video.src` 是 `blob:`，**不能**用「src 含 m3u8」判断是否在播）；④ 分片/密钥**能直连就直连**（数量多、体积大，走代理会吃满网络护栏），仅当源声明了防盗链头时才用 `xhrSetup` 一并代理。回归锁 `apps/server/src/__tests__/hls-playlist.test.ts` 6 例。**实测**：麻豆 `paused=false readyState=4 t=10.8s` |
| **类BE：音频「播放失败」是三种成因叠在一起** | 用户报三条错误：`The play() request was interrupted by a new load request` · `Failed to load because no supported source was found` · `The element has no supported sources`，并问「**传给播放器的时候，没有把所有媒体地址发过去？**」—— 确实没有 | ① **只下发一个候选**：`extractFromRaw` 取 `cands[0]`，而候选排序是**启发式**（标签 → 播放器变量 → 规则字面量 → 裸扩展名 URL），真实播放页常有广告位/预告/多线路 ⇒ 取错就彻底放不了；② **并发竞态**：`playAt` 要「解析地址（网络）→ 设 src → `await play()`」，这期间用户再点一次（或改道 watch 同时触发）就会并发进来，后一次赋值 src 打断前一次 pending 的 `play()` ⇒ AbortError；③ **带时效签名的直链被长期缓存**：实测 🔊Hi歌曲音乐网 同一首歌两次解析出的地址不同（路径里的签名段就是过期时间），缓存住过期签名 ⇒ 403/HTML ⇒ 报「no supported source」；④ 顺带：`new Audio()` 遇到 m3u8 也报同一句（`<audio>` 更放不了 HLS） | 本轮 | ① 契约/引擎：`UnifiedContent.media` 与 `UnifiedPlay` 新增 **`alternatives: string[]`**（备选直链，逐条按 base 解析 + 去重），前端**按序尝试、成功即停**；② 媒体元素改用 **`<video>`**（`HTMLMediaElement` 超集：纯音频行为完全一致，还能挂 hls.js）；③ 播放请求加**序号闸门**（只有最新一次能改元素/写错误，被取代的静默退出 —— 那不是失败）；④ 直链缓存加 **5 分钟 TTL**，且**两轮策略**：第一轮试完所有候选仍全败 ⇒ 丢缓存**重新解析**再试一轮；⑤ 错误按 `MediaError.code` 映射人话（1 中断 / 2 网络 / 3 解码 / 4 格式或直链失效）；⑥ `el.play()` 的 AbortError **不再当失败上报**（装载新地址时必然发生）。回归锁 `media-alternatives.test.ts` 4 例 |
| **类BF：音频浮窗「层级被压」+「关闭仍有驻留」** | 用户报「浮窗固定在右下角（要能拖动 / 记忆位置 / 置顶 / 贴边隐藏）」「**点击关闭仍有驻留？点击关闭应完全退出**」 | ① `z-index: 900` **低于阅读浮层的 1000** ⇒ 一开详情页浮窗就被盖住（用户说的「置顶显示」正是这个）；② `close()` 只 `pause()` + 置 `closed`：元素仍持有 src 与缓冲（标签页/任务栏继续显示「正在播放」）、Media Session 元数据与动作处理器还在（系统媒体面板仍显示这首歌）、store 里 `book/tracks` 还在 ⇒ **三处驻留** | 本轮 | ① z-index 改为**内联可控**（置顶 1200 / 普通 500）并加 📌 按钮；② 新增 `floatPos` + `edgeDock` + `onTop` 三个 store 状态：**整块浮窗可拖动**（排除 `button/input/select`，否则控件点不动）、拖动中只写本地值（松手才落 localStorage）、松手按「元素边缘离视窗边缘 ≤24px」吸附并半隐（`:hover` 自动滑出）、视窗 resize 或浮窗重开时收敛回可见区；③ `close()` = **完全退出**：先落进度（续播点不丢）→ 序号自增让在途请求失效 → `detach()`（销毁 hls + 清 src + **`load()`** 释放缓冲与连接）→ 清空 `book/tracks/index/…` → `mediaSession.metadata = null` + 清空全部 action handler。**实测**：关闭后 DOM 无 `.ap-wrap`、`src` 属性为 null、`networkState=0`、`mediaSession.metadata=null`、进度仍在。⚠️ `currentSrc` Chromium **不同步清**（4s 后仍是旧字符串），所以判据用 `networkState===0`（元素已无可用源）而不是它 |
| **类BG：HLS 的「列表走代理」一旦没做地址重写，相对子地址全废** | 用户实测三源播放失败（**非个例**）：红牛 `mediaError/fragParsingError`、小鸡 `networkError/fragLoadTimeOut`、黄色仓库 `networkError/levelParsingError`；并明确指出「**做这个浮窗之前影视源都能正常播放**」 | 影院链原先用 `views/PlayerView.vue`：`hls.loadSource(原始URL)`（**全程直连**，相对地址由 hls.js 原生解析）。浮窗化后统一走 `MediaPlayer`，而上一版那里写的是「**m3u8 一律走代理**」⇒ 播放列表的 URL 变成 `/api/proxy?u=…`，**相对地址（master 的子列表、相对分片）就被解析到代理路径下**（`/api/proxy?u=…/2000kb/hls/index.m3u8`）⇒ 三个报错全是这个形状。**只要服务端不做重写（例如进程还在跑旧 bundle）就必然发生** —— 这正是用户遇到的 | 本轮 | `components/MediaPlayer.vue` 改为**三级取址阶梯**（失败自动升级）：**0 全直连**（与旧 `PlayerView` 一致，相对地址原生正确）→ **1 列表走代理、子请求直连**（解决列表 CORS，实测麻豆的 m3u8 直连 `Failed to fetch`）→ **2 全走代理**（解决子请求防盗链/CORS）。并把「相对→绝对」的**重写同时做在客户端**（`rewriteRelativePlaylist`，与 `apps/server/src/hls.ts` 同规则）⇒ **不再依赖服务端进程的版本**；列表经代理时自取文本、重写后以 blob 交给 hls.js。另加故障复现开关 `YUEDU_HLS_REWRITE=0`（关掉服务端重写，用来验证客户端兜底真的有效）。**实测**（服务端 `YUEDU_HLS_REWRITE=0` 模拟旧版）：黄色仓库 `t` 连续推进到 20.9s、缓冲 79.5s、分片直连 200、零错误 ✅；麻豆只出现 **1 次**失败请求（直连被 CORS 拦）后自动升级到代理并正常播放 ✅ |
| **类BH：CMS 的 `vod_url` 变体 + `ac=detail` 精简版** | 用户报「**大地资源：没有解析到选集**」（三个同源条目全中），且指出「这个源需要 `?ac=videolist`，之前是能成功的」 | 该站（`https://dadiapi.com/feifei2/`）**不是标准 AppleCMS**：`?ac=detail&ids=<id>` 只回 `{vod_id, vod_name, list_name, vod_play:"dadim3u8"}` —— **既没有 `vod_play_url` 也没有 `vod_url`**；而**同一个 id 走 `?ac=videolist&ids=`** 才带播放串，且字段名是 **`vod_url`**（`vod_play` 是线路名标记）：`vod_url = "在线播放$https://v202510.ddcdnbf.com/…/index.m3u8"`。引擎只读 `vod_play_from`/`vod_play_url` ⇒ **0 章** | 本轮 | ① `packages/engine-maccms/src/normalize.ts` 新增 `normalizeCmsPlayFields()`：`vod_play_url` 为空且 `vod_url` 含 `$` 时补成标准字段，线路名取 `vod_play`（**已在 `CmsVod` 类型里预留 `vod_url` 注释，但没人用它**）；② `detail()`：解析出 **0 集**时用 `ac=<acList>&ids=` 再取一次（`ac=videolist` 在标准 AppleCMS 里同样接受 `ids` ⇒ 对标准源安全，且**正常源不会多打这次请求**）。回归锁 `cms-play-variant.test.ts` 5 例。**实测**：三个大地资源源目录 **0 → 1 章**，`play` 出 m3u8，浏览器端连续播放 ✅ |
| **类BI：列表阶段漏求值 `lastChapter`/`wordCount` ⇒ 借字段副作用的源全废** | 用户报「**🔊潇社音乐：目录 0**」 | 该源把**整条搜索结果**放进 `ruleSearch.lastChapter`：`@js:java.put('json',JSON.stringify(result));''`，目录规则再 `java.get('json')` 取回来当章节列表。而列表阶段只求值了 name/bookUrl/kind/author/coverUrl/intro —— **`lastChapter` 从未求值** ⇒ `json` 从未写入 ⇒ 目录恒为 0 章。**铁证**：开 `YUEDU_DEBUG_DETAIL=1` 后 `[put]` 留痕**一条都没有**（这条留痕机制正是为区分「没写」与「写了读不到」而存在的，见 `putSharedVariable`） | 本轮 | 列表阶段按 Legado `BookList.kt` 补齐逐条求值：`lastChapter`（值回落 `subtitle`，契约里 subtitle = 作者/备注/**更新至**；值随 payload 带走）与 `wordCount`（只为副作用）。★ 教训：**字段的「值」用不上 ≠ 可以不求值** —— 源常把「传数据」塞进字段的 JS 里。回归锁 `list-field-side-effects.test.ts` 2 例。**实测**：潇社音乐目录 **0 → 1 章** + 真实 mp3 地址，`[put] json = {...}` 留痕出现 ✅ |
| **类BJ：`.finally()` 派生的拒绝被 `void` 丢掉 ⇒ 每次单源失败都产生 unhandledRejection** | 用户贴的服务端日志：`[yuedu] unhandledRejection: EngineError: NETWORK@request … at LegadoEngine.runList` | `hub.run` 里写的是 `void out.finally(() => { …同步源变量… });` —— **`.finally()` 会派生一个新 promise，原 promise 拒绝时它也拒绝**，而它被 `void` 丢掉了 ⇒ 未处理拒绝。`runList` 的帧就是 `out` 的拒绝来源（用户那条是源侧「连接被重置」）。另有一处同类隐患：聚合搜索的 `void Promise.all(workers).then(() => { ch.push(scan); ch.end(); })` **没有 catch** ⇒ 若 `opts.onEvent`（服务端是**写 SSE 响应流**）抛错，`ch.end()` **永不执行**、SSE 流挂死（前端一直转圈） | 本轮 | ① `hub.run`：改 `then(syncSourceState, syncSourceState)` 双分支 + 函数体 try/catch（既保留同步语义，也不派生没人接的拒绝）；② 聚合搜索：抽出 `emit()` 包住 `onEvent`（客户端断开时写流会抛，**绝不带崩 worker**），并把收尾改成 `Promise.all(workers).catch(记入 failedMap).finally(发 scan + ch.end())` —— 保证流一定收尾。**实测**：故意打失败源（`https___alhs.xyz_` → `502 NETWORK@request`）后，服务端日志 `unhandledRejection` **计数 0** ✅；SSE 事件统计 `{items:6, done:6, scan:1}`（收尾正常）✅ |
| **类BK：`ruleContent.content` 为空时仍去抓章节页 ⇒ 音乐/文件类源「未取到媒体地址」** | 用户报 🔇**潇社音乐**「发现页点卡片 → 点目录 → 播放失败」（前端文案：未取到媒体地址）。该源 `ruleContent = {}`（**空规则**），而 `ruleToc.chapterUrl` **就是 mp3 直链**（`http://uploadttcdn…/47994081035470.mp3`） | 我们照常去抓那一章（把 mp3 二进制取回来）→ 空规则求值为 `''` → `{paragraphs:[]}` ⇒ 前端拿不到任何地址。**Legado 的语义完全不同**（`model/webBook/WebBook.kt:429-432`）：`if (contentRule.content.isNullOrEmpty()) { …“正文规则为空,使用章节链接”; return bookChapter.url }` —— **不发请求**，直接把章节链接当正文 | 本轮 | `packages/engine-legado/src/engine.ts` 的 `content()`：在发请求**之前**判空（`''` / `'null'` 都算空），把章节链接（相对地址按 `env.bookData.tocUrl` → `rule.bookSourceUrl` 补绝对）喂给同一套抽取器 `extractFromRaw` ⇒ 媒体源得 `media.url`、图片源得一段图片地址、文本源得一段 URL 文本（**与 Legado 一致，不做类型特判**）。`srcType/isImageKind/isMediaKind/c` 的声明一并上提到函数前部。**影响面实测 12 源**（音频 4 / 文件 5 / 图片 1 / 视频 1 / 文本 1）：🎬🔞VirtalTaboo直播 `media=<master.m3u8> fmt=m3u8` ✅、📥苦瓜书盘 `paragraphs=[下载直链]` ✅、🔊潇社音乐 `media=<mp3> fmt=audio` ✅。回归锁 `empty-content-rule.test.ts` **7 例**（含「不得发正文请求」的请求计数断言） |
| **类BL：`/api/proxy` 的 Referer 是**单值顺序** ⇒ 只认自身 origin 的媒体 CDN 一律 403** | 用户报 🔊**书音M**「发现页点卡片 → 点目录 → 播放失败」。链路：`content` 给出的直链**是好的**（`api.aikeu.com/api.php?kw=…&sign=…`，node 直取 200 `audio/mpeg`/ID3），**但经代理 502** | 逐个变量隔离出来：代理把 Referer 解析成**源站点 origin**（`https://m.shuyinfm.com/`）⇒ 上游 **403**；同一 URL **去掉 `sid`**（Referer 落到**资源自身 origin** `https://api.aikeu.com/`）⇒ **200**。即该上游**只认自己的 origin**。而 2026-09-23 把「源站点 origin」提到前面是为了**CDN 图床**（图在 `xi.dzuxta.cn`、站点在 `51acgs.com`，用图片 origin 一定被拒）—— **两种相反的防盗链规则都真实存在**，无法先验判定 | 本轮 | 抽出 `apps/server/src/proxy-referer.ts`（`refererChain` / `originOf` / `REFERER_RETRY_STATUS`）并接入 `/api/proxy`：**两段阶梯** —— ① 调用方显式 `?r=` 或**源 header 规则声明了 Referer** → 权威、**单次**；② 否则 `源站点 origin` →（**只在 401/403/404 升级**）→ `资源自身 origin`，去重、缺项不占位。**代价可控**：图床在第一段就成功（与修复前完全一致），仅第一段失败才多一次上游请求；5xx/超时**不重试**。⚠️ 源 header 里的 Referer 键大小写不定，先按 `toLowerCase()` 找出并**从 headers 里摘掉**，避免发出两个 Referer。回归锁 `proxy-referer.test.ts` **9 例**。**实测**：同 URL 带 `sid` `502 → 200/206`（`content-type: audio/mpeg`，ID3 头）+ 浏览器 `readyState=4 / duration=621.8s / currentTime=3.4s / paused=false` |
| **类BA：解密产物用无损 PNG 承载照片 ⇒ 体积膨胀 ~11×** | 用户报「#128：**有些章回有 200+ 照片**」（体积大、加载慢） | 图片解密脚本按 Legado 语义调 `Bitmap.compress(Bitmap.CompressFormat.PNG, 100, out)`，而解密还原的是**照片类**图像。实测同一张图：站点原图 **216,924 字节 webp（有损 VP8）** → 解码后位图 RGBA **9,164,800 字节** → 脚本输出 **2,478,347 字节 PNG**（**11.4×**，尺寸同为 1280×1790）。★ **膨胀不是缺陷，是格式选错**：有损源图不该用无损格式承载 —— PNG 的 DEFLATE 对连续色调几乎无效（9.2MB 压到 2.4MB 已是极限）。代价：一话 30 张 ≈ 70MB，**200+ 张 ⇒ 单话约 480MB** | 本轮 | `core/selector/android-graphics.ts` 的 `compress()` 增加**输出格式策略**：脚本请求 PNG 时默认改输出 **JPEG（q=85）**（`YUEDU_BITMAP_OUTPUT=png` 切回无损、`YUEDU_BITMAP_QUALITY` 调质量），并**一次性留痕**说明为何改写。**影响面已核实**：全语料**只有 1 个源**调用 `compress`，且脚本拿到字节只做 base64 回传、不解析图片头、无透明通道 ⇒ 语义损失为零。**实测 2,478,347 → 404,259 字节（16.3%，缩小 6.1×）**，尺寸仍 1280×1790。回归锁 `android-graphics.test.ts` 第⑥例（用**类照片**样本 —— 高频噪声图上 PNG/JPEG 体积接近，体现不出差异，见 `makePhotoLike` 注释） |
| **类BB：规则桥四方法在 worker 路径静默失效（`#108` 根治）** | 承接缺陷类W ——「🎨快看漫画 **详情通了但目录 0 章**」的**根治**（当时只是兜底留 L1） | `java.setContent / getElements / getElement / getStringList` 在 worker 里**没有实现**、`hostRpc` 也没有分支 ⇒ 落到 java Proxy 的「未实现 → 返回空串」兜底，**静默失效**。当时的对策是把用这四个 API 的脚本**强制留 L1**（`JAVA_RULE_API_RE`）。兜底的代价：语料 **31 个源**用这类 API，其中 **18 个同时用 `java.ajax`** —— 这些源被一起拖回 L1，而 L1 的同步 HTTP（`execFileSync`）**阻塞进程事件循环**，并发一高就雪崩 | 本轮 | worker 侧补齐四个方法：`setContent` 存**本次求值内状态**（`ruleState`，与 L1 的 `AnalyzeRule.mContent` 同语义）；`getElements/getElement` 经 `rpc('rule')` 回宿主、用**同一份 `AnalyzeRule`** 求值，返回**可序列化描述符**（`{outerHTML,innerHTML,text,attrs}`，属性表额外带 `tagName`），再由 `__yueduJsoup().list()` 重建**带 jsoup 方法的活列表** —— ⚠️ **不能只回一次性快照**（那样脚本的 `.select()/.attr()/.toArray()` 全失效，只是把静默失败换了个形状，评估文档专门点过这条）；`getStringList` 回传 `string[]`；`getElement` 遵循 Legado 语义返回**全部匹配元素**（不是第一个）。宿主侧求值失败 `warnOnce` 留痕。**撤掉 `JAVA_RULE_API_RE` 兜底** ⇒ 那 18 个含 `java.ajax` 的源回到 worker（不再阻塞事件循环）。回归锁 `java-rule-bridge.test.ts` 3 例（断言**真的进了 worker 且结果与 L1 一致**） |
| **类AX：元素列表经 `<js>` 段后退化成「首元素」** | 用户报 🎨🔞禁漫天堂**「目录只剩一章」**——多话作品也只有 1 章、标题恒为「第1话」；用户明确「**之前是完整章节目录**」= 回归 | `bindings()` → `bridgeDom(元素数组)` 走了 `bridgeList()`，而后者把 jsoup 列表方法**挂在 `arr[0]` 上并把它返回** ⇒ 脚本拿到的 `result` 是**第 0 个元素**（而 `result.size()` 却返回真实条数 —— 两者自相矛盾，所以脚本侧「看起来正常」）。目录规则几乎都以 `<js> … result </js>` **原样把上一段交下去** ⇒ **N 个章节元素 → 1 个**。Legado 语义：`AnalyzeByJSoup.getElements` 每段产出的是 `org.jsoup.select.Elements`（`ArrayList<Element>`，**真数组**），`bindings["result"]` 就是该列表 | 本轮 | `core/selector/analyze.ts` 的 `bridgeDom`：**多元素**改走**已存在却从未被调用**的 `bridgeElementList`（真数组 + Elements 方法 + `toString()` 拼全部 outerHTML）；**单元素保持原路径**（降回归面）。回归锁 `js-return-elements.test.ts` 4 例。**实测**：`/album/1232836` **1 → 73 章**、`1473441` → 8 章、`503249` → 160 章（`[toc] els=73/8/160`）。★ 归因方法：**逐层对齐**（jsdom 原生 → 引擎 `cssGetElements` → `AnalyzeRule.getElements` → 服务端 `[toc] els=` 留痕），四层里只有最后一层塌陷才定位到 `bindings` |
| **类AW：媒体直链只当「第一个绝对 URL」/ 文本源里的裸直链不升级** | 用户报「🎬🔞麻豆传媒AI **未取到媒体地址**」：正文 `paragraphs=1`、`media=无`（把 m3u8 当正文文本显示） | 两处：① `extractFromRaw` 的 media 分支只认 `<audio|video|source src>` + 「**第一个绝对 URL**」——真实播放页上那通常命中 css/js/图片 CDN，**必然取错**；② 该源的 `bookSourceType` 是 **0（文本）**，`content` 规则直接产出一个 m3u8 代理直链 ⇒ 按类型分流只会变成**一段文本**，`media` 永远为空。另有 `inferPlayFormat` 只看 pathname ⇒ `/api/v1/m3u8/proxy?path=x.m3u8` 判成 `unknown` | 本轮 | `engine.ts` 新增 `collectMediaCandidates()`（**按可信度排序**：标签 src/data-* → 播放器变量/JSON 键（`url_next`/`file`/`player_aaaa`…）→ 规则字面量 → 裸媒体扩展名 URL（含 query 里的 `.m3u8`）→ 任意绝对 URL），并做**反向转义**（`https://////` → `https://`）；文本分支新增「**整章只有一段且是裸媒体 URL** ⇒ 升级为 media」（与图片源那条救援同一判断：**类型标记不可信，看内容形态**）；`inferPlayFormat` 补「pathname 无扩展名时看整串」。回归锁 `media-fallback.test.ts` **9 例**。**实测**：麻豆传媒AI `paragraphs=0 media=…/m3u8/proxy?path=… fmt=m3u8` |

| **类AU：`book.tocUrl` 未回填** | 🔊书音M「**未取到媒体地址**」：详情/目录都正常（3580 章），正文 `media` 为空 | 章节 `chapterUrl` 脚本要读 **`book.tocUrl`** 才能拼出真 URL：`var u=String(book.tocUrl||''); var m=u.match(/id=(\d+)/); var wid=m?m[1]:''; …'act=wapseries&id='+wid+…`。我们只在「需要抓目录页」时**局部**算过 tocUrl，**从未写回 `env.bookData`** ⇒ `wid=''` ⇒ 请求 `…&id=&…` ⇒ 站点回 `{"code":0,"data":[],"message":"参数错误"}` ⇒ 正文 0 段。**Legado 权威语义**：`BookInfo.kt:157-158` —— `book.tocUrl = 求值(infoRule.tocUrl)`，空则回落 `baseUrl` | 本轮 | `engine-legado/src/engine.ts` 目录页抓取**之后**回填 `env.bookData.tocUrl`。⚠️ 必须回填「**实际使用的 URL**」而不是规则原文：当 `tocUrl` 是 `…&id={{$.data.detail.id}}&…` 模板时，原文里的 `{{}}` 尚未展开，拿它正则取数字一个都取不到（**本修复第一版就踩了这个坑**，`id=` 仍为空）。回归锁 `book-tocurl.test.ts` 2 例（含回落 baseUrl） |
| **类AV：前端源类型文案漏「4视频」** | 源编辑页显示「源类型：0文本 1音频 2图片 3文件」——看起来只有 4 类，用户据此以为视频源不被支持 | **Legado 权威定义**（`app/src/main/java/io/legado/app/constant/BookSourceType.kt`）实为 **5 类**：`0 文本 / 1 音频 / 2 图片 / 3 只提供下载服务的网站（文件）/ 4 视频`。引擎侧 `mapKind()` 与 `content()` 的 `isImageKind/isMediaKind` **5 类都已接线**（0→book，1/3/4→media，2→image），只有前端文案漏了一类 | 本轮 | `apps/web/src/WorkshopEditor.vue` 的 label 补「4视频(下载站)」并注明出处 |

| **类AT：沙箱缺 `document`/`window` ⇒ 站点环境探针抛错** | 🏷🎨腾讯漫画正文**非确定性失败**（搜索 23 / 详情 119 正常，只有正文偶发 `RULE_PARSE`）；可乐小说那类「反爬环境检测」同族 | 站点把**浏览器环境探针**算进正文的 nonce 表达式，规则必须 `eval` 它才能解密 `DATA`。连续抓该章 15 次有 **3 次**出现 `+ (+eval("!!document.getElementsByTagName('html')")).toString() +`，另见 `eval("1 * (!window.Array) + 1")`。我们（以及 **Legado 的 Rhino**）沙箱里都没有这两个全局 ⇒ `document is not defined` ⇒ **整条正文规则失败** ⇒ 用户看到的是「有时能读、有时读不出」 | 本轮 | `analyze.ts` 的 `bindings()` 传 `DOCUMENT_THUNK` 工厂 → 求值器（`js.ts` 的 l1Eval）用 `Object.defineProperty` 在 globalThis 上定义**惰性 getter**：`document` = **当前内容的真实 jsdom Document**（`AnalyzeRule.documentOf()`，复用 `nodesOf` 的共享 DOM 槽），`window` = **globalThis 本身**（浏览器语义：`window === globalThis`，`window.Array`/`window.document`/`window.java` 都取得到）。⚠️ 不能用对象展开传 getter（展开会立刻求值 ⇒ 每段 JS 先解析一遍，退回缺陷类 R）；引用 `document` 的脚本由新加的 `HOST_DOCUMENT_RE` 强制留 L1（worker 无 DOM） |

| **类AR：`android.graphics` 未实现 ⇒ 图片解密脚本静默失败** | 🎨🔞禁漫天堂**正文图片是错乱的横条**（站点把整页按 `num` 条横向切分乱序存放，靠 `ruleContent.imageDecode` 还原；Android 端正常） | `Packages.android.graphics` 落到 `nest()` 兜底 ⇒ 脚本第 25 行 `BitmapFactory.decodeByteArray(...)` 抛 **`BitmapFactory is not defined`** ⇒ `decodeImage` 回退**原图**（= 用户看到的乱序横条）。⚠️ 与类AO 同族：**「兜底成空」与「站点本来就这样」症状完全一样**；本轮顺手把 `decodeImage` 的 `catch` 从**静默 ↓** 改成 `warnOnce`（带首帧调用栈），否则这类问题永远看不见 | 本轮 | 新增 `core/src/selector/android-graphics.ts`：`BitmapFactory.decodeByteArray`（JPEG/PNG）、`Bitmap.createBitmap`（空白/裁剪）、`Canvas.drawBitmap`（SRC_OVER）、`Bitmap.Config`/`CompressFormat`、`compress(PNG/JPEG, q, ByteArrayOutputStream)`；依赖 `jpeg-js` + `pngjs`（纯 JS，无原生编译）。接入 `java-bridge` 的 `androidNs.graphics`；**只在 L1**（用到 Node 编解码器）⇒ 把 `Bitmap/BitmapFactory/Canvas` 纳入 `JAVA_BRIDGE_RE`，防脚本落 worker 变静默 |
| **类AS：同一份内容被跨实例反复 parse** | 与站点无关的**纯 CPU/内存浪费**：一次 `search/detail/content` 里同一份页面被解析多次 | `nodesOf()` 的 `domCache` 是**实例级**，而 `java.getString(rule, mContent)` 这类带 `mContent` 的调用**每次 `new AnalyzeRule`** ⇒ 解析结果不复用。实测（24 源）：231 次 parseHtml 里 **42 次同一份内容**（sha1 相同，整页为主）⇒ **重复字节占全部解析字节 46%**；而 DOM 解析占进程 CPU **40.7%**（jsdom 每次 parse 常驻约 1MB，6MB 页面约 530MB —— 见 `#115`） | 本轮 | `analyze.ts` 新增 **env 级共享槽 `SHARED_DOM`**（LRU 默认 2 条 / 单条 ≤1MB，可配 `YUEDU_DOM_CACHE_MAX`、`YUEDU_DOM_CACHE_MAX_CHARS`；键区分原始串与 `String` 包装）+ **变更安全阀 `markDomTouched()`**：源脚本一旦调 `remove/removeAttr/addClass/removeClass`，**本请求内停用共享**（退回老行为） |
  
| **类Q：`{{}}` 占位符绑定面 + 复合段语义** | `{{baseUrl}}` / `{{book.name}}` / `{{title}}` 等**只在 bindings 里的名字**被**静默抹成空串**（pre-pass 用裸求值器）；且含 `##` 的复合规则被误当 CSS 选择器（Legado `Mode.Regex` 的结果是**替换后文本本身**）。症状：目录地址带脏尾巴、正文 0 段 | 本轮 | `core/src/selector/analyze.ts`（`placeEval`/`placeEvalSync`/`hasCompositeSegment`）· `engine-legado/src/engine.ts`（tocUrl 守卫：含 `##` 一律按规则链求值） |  
| **类AA：脚本可见的 `baseUrl` 被百分号编码** | 📂宜搜小说**正文恒空**（站点回 `{"errorlog":"非法身份"}`） | `fetchRuleUrl` 拿 `resp.url`（**已 `%XX` 编码**）当脚本 `baseUrl`；Legado 给脚本的是 `AnalyzeUrl.url`（原始串），编码只在 OkHttp 出站层。源用 baseUrl 里的章节名算 md5 签名 → 编码名算出的 snk 与站点重算不一致 | 本轮 | `engine-legado/src/engine.ts`（新增 `scriptUrl`，`baseUrl`/`setContent`/目录/换页全改用未编码串）。实测站点侧对照（原始名 → 200/16628 字节；编码名 → `非法身份`），修后 **正文 57 段** |  
| **类AB：段间 JSON 文档未归一化**（含 `asJson` 不解 String 包装对象） | ①宜搜正文空 · 51漫画目录 0 章（同一根因） | 复合规则段间传递：段 1 返回 JSON 字符串或 `StrResponse`（`new String(body)+方法`，`typeof` 为 `object`），段 2 用 `$.content`/`$[*]`；旧 `asJson` 对 object 直接原样返回、jsonpath 层不归一 → JSONPath 恒空。Legado `AnalyzeByJSonPath.kt:18-22` 明确 `is String -> JsonPath.parse` | 本轮 | `core/src/selector/jsonpath.ts`（`normalizeJsonDoc`）· `core/src/selector/analyze.ts`（`asJson` 解 String 包装对象）。回归锁 `json-doc-normalize.test.ts` 6 例 |  
| **类AC：POST 表单体未做百分号编码** | ⚡📂️独阅读网搜索报 `缺少参数`、0 条（`post7`/`post8c` 基线均 `search=false`） | 源把 AES 密文放 form 体（`secret_content=<base64>`），base64 含 `+`，form-urlencoded 下 `+` 被解成空格 → 密文损坏。Legado `AnalyzeUrl.kt:284-289` 的条件式逐字段 `URLEncoder.encode` | 本轮 | `core/src/net/form-body.ts`（**单一实现**，L1 `syncHttp` / worker 宿主 `http` 分支 / 引擎三处共用）。实测站点侧对照（原样 → 88 字符 `缺少参数`；编码 → 896 字符成功），修后 **搜索 15 条 / 目录 281 章**。回归锁 `form-body.test.ts` 5 例 |  
| **类AD：DES / DESede 不支持** | 📂宜搜小说正文（同一缺陷第二层） | `createSymmetricCrypto` 只认 AES（key 16/24/32）→ `DES/CBC/PKCS5Padding` 抛错被吞成空串；Legado 走 hutool 通用工厂，DES/DESede 可用。node(OpenSSL 3) 默认禁用单 DES | 本轮 | `core/src/selector/js.ts` + `sandbox/worker-pool.ts`（`DES(K) ≡ 3DES(K,K,K)`，抽顶层 `__yueduSymCrypto` 共用）。**独立参照**：openssl `-des-ede3-cbc` 等密钥密文逐字节一致。语料 **7 源**用 DES。回归锁 `symmetric-crypto-des.test.ts` 6 例 |  
| **类AE：简介缺 `formatIntro` + 实体表只有 6 条** | ④51漫画简介残留 `<div class="…">`；⑤多源简介**换行被吞**、`&lrm;` 残留 | 引擎对 `intro` 无任何格式化（规则输出直接当纯文本）；实体解码仅 6 个。Legado `BookInfo.kt:123-133`：`<usehtml>/<md>/<useweb>` 原样保留，其余 `HtmlFormatter.formatIntro`；实体走 `UNESCAPE_HTML4` | 本轮 | `core/src/selector/html-format.ts` + `html-entities.generated.ts`（由 `scripts/gen-html-entities.mjs` 从 commons-text 源码**程序化生成**）· `engine-legado`（详情 `normalizeIntro`、列表 `formatIntro`）· `apps/web/src/components/RichIntro.vue`（`<useweb>` → 沙箱 iframe）。实测 51漫画 **181 字纯文本 0 标签**；抽 4 源 0 残留标签/实体。回归锁 `html-format.test.ts` 6 例 |  
| **类AF：worker 侧 Java 桥两处漂移** | ③独阅读 worker 路径 `Packages.java.lang.Thread.sleep` 取不到；①宜搜 L1 出正文、worker 恒空 | ① worker 的 `Packages.java.lang` 只有 `String/Integer`（L1 有 `Thread/System`）；② worker 的 `aesBase64DecodeToString` 是另一份手写实现（自拼算法名、固定 base64）→ 不支持 DES、hex 解不出。「同一能力写了两份」 | 本轮 | `core/src/sandbox/worker-pool.ts`（补 `Thread/System`；aes 辅助改委托 `__yueduSymCrypto`）。修后两侧行为一致 |  
| **类AG：`detail`/`content` 阶段漏落盘源状态** | 🏷七猫[官方]v3.1 正文 `RULE_PARSE@parse`（请求 URL 变成 `.../content?&id=&chapterId=…`，`id` 为空） | `@put:{k:v}` / `java.put` / `source.setVariable` 的写入只进**内存**，落盘靠 `persistSourceState(ctx)`；三个阶段里只有 `list` 调了它（Legado 的 `CacheManager` 是即写即落盘）⇒ 详情阶段写的 `bid` 到正文阶段就没了 | 本轮 | `engine-legado/src/engine.ts`（`detail`/`content` 的**成功与失败路径各补一次**）。留痕证据：`[put] bid = 203436` 但 `data/kv.json` 的 `source-var:` 仍是 `{}`。修后 ①七猫官方 **搜索 10 / 目录 407 / 正文 93 段** |  
| **类AH：`javaExtra.putVariable` 从未被设置** | 同①（第二层）：脚本 `java.put('headers', …)` 存的签名头正文取不回 → 站点 `验签失败 44010120` | `java.put` 的实现读 `hooks.javaExtra['putVariable']`（core `selector/js.ts`），而引擎只设了 `env.putVariable`（那是 `@put:{k:v}` 走的 `analyze.ts` 路径）⇒ **脚本里的 `java.put` 只写本次请求 variables、永不落盘** | 本轮 | `engine-legado/src/engine.ts`（`javaExtra` 补 `putVariable: (k,v) => putSharedVariable(ctx,k,v)`，与 `env.putVariable` 指向**同一个函数**，两条写入路径落点一致）。留痕：`[js.put] headers persist=undefined`（6 次全丢） |  
| **类AI：curl 的 `-H 'X:'` 语义是「删掉该头」而不是「发空值头」** | 同①（第三层）：签名覆盖的空值头（`AUTHORIZATION` / `qm-params`）被 curl 删除 → 站点按实收字段重算 sign 不一致 | curl 文档原文：无值自定义头必须以**分号**结尾（`-H "Name;"`）才真的发出空值头；`-H "Name: "` 等于**删除**该头。站点按「实际收到的字段集」验签 ⇒ 少两个字段即失败 | 本轮 | `core/src/selector/js.ts`（`curlSyncFetch`：空值头改 `-H "X;"`，非空走原样）。站点侧对照（同一签名，只改是否带这两个头）：带 → 200 / 9500 字节；不带 → 115 字节 `验签失败`。这条解释了「引擎侧请求全正常、只有 `java.ajax` 失败」的怪相。**同族**：#81 空值头/header 规则 |  
| **类AJ：`,{options}` 尾巴在插值**之前**被切** | ⚡📂️独阅读网发现页 `RULE_PARSE@parse`（`[url-in]` == `[url-out]`、**无 ERR 留痕**＝静默失败） | Legado `AnalyzeUrl.initUrl():167-175` 的顺序是 `analyzeJs()`（`@js:`/`<js>`）→ `replaceKeyPageJs()`（`{{}}`/页数）→ **`analyzeUrl()`（此时才切尾巴）**，源码注释原文「replaceKeyPageJs 已经替换掉额外内容，此处 url 是基础形式，可以直接切首个 ',' 之前字符串」；且用 `AnalyzeUrl.paramPattern`（`\s*,\s*(?=\{)`）的**首个**匹配。我们此前把切尾巴提到了插值之前、还用 `lastIndexOf` ⇒ 模板里 `URL("path", {…})` 的**第二个实参**被当尾巴切走，只剩 `{{ URL("/bookcity/get_rank_book_list"`（没有闭合 `}}`）⇒ `interpUrl` 正则零匹配、原样请求 | 本轮 | `engine-legado/src/engine.ts`（抽 `cutUrlOptionsTail`，**两个分支都在插值之后调用**；首个匹配语义 + 保留 `%7B` 编码尾巴还原）。新增留痕 `[url-tail]`。修后 独阅读 **发现 10 条 / 搜索 5 / 目录 1933 / 正文 107 段** |  
| **类AK：`isJson` 按 `typeof` 判 ⇒ 字符串包装内容上的 CSS 规则**全数静默返空\** | 🎨51漫画**单章目录 0 章** | 权威语义是 Legado `AnalyzeRule.setContent:104-107`：`isJSON = when (content) { is Node -> false; else -> content.toString().isJson() }` —— **先字符串化再判**，只有 DOM Node 例外。我们写的是 `typeof v === 'object' → true`，而 `src` 绑定（`bridgeDom`）与 `java.ajax` 的返回都是 `new String(...)` **包装对象**（`typeof` 是 object、语义是字符串）⇒ `detectMode`（`rule-analyzer.ts:248` 的 `isContentJson \|\| …`）把这些内容上的**任何**规则都归到 JSONPath 后端 ⇒ CSS 恒空 | 本轮 | `core/src/selector/analyze.ts`（`isJsonValue`：String 包装按**原文**判、元素数组不是 JSON）。引擎内探针对照（同一份 HTML）：原始字符串 → `/comic/10944/chapter/28643` ✅；String 包装 → `""` ❌。回归锁 `json-content-string-wrapper.test.ts` 5 例 |  
| **类AL：目录阶段 `book.name` 未回填** | 同④（第二层）：回退分支 `[{ title: book.name, url: java.getString(".btn-read@href", src) }]` 产出 `{"url":""}`（`JSON.stringify` 连 `title` 键都没有）⇒ `toc.chapterName` 求值为空 ⇒ 被 `if (!ct) continue` 全滤 ⇒ 0 章 | Legado `BookChapterList.kt:200` 用的是 `AnalyzeRule(book, bookSource, …)` —— 传进去的 `book` 是**已被 BookInfo 填好字段**的实体，所以目录规则里的 `book.name` 是刚解析出的书名。我们只在抓详情页**之前**设 `env.bookData = { bookUrl, name: req.title }`，而真实调用里 `req.title` 几乎总是空的 | 本轮 | `engine-legado/src/engine.ts`（解析出书名后回填 `env.bookData.name`）。修后 51漫画 单章目录 **1 章**（多章 11 章不变） |  
| **类AM：懒加载图片按属性**出现顺序**取 ⇒ 只拿到占位图** | ④51漫画正文**只有一张 lazy 占位图** | 图片抽取正则是 `<img[^>]*?(?:data-src\|data-original\|src)=…`，`[^>]*?` **懒惰** ⇒ 引擎从左往右扫，一碰 `src=` 就命中并捕获**占位符**，`data-src` 永远轮不到；且占位符全站同一张 ⇒ 去重后只剩 1 张。Legado `HtmlFormatter.formatImagePattern` 的分支顺序即优先级：① `src` 含 `{…}` 未展开模板 ② **`data-(src\|original\|srcset)`** ③ `src`（双引号）④ 任意 `data-*`/`src` | 本轮 | `engine-legado/src/engine.ts`（`IMG_ATTR_RES` 四分支 + **逐 `<img>` 标签**抽取，不再在整段上找「第一个出现的属性」）。修后正文 **18 张真实图**（站点侧同页 `.comics` 内实测 18 个 `<img>`，全部带 `data-src`） |  
| **类AN：`source.get/put` 语义错 + 不落盘** | 🏷七猫四合一本地版发现页 `{"Status":"Unauthorized"}`（**登录接口却回 200 登录成功**） | Legado `BaseSource.kt:345-356`：`put(k,v)` / `get(k)` 是**独立的持久命名空间**（`CacheManager` 键 `v_<源key>_<k>`），与 `getVariable/setVariable`（键 `sourceVariable_<key>`）**不是一回事**，且即写即落盘。我们 `get` 读的是**源规则字段**、`put` 写的是**本次请求 variables** ⇒ 源拿它缓存的设备指纹/token 全部失效、每次调用重新随机生成 ⇒ 登录请求声称设备 A（站点签发绑 A 的 token）、紧接着的榜单请求生成设备 B 拼进 `qm-params` 并据此算 `sign` ⇒ 站点判「token 与设备不符」 | 本轮 | `engine-legado/src/engine.ts`（新增 `source-kv:` 落盘键 + `__sourceKV` 槽 + prime/persist 接线；`get/put` 按 Legado 语义实现，并在 `persistSourceState` 加 `[source-kv]` 留痕）。修后 七猫四合一 **推荐榜 50 条 / 现代言情 10 条** |  
| **类AO：`Packages.cn.hutool.*` 未实现（静默返回空串）** | 同②（第二层）：`sign` 头、`qm-request-id` 头、URL 上的 `sign=` 查询参数**长度全为 0** | `makeJavaPackages` 对**未实现的顶级包**走 `nest()` 兜底（任何属性访问返回自身、调用一律返回 `''`）⇒ `cn.hutool.crypto.digest.DigestUtil.md5Hex()` 恒为空串，整条签名链断裂。而登录接口**不校验签名**，所以同一轮里登录 200 —— 这种「一半成功一半失败」的形态最容易被误读成「站点改版」。语料实证（484 源）用到 `cn.hutool` 的 4 个源，调用面就 `DigestUtil.md5/md5Hex`、`core.codec.Base64.encode`、`core.util` 裸类名三项 | 本轮 | `core/src/selector/java-bridge.ts`（新增 `cn` 命名空间 + `nsProxy`/`deepNsProxy`：子命名空间**真键可枚举**（`JavaImporter.importPackage` 靠 `Object.keys` 挂裸类名）**同时**未知路径留痕兜底）。**根因级改进**：`nest()` 现在对每个未实现的 `Packages.<路径>` 打**一次**告警（铁律 3：兜底必须留痕）—— 这类「静默空串」缺陷从此一眼可见。站点侧因果对照（同一 URL，只去掉 `sign` 头）：带 → 200 / 22514 字节；去掉 → 401 |  
| **类AP：同一内容被反复 parse（jsdom 常驻爆炸）** | ⚡📂云起书院（8015 章）**单源**让服务端 OOM；症状是「跑到第 326 个源时服务端堆冲到 4135MB 触顶」 | `asNodes()`（`analyze.ts:66`）**每次调用都 `parseHtml(content)`**，而 jsdom 解析 6.19MB 页面**单次常驻约 530MB 且强 GC 不回收**（`dom/index.ts:22`）；detail 6 条字段规则各 parse 一次 ⇒ 60→604→1126→1655→2186MB→OOM（TRACE：`asNodes(72) <- dispatchString(1150) <- getStringInner(962)`）。Legado 的语义是 **`setContent` 时解析一次、之后所有规则复用同一 Document** | 本轮 | `core/src/selector/analyze.ts`：新增 `AnalyzeRule.domCache`（**实例级单槽**，有意只留 1 份 DOM）与 `nodesOf()`，6 处 `asNodes(...)` → `this.nodesOf(...)`，`setContent` 清空缓存。**实测**：同一实例 6 字段 parseHtml **6→1**、峰值 2186MB+→**635MB**；engine 实跑《惊天剑帝》**目录 8063 章 + 正文首章 155 段**，服务端峰值 **4135MB(OOM) → 1288MB** |  
| **类AQ：字符串数组被 parseHtml 成 DOM** | ⚡📂灯读文学「详情通但目录 0 章」+ detail `RULE_PARSE:NULL_DEREF`；`java.ajax` 实际请求 `…/book/htmlhead/headbodyhttps://cdn…`（站点回空） | `bridgeDom()`（`analyze.ts`）对**字符串数组**走 `raw.map(x => parseHtml(String(x)).root)`，而 `bridgeList()` 是**就地改写**（target 往往就是 `els[0]`）⇒ 脚本里的 `result`（`['https://cdn…']`）变成**元素**；`String(元素)` = outerHTML，再经 `__yueduPrepareUrl` 的页码替换（`<html><head></head><body>` → `htmlhead/headbody`）+ `__yueduAbsolute` 拼前缀 ⇒ 畸形 URL。Legado 语义：`List<String>` 就是字符串列表，**只有 Elements/Element 才 parse** | 本轮 | `core/src/selector/analyze.ts` 的 `bridgeDom()`：字符串数组**保持字符串**。**实测**：该源 detail `NULL_DEREF`/空 → **目录 182 章 + 正文 49 段**（title《蜀山剑玄录之剑诀》）。取证手法：`java.ajax` 实参插桩（typeof/ctor/head）+ 调用栈（落在 `_AnalyzeRule.getElementsInner`） |
| **类Z：`absolutize` 截断跨行 `,{options}`** | ⚡📂绿柠小说「目录 0 章 / 正文空」（**post7 时正常** —— 用户提供判据） | `isUrl=true` 的字段求值走 `absolutize()`，它 `v.split('\n').find(…)` **只取第一行** ⇒ 写在下一行的 UrlOption（Legado `,{body,method}`）被截成 `,{` ⇒ 详情请求退化成 GET（丢 body/method）⇒ 全部字段空 ⇒ `bid` 空 | 本轮 | `core/src/selector/analyze.ts`（含 `,{` 的多行值整体返回）。实测 **188 章 / 22 段**；回归锁 `url-options-multiline.test.ts` 5 例 |  
| **类Y：`ruleBookInfo.init` 返回值未字符串化** | 有 `init` 的源**详情全字段静默空**（title/intro/coverUrl/tocUrl 全空） | `init` 返回 String 包装对象（我们的 `java.ajax` = `StrResponse = new String(body) + 方法`）时直接 `setContent(对象)`，后续 `$.xxx` JSONPath 在这个「对象」上找字段 → 恒空。Legado 的 `java.ajax` 返回 **String** ⇒ 无此问题（`BookInfo.kt:62`） | 本轮 | `engine-legado/src/engine.ts`（init 只对 String/String 包装取内容，真对象保留）。实测 ⚡📂灯读文学 `raw=object/65` → 各字段残值；回归抽验 4 源与 `post8c` 基线一致。语料 90 源有 init（仅「以 java.ajax 结尾」的那部分行为变化） |  
| **类X：源级 `cache` 跨调用不共享**（#106） | 🎨快看漫画「详情通了但**目录 0 章**」 | `cache` 在 L1 是**每 evaluator 一个 Map**、worker 是**每次调用一个 Map** ⇒ 详情 `init` 的 `cache.put` 在目录阶段读不到（源靠 cache 跨阶段传 NUXT JSON）。Legado 的 `cache` 是可按源持久化的 `CacheManager`（`put` 落 DB、`saveTime=0` 同时进内存 LRU、**未命中返 null**、`delete` 三处全删） | 本轮 | `core/src/selector/js.ts`（`makeCacheOps` 两层落点：持久层 `__srcCache` 经 storage prime/persist、内存层 `__memCache` 由 hub 进程内维护，**L1 与 worker 共用同一份**）· `sandbox/worker-pool.ts`（cache 面全改 RPC）· `engine-legado`（`primeSourceCache/persistSourceCache`）· `facade/hub.ts`（内存层注入/回写）。实测：快看漫画 **目录 0 → 26 章**；📂小说阅读 **正文 40 段**（`putMemory` 跨请求）。回归锁 `cache-cross-request.test.ts` 7 例 |  
| **类V：JSON 对象数组被 `bridgeDom` 换成空列表** | `java.getElements('$.data[*].comicList[*]')` 恒为空（`length` undefined、`size()` 返 0） | `bridgeDom` 对「非空但不是 DOM 节点」的数组一律 `bridgeList([])`。对齐 Legado `Mode.Json -> getAnalyzeByJSonPath(result).getList(rule)`（`AnalyzeRule.kt:440`）应**原样**交给脚本 | 本轮 | `core/src/selector/analyze.ts`（`bridgeDom` 保留对象数组 + `ruleApi().getElement` 不再 `filter(isNode)` 清空）。引擎内探针实测：`innerLen: 2` → 修后 `isArr=true, size=2`。回归锁 `java-rule-bridge.test.ts` 3 例 |  
| **类W：`java.setContent/getElements/getElement/getStringList` 在 worker 路径静默失效** | 同一份源：**L1 = 26 章，worker = 0 章**（`setContent` 形同没设、`getElements` 返回空串） | 这 4 个方法在 `WORKER_SRC` 里**没有定义**、`hostRpc` 里**没有分支** ⇒ 落到 java Proxy 的「未实现 → 空串」兜底 | 本轮 | `core/src/selector/js.ts`（`JAVA_RULE_API_RE`：用这 4 个 API 的脚本**留 L1**，看 `lib + code`）。语料 **32 源**用这类 API（18 个同时用 `java.ajax`）。RPC 化挂账 **#108**。回归锁 `java-rule-bridge.test.ts` 2 例 |  
| **类U：详情字段未逐字段隔离** | 详情页**整条失败**（书名/封面明明在页面上）：任一字段规则抛错即让整个详情失败；Legado 只把 `kind`/`wordCount`/`lastChapter`/`intro`/`coverUrl` 各自 try/catch（`name`/`author`/`init` **不包**） | 本轮 | `engine-legado/src/engine.ts`（detail 里的 `field()` 包装 + 预算字段值）。实测：🎨快看漫画 **详情通**（书名「执子之剑」）；回归锁 `detail-field-isolation.test.ts` 3 例（含"name/author 不被隔离"的边界） |  
| **CMS 分类列表兼容（MacCMS）** | 发现页**无分类**：`ac=class` 返回的是**视频列表**（非标准动作），旧判定「有 list 即有内容」→ 不降级 → `classes` 空；另有列表**塌成 1 条** | 本轮 | `engine-maccms/src/normalize.ts`（`hasClassContent`）· `engine-maccms/src/engine.ts`（`fetchClassList` 候选 ac 逐个尝试 + `mapList` 按 vod_id 补缺）。实测：小鸡资源 分类 **0→38 项**、home items **1→20**；抽 5 个 maccms 源同样恢复 |  
| **类T：无界网络占用（占满带宽/打挂局域网）** | 跑批量校验时同局域网其它设备断网；同批大量 60s 超时；**（第二轮）成规模 `连接超时` 精确落在 10s、跨 200+ 主机**（= post8 的真相） | 真因三条：裸 `fetch()` 无连接/并发上限（socket 无上限 → **NAT/端口表打满**，这才是打挂同局域网设备的机制）、目录多页 `Promise.all` 无界扇出、音视频源整包下载 | 本轮 | `core/src/net/index.ts`（并发/单主机/令牌桶/体积上限 + **连接阶段重试** + **错误分类计数** + `netEnvFacts`）· `engine-legado/src/engine.ts`（`mapLimited` 扇出有界 + 截断留痕）· `core/src/selector/java-bridge.ts`（`Thread.sleep` 主线程限 200ms）· `apps/server` 的 `GET /api/diag`（`guard/env/net/blocks`） |  
| **类R：字符串桥接提前解析（内存）** | 字符串 result 桥接**立刻 `parseHtml`**（jsdom 每次 ~1MB 常驻）+ `$`/`result` 各桥一次 → **~2MB/次求值**；1500+ 章源在详情阶段 **2GB 堆 OOM** | 本轮 | `core/src/selector/analyze.ts`（`attachJsoupMethods` 惰性元素源 + `bindings` 单次桥接）· `core/src/dom/index.ts`（`parseHtmlStats` 计数） |

| **LoginUiV2**（`loginUi={"version":2}`） | `loginUi` 只是 `{"version":2}` 标记；行/动作由 **loginUrl 脚本**的 `loginUi(state)`/`loginAction(action,state,form)` 产出，动作返回四命令 `state`/`error`/`login`/`close` | 本轮                    | `core/src/contract/login-v2.ts` · `engine-legado/src/engine.ts`（`login()` v2 分支）· `apps/web/src/components/SourceLoginDialog.vue` |
| -------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| DOM 桥接自指/陈旧闭包                          | 栈溢出、`remove()` 静默无效、`size/toArray` 不一致                                                                                                              | `#80`                 | `core/selector/analyze.ts`                                                                                                        |
| 规则求值绑定面不一致                             | 源 header 里读 `source` 恒空 → 签名头静默丢失（站点 401）                                                                                                           | `#81`                 | `core/selector/js.ts` `baseBindings`                                                                                              |
| 空值请求头被丢弃                               | 签名 API 401（服务端按收到的字段集重算签名）                                                                                                                          | `#81`                 | `cleanHeaders`                                                                                                                    |
| JSON 绑定的 Java Map 方法                   | `result.get/size/keys` 不是函数（点众阅读详情）                                                                                                                 | `#76`                 | `core/selector/json-map.ts`                                                                                                       |
| **Rhino Java 类桥**                      | `JavaImporter is not defined` / `.getBytes is not a function`                                                                                       | `8410ed0` (#77)       | `core/selector/java-bridge.ts`                                                                                                    |
| URL 选项 `type` → 响应体是**字节 hex 串**       | 正文报 `Cannot read properties of undefined (reading 'data')`                                                                                          | `8410ed0`             | `engine.ts` `fetchRuleUrl`                                                                                                        |
| 严格 hex（对齐 hutool）                      | 非法字符必须**抛错**，不得静默截断                                                                                                                                 | `8410ed0`             | `js.ts` `hexStrict`                                                                                                               |
| `java.put/get` 跨阶段作用域                  | 上一阶段 put 的 headers/bid，下一阶段读到空                                                                                                                      | `8410ed0` + `f33d6b3` | `js.ts` / `worker-pool.ts`                                                                                                        |
| 超时四类                                   | `startBrowser` 阻塞、JS 预算算上网络等待、retry 语义反了、行动预算死字段                                                                                                    | `#90` `5d9c4c4`       | `engine.ts` / `hub.ts`                                                                                                            |
| 单请求预算 60s                              | 大量 25s 整点「请求超时」                                                                                                                                     | `8410ed0`             | `requestTimeout` / `hub.timeoutMs`                                                                                                |
| URL 选项 `js`                            | 「用 JS 拼 URL」的源请求到错误地址                                                                                                                               | `dc07c9f` (#84)       | `engine.ts`                                                                                                                       |
| **jsoup 专有伪类**                         | 列表/章节**静默为 0 或偏少**，规则里有 `:contains/:eq/:matches/:has`                                                                                               | `e504493` (#91)       | `core/selector/jsoup-select.ts`                                                                                                   |
| `this.*` 作用域（L1/worker 同面）             | worker 路径抛 `this.getHeaderMap is not a function`                                                                                                    | `2674b01`             | `js.ts` `makeThisScope` / `worker-pool.ts`                                                                                        |
| 正文段落切分（裸 `<p>`）                        | 多段正文被并成**一段**                                                                                                                                       | `c8c4850` (#98)       | `engine.ts` `extractFromRaw`                                                                                                      |
| POST 表单默认 Content-Type                 | POST 到 worker 路径站点回「字段缺失」                                                                                                                           | `c8c4850` (#99)       | `net/url-prep.ts`                                                                                                                 |
| `java.ajaxAll` 两路补齐                    | 依赖它的**动态分类/列表静默为空**                                                                                                                                 | `c8c4850` (#99)       | `js.ts` / `worker-pool.ts`                                                                                                        |
| 详情页字段名不匹配                              | 作者/简介**永不显示**（只剩书名）                                                                                                                                 | `287bf12` (#97)       | `apps/web/src/stores/reader.ts` + `ReaderOverlay.vue`                                                                             |
| 登录页 ✓ 语义                               | 填了信息没保存 / 按钮脚本读不到表单值 / 关窗丢 Cookie                                                                                                                   | `0525648` (#100)      | `SourceLoginDialog.vue` + `apps/server/src/index.ts`                                                                              |
| **登录窗口生命周期**                           | 窗口开 5 秒被**自动关掉**（前台 5s 轮询 harvest 撞上 harvest 里关窗）/ 登录页停在 `about:blank`（cookie 恒 0）/ 每次打开**多一个标签页** / 关窗后登录态全丢                                       | `16a854a`             | `apps/server/src/browser-login.ts`（见 §4.5）                                                                                        |
| **规则尾巴 `##替换##`**                      | `Invalid or unexpected token` —— 替换段被当 JS 一起编译（10 源 detail 全挂）                                                                                      | 本轮                    | `core/selector/rule-analyzer.ts` `splitClean`                                                                                     |
| **`{{规则}}` 被当 JS**                     | 同上（`{{@css:…}}`/`{{@@h1@text}}`/`{{$.intro}}`，语料 21 处）                                                                                              | 本轮                    | `rule-analyzer.ts` `pushRuleText`（Legado `isRule`）                                                                                |
| **同名 `var` 遮蔽绑定**                      | `Cannot read properties of undefined (reading 'match')` —— 脚本里 `var result = []` 把注入的 `result` 遮蔽                                                   | 本轮                    | `core/selector/js.ts` + `sandbox/worker-pool.ts`                                                                                  |

| **调用 store 里不存在的方法**                   | 点「↻ 刷新」**完全没反应**（async 里 `TypeError` ⇒ 变成未处理拒绝；界面只剩「点了没用」）                                                                                             | 第十七批                | `stores/reader.ts`（`reloadDetail` 用了未导出的 `loadDetail`）                                                                           |

| **URL 选项的对象 `body` 被丢弃**                   | 源里写 `,{"method":"POST","body":{…}}` ⇒ POST **无体**上行 ⇒ 站点 400 ⇒ **正文/发现页恒空**（不报错、静默 0 段）                                                                                             | 第十七批                | `engine-legado/src/engine.ts` `fetchRuleUrl`（只认字符串体；Legado `UrlOption.getBody()` 会 `JsonUtils.toJson(body)`）                                                                           |

### 4.3 语料事实表（做判断时的依据，别再重新统计）

- `retry` URL 选项：**0 处使用**（全部走默认 0）；`timeout` 选项：**0 处**；`type` 选项：17 源；  
  URL 选项 `js`：5 处（书山聚合 jsLib）；`ajaxAll`：7 源。
- jsoup 伪类：`:contains` 19 源 / `:eq` 10 源 / `:matches(Own)` 3 源 / `:gt` 1 源，其中 **15 处嵌在 `:has()` 里**。
- `Packages.*` 40+ 种路径；`JavaImporter` 10 源；`javax.crypto` 4 源；`Thread.sleep` 9 源。
- 11 源的 Java 桥写在 **jsLib**（规则代码零字面量）→ 路由守卫必须判 `lib + code`。

---

### 4.8b 源脚本 toast 通路（`java.toast` / `java.longToast`，2026-09-25）

**一句话**：toast 是**源脚本对用户说话的通道**。语料实测 **69 个源**在用（**31 个**用在搜索/详情/目录/正文），
而这类源的反馈往往**只有 toast**（动作不改任何字段）⇒ 旧实现把它丢了，用户看到的就是「点了没反应」。

链路（每个环节都可能断，排查时按这个顺序看）：

```
源脚本 java.toast(text) / java.longToast(text)
  ├─ L1（纯计算脚本，进程内求值）→ makeJavaStub.toast ─────────┐
  └─ worker（含 java.ajax 的脚本进池）→ 同步 rpc('toast') ─────┤
      ⚠️ 必须同步 rpc，不能 rpcNoWait（见下）                    │
                                                                ├→ engine.onToast
                                                                │   sink 优先级：显式 toastSink（登录流程）
                                                                │                > ctx.toastSink（宿主全局）
                                                                ├→ hub.run → 响应的 `toasts: string[]`
                                                                └→ aggregateSearch → SSE 事件 {type:'toast'}
                                                                        ↓
                                              前端 api.ts **集中消费** → androidToast()
                                                   → AndroidToastHost（底部居中/半透明/向下渐隐）
```

**三个必须记住的坑**：

1. **worker 侧必须用同步 `rpc`，不能 `rpcNoWait`。** 后者是「发完就走」，宿主处理发生在下一个事件循环
   tick —— 引擎很可能已经返回、宿主已把响应发走 ⇒ **尾部 toast 丢**。这正是旧缺陷的形状（不是「没实现」，
   而是「实现了但送达不了」）。同理：空文本要在 worker 内就挡掉（源脚本常 toast 一个可能为空的变量）。
2. **聚合搜索不走 `/api/run`。** 它是 SSE 事件流，`toasts` 字段无处安放 ⇒ 必须新增
   `EngineEvent{type:'toast'}` 随流下发。只在 `hub.run` 加字段的话，**搜索页永远看不到 toast** ——
   而搜索恰恰是 toast 最密集的阶段（「未检测到登录状态」「今日搜索次数已用完」）。
3. **前端消费只写一处**（`apps/web/src/api.ts`）：`runAction` 是全应用唯一行动入口、SSE 也在同一文件，
   于是一处覆盖所有页面（发现页/搜索/详情/目录/正文/播放），不必依赖「新页面记得加一行」。

**两条 toast 通道的分工（别混用）**：
- `toast.ts` → 右上角卡片 = **应用自己**的反馈（保存成功、Cookie 已回传…）；
- `android-toast.ts` → **底部居中半透明胶囊、向下渐隐** = **源脚本的原话**（等价 Legado App 的原生 Toast）。

**验证**：`tmp/probe-toast-ui.mjs`（CDP 断言 DOM 挂载/水平居中/半透明/白字/`translateY(12px)` 向下渐隐/
ttl 自动消失/同屏上限 3 条/去重，附截图）；服务端侧用隔离实例实测两条通道
（`/api/run` → `toasts:["来自搜索阶段的测试提示"]`；SSE → `{"type":"toast",…}`）。

---

### 4.8c Phase 1.4 前置已落地 + 迁移的三个待拍板项（2026-09-25）

**用户已拍板的方向**：给 `apps/web` 加 `@yuedu/core` 依赖（契约类型只定义一次，手写必漂移）。

**本轮已落地（前置 + 接线层，均已验证）**：

1. **契约子路径出口** `@yuedu/core/contract`：新增 `packages/core/src/contract/index.ts`，
   只 re-export 契约（`engine/error/login-v2/types/user-data` —— 已核实**五个文件全是 `import type`**）。
   ⚠️ 为什么必须开这个口子：core 根出口 `export *` 了 `user-store`/`net`/`dom`，
   它们 import `node:sqlite`/`node:fs`/`jsdom` ⇒ 浏览器里连加载都会失败。
2. **`apps/web` 加依赖**（`"@yuedu/core": "workspace:*"`），已复核链接真实存在（§7.7 的坑没再犯）。
3. **新增 `apps/web/src/user-data.ts`**：`/api/user/*` 全部端点的薄封装。
   - 类型**单一来源** = 契约（不再手写第二份真相源）；
   - 只 `import type` ⇒ 编译期擦除；
   - 错误语义明确：`UserDataError.status === 0` 表示**服务端不可达**，迁移期据此降级 localStorage
     （**不做静默兜底** —— 静默会让「迁移没生效」看起来像「数据本来就没有」）。

**验证**：`tsc -p apps/web/tsconfig.json` 除既有的 `.vue` 声明缺失外无错；
`pnpm -C apps/web build` 通过，构建产物里 `node:sqlite` / `node:fs` / `jsdom` / `node:worker_threads`
**计数全为 0** ⇒ 「只 import type」策略有效，**浏览器直接打开**这条部署形态不受影响。

**⏸ 下一步必须先拍板（契约 `user-data.ts` §十二 明确标注「不要自行选择」）**：
迁移执行前有三个语义决策 + 一个落点问题，见下表。**在拿到结论前不动 store 代码**。

| # | 项 | 结论 |
|---|---|---|
| D1 | `(name, author)` 唯一索引 | ✅ **已决策（2026-09-16）：保留**（唯一索引 + `upsertBook` 先删「另一本」再 upsert；索引带 `WHERE NOT (name='' AND author='')` 排除双空占位行） |
| D2 | `ReadRecord` 聚合口径 | ✅ **已决策（2026-09-16）：照抄按书名聚合，不搞两个口径**（`read_records` 主键 `(deviceId, bookName)`，`addReadTime` 累加并合并 author） |
| D3 | `Book.group` | ✅ **已决策（2026-09-16）：位掩码**（筛选一律 `(col & ?) > 0`，JSON 实现同构） |
| D4 | **`ShelfBook.payload` 存哪** | ⏸ **唯一未决项**（见下） |

⚠️ **本轮的教训（已修）**：D1–D3 早在 **2026-09-16** 就拍板、且实现已落地，但结论只写在
`docs/移植路线图.md` §1.2，而**契约 `user-data.ts` §十二 的注释仍写着「待决策」** ⇒ 我只读契约
就把这三条又拿去问了用户一遍。已把结论**回填进契约注释**（两处都有，避免再犯）。

**D4 三个候选的对比（反对理由均已核实）**：

| 候选 | 做法 | 优点 | 缺点 |
|---|---|---|---|
| ① | 借用 `ShelfBook.variable` | 一次请求拿到；与 books 行同生命周期 | ⚠️ **撞源脚本命名空间**：语料 **10 个源**在用 `book.getVariable()/setVariable()`，而那个槽只有**一份字符串** ⇒ 无法用「再包一层命名空间」隔离 |
| ② | 放 `/api/user/cache`（KV，前缀 `shelf-payload:`） | 不碰契约；KV 本就是辅助数据位 | 需**多一次请求**（或服务端 join）；**生命周期不一致** —— 删书时 payload 不会跟着删（要自己清）；**语义错位**：把「必需数据」放进「缓存表」，将来任何人加「清缓存」功能都会连带影响书架。⚠️ **更正**：我先前写的「会被 `sweep` 清掉」**不准确** —— 已核实 `cacheSweep` 的 SQL 是 `WHERE deadline > 0 AND deadline <= ?`（`json.ts` 同构），**不设 TTL（`deadline=0`）就不会被清** |
| ③ | 在 `ShelfBook` 加一个**显式标注「本仓扩展」**的字段（如 `payload: string \| null`） | 零撞车、不会丢、一次请求 | 契约不再 100% 逐字段对照 Legado（**已核实：现契约内无扩展字段先例**，需用户点头破例一次） |

- ✅ **用户拍板（2026-09-25）：选 ③（加扩展字段）**。**存储层已落地**：
  · `contract/user-data.ts`：`ShelfBook` 新增 `payload: string | null`，注释以「⚠️ **本仓扩展字段（Legado 没有）**」
    开头，写清为什么不能借 `variable`（撞源脚本命名空间，10 个源在用 `book.getVariable()`）、
    为什么不放 KV（必需数据进缓存表），以及为什么**无法重建**（不是 URL 派生／重建要再发 search／章节 payload 只在 toc 那一刻存在）；
    `emptyShelfBook()` 加 `payload: null`。
  · `user-store/sqlite.ts`：`SCHEMA_VERSION` **1 → 2**；`DDL` 的 `books` 加列；
    `migrate()` 加 **v1→v2 的 `ALTER TABLE books ADD COLUMN payload TEXT`**
    （`CREATE TABLE IF NOT EXISTS` 不会给已有表补列 —— 用户数据目录里已经有 v1 的库），
    且只吞「duplicate column」、其它错误照抛（避免「迁移看起来成功、列没加上」的静默失败）；
    列白名单三处同步：`BOOK_COLUMNS` / `bookParams` / `rowToBook`。
  · `user-store/json.ts`：对象整体存取 ⇒ **自动兼容**（无需改）。
  · 回归锁：`user-store.test.ts` 新增 2 例 —— **payload 双实现往返**（更新其它字段后不丢）、
    **schema 迁移 v1→v2**（把库回退成 v1 → 重开 → 断言补列 + 老数据不丢 + 新列可读写）；
    `user-data.test.ts` 的「契约字段数」改成 **`34 + SHELF_BOOK_EXTENSIONS.length`**
    —— 扩展字段必须**显式登记**在名单里（否则以后有人直接改数字，「与 Legado 一致」就失效了）。
  · 验证：core **323/328**（5 个失败全是已知的 `js-ajax-headers` 沙箱限制）。
- ⏳ **下一步（Phase 1.4 未完）**：前端 `stores/reader.ts` 的 `shelf`/`watchHistory` 从 localStorage
  迁到服务端（启动拉取 + 变更回写 + 失败降级）＋ **一次性搬迁**（localStorage → 服务端）；
  阅读设置 (`readerFont`/`readerTheme`) 需等 Phase 3 主题系统（Web 的 `dark|sepia` 不能直接映射 `themeMode`）。

其余项（观看历史 → 也是 `ShelfBook` + `type` 含 video；`readerFont`/`readerTheme` → 需等 Phase 3 主题系统，
Web 的 `dark|sepia` **不能**直接映射到 `themeMode`）已由契约 §十二 给出映射，依赖上面的决策。

---

### 4.8d 用户数据两处缺口（决策已落档，勿重复询问）+ D4 的 payload 事实（2026-09-25）

**缺口 A：删源不清源级数据**

- 事实（已读实现）：`DELETE /api/sources/:id` → `hub.removeSource()` → `sources.remove()`，
  实现**只有一句 `map.delete(id)`** ⇒ 源级数据**全部残留**：登录信息 `LOGIN_INFO_PREFIX<id>`、
  登录头 `LOGIN_HEADER_PREFIX<id>`、Cookie、源变量 `sourceVariable_<源key>`、源级 KV `v_<源key>_<k>`、源缓存。
  后果：删源后重新导入同一个源，**旧登录态与变量会"复活"**。项目里已有 `clearSourceLogin()`
  （登录信息+登录头+Cookie 三件一起清），只是删源时**没有调用**。
- ✅ **用户决策（2026-09-25）**：删除源时**立即清理数据**。源本身仍走**回收站**（现有「墓碑 + 恢复已删除」软删除机制），
  可**选中恢复源定义**，但**数据不还原、需重新设置**（登录态/变量不会跟着回来）。
- ✅ **已实现（2026-09-25）**：新增 `hub.purgeSourceData(sourceId, extraKeys)`（清内存态 4 个 Map + 持久键），
  `DELETE /api/sources/:id` 调用它，并返回 `clearedKeys` 便于验证。引擎侧新增导出
  `sourceStorageKeys(sourceId)`（`source-var:` / `source-kv:` / `source-cache:`，**不让调用方拼字符串**以免前缀漂移）。
- ★ **实现时踩到的坑（关键）**：登录信息与 Cookie 各有**两条独立落盘路径** ——
  ① `hub.storage`（`login-info:<id>` 等）；② 服务端的**全量导出文件** `login-info.json` / `cookies.json`
  （`exportSourceLoginInfo()` / `exportSourceCookies()` 写盘，**且启动时会被载入**）。
  **只清 ① 的话，重启后 ② 会把已删源的登录态载回来** —— 这就是「旧登录态复活」的另一半根因。
  已补：DELETE 端点清完 hub 后**按当前内存态重写这两个文件**。
- **验证**：单元测试 `hub.test.ts` 2 例（清 5 个持久键 + 4 个内存 Map；不传引擎键时不误删其它源数据）；
  端到端（隔离实例 3397，未动 482 源）：写登录信息 → 三份存储都有 → DELETE → **`kv.json` / `login-info.json` /
  `cookies.json` 三处残留全部为 0** ✅；顺带验证了 `restore-removed` **能恢复源定义**（数据不回来，符合决策）。

**缺口 B：登录页表单不回填**

- 事实（已读实现，且是**刻意**的）：服务端只下发 `loginInfoKeys`（注释：「值不下发，避免泄露账号密码」）；
  前端只回填 `uiFields[].default`。⇒ 用户每次都要重填**是当前设计的必然结果**，不是 bug。
- ✅ **用户决策（2026-09-25）**：**账号密码框用 `*` 代替**（不显示真值）；**非敏感文本字段原样回填**。
- ✅ **已实现（2026-09-25；用户确认「按这个做」）**：
  · **服务端**（`GET /api/sources/:id/login`）新增两个字段：`loginInfo`（**非敏感字段的真值**，原样下发）
    与 `loginInfoMasked`（**敏感字段的键名**，真值**永不出服务端**）。敏感判定 `isSecretLoginField()`：
    先看 `uiFields[].type === 'password'`，再按键名启发式（`密码/账号/username/pwd/token/密钥/手机号/邮箱…`）。
    ⚠️ **账号类必须在内** —— 它的 `type` 是 `text`，只看 type 会漏（用户原话是「**账号密码框**用 `*` 代替」）。
    倾向「宁可多判」：误判只是少回填一个值，漏判是账号密码明文进浏览器内存与网络响应。
  · **前端**（`SourceLoginDialog.vue`）：非敏感字段真值直接回填；敏感字段输入框改用 **placeholder
    「已保存（•），留空则不修改」**；v1 提交时**留空即不发送该键**（发空串会把已存密码覆盖成空）。
    ⚠️ v2 通道（`loginForm` 由源脚本自己解释）**不改语义** —— 只有 v1 启用「留空=不修改」。
- **验证（端到端，隔离实例）**：写入 `{账号:u1, 密码:p1, 设备名:my-pc-01}` →
  `uiFields` = `[账号:text, 密码:password]`；回读 plan：`loginInfo = {"设备名":"my-pc-01"}`（原样回填 ✅）、
  `loginInfoMasked = ["账号","密码"]`（掩码 ✅）、**响应全文不含密码 ✅**。
- ⏳ **未做**：浏览器级（CDP）验证 placeholder 与实际交互 —— 前端改动已通过 build，
  但 UI 行为建议你实测一次（源管理 → 登录）。
- ⏳ 实现细节待定（动手前确认）：`*` 是作为 **placeholder**（「已保存，留空则不修改」）还是输入值；
  敏感字段的判定 —— v2 有 `LoginField.type`，v1 只能按键名启发式（`密码/password/pwd/pass`）。

**D4 的核心事实：payload 到底是什么（回答"存/取什么"）**

| 阶段 | 真实实例（2026-09-25 实测抓取） |
|---|---|
| 书籍·文本源 | `{"bookUrl":"https://m.biquge365.net/shu/379852/","name":"剑来：小镇签到十年，截胡","author":"小乐乐丶"}` |
| 书籍·漫画源 | `{"bookUrl":"https://51acgs.com/comic/9190","name":"[たかし] 剣姫は淫らに堕とされる …"}` |
| 章节 | `{"chapterUrl":"https://m.biquge365.net/chapter/379852/603541321.html","title":"第1章 签到小镇，开局薅秃老槐树"}` |

- **契约原话**（`contract/types.ts:102-107`）：「传给下一阶段的最小上下文（**引擎私有**）。
  例如 Legado 的书籍详情页 URL、MacCMS 的 `vod_id`。**前端不用管里面是什么，原样回传即可。**」
- **取来干什么**（消费点）：`detail` 读 `payload.bookUrl`（并写进 `env.bookData.bookUrl` —— 源脚本
  `book.bookUrl` 拼章节链接依赖它）；`content` 读 `payload.chapterUrl`；前端 `itemKey()` 用它做书架唯一键
  （优先 `bookUrl`，其次 `vodId`/`url`，最后整个 JSON 排序后取）。
- **结构因源而异**（契约类型就是 `unknown`）：文本/漫画源是 `bookUrl`，影视源是 `vodId`，有的源是整段 JSON。
- **必须持久化、无法重建**：① 它不是 URL 的简单派生；② 重建要**再发一次 search**（慢 + 站点可能已变 +
  还得恰好命中同一本书）；③ **章节 payload 只在 toc 那一刻存在**（重拉目录可能已变），而续读定位靠它。
- ⇒ 它与 `sourceVariable`/`loginInfo` **不是一类**：那两个是**按源**（一个源一份），
  payload 是**按书 / 按章**（每本、每章各一份），必须与 books 表同行存储。

---

### 4.8e 媒体播放的两个问题（用户 2026-09-25 提问，结论已核实）

**① 「播放的时候对源应该没有依赖了吧？」—— 不完全是，要分三段看**

| 环节 | 依赖什么 | 说明 |
|---|---|---|
| 解析直链（每章一次） | **引擎 + 源** | 调 `content` 拿 `media.url`，源规则/登录态参与。结果缓存 **5 分钟**（超时或失败即重新解析） |
| 取媒体字节（播放中） | **服务端（代理）+ 源** | m3u8 播放列表**必须**经 `/api/proxy`（CORS，见类BD）；代理会按 `sid` 带上该源的 Referer/Cookie。分片与密钥直连（不依赖源） |
| 重新渲染页面 | **不依赖** | 播放中途不会再去解析书页；切章才发一次 `content` |

⇒ 准确说法：**播放中途不再依赖「页面解析」，但仍依赖服务端（代理）与源的登录态/防盗链头**。
想彻底断开，要么把整段媒体先下载下来，要么源本身允许直连（不可控）。所以代理是必要的，不是多余的。

**② 「播放器能不能复用 Legado 的播放器，以及播放器的相关功能？」—— 代码不能，功能可以**

- Legado 的播放器是 **Android 原生 Media3/ExoPlayer**：
  `app/src/main/java/io/legado/app/help/exoplayer/ExoPlayerHelper.kt`、
  `help/gsyVideo/{FloatingPlayer,VideoPlayer}.kt`（悬浮窗）、
  `service/AudioPlayService.kt`（前台服务，含通知、倍速、定时、跳片头片尾）、
  `ui/book/audio/AudioPlayActivity.kt`；依赖坐标 `libs.media3.exoplayer`（`app/build.gradle:256`）。
  **浏览器里跑不了**（Kotlin + Android SDK + 原生解码器，没有 Web 移植）。
- Web 侧的对应物就是本仓已在用的 **artplayer + hls.js**（`PlayerView.vue` 早在用；
  本轮把它抽成通用组件 `MediaPlayer.vue`，阅读浮层的视频/m3u8 也走它）。
- **功能对照（已实现的打 ✅）**：播放/暂停/进度/音量/倍速 ✅ · 定时关闭 ✅ · 系统媒体键
  （Media Session）✅ · 拖动/记忆位置/置顶/贴边隐藏 ✅（本轮）· 目录即播放列表 ✅ ·
  续播点记忆 ✅ · **跳过片头/片尾** ❌ 未做（数据在契约里：
  `GlobalReaderPrefs.audioSkipOpenCredits/CloseCredits` + `BookReadConfig.openCredits/closeCredits`、
  `useGlobalAudioSkip`，但**没有对应端点**读「每本书的 read config」⇒ 要做需先补端点，属独立任务）
  · 后台播放通知 ❌（浏览器不可能；Web 替代物是 Media Session + 标签页媒体指示）

---
### 4.8f 界面浮窗化改造：影院链 + 「目录即播放列表」（2026-09-26）

用户要求把三处「跳页 / 内嵌」统一成**浮层**，并让目录项点击就直接进播放器：

**改动前的形态（用户描述为「内嵌页效果」）**：影院发现页点卡片 → `router.push('/v-detail')`
把发现页整块顶掉 → 点选集 → 再 `router.push('/player')`；视频类源的目录项点下去在阅读浮层里
内嵌一个小播放器；音频源要先点「▶ 播放全部」。

**改动后的形态**：

```
影院发现页 ─点卡片→ VDetailOverlay（浮窗·1005）
                      └点选集→ PlayerOverlay（浮窗·1010）  ← URL 全程不变（断言过）
视频类源：详情浮窗 ─点目录项→ PlayerOverlay（目录 ⇒ 播放列表）
音频源　：详情浮层 ─点目录项→ AudioPlayer（右下角浮窗·1200）
文本/漫画：详情浮层 ─点目录项→ 内嵌阅读（原样）
```

**关键实现**：

| 文件 | 作用 |
|---|---|
| `stores/player.ts`（新） | 视频播放浮窗状态。**两种解析方式**用 `mode` 区分：`play`=CMS 影视源走 `play` 动作（要选集 payload 的 `raw`/`from`）；`content`=Legado 源走 `content` 动作取 `media`。带**序号闸门**（连点选集时只有最新一次生效，与 `stores/audio.ts` 同因） |
| `components/PlayerOverlay.vue`（新） | 播放浮窗（替换原 `views/PlayerView.vue`）：覆盖层 + 选集侧栏 + 上/下一集；媒体元素交给 `MediaPlayer.vue` |
| `components/VDetailOverlay.vue`（新） | 详情浮窗（替换原 `views/VDetailView.vue`）：hero + 多线路 + 选集网格；点选集 → `player.openSession` |
| `stores/vod.ts`（改） | 只留**会话数据** + `detailOpen`；移除 `play` 会话（归 player store） |
| `views/VDetailView.vue`、`views/PlayerView.vue` | **删除**；路由 `/v-detail`、`/player` 保留为 `redirect: '/'`（旧书签不 404） |
| 入口四处（Dashboard / Discover / Search / VideoLib） | `router.push('/v-detail')` → `vod.openDetail(...)`（`openDetail` 内部即置 `detailOpen=true`） |
| `components/ReaderOverlay.vue` | ① 点目录项三分支（见上图）；② **「类型标记不可信」在 UI 侧落地**：`kind` 不可靠时，等正文加载出来发现是媒体（麻豆）⇒ 转交播放浮窗 + `r.reset()` 退回目录态；③ **移除「▶ 播放全部」按钮**（用户要求：点目录项就该进播放器，不必多按一次） |

**层级约定（一张表避免互相盖住）**：阅读浮层 `1000` < 影视详情浮窗 `1005` <
播放浮窗 `1010` < 音频浮窗 `1200`（置顶时；未置顶 `500`）。

**Esc 的规矩**：**一次 Esc 只关最上面那一层**。`ReaderOverlay` 早就占用了 Esc，
所以 `PlayerOverlay` 在 `.se-mask` 存在时不响应；`VDetailOverlay` 在 `.pl-mask` / `.se-mask`
存在时不响应。实测：影院链上第 1 次 Esc 只关播放浮窗、第 2 次才关详情浮窗。

**一个刻意的取舍**：从阅读浮层的目录点进播放浮窗后，**阅读浮层不关闭**（退回目录态、
留在播放浮窗下面）。这样关掉播放器就回到目录，可以再挑一集；也避免「关掉播放器发现
整个阅读上下文都没了」。端到端探针里专门断言了 `tocVisible: true`。

**验证**：`tmp/probe-overlays.mjs` **19/19**（三条流程 + URL 不变 + Esc 分层 + 音频/视频真的在播）；
四个包测试无回归（core 328/323、engine-legado 192/189、facade 33/33、apps/server 10/10，
失败项均为已知沙箱限制；`login-window` 那次失败单独复跑 1/1 通过 ⇒ 并行抖动）。

---
### 4.8g 发现页左栏三项 + 我的库两页 + 音频源「播放失败」的两个成因（2026-09-26 第十五批）

用户提了三组：① 发现页左栏（筛选隔离 / 滚动保持 / 分组下拉）；② 🔊书音M 与 🔊潇社音乐
「发现页点卡片 → 点目录 → 播放失败」；③ 我的库（影视页 / 书架页）参考 OmniFlow。

#### ① 发现页左栏三项（纯前端）

**共同根因**：书院(`/discovery/books`) 与影院(`/discovery/video`) 是**同一个路由组件**
`DiscoverView`，Vue Router **复用组件实例** ⇒ 组件级 `ref` 在三页之间共享。

| 子项 | 症状 | 真因 | 修法 |
|---|---|---|---|
| 1-1 筛选不隔离 | 书院输入「七猫」→ 切到影院，筛选框里还是「七猫」 | `listQuery` / `viewMode` 是组件 `ref`，实例复用不重建 | 挪进 **按 kind 分桶的 store state**（`DiscState.srcQuery/srcGroup/viewMode`）⇒ 天然隔离 + 跨路由往返不丢。`viewMode`（多列/列表）同一个坑，一并修 |
| 1-2 已选中的源不可见 | 从别处切回书院/影院，之前选中的源滚出了可视区 | ⚠️ **列表数据并没有重载**（源集合是 `computed`，只有导入/删除/禁用发现才变）。丢的是**滚动位置**：`.src-list` 是同一个 DOM 元素，但切 kind 时 `v-for` 子节点几乎全换（key = 源 id）⇒ `scrollHeight` 变短 ⇒ 浏览器**把 `scrollTop` 钳小**（影院 51 条 vs 书院 433 条，钳得最狠） | ① **按发现页各自记住滚动位置**（`flush:'pre'` 的 watcher 在 DOM 更新前读旧值）；② **首次进入**该页（实例重建 / 第一次切过来）→ `ensureSelectedVisible()` **最小滚动**把已选中的行调进可视区，并把结果记为初始位置；③ 来过就**原样还原**（用户可能正滚在别处看源，不该被顶走） |
| 1-3 分组筛选 | 「▣书源 433 / ▣影视 51」是**单个只读标签**，不能按分组筛 | — | 改成**下拉式分组筛选**：`全部分组(N)` + 各分组(计数)，计数基于**该页可选源**（已按 kind/启用/发现能力过滤后的池）。分组来自 `SourceInfo.group`（= `bookSourceGroup`，`,`/`，`/`&` 分隔，**一个源可属多组**）；无分组的源归入末尾的「**未分组**」桶（用哨兵 `\u0000__ungrouped__`，因为 `''` 已被「全部分组」占用）。语料实测：书源 55 组（校验失败 357 / 通常书源 217 / 快速书源 95 / …）、影视 1 组（资源站 28 + 未分组 23） |

**验证**：`tmp/probe-ui-foundation.mjs` **32/32**。关键三条 ——
`书院↔影院 往返保留滚动位置（scrollTop=400 → 400）`、
`深选中的源（第 250 行 📷🔞爱妹子）去书架再回来仍在可视区（scrollTop=13655）`、
`影院筛选框为空（隔离成功）`。

#### ③ 我的库两页对齐 OmniFlow（纯前端）

`views/VideoLibView.vue` **重写**：原来是「继续观看 + 影视收藏」两段平铺，现在对齐
`F:\OmniFlow\apps\web\src\views\VideoLibraryView.vue` 的形态 ——
顶部一张卡（标题 + **★收藏 / ⏱历史 / ▶继续观看** 三个带计数的 tab + 「清空历史」+「去影院发现」）、
卡片 hover 浮出操作条（**移除收藏 / 删除记录** + **▶ 播放 / 续播**）、**进度条**、相对时间、
「看到：第X集」、按 tab 的空态。

**顺带补齐了「续播」缺的那条链**（OmniFlow 有、我们原来没有）：

- `WatchEntry` / `ShelfBook` 新增 `progressSec` / `durationSec`；`MediaPlayer` 在
  `video:timeupdate` **节流 ≥4s** 上报（暂停/播完强制补一次，避免丢最后一段），
  `PlayerOverlay` → `reader.recordProgress()` 落 localStorage（历史 + 收藏两边都写）。
  ⚠️ 不节流会每秒写 4 次 localStorage。
- `VodDetailSession` 新增 `autoPlay: { line?, ep? }`：影视库的 ▶ 按钮**详情到位后直接起播**，
  按**线路名 + 集标题**定位（**不用下标** —— 目录会随源更新漂移）。找不到就退回首线路第 1 集。

`views/ShelfView.vue` 保持 OmniFlow 骨架，补上两处细节：**内容类型标记**
（`kind` → 漫/听/文/影/报；注意引擎契约里漫画是 `image` 不是 `comic`）与**相对时间**。
★ 数据限制如实登记：书籍没有进度百分比，所以不画进度条（不编造数字）。

**验证**：同一条 `probe-ui-foundation.mjs` —— 三 tab 计数 `★收藏1 | ⏱历史2 | ▶继续观看1`、
进度条**只出现在有进度的条目上**、`看到：第3集`、书架 `漫` 标记 + `2 分钟前 / 1 天前`。

#### ② 音频源「播放失败」= **两个独立成因**（一引擎一服务端）

用户报的是同一句话，但两源根因完全不同 —— **先复现再定性**（`tmp/probe-audio-220.mjs` 在真浏览器里读
`<video>` 的 `error.code` / `readyState` + 抓 `/api/proxy` 的响应，一次就分开了）：

| 源 | 真因 | 类别 |
|---|---|---|
| 🔊**书音M** | `/api/proxy` 返回 **502 `UPSTREAM_403`**。逐个变量试出来的：`u` 带 `sid` → 代理把 Referer 解析成**源站点 origin** `https://m.shuyinfm.com/` ⇒ 上游 `api.aikeu.com` **403**；不带 `sid`（Referer = 资源自身 origin）→ **200 audio/mpeg**。即该上游**只认自己的 origin** | **类BL**（代理 Referer 单值顺序） |
| 🔊**潇社音乐** | `content` 返回 `{paragraphs:[]}`、**没有 media** ⇒ 前端「未取到媒体地址」。该源 `ruleContent = {}`（**空规则**），而 `ruleToc.chapterUrl` **就是 mp3 直链** | **类BK**（引擎缺口） |

**类BK 的权威语义**（Legado `app/src/main/java/io/legado/app/model/webBook/WebBook.kt:429-432`）：

```kotlin
val contentRule = bookSource.getContentRule()
if (contentRule.content.isNullOrEmpty()) {
    Debug.log(bookSource.bookSourceUrl, "⇒正文规则为空,使用章节链接:${bookChapter.url}")
    return bookChapter.url
}
```

即 **`ruleContent.content` 为空 ⇒ 正文就是章节链接，且根本不发正文页请求**。
实现：把「章节链接」当 raw 内容喂给同一套抽取器 `extractFromRaw`（媒体源 → `media.url`；
图片源 → 一段图片地址；文本源 → 一段 URL 文本，**与 Legado 一致、不做类型特判**）。
**影响面实测**：全语料 **12 个源**的 `ruleContent.content` 为空（音频 4 / 文件 5 / 图片 1 / 视频 1 / 文本 1），
抽测 6 个：🎬🔞VirtalTaboo直播 `media=<master.m3u8> fmt=m3u8` ✅、📥苦瓜书盘 `paragraphs=[下载直链]` ✅、
🎨COLA漫画 `paragraphs=[图页]`（源自身把落地页当章节链接，与 Legado 表现一致）。

**类BL 的修法**：`/api/proxy` 的 Referer 从「单值顺序」升级为**两段阶梯**
（抽成 `apps/server/src/proxy-referer.ts` + 回归锁）：

```
① 调用方显式 ?r=  或  源 header 规则声明了 Referer  →  权威、单次（不猜）
② 否则：源站点 origin  →（只有上游 401/403/404 才升级）→ 资源自身 origin
```

⚠️ **为什么不能只改成「资源自身 origin」**：2026-09-23 把源站点 origin 提到前面是为了
**CDN 图床**（图在 `xi.dzuxta.cn`、站点在 `51acgs.com`，用图片 origin 一定被拒）——
两种相反的防盗链规则**都真实存在**，谁也无法先验判定。阶梯的代价可控：图片在**第一段就成功**
（行为与修复前完全一致），只有第一段失败才多一次上游请求；5xx/超时**不重试**（那是网络问题）。

**验收**（`probe-audio-220.mjs`，真浏览器）：书音M `readyState=4 duration=621.8s currentTime=3.4s paused=false errCode=null`；
潇社音乐 `readyState=4 duration=224.5s currentTime=9.1s paused=false errCode=null`；`errText: []`（修前是「该地址无法播放…」）。

#### 本轮验证与交付

- `pnpm -r typecheck` 全绿；`pnpm -r test`：**0 新增失败**（core 328/322 —— 6 条全是已知沙箱限制：
  5 条 `java.ajax` 走 curl、1 条 `sab-chunked-rpc` 的 20s 预算超时；其余包数字见 §2.2）。
- 新增回归锁：`packages/engine-legado/src/__tests__/empty-content-rule.test.ts` **7 例**、
  `apps/server/src/__tests__/proxy-referer.test.ts` **9 例**。
- **bundle 已重打**（`sh apps/desktop/build-server.sh`，3/3 补丁，17.0MB）+ 3401 冒烟 200。
  ⚠️ **用户需关掉 3000 窗口重启 `start-server.bat`**（前端 dist 已重建，刷新页面即可）。

### 4.8h 书架分组（用户实测 ①，2026-09-26 第十六批）

用户要的是**一套完整的书架分组能力**，四项：①-1 分组管理浮层、①-2 左栏分组列表 + 新建、
①-3「加入书架」选分组对话框。照例**先把 Legado 的权威语义读出来**再写：
`BookGroup.kt` / `BookGroupDao.getUnusedId` / `BookDao.flowNetNoGroup` / `BooksFragment.kt` 的
`when (bookSort)`。全部结论集中在 **`apps/web/src/shelf-groups.ts`**（模型 + 常量 + 纯函数 + 出处）。

**三条必须照抄的语义**（照错一条，将来迁移到 `/api/user/*` 就会分叉）：

| 点 | Legado 出处 | 语义 |
|---|---|---|
| `group` 是**位掩码** | `Book.kt:78`、`BookDao.kt:363-367`、`BookshelfGroupItem.kt:63` | 一本书可同属多组；归属判据 `(group & groupId) > 0`；加组 `\|`、移组 `-` ⇒ **groupId 必须是 2 的幂** |
| 新 groupId = **最低未占用位** | `BookGroupDao.getUnusedId()` | `id=1; while (id & idsSum != 0) id <<= 1` |
| **「未分组」≠ group==0** | `BookDao.flowNetNoGroup` | 是「不属于**任何用户分组**」—— 删组只清位，历史数据可能残留指向已删分组的位 |
| `bookSort` 取值 | `BooksFragment.kt:222-236` | `0 最近阅读(durChapterTime)` / `1 更新时间(latestChapterTime)` / `2 书名(cnCompare)` / `3 手动` / `4 综合(max)` / `5 作者(cnCompare)`；`<0` = 跟随全局 `AppConfig.bookshelfSort` |

**两处**「照抄不下去」**的地方都做了明确取舍**（不许偷偷改语义）：
- **分组上限 52（Legado 63）**：Legado 用 Kotlin `Long`；JS `Number` 只精确到 `2^53`。
  且 **JS 的 `&` 是 32 位** ⇒ 本文件**一律不用位运算符**，改用等价算术
  （`hasGroupBit/addGroupBit/removeGroupBit`，见 `shelf-groups.ts`）。超出会静默失真的数字，不如写清上限。
- **`bookSort=3`（手动排序）不提供**：书架没有拖拽排序，给了就是骗人；数据里出现 `3` 按「未知值」回落默认。

**落地的文件**：

| 文件 | 作用 |
|---|---|
| `apps/web/src/shelf-groups.ts`（新） | 模型 `ShelfGroup`（字段与契约 `BookGroup` 同名同义）、`BOOK_SORT_OPTIONS`、位掩码算术、`sortBooks()`、`nextGroupId()`、`resolveBookSort()` |
| `components/GroupEditDialog.vue`（新） | **三处共用的**「新建/编辑分组」对话框：名称 + 组内排序下拉 +（仅编辑态）显示/隐藏**滑块** |
| `components/AddToShelfDialog.vue`（新） | ①-3「加入书架 / 修改分组」：分组下拉（带计数）+ **就地**新建表单（建完**自动选中**）+ 取消/确认/关闭 |
| `components/ShelfGroupManager.vue`（新） | ①-1 分组管理浮层：新建 / **↑↓ 排序** / 编辑 / 删除（两步确认） |
| `views/ShelfView.vue`（改） | ①-2 左栏：**全部分组 / 未分组 / 各分组 / ＋新建分组**；顶部「⚙ 分组管理」；书卡 hover 加「⇄ 分组」；底部「全局排序」（`bookSort<0` 的分组与虚拟分组都用它） |
| `stores/reader.ts`（改） | 分组 CRUD（`createGroup/updateGroup/deleteGroup/moveGroup`）、`setBookGroup`（下拉单选语义）、`progressPercentOf`、`noteTocLoaded`、全局 `shelfSort`；`ShelfBook` 加 `group / latestChapterTime / totalChapterNum` |

★ `latestChapterTime` / `totalChapterNum` **不是编的近似**：Legado `BookChapterList.kt:173` 在
（重新）加载目录后就 `book.latestChapterTime = System.currentTimeMillis()`，章节数对应
`Book.totalChapterNum` —— 与我们的口径一致。

★ **删组的第二步不能省**：只删组不清位 ⇒ 书上留着指向不存在分组的位 ⇒ 该书既不在任何分组里、
也进不了「未分组」（`flowNetNoGroup` 判据），变成**看不见的书**。

**一个真 bug（本轮自己踩的，值得记）**：`<input type="range">` 上的 `v-model` **不会自动转数字**
（Vue 只在 `number` 修饰符或 `type="number"` 时才 `castToNumber`）⇒ 滑块给的是字符串 `"0"`，
而 `"0"` 是**真值** ⇒ 「隐藏分组」静默不生效。改成显式 `@input` + `Number(...) === 1`。
端到端探针正是靠 `localStorage` 里出现 `"show":"0"` 抓到的（界面看不出异常）。

**验证**：`tmp/probe-shelf-groups.mjs` **34/34**（①-1 新建/↑↓ 排序/编辑三字段/两步删除 + 清位、
①-2 左栏四项与计数、①-3 书院→发现页→详情→加入书架全链路 + 建完自动选中、
组内排序真的生效——同一组「书名」与「最近阅读」顺序不同）。本轮**只改前端**，未动引擎/服务端。

**同日两处调整（用户要求）**：

1. **书卡 hover 去掉「⇄ 分组」按钮** —— 用户要求「鼠标移入不浮现分组调整按钮，单书籍的分组调整
   接口等我确认」。**已撤回**，并加了回归断言（探针会断言书卡按钮只有「详情 / 继续」），
   免得以后又手滑加回去。当前**只有「加入书架」那一刻**能选分组（见挂账 `#131`）。
   数据层与对话框组件都留着，接口定了直接接。
2. **显示/隐藏滑块从「编辑对话框」搬到「分组管理列表」每行**（删除按钮右侧）——
   原来放在编辑弹窗里，要「打开弹窗 → 拨滑块 → 确定」三步，且一眼看不出各分组当前是显示还是隐藏。
   现在是行内开关（`.sgm-switch`，点击整块切换、带 `aria-checked` 与 title），一眼可见、一点即切。
   ⇒ `GroupEditDialog` **不再产出 `show`**（调用方更新时也不带它，免得覆盖滑块刚切的值）。
   ⚠️ 手写 `<button>` + 两个 span 做开关，**不用 `<input type="range">`**：后者在 Vue 里
   `v-model` 不自动转数字（字符串 `"0"` 是真值 ⇒ 隐藏静默失效，见上一版那个 bug），
   而且拖动语义也不适合「开关」。

### 4.8i 加载链路取证（用户 Ask）+ 发现页卡片三行 + 详情页目录/选集控件（2026-09-27 第十七批）

**用户问「目前的加载模式是什么？边处理边加载，还是处理完统一渲染？懒加载？」——先取证再动手，结论如下**：

1. **引擎侧：每个动作一次请求，动作之间串行**。`/api/run` 的 detail → toc → content 各自一次
   上游请求，前一个不回来后一个不发（列表页 `mapKind` 之类的字段求值也是逐条）。
   **唯一的并发**在 toc **多页**分支：源一次给出多个下一页 URL 时走 `mapLimited(urls, 4, …)`
   （有界 4 路，见 §4.2 缺陷类T）；单页链式（`urls.length === 1`）只能串行，天然限制。
2. **界面侧：不是「边处理边渲染」，是「整屏 items 到齐后一次渲染」**。列表本身没有分片渲染
   （每页 20 条，滚到底再拉下一页）。
   ★ **但「点了卡片像在等分类加载完」不是前端在排队** —— 实测
   `probe-loadmode-browser.mjs` 的 D 段：**点卡片 → 浮层出现只要 24ms**，点击是被立刻处理的；
   目录 3620ms 全部花在源的上游请求上。观感差是因为中间那 3.6s 里浮层里没有内容。
3. **排队是真实成本（但只在需要排队时）**：网络护栏的 `globalSem`(6) / `hostSem`(2) 是
   **模块级单例**，`/api/proxy`（图片）与 `/api/run`（解析）**共用同一组槽位且 FIFO** ⇒
   一屏封面还在飞时点卡片，detail/toc 排在队尾。受控 A/B（`tmp/probe-latency-ab.mjs`）：
   封面洪峰中 detail **+820ms（+23%）**。
   ⚠️ **这个数字别当验收依据**：同一条源自身就能在 2.8s~5.2s 之间抖（见下），live A/B 的差值
   常被噪声吞掉（同一探针重跑能测出「+1400ms」也能测出「-450ms」）。**确定性证据是单测**。
4. **渲染不是瓶颈**（`tmp/probe-toc-render.mjs`）：2170 章那一屏，网络 6459ms / 995KB，
   而「响应到达 → 目录出现」只有约 **180ms**。⇒ 目录慢是**源本身慢**，不是我们渲染慢；
   所以**不做**虚拟列表（收益小、改动大）。

**已落地的三处优化**（前两处是「顺序」，第三处是「别一次拉完」）：
- **并发护栏加「低优先通道」**：`HttpRequestOptions.priority`（默认 `high`，见
  `packages/core/src/contract/engine.ts`），`/api/proxy` **全部标 `low`**。语义边界很重要：
  **有空槽时低优先照样立刻放行**（吞吐不变），只在**需要排队**时让位给交互请求。
  回归锁 `packages/core/src/__tests__/net-priority.test.ts` **4/4**（用真 `Semaphore` 单点验证
  出队顺序，不依赖网络 ⇒ 不受站点波动影响）。这是本轮唯一「可断言」的效果。
- **浏览器侧写明顺序**：封面 `<img>` 加 `fetchpriority="low"`（Chromium 里 `img` 本来就是
  low、`fetch()` 是 high，所以**这一条不是新收益，是防止以后有人改用 fetch 加载封面时又搞乱顺序**）。
- **封面懒加载**：发现页（网格 + 列表）、搜索页、书架/影视库/首页的封面加
  `loading="lazy" decoding="async"`。⚠️ **别当银弹**：实测首屏 20 张**全部落在 Chromium 的
  懒加载阈值（~1250px）内**，「现状 3s 内封面请求 20 个」与「强制 eager 20 个」**完全相同**
  ⇒ 首屏请求数没减少。真实收益在**第二页及以下**（无限滚动出来的那批远在视口外，不滚不拉）。
  正文/漫画图本来就有 lazy（§4.8e）。

> ⚠️ 写这一节的教训：**别用 live A/B 当验收**。第一版探针还在测量**开始前**统计「在飞封面」，
> 而那时它们还没结束、不在已完成集合里 ⇒ **永远读到 0**，「洪峰中 0 个在飞封面」骗了自己好几轮。
> 现在探针统一「先记时刻 t、测完再回算」，并加了「关缓存 + 强制 eager」的同页对照。

**② 发现页卡片（对齐书架/影视卡片）**：
- 「详情 / 阅读(播放)」按钮**从卡片底部移到封面区域**（`.cover-actions`，默认 `opacity:0`、hover 浮现），
  点了就进详情/直接起播；底部 `.pc-actions` / `.pc-src` / `.pc-meta` 三个旧元素**整体删除**。
- 三行信息按用户口径改（**字段映射不是编的，是 dump 真实 item 得到的**）：

  | | 第 1 行 | 第 2 行 | 第 3 行 |
  |---|---|---|---|
  | 书（legado） | `title` | `subtitle`（作者） | `最新：{payload.lastChapter}` + `tags.join(' · ')` |
  | 影视（maccms） | `title` | `tags.join(' · ')`（分类） | `subtitle`（最新集） |

  实现见 `DiscoverView.vue` 的 `metaLine` 系列。**`lastChapter` 在 `payload` 里**（不是顶层字段），
  且 `== subtitle` 时不再重复显示（有些源把作者塞进了 lastChapter）。

**③ 详情页两个控件（书源目录 + 影视线路/选集）**：
- **右侧正序/倒序开关**（`.rd-switch` / `.vd-switch`，`role="switch"` + `aria-checked`）+ **筛选框**
  （`.rd-toc-filter` / `.vd-ep-filter`，`type="search"`）。筛选走 `tocFilter` 的 computed，
  倒序在**筛选之后**再 `reverse()` ⇒ 两者叠加语义正确（2170 → 2 命中时倒序仍成立）。
- **「↻ 刷新」按钮固定在「关闭」左侧**（`.se-head` / `.vd-head` 最后两个按钮），
  点击**只重拉数据、不重置上下文**（不动当前章节、不动播放状态），按钮期间显示「⟳ 刷新中…」。
- ⚠️ **自踩 bug**：阅读浮层刷新调的是 `r.loadDetail`，但 store **没有把它写进 `return {...}`**
  ⇒ 点击后 `TypeError`（async 函数里抛出 ⇒ 变成未处理拒绝，**界面只表现为「点了没反应」**）。
  探针靠「`/api/run` 调用数有没有 +1」抓到 —— 这类「调用了不存在的导出」光看界面看不出来。

**验证**：`tmp/probe-discover-toc.mjs` **28/28**（书/影视卡片字段逐条与接口对照、目录 2170 章倒序
真实翻转 + 筛选 2170→2、刷新 +1 次 `/api/run` 且目录仍在；影视侧先按接口挑一个「首条即第N集(N≥3)」的
源再进详情，拿到 6 集真片验证倒序与筛选，不用单集电影糊过去）。
⚠️ 写这个探针踩了一次：**UI 的可见列表是 `category` 的结果，不是 `home` 的 items**
（`stores/discover.ts:132-139` 的 `autoPickFirst`）—— 第一次按 `home` 比对，影视卡片字段三条全错。

---

### 4.8j 类BM：URL 选项的**对象 `body` 被丢弃** ⇒ POST 无体 ⇒ 正文恒空（2026-09-27，顺手抓到的）

**怎么发现的**：复核 ① 的截图时看到阅读浮层里挂着「正文为空」，没有当成噪声 —— 用
`probe-chain.mts` 单源跑一遍，第 4 步直接给出矛盾证据：

```
→ [4] POST https://novel.html5.qq.com/be-api/content/ads-read
   ← 400 len=44 ct=application/json
     head: {"ret":400,"errMsg":"invalid Request Param"}
```

**归因**（不猜，两段对照）：
1. 把源里写的同一个 URL + 同一个体用 **curl 手发** → **200** + `{"ret":0,…,"Content":[…]}` ⇒ 站点没问题；
2. 打开 `YUEDU_DEBUG_DETAIL=1` 看引擎侧 `[req]` 留痕 → **`| body=` 整段缺失**（连 header 都只有 4 个）⇒
   我们发出去的是**无体 POST**。

**根因**：`fetchRuleUrl` 里只认**字符串体**（`typeof reqOpts.body === 'string' ? … : undefined`），
而源的 `,{"method":"POST","body":{…}}` 是**对象体** —— 直接掉进 `undefined`。
Legado 的权威语义是 `UrlOption.getBody()`：非字符串体走 **`JsonUtils.toJson(body)`** 序列化后再发。
（同一条尾巴在 `core/net/url-prep.ts` 的 `toRequest` 里是**处理对的** —— 引擎这条路径是自己重写的一份，
两边语义漂移，这正是「一处在核心、一处在引擎」最容易漏的地方。）

**影响面**：语料 **6 源**（`ruleToc.chapterUrl` 2 · `ruleToc.chapterList` 1 · `ruleBookInfo.tocUrl` 1 · `exploreUrl` 2）。
⚠️ 注意区分：`grep '"body":{'` 这种**raw 文本**搜索会假阳性（148 个文件）——
源规则是 JSON 字符串，得**先解析源再匹配**才是真数字，我第一遍就被假阳性带偏过一次。

**实测**：`🏷QB女生` 第 1 章 **0 → 29 段**（`probe-chain` 里另一本书是 44 段）· `🏷QQ浏览器` 首章 **0 → 59 段**。
回归锁 `packages/engine-legado/src/__tests__/object-body.test.ts` **3/3**：
① 体必须存在且等于源的 JSON 逐字序列化（并补 `application/json`、带上选项里的自定义头）；
② 之后正文能正常解析出段落；③ **字符串体行为不变**（防回归）。

**顺带补的诊断口**：`packages/core/src/net/index.ts` 加 `YUEDU_DEBUG_HTTP=1`
（fetch 出口留痕：真发出去的 method/URL/头/体前 300 字）。已有的 `[ajax]`/`[ajax:L1]` 只覆盖
**源脚本**里的 `java.ajax`，`[req]` 只覆盖**引擎侧** `fetchRuleUrl` —— 而这两条都打印的是「我们以为
要发的」，**出口那一眼才是真的**（这次就是出口暴露了 `body` 缺失）。

> ★ **本轮第二个教训**：改完 `build-server.sh` 后**旧进程还占着 3000/3401 时，新实例会静默起不来**
> （EADDRINUSE），请求全打到旧 bundle 上 —— 我因此白测了一轮「还是 0 段」。
> 复核用**另一个端口**（3402）再测才看到 29 段。**换端口复测**是最省事的自证方式。

---

### 4.8k 刷新按钮「详情 / 正文」隔离 + 长名 Tooltip（用户实测 ①②，2026-09-27 第十八批）

**① 刷新按钮的语义以前是错的**：`ReaderOverlay` 的 `↻ 刷新` 在两个视图里都去重拉**详情 + 目录**。
但同一个浮层里其实是两个视图，用户要的是分开：

| 视图 | 判据 | 刷新做什么 | 按钮文案 |
|---|---|---|---|
| **详情/目录**（书源） | `r.chapter` 为空 | 重拉**详情 + 目录**（源改了章节表/简介时用） | `↻ 刷新详情` |
| **阅读**（书源） | 有 `r.chapter` | **只重拉当前这一章的正文** | `↻ 刷新正文` |
| **影视详情** | —— | 重拉**详情 + 选集**（`VDetailOverlay`，本批未改） | `↻ 刷新` |
| **影视播放** | —— | **重新解析当前这一集的直链**（`PlayerOverlay`，本批新增） | `↻ 刷新` |

- 入口统一成 `onRefresh()` 分流（`ReaderOverlay`）：`r.chapter ? reloadChapter() : reloadDetail()`。
  `reloadChapter()` **走的是与「点目录」完全相同的 `openChapter`**（图片源/媒体源/空 `ruleContent`
  全部分支都覆盖），所以「刷新」的结果 == 「重新点一次这一章」。
- 两个动作**都不重置上下文**：目录刷新不动当前章节，正文刷新不动 `chapterIdx`。
- 文案随视图变（`refreshLabel` / `refreshHint`）：不改文案的话用户没法判断当前按钮会做什么 ——
  这正是「功能没隔离」看起来像 bug 的原因。
- 播放页那个按钮是**新增**的（原来没有）：三处刷新的语义边界因此一致 ——
  **详情页管「有哪些集」，播放页管「这一集的地址」**。

**② 长名 Tooltip**：目录项/选集项/线路名被 `text-overflow: ellipsis` 截断后看不到全名。
新增 `apps/web/src/components/HoverTip.vue`（挂在 `App.vue`，全局单例）：

- **用法**：给元素加 `data-tip="完整文本"`。事件用 **`document` 上委托**（`pointerover/move/out`，
  捕获阶段）⇒ 2170 个目录项**不需要各绑监听**。
- **只在文字真被截断时才弹**（`scrollWidth > clientWidth`，**自己 + 子元素都查**；需要"永远弹"加
  `data-tip-always`）。⇒ 短名字不会满屏气泡。
  ★ **判据要看「真正裁剪的那一层」**：`.rd-ch` 是**外层 button** 在裁剪（内层 `.t` span 没有宽度约束，
  自己永远不会被截断）—— 探针第一版只查 `.t`，得出的结论是「2170 项一个都没截断」，白断言一条。
- 位置 = **光标右下角**（`+14/+18`），贴边自动回退、下方不够翻到上方；`pointer-events:none` 不吃鼠标；
  滚动/点击/Esc/失焦立即收回（否则会留"鬼影"）。延迟仅 120ms。
- 覆盖：目录章节 + 卷标题 + 影视选集 + 播放页选集侧栏 + 播放页当前集 + **发现页卡片三行**。
  ★ 发现页原来用原生 `title` —— 一并改到这套 ⇒ 用户看到的「发现页那种提示」和目录/选集**是同一套**
  （原生 `title` 延迟约 1s、不能控位置、不服主题，在 2000+ 项的高频 hover 场景里基本等不到）。

**验证**：`tmp/probe-refresh-tip.mjs`（CDP）——① 目录视图点刷新 ⇒ `/api/run` 的 `action` **只有 `detail`**；
正文视图点刷新 ⇒ **只有 `content`**（并显式断言"不得出现 detail"，这正是旧行为的指纹）、
刷新后仍是同一章且仍在阅读视图；② 悬停**被截断**的章节名 ⇒ 出 `.ht-bubble` 且文本=全名、
位置在光标右下角；悬停**没被截断**的短名 ⇒ **不弹**；移开即消失。

---

### 4.8l 目录标题被 tag 挤断 + java.ajax 的 header 缺 source + 阅读界面大改（4-1~4-5，2026-09-27 第十九批）

**① 📂宜搜小说「目录名全是 名称+…」——不是名字长，是 tag 把整行挤满了**

- 现象：不管长短**每一项都带省略号**且都有 tooltip。
- 取证：`tmp/probe-easou-toc.mjs` 把「接口标题」与「渲染宽度」摆在一起 → 该源
  `ruleToc.updateTime = 字数：{{$.wordCount}} 时间：{{java.timeFormat(...)}}`，于是**每章都挂一条很长的 tag**；
  而 `.rd-ch` 当时是 `nowrap + ellipsis` 的**单行文本流** ⇒ tag 吃满宽度，连「第3章　看见」也被截。
- 修：`.rd-ch` 改 **flex**（`.t { flex:1; min-width:0 }` 标题优先，`.tag { max-width:42%; min-width:0 }`
  自己也能省略，徽章 `flex:none`）。⇒ 短标题完整显示，长标题才截断。
- ★ **判「文字被截断」要看真正裁剪的那一层**：`.rd-ch` 是外层 button 在裁剪，内层 `.t` span 没有宽度约束、
  永远不截断（探针第一版查 `.t`，得出「2170 项一个都没截断」的错误结论）。
- 附：`java.timeFormat(upTime)` 显示成 `1970/01/18`，是**源侧语义**（upTime 是秒而 Legado 的
  `timeFormat(Date(time))` 按毫秒算，Legado 上同样会显示 1970）—— 非我们的缺陷，未改。

**② ⚡📂星空小说「exploreUrl 脚本执行失败」——真因在 header，不在 exploreUrl**

- 现象：cmd 报 `Cannot read properties of undefined (reading 'category_list')`，脚本停在
  `JSON.parse(html).data.category_list`（响应体没有 `data`）。
- 取证（`YUEDU_DEBUG_DETAIL=1` 看 `[req]`/`[ajax]`）：真正先炸的是 **header**
  `source header 规则求值失败（java.ajax 源级请求头）… application is not defined`
  → 退化为默认 UA → 站点回 **401 `{"Status":"Unauthorized"}`** → explore 脚本再取 `.data` 自然 undefined。
- 根因（缺陷类 **BN**）：`getSourceHeaders()` 求值 `header` 脚本时**只绑了 `baseUrl`**，没有 `source`
  ⇒ 落到 core 的默认 source 桩（`getKey() → ''`）⇒ 源里那段
  `if(/…zonghengxiaoshuo…/.test(source.getKey())){ application = "com.xk.qreader" }` 三个分支全不命中
  ⇒ `application` **从未赋值** ⇒ 读它就是 ReferenceError（赋值才建全局，读取未声明变量在 Rhino/JS 里都报错）。
- 修：绑上 `source: envRef.sourceData`（`engine.ts` 的 `getSourceHeaders`）。**实测 76 个分类选项恢复**
  （修前只剩一个 `ERROR:` 选项），分类「男频推荐榜」→ **50 条**内容、首条《妙手狂医》。
- ★ 教训：**用户看到的报错点，常常不是根因点**。这条链上「401」才是站点给的第一手反馈，
  顺着头往回追才到 header，再往回才到「没绑 source」。
- 语料命中 2 源（`header` 是 JS 且引用 `source.*` 的全部：⚡📂星空小说 / 🏷长佩文学）。
  回归锁：`packages/engine-legado/src/__tests__/ajax-source-headers.test.ts` 新增 1 例
  （断言「头真的带上了脚本算出来的值」，而不是「没抛错」）。

**④ 阅读界面（4-1 ~ 4-5）**

| 需求 | 实现 | 关键点 |
|---|---|---|
| **4-1** 图片加载态 | 漫画每张图包一层 `.rd-imgwrap` | 未加载=**占位 + 转圈**（不再只剩黑条）；失败=「第 N 张加载失败 + ↻ 重新加载」；重试在**代理 URL** 上追加 `&_r=N` 打掉浏览器缓存（直连/data: URL 不加）；保留原来的「代理失败→回退直连」，只是最后一级不再静默隐藏 |
| **4-2** 工具栏 | 上方 `.rd-toolbar` 改 **sticky**；**删掉**底部翻章栏，换成半透明 `.rd-floatbar` | 浮动条：漫画「章回名·图 x/y·章节 x/y·总进度%」、书籍「章节名·章节 x/y·总进度%」；总进度 = `(已读完章数 + 本章内进度)/总章数`，本章内进度漫画按**当前图序号**、文本按**已滚过的正文比例**（rect 计算） |
| **4-3** 顶栏 + 侧滑目录 | 「↻ 刷新正文」（已有）·「⬇ 缓存」→ 离线缓存对话框 ·「← 返回详情」·「☰ 目录」→ 右侧滑入浮层 | 浮层含 **目录/书签 两 tab**、**↻ 更新目录**、正倒序开关 + 筛选框；**当前章高亮并自动滚进可视区**；「更新目录」走 `loadDetail` ⇒ 书架里的书顺带刷新本地化目录信息（`noteTocLoaded`） |
| **4-3** 离线缓存 | 新增 `apps/web/src/utils/chapter-cache.ts`（**IndexedDB**） | 为什么不用 localStorage：整本正文会超过 5MB 且同步 API 卡主线程。**只在用户显式点缓存时写**；阅读时先查缓存（离线可读），**「刷新正文」绕过缓存**；小并发 3、逐章回报进度、可停止 |
| **4-4** 书签 | 实体照 `Bookmark.kt` 逐条对齐（`time` 主键 / bookName / bookAuthor / chapterIndex / chapterPos / chapterName / bookText / content，另加 `sourceId` 防同名书串） | 选中文字浮出菜单 **复制/全选/书签/字典/本地字典**（`selectionchange` 节流 150ms，只在 `.rd-content` 内生效）；书签 tab 支持**跳转**（回到该章 + 按 `chapterPos` 滚动并闪烁高亮）与**删除** |
| **4-5** 字典 | 实体照 `DictRule.kt`（name 主键 / urlRule / showRule / enabled / sortNumber）；查词执行在**服务端** | 新增 `hub.dictLookup` + `LegadoEngine.dictLookup` + `POST /api/dict/query`：`urlRule` 复用 `fetchRuleUrl`（URL 选项/编码/表单体/Referer 阶梯全都一致），`showRule` 交给同一个 `AnalyzeRule`。内置 3 条 Legado 官方预设（海词英文/海词中文/有道）；管理页 `views/DictView.vue`（工具 → 字典）支持新建/编辑/启停/↑↓排序/删除/**导入 Legado 的字典规则 JSON**。**本地字典＝远期，先占位**（不做假实现） |
| 安全 | `utils/sanitize.ts` | 字典结果是 HTML（Legado 亦然），`v-html` 前做最小消毒：去 script/style/iframe/object/embed/link/meta、去 `on*=`、去 `javascript:` |

**验证**：`tmp/probe-reader-ui.mjs`（CDP，**29 项**）· `tmp/probe-dict.mjs`（字典端点）·
`tmp/probe-easou-toc.mjs`（宜搜目录宽度与接口标题对照）。

---

### 4.8m 目录浮层降为「阅读子浮层」+ 播放页选集浮层化 + 发现页卡片取值修正（2026-09-28 第二十批）

用户三项调整（A/B/C）。**本轮只改前端**（都在 `apps/web`）。

#### A 阅读界面：目录浮层 = 阅读浮层的**子浮层**

| 项 | 之前 | 现在 |
|---|---|---|
| 归属 | `.rd-side-mask` 是 `.se-mask`（全窗口）的子节点 ⇒ 从**窗口**右侧滑入、铺满窗口高度 | 移进 `.se-panel` 内部（`.se-panel` 加 `position: relative`）⇒ 从**阅读浮层**右侧滑入。实测浮层 top/bottom = 41/959，阅读浮层 40/960（差 ≤1px）；浮层高 918 < 窗口 1000 |
| 列数 | `.rd-toc-side` 两列（`grid-template-columns: 1fr 1fr`） | **单列**（浮层只有 400px 宽，两列会挤断标题） |
| 入口 | `v-if="r.detail"` ⇒ 详情视图也有「☰ 目录」 | `v-if="r.chapter"` ⇒ **只在正文视图出现**（详情视图本身已铺目录列表，重复入口无意义） |

#### B 影视播放页：选集改成右侧滑出浮层（**不再挤压视频**）

之前 `.pl-list` 是 `.pl-body` 的 flex 兄弟（`width:240px; flex:none`）⇒ 一打开就把视频挤窄 240px。
现在 `position:absolute; right:0; top:0; bottom:0` **盖在播放区右侧**（`.pl-body` 加 `position:relative`）。
实测：**播放区宽 1098 → 1098（一点没变）**、浮层紧贴右边缘（gap 0px）、浮层高=播放区高（628 vs 628）、
且与播放区**水平重叠**（证明是"盖上去"而不是"并排"）。

- 新增**筛选框** + **正序/倒序**开关（与书源目录同一套交互）；`epShown` 带**原始下标**
  （筛选/倒序都**不重编号**，否则 `p.playAt(i)` 会点错集）。
- 打开时把**当前集**滚进可视区：`scrollTop = cur.offsetTop - clientHeight/2 + cur.clientHeight/2`
  —— **不用 `scrollIntoView`**（那会连带滚动祖先容器）；换集/换片时若浮层开着也跟着走。
- ⚠️ 自踩：`.pl-list` 的 `z-index` 先给了 5，**低于 artplayer 内部层级**（它自己的浮层用到 `z-index:90`）
  ⇒ 实拍可见播放器控制条**画在列表背景之上**。改 `z-index:100`；紧接着又发现**浮层把控制条整条盖住**
  （开着列表就没法点全屏/画中画）⇒ 再给 `bottom: 60px`（= 播放区 `padding-bottom`14 + artplayer
  `--art-control-height`46）让浮层**停在控制条上方**。两条都是靠**看实拍截图**发现的，断言量不出来。
- 动画：`<transition name="pl-slide">`（16ms 位移 + 淡入）。

#### C 发现页卡片：修「作者位串位」+ 两处**源侧事实**登记

口径没变（①书名 ②作者 ③最新章节+其他信息），但 ② 原来取 `it.subtitle`，而契约里
**`subtitle = 作者 || 更新至`**（引擎 list 阶段）⇒ 源没给作者时**最新章节会被填进作者位**，
③ 又因「与 ② 重复就不显示」把它吞掉 —— **两行同时错位**。改为取显式字段：
**② = `payload.author`、③ = `payload.lastChapter`（+ `tags`）**；③ 不再因 ② 而吞掉「最新：」。

**两处必须如实说明的源侧事实**（用户 2026-09-28 确认：「有的书源就没有提供作者规则，或则最新章节规则」）：

| 源 | 现象 | 实测证据（接口原始字段 vs 源规则） | 归属 |
|---|---|---|---|
| ⚡📂绿柠小说 | 卡片只有书名（或没有作者） | 源 `ruleExplore` 写的是 `author:"authorname"` / `kind:"tag"` / `lastChapter:"last_update_title"`；而发现页真实端点 `categorysetajax/getcategorydetailinfo.do` 返回的是 **`author`（"铁沙"）/ `tags`（"武术"）/ `faceurl`** —— 只有 `faceurl`、`catename`、`intro`、`charnum` 对得上 | **源规则字段名过期**（站点改过字段名）⇒ Legado 同样取不到 |
| ⚡📂星空小说 | 每张卡只有书名 + tags | 该源发现页走 `ruleSearch`；榜单接口只返回 8 个字段，**没有作者字段**，`$.original_author` 取不到值（同一源在**搜索**路径里 `original_author="星空野狼"` 是有的 —— 是**接口**差异，不是规则错） | **该榜单接口不返回作者** ⇒ 源/站点侧 |

⇒ 因此卡片**字段为空就留空**，不拿源名去凑行数（原 ③「原名称（书源名）」已按用户要求去掉）。
⚠️ 统计/复核这类问题必须**在真浏览器里读 DOM**：接口有字段 ≠ 卡片显示出来了；
反过来"少了一行"也可能只是渲染成空 div（探针 `tmp/probe-card-lines.mjs` 就是为这个写的）。

**验证**：`tmp/probe-reader-side.mjs`（A，**15 项**）· `tmp/probe-pl-list.mjs`（B，**17 项**）·
`tmp/probe-card-lines.mjs`（C，②③ 与接口字段逐项对照，源侧缺字段时**如实跳过**而不是假失败）·
回归 `probe-refresh-tip` 16/16 · `probe-discover-toc` 28/28 · `probe-ui-foundation` 32/32 ·
`probe-shelf-groups` 34/34。本轮**只改前端** ⇒ **刷新页面即可，不用重启服务端**。

---

### 4.8n 目录浮层布局修复 + 书架 5-1~5-5（2026-09-28 第二十一批）

用户「调整」1 条 + ⑤ 五项。**只改前端**。

#### 调整：目录浮层在章节很少时被撑高（真因不是「高度没限制」）

受控实验（`tmp/probe-toc-short.mjs`：把目录折叠到 2 项再量）：
| 场景 | 修前 | 修后 |
|---|---|---|
| 2 项（用户报的） | 行高 **403px**（撑满 832px 容器） | **35px** |
| 2170 项 | 行高 **16px**，而项自身需要 24px ⇒ **文字被垂直裁掉**（padding 只剩 2px） | **35px** |

**一个成因链同时解释两种病态**：
① `.rd-toc-side` 是 `flex:1` ⇒ **容器高度确定**；
② 行尺寸默认 `auto`，而项（`.rd-ch`）带 `overflow:hidden` ⇒ 它的**最小内容尺寸为 0**；
③ 于是行既会被**拉伸**（项少、正剩余空间）也会被**压缩**（项多、负剩余空间）。
修法：**`grid-auto-rows: max-content`**（加在 `.rd-toc`，详情网格与侧滑浮层都覆盖）。
⚠️ 只加 `align-content: start` **无效**（实测行高仍 16px）—— 排除法矩阵见探针注释。
★ 用户报的是"少章节被撑开"，实测还揪出**反向病态**（多章节被压扁、文字被裁），同根。

#### 5-1 书架卡片：封面进度条 + 右上角未读角标（**照 Legado**）

| 项 | Legado 出处 | 口径 |
|---|---|---|
| 进度 | `BookExtensions.kt:403-409` `readProgress()` | `durChapterIndex / (total-1)`；**分母是 `total-1` 不是 `total`**；未开始（`durChapterIndex==0 && durChapterPos==0`）⇒ 返回 `null` ⇒ **不画进度条**；`total<=1` ⇒ 1 |
| 未读 | `Book.kt:172` `getUnreadChapterNum()` | `max(total - durChapterIndex - 1, 0)` |
| 高亮 | `BooksAdapterGrid.kt:98-100` | `lastCheckCount > 0` ⇒ 角标高亮（`AppConfig.showUnread` 是开关，本仓暂未做开关） |

实现：`readProgressOf` / `unreadOf`（reader store，逐条带出处）；卡片 `.pc-prog`（封面底部）+ `.pc-unread`（右上角）。
**未开始 ⇒ 进度条画 0% 空槽；目录还没加载 ⇒ 不显示角标**（不编数字）。
> ⚠️ 2026-09-28 用户要求两处显示口径改了：① 未读角标**显示完整数字**（2846 就写 2846，不再 `99+`）；
> ② 未开始也**画一条空槽**（原先 `v-if` 掉会导致「有的卡有进度条、有的没有」）。语义层不变（`readProgressOf` 仍返回 `null`）。

#### 5-2 / 5-4 书架书籍的「详情 + 目录」本地化

- 新增 store：IndexedDB `yuedu-offline` **DB_VERSION 1→2**，加 `books` 仓
  （键 = `itemKey(sourceId,payload)`，值 = `{detail, at, precacheKeys}`）。
- **写入时机**：① **加入书架那一刻**（详情已在内存，零成本落盘 —— `localizeNow()`）；
  ② 从书架打开而本地缺失时拉取后回写；③ 点「↻ 刷新详情」/「↻ 更新目录」重拉后回写。
- **读取**：**书架里的书优先读本地**（不请求上游）；不在书架的书（发现页/搜索）行为不变（怕展示陈旧目录）。
- 浮层顶部给 **`💾 本地数据`** 徽标，明确「这是本地数据、点刷新才会重拉」。
- 实测（靠 CDP 解 `/api/run` 的 `action` 判定，不是看界面）：
  「继续」→ 只发 `content`（**不再发 `detail`**）；「详情」→ **一个请求都不发**；
  「↻ 刷新详情」→ 发 `detail` 且 `books.at` 前移（回写成功）。

#### 5-3 更新 + 管理模式

- 标题栏右侧：「⬆ 更新」（更新**当前分组内**书籍的详情/目录并写回本地；`canUpdate === false` 的书**跳过**）、
  「⚙ 管理 / ✕ 退出管理」。
- 管理模式：左侧「**全选** + 批量操作」（删除 / 允许更新 / 禁止更新 / 移入分组 / 清理缓存 / 更新详情目录）；
  卡片封面**左上角多选框**、**中间删除 + 分组按钮**；删除走**自写确认对话框**
  （不用 `window.confirm`：无头浏览器里它恒返回 false，测不了）。
- 复用的既有数据层：分组用 `setBookGroup`（位掩码）；`canUpdate` 对应 Legado `Book.canUpdate`。
- 删书顺带清掉该书的本地化缓存（详情/目录 + **预缓存窗口持有的**正文；不动用户手动「⬇ 缓存」的那批）。

#### 5-5 正文预缓存窗口（默认 20 章）

- 入口：设置 → 阅读设置 → 「预缓存章节数」（默认 **20**，`0` = 关闭，上限 200）。
- 语义：保持「当前章之后 N 章未读正文」在本地，随阅读进度**滑动**。
  `prefetchWindow()` 先删「掉出窗口 **且是本窗口持有的**」键、再补窗口内缺的
  （先 `hasCachedChapter` 跳过已缓存，省流量），并发 2。
- ⚠️ **必须与 `openChapter` 解耦**：原来「⬇ 离线缓存」的批量路径调的就是 `openChapter`，
  而它会把正文写进 `chapter.value` ⇒ **后台缓到第 25 章时用户界面就跳到第 25 章**。
  本轮拆出 `fetchAndCacheChapter()`（只抓 + 只写缓存，不碰任何阅读状态），两条后台路径都改用它。

#### ★★ 本轮最隐蔽的 bug：IndexedDB 写不进去，因为存的是 **Vue Proxy**

`putBookMeta(key, detail.value)` 的 `detail.value` 是 **reactive Proxy**，而 IndexedDB 写入会对值做
**structuredClone —— Proxy 不能被结构化克隆** ⇒ 抛 `DataCloneError`；而 `catch {}` 把它**静静吞了**。
表现：**本地化全静默失效**（每次打开书架的书都重新拉详情 —— 正是用户 5-2 描述的现象），界面「看起来正常」。
修：写入前 `JSON.parse(JSON.stringify(...))` 转纯数据 **+ 所有兜底加 `console.warn` 留痕**
（撞上本仓铁律「兜底必须留痕」—— 这次它正是排查成本的主要来源）。
★ **定位手法**：探针**直接读 IndexedDB 的 `books` 仓**（而不是只看 UI 表现），一次就看出
「仓是空的、但书架条目有 `totalChapterNum`」⇒ 立刻收窄到写入路径。

**验证**：`tmp/probe-shelf-local.mjs` **37/37**（5-1~5-5 全含：IndexedDB 交叉验证 + 请求级断言 + 管理模式全流程）·
`tmp/probe-toc-short.mjs` **9/9**（两种场景都回到 35px）· 回归见 §9。本轮**只改前端** ⇒ 刷新页面即可。

---

### 4.8o 书架三处调整：未读完整数字 + 复选框点击失效（真因）+ 空槽（2026-09-28 第二十二批）

用户「调整」2 条 + 「Add」1 条。**只改前端**。

#### ★★ 本轮真 bug：卡片左上角复选框「点了没反应」——一次点击触发了两遍 `toggle`

复现与根因（`tmp/probe-shelf-manage.mjs` ④，用 CDP **真鼠标**点击 + 监听计数钉住）：

| 命中的位置 | label 的 `click` 收到 | input 的 `change` 收到 |
|---|---|---|
| 点 **input 本身**（= 用户点复选框） | 1 次（click 冒泡上来） | 1 次 |
| 点 **label 留白** | **2 次**（原始 + 浏览器转发给 input 的那次） | 1 次 |

旧写法把 `toggleSelect` **同时**绑在 label 的 `@click` 与 input 的 `@change` 上 ⇒ 一次点击执行两遍
⇒ Set 里「先 add 再 delete」⇒ **净效果为零，界面看着像没反应**（而左栏「全选」是单个 input、只触发一次，所以是好的）。

修法：**切换只由 input 的 `change` 触发一次**，label 上只留 `@click.stop`（挡住卡片自身的 `@click` 选中，否则又叠加一遍）。
> ★ 教训：`<label>` 包 `<input>` 时，**不要在 label 上再绑一次同一个切换逻辑**。测这类 bug 必须用真鼠标
> （`Input.dispatchMouseEvent`）——`el.click()` 不触发 label 转发，**测不出来**。

#### Add：反选

左栏「全选」行右侧加 **`⇄ 反选`**（已选的取消、未选的选中）。口径与全选一致 = **当前分组可见书单**
（不是整个书架）。两次反选互为逆运算；「全选后反选 ⇒ 0」已作为断言。

#### 调整 ①：未读角标显示完整数字

`{{ r.unread > 99 ? '99+' : r.unread }}` → `{{ r.unread }}`。角标 `min-width:18px` 自适应，四位数（2846）实测不溢出封面。
（既有探针 `probe-shelf-local.mjs` 里那条「等于 `min(N,99)`」的断言已同步改成**等于完整值** —— 否则会误报红。）

#### 调整 ②：书架进度条未开始也画空槽

`.pc-prog` 去掉 `v-if="r.progress !== null"` ⇒ **每张卡都有槽**；未开始时 `i` 宽度 0%、加 `.zero` 类
（内描边 1px，浅色封面上也看得出槽在哪）。语义层不动：`readProgressOf` 仍 `null` = 未开始，
`reader.ts` 注释已补「null 与『画不画槽』是两件事」。

**验证**：`tmp/probe-shelf-manage.mjs` **26/26**（注入 3 条真实契约字段的书架数据：读到一半 / 未开始 / 已读完，
断言全是可复算数字：`round(100*153/2999)=5%`、`3000-153-1=2846`、反选两次互逆、根因旁证 2 项）·
`tmp/probe-shelf-local.mjs` **37/37**（真实书 2170 章 ⇒ 未读 2164 完整显示）·
`pnpm typecheck` 全绿。本轮**只改前端** ⇒ 刷新页面即可（服务端无需重启）。

---

### 4.8p 阅读界面：选中菜单弹窗时机 + 字典窗（tab 逐个查，尺寸减半）（2026-09-28 第二十三批）

用户两条。**只改前端**。

#### ① 选中文字菜单：拖选中不弹 → **鼠标松开才弹**（并顺手修掉「阅读界面被误关闭」）

用户描述三个现象：菜单「先出现在光标下方、再跳到选区上方」、**造成误选中**、**有时阅读界面直接关掉**。
它们其实是同一处设计（`selectionchange` 里直接弹菜单）的三个后果：

| 现象 | 真因 |
|---|---|
| 菜单跟着光标跑 / 位置"跳" | `selectionchange` 在**拖选过程中**每 150ms 触发 ⇒ 菜单拿的是**半成品选区**的 rect |
| 误选中（「复制/全选…」被选进选区） | 菜单没设 `user-select: none`，鼠标拖过菜单时它的文字被浏览器选进去 |
| **阅读界面被关掉** | 拖选**结束时鼠标落到浮层背景**上 ⇒ 浏览器把 `click` 的 target 算成 mousedown/mouseup 的**公共祖先**（= `.se-mask` 自己）⇒ 命中 `@click.self="r.close()"` |

修法（四条一起才有完整体验）：
1. **显示时机**：`selectionchange` 在「左键按着」时**只收起菜单**；`mouseup`（捕获阶段）里
   `setTimeout(..., 0)` 之后再读选区并弹出（等浏览器把最终选区提交完）。键盘 Shift+方向键仍由
   `selectionchange` 跟随（`pointerDown === false` 分支）。
2. **不压选区**：菜单贴**选区上方**（`translate(-50%, -100% - 8px)`）；选区贴近顶部（上方放不下）才
   改用 `.below` 翻到下方；水平方向做 `clamp` 防左右越界。
3. **不吃文字**：`.rd-selmenu { user-select: none }` + `@mousedown.prevent`
   （后者还保证点按钮时**选区不被清掉** ⇒ 否则 `selectionchange` 先把菜单收掉、`click` 就丢了）。
4. **防误关**：`.se-mask` 的关闭改成「**mousedown 与 click 都落在背景自身**」才关
   （`onMaskMouseDown` 记标记 → `onMaskClick` 判两道）；字典遮罩同样处理。
   对照组断言：在背景上按下并松开（同一点）**仍然能关** —— 别把关闭功能改坏。

补一道闸门：`mouseup` 落在 `button/a/input/select/textarea` 上**不弹**（点「☰ 目录」时正文里的
残留选区会把菜单又顶出来）。

#### ② 字典窗：尺寸取原一半 + **多 tab「点一个查一个」**

- 尺寸：`min(760px,94vw) / max-height 84vh` → **`min(380px,92vw) / 42vh`**（用户要求「先按一半看效果」），
  正文字号 13→12.5px。
- **查询时机**（用户要求）：打开字典窗**一条请求都不发**，只准备 tab；
  `DictResult` 增加 `state: 'idle' | 'loading' | 'done'`：
  - `prepareLookup(word)`：只建 tab 列表（全 `idle`）并把第一个 tab 设为当前（随后**只查它**，共 1 个请求）；
  - `openTab(name)`：选中 + 若 `idle` 才发请求（`loading`/`done` 直接复用缓存）；
  - `lookupOne(name, force)`：单个字典查询；`force` 供「↻ 重查」用；
  - `lookup(word)`：**保留**「一次问全部」——那是「工具 → 字典」**试查**的用途，与阅读浮层的 tab 模式不同（注释已写明）。
- tab 条显示每条字典的状态（`…` 查询中 / `✓` 成功 / `!` 失败），右侧 `↻` 重查当前字典。

**验证**：`tmp/probe-selmenu-dict.mjs` **25/25**（**真鼠标**拖选：拖拽中菜单必须不在 → 松开后出现且
`菜单底边 ≤ 选区顶边`；拖选落到背景不关、点背景仍关；字典窗宽度 ≤400px/高度 ≤42%、
打开只发 **1** 个 `/api/dict/query`、逐个 tab 各 +1、来回切 tab **不重复发**、`↻` 再 +1）·
回归 `tmp/probe-reader-ui.mjs` **29/29**（程序性选区的老路径未被破坏）· `pnpm typecheck` 全绿。
本轮**只改前端** ⇒ 刷新页面即可。

---

### 4.9 本轮基线「回归 21 处」的定性（2026-09-25，**下次照这个流程做**）

改动是**全语料生效**的（`bridgeDom` 影响所有「元素列表 + JS 段」的源），所以跑了全量基线对照。
结果：**转好 47 / 回归 21**，脚本提示「先解释再提交」。逐条定性如下 —— **全部与本轮改动无关**：

1. **先用 `--only` 定向复跑**（单并发、无干扰）：
   `node scripts/baseline.mjs --only "源名1,源名2,…" --concurrency 1 --tag recheck`
   ⇒ 复跑后仍失败，**排除「并发噪声」这个第一嫌疑**。
2. **按错误类别归类**（`errClass` 的类别本身就把长尾归一了）：
   - 网络类（DNS 解析失败 / 请求超时 / 连接超时 / `(无)` 无响应）→ **站点或本机网络**；
     实测这些域名 DNS **全部可解析**（且都在 Cloudflare 后、返回 IPv6），直连也能 200/520
     ⇒ 属于**间歇性**，不是稳定可达性问题；
   - `RULE_PARSE:NULL_DEREF` / `EMPTY_BODY` → **站点返回内容不稳定**（同一源换一次跑就正常）；
   - `UNSUPPORTED_ACTION@validate: content:` → **脚本口径**：CMS（maccms）源本来就没有 `content` 动作。
3. **决定性一步：A/B 对照**（把改动**临时回退**再跑同一批源）。
   把 `bridgeDom` 的多元素分支临时改回 `bridgeList` → 重启实例 → 跑同一批 `--only`
   ⇒ **旧行为下同样出现** `NULL_DEREF` / `EMPTY_BODY` / `UNSUPPORTED_ACTION: content:` / 各类超时
   ⇒ **这些失败与改动无关**（站点/环境侧）。
   ⚠️ 做完立刻恢复（`git diff` 必须为空），并**重启实例确认最终代码仍是修复后的行为**
   （本次最后用「目录 73 章 + webp→PNG 1280x1790」两条实测收尾）。
4. **反思**：本轮我在基线运行期间**并发做了网络操作**（WebSearch / pnpm 下载 / CDN 抓图），
   基线从第 182 条起出现 **34 个 75s TIMEOUT**、并有「本机连接数被占满」字样 ——
   虽然 `--diff` 只看「通过→失败」故结论仍可用，但这**直接放大了噪声**，**下次严格避免**。

