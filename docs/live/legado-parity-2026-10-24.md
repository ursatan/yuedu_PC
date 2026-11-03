# legado 全功能比对与分期任务清单（2026-10-24）

> 基准：`F:\legado`（今日版，Kotlin，`app/src/main/java/io/legado/app/` + `modules/rhino/`）。
> 方法：① 两个调研 agent 分别通读上游**引擎内核**与**引擎外功能面**，产出带「文件:行号」的事实清单；
> ② 对照本仓 `packages/core` / `engine-legado` / `engine-rss` / `engine-maccms` / `facade` /
> `apps/server` / `apps/web` / `apps/desktop` 的实际模块清点；
> ③ 逐项判定「已实现 / 需要做 / 做不了 / 不需要」，并标注端属性（🖥 仅浏览器 · 💻 仅 PC/服务端 · 🌐 两端）。
>
> **纪律**（用户 2026-10-24 确立，已写入项目约定）：引擎侧问题**先查上游对应实现，按移植做**，
> 不自己发明方案；上游确实没有的，才做自有设计并**显式标注「上游无对应」**。
>
> 字数口径：本文属「评估/调研/比对报告」，用户 2026-10-24 拍板**详细全面、不做字数限制**
> （`scripts/docs-size.mjs` 为此单开 `LIMIT_REPORT=30000`，文件名带 `-parity-` 生效）。

---

## 0. 状态图例与端属性

| 标记 | 含义 | 说明 |
|---|---|---|
| ✅ | **已实现** | 本仓有对应实现，且语义与上游一致（或有注释写明的有意偏离） |
| 🔨 | **需要做** | 有明确上游依据 + 语料/用户价值，排进了编号任务清单 |
| ⛔ | **做不了** | 依赖 Android 端能力（Web/PC 无对应物）；已写明替代方案或明确不做 |
| ➖ | **不需要** | 产品取舍：Web/PC 定位不覆盖，做了是负担 |
| 🖥 | 仅浏览器端 | 受浏览器沙箱限制（无 Node/文件系统） |
| 💻 | 仅 PC/服务端 | 只有服务端能做（文件系统/子进程/Chromium） |
| 🌐 | 两端都可 | 纯逻辑或两端都有对应能力 |

> ⚠️ 判定「做不了/不需要」时必须给理由，不能空手打标 —— 否则等于把缺口藏起来。

---

## 1. 引擎内核（packages/core + engine-legado）

上游对应：`model/analyzeRule/*`、`model/SharedJsScope.kt`、`modules/rhino/**`、`help/http/*`、
`help/JsExtensions.kt`、`help/JsEncodeUtils.kt`、`data/entities/*`。

| # | 能力 | 上游位置与语义 | 本仓实现 | 状态/端 |
|---|---|---|---|---|
| A1 | CSS/jsoup 选择器 | `AnalyzeByJSoup.kt`；支持 `text.`/`href.`/`ownText`/`html`/`all` 末段、`tag.class#id`、`@` 链式分段、`[a:b:c]` 区间索引、`!` 排除索引、`children.` 等索引前置简写 | `selector/jsoup-dom.ts`（活节点表）+ `jsoup-select.ts` + `css.ts` | ✅ |
| A2 | XPath | `AnalyzeByXPath.kt:27-41`（含 `</td>` 包 `<tr>`、`</tr>` 包 `<table>` 的 HTML 修补、`<?xml` 走 XML parser） | `selector/xpath.ts` | ✅ |
| A3 | JSON / JSONPath | `AnalyzeByJSonPath.kt`；`{$.rule}` 内嵌子规则（平衡括号算法） | `selector/jsonpath.ts` + `json-loose.ts`（修非法转义）+ `json-map.ts` | ✅ |
| A4 | 正则 | `AnalyzeRule.kt:824-834`（`##re##replacement##`，第三段存在时 `replaceFirst`）、`$1`~`$99` 捕获组回填（`:744-771`） | `selector/regex.ts` | ✅ |
| A5 | JS 段嵌入 | `AppPattern.JS_PATTERN`（`<js>`/`@js:` 规则链任意位置）、`{{...}}` 内嵌求值（`:702-734`）、`@webjs:` | `net/url-prep.ts`（`URL_PREP_SOURCE`）+ `selector/js.ts` | ✅ |
| A6 | 组合语法 | `RuleAnalyzer.kt:165`（`&&`/`\|\|`/`%%`，选择器 `[](){}` 内不切）、`allInOne`（首字符 `:` 整条正则 + 子规则递归）、`@put:`/`@get:` | `selector/rule-analyzer.ts` + `rule-bridge.ts` | ✅ |
| A7 | URL 选项 `,{...}` | `AnalyzeUrl.kt:829-1031`（method/charset/headers/body/retry/type/webView/webJs/js/bodyJs/timeout/followRedirects/dnsIp/serverID/webViewDelayTime） | `net/url-prep.ts` + `form-body.ts` | ✅ |
| A8 | `<(a,b,c)>` 页码 | `AnalyzeUrl.kt:801` + `:232-242`（越界取最后一项） | `net/url-resolve.ts:pickPagePattern` | ✅ |
| A9 | data: URI | `AnalyzeUrl.kt:683-694`（`data:...;base64,` 直解码） | `net/url-prep.ts` + `java-net.ts` | ✅ |
| A10 | 源变量 / source 面 | `BaseSource.kt:331-375`（`putVariable/getVariable/setVariable`、`put/get` 键值） | `core/source-stub.ts` + `store.ts` + 引擎 `prime/persistSourceState` | ✅ |
| A11 | jsLib 三形态 | `SharedJsScope.kt:231-276`：JSON 映射表（逐 URL 下载 → ACache → eval）/ 单 URL / 内联 JS | `selector/js-lib.ts`（`resolveJsLibText`/`jsLibUrls`）+ 引擎 `resolveLib` | ✅ |
| A12 | **jsLib 落盘（ACache）** | `SharedJsScope.kt:241-252`：`aCache.put(md5(url), js)` ⇒ 一个源只慢一次 | `#607` 新增 `primeJsLibCached`（内存→磁盘→网络三处，异步，键 `jslib:<md5>`） | ✅（本轮补齐） |
| A13 | 每次求值独立 isolate | `ScriptBindings.chainTo`（`:32-46`，父可读/写落本层）+ `getShareScope()` 每次新建 + `preventExtensions` | `selector/js.ts` 的 `chainTo` 原型链作用域（`#611` step1~3 全落地）+ worker 侧独立 lib 作用域 + `sandbox/worker-pool.ts` 的 `node:vm` 真隔离（`#624`） | ✅ `#611`（默认开；`YUEDU_JS_CHAINSCOPE=0` / `YUEDU_JS_VM=0` 可回退） |
| A14 | CryptoJS 注入 | `SharedJsScope.kt:55-101`（assets `scripts/cryptojs.min.js` + SecureRandom 补丁） | 不注入 CryptoJS 脚本，直接给 `java-bridge` 的 AES/DES/RSA/HMAC/MD5（Node crypto） | ✅（有意偏离：等价能力、免 200KB 脚本） |
| A15 | ClassShutter 黑名单 | `RhinoClassShutter.kt:47-191`（禁反射/Runtime/ProcessBuilder/File*/nio.file/android 敏感类/`com.script`/dao；`System` 只暴露 `load/loadLibrary/exit` 之外） | `selector/java-shutter.ts`（49 个全名 + 16 个包前缀，宿主与 worker 双侧）+ `System` 三个受保护名抛错 | ✅ `#612`（完整审计见 `java-shutter-audit-2026-10-24.md`） |
| A16 | 源级并发限速 | `ConcurrentRateLimiter.kt:9-129`（次数/间隔，`withLimit`/`withLimitBlocking`） | `net/concurrent-rate.ts` | ✅ |
| A17 | StrResponse 视图 | `StrResponse.kt:16-89`（url/code/message/headers/body/isSuccessful，3 构造） | `makeStrResponse` + `selector/ok-headers.ts` | ✅ |
| A18 | jsoup 桥 | `JsExtensions.kt:575-654`（`java.get/post/head` 返回 jsoup `Connection.Response`） | `selector/jsoup-dom.ts` 活节点表 + `#529` 防御式取值 | ✅ |
| A19 | WebView 内 JS 面 | `WebJsExtensions.kt:49-216`（`request(funName,jsParam,id)` 异步桥 + 同步直调 + 注入脚本随机化对象名） | 服务端「注入 JS → CDP 渲染」替代 | ⛔（端能力：App 内 WebView；PC 主路径已用 CDP 覆盖） |
| A20 | Rhino 引擎配置 | `RhinoScriptEngine.kt:286-297`（ES6、解释模式、指令观察阈值 10000、栈深 1000、编译 LruCache 256） | V8（Node eval / Worker）；编译缓存由 bundler 负责 | ✅（等价：JS 引擎差异不是移植目标） |
| A21 | 规则 LRU 缓存 | `AnalyzeRule.kt:583-588/938-942`（规则串/正则/编译脚本 16 条） | `selector/js.ts` 内多级缓存 + `diag/block-stats` 埋点 | ✅ |
| A22 | 取消/运行闸门 | `RhinoScriptEngine.kt:314-356`（`allowScriptRun` 未开闸拒绝执行；协程取消检查） | `ctx.signal` + `deadlineAt` + worker `terminate` | ✅ |

---

## 2. `java.*` API 面（源脚本 JS 扩展）

上游总量：`JsExtensions.kt` ≈ 100 个函数 + `JsEncodeUtils.kt` ≈ 30 个。本仓缺口按「语料使用频次」排序。

| 分组 | 上游函数 | 本仓状态 | 缺口/说明 |
|---|---|---|---|
| 网络 | `ajax` `ajaxAll` `ajaxTestAll` `connect` `get` `post` `head` `getStrResponse` | ✅ 全有（`ajaxTestAll` `#604` 补） | — |
| 文件 | `importScript` `cacheFile` `readTxtFile` `deleteFile` `downloadFile` `getFile` `readFile` `getTxtInFolder` | ✅ 全有 | `getFile/readFile/getTxtInFolder` 由 `#613` 补齐（`selector/java-file.ts`；越界路径抛「非法路径」）。语料复查 0 命中 ⇒ 属**补齐上游 API 面**而非修故障 |
| 编解码 | `strToBytes` `bytesToStr` `base64Decode/Encode(+ToByteArray)` `hexDecode/Encode(+ToString)` `encodeURI` `timeFormat(UTC)` `htmlFormat` `t2s` `s2t` `getWebViewUA` `getUserAgent` | ✅ 全有 | — |
| 加解密 | `md5Encode(16)` `createSymmetricCrypto` `createAsymmetricCrypto` `createSign` `HMacHex/Base64` `digestHex/Base64Str` + 旧版 AES/DES/3DES 直调 | ✅ 全有（`java-bridge.ts`，`#603` 补了 `MessageDigest` 全套） | — |
| UI/浏览器 | `toast` `longToast` `log` `logType` `openUrl` `showBrowser` `startBrowser` `startBrowserAwait` `webView` `webViewGetSource` `webViewGetOverrideUrl` | ✅ 全有（`openUrl` `#604`） | — |
| 设备 | `randomUUID` `androidId` | ✅ `randomUUID`；➖ `androidId` | Android 设备号，Web 端无对应物（做了也是假值） |
| 字体 | `queryBase64TTF` `queryTTF` `replaceFont` | ✅ 全有 | `#614` 落地 `core/font/ttf.ts`（跨字体按**轮廓点串**匹配，不是字形索引）+ 同步 HTTP 二进制通路。⚠️ 上游那只「正确字体」URL 已失效 ⇒ `#627`（源配置问题） |
| 解压 | `unzipFile` `un7zFile` `unrarFile` `unArchiveFile` `getZipStringContent` `getRarStringContent` `get7zStringContent` `getZipByteArrayContent` `getRarByteArrayContent` `get7zByteArrayContent` | ✅ 全有 | `#615` 把既有 `core/local-book/{zip,archive}` 暴露成 java 面（`selector/java-file.ts`）；rar/7z 无解码器 ⇒ 留痕空 |
| URL/章节 | `toNumChapter` `toURL` | ✅ `toURL`；➖ `toNumChapter` | Web 端章节序号由前端算 |
| 阅读配置 | `getReadBookConfig` `getReadBookConfigMap` `getThemeMode` | ❌ | ➖ Web 端阅读配置在前端 store，不经引擎 |
| 并发原语 | `singleFlight` `lock` `tick` | ❌ | ➖ 单线程求值，无并发需求 |
| Sigma 私有 | `openVideoPlayer` `cookie.setWebCookie` `source.refreshExplore` `source.refreshJSLib` | ❌ | ⛔ Sigma 分支私有 API，**上游正式版没有**；语料里只被用来做「是不是 Sigma」的特性探测（`#604` 已让探测返回 true，行为与上游一致） |

> 语料侧事实：`Packages.<类>` 共引用 72 个类，其中上游有、本仓没有的已归入 `#613`~`#615` 并全部落地；
> `Socket/InetAddress/SSLSocketFactory`（4 源）**有意不实现** —— 同步 TCP 在 Node 里做不到
> （`net.Socket` 是异步），硬做只能编造「延迟 0ms、ok=true」。

---

## 3. 网络层 / 缓存 / 登录

| # | 能力 | 上游 | 本仓 | 状态/端 |
|---|---|---|---|---|
| C1 | okHttp 配置 | `HttpHelper.kt:51-125`（connect/write 15s、read/call 60s、MODERN+COMPAT+CLEARTEXT、retryOnConnectionFailure、dispatcher 命名线程） | `net/index.ts` + `net-agent.ts`（加固 dispatcher：`autoSelectFamily:false` 双栈回落 IPv4） | ✅ |
| C2 | URL 规范化 | `ObsoleteUrlFactory.kt:71-132`（OkHttpURLConnection 兼容层；`HttpUrl.get()` 非 ASCII 自动 UTF-8 编码） | `net/url-resolve.ts`（`encodeUrlForCurl` 按 `HttpUrl.canonicalize` 逐字符，防二次编码）+ `url-prep.ts` | ✅（`#606` 补齐 curl 侧） |
| C3 | Cookie | `CookieStore.kt:21-154`（按二级域名、Room+内存、超 4096 随机淘汰）+ `CookieManager`（session cookie、cookieJarHeader） | `net/web-cookie.ts` + 源 CookieJar + server `cookies.json` | ✅ |
| C4 | 闸页过闸 | `SourceVerificationHelp.kt:202-213`（`VerificationResult.Response/Refetch`） | `net/gate-pass.ts` + `gatekeeper.ts`（D11 半：识别 + 静默重放） | ✅ |
| C5 | 反爬重放 | 上游靠 WebView 手动过盾 | server `antibotReplay`（403+WAF ⇒ 该源 CDP 常驻会话重放，cookie 回收） | ✅ **自有**（注释标注：上游无对应） |
| C6 | 渲染层 | `BackgradeWebView.kt:54`（url/html/js/sourceRegex/overrideUrlRegex/delayTime/cacheFirst，60s） | CDP Chromium（有头/无头）+ 静态抓取降级 + `hls.ts` | ✅ |
| C7 | ACache / CacheManager | `ACache.kt`（文件缓存，到期时间内嵌）+ `CacheManager.kt:53-165`（内存 LruCache 50M + Room + deadline + putFile/getFile） | storage（sqlite/kv）+ `cache`/`__srcCache`/`jslib:` 前缀（`#607`） | ✅ |
| C8 | 登录 | `BaseSource.kt:112-325`（loginUi v1/v2、loginCheckJs、`getVerificationCode`、`startBrowserAwait`；登录态 **AES 加密**存 `userInfo_{key}`） | `core/login-model.ts` + `login-flow.ts` + `source-login.ts` + server `browser-login.ts`；登录态 AES-256-GCM 落盘（透明加解密包在存储层，引擎 6 处读写点零改动） | ✅ `#616`（兼容旧明文迁移一次） |
| C9 | 代理 | `HttpHelper.kt:150-197`（HTTP Basic 407 重试 / SOCKS5 自定义 socketFactory+dns） | `net/system-proxy.ts` | ✅ |
| C10 | DNS 缓存 / Cronet / 解压拦截器 | `HttpHelper.kt:101-106`、`Cronet.kt`、`DecompressInterceptor.kt` | 无（Cronet 是 Android 专有网络栈；DNS 走系统解析） | ⛔ / ➖ |

---

## 4. 书籍 / 书架 / 搜索 / 发现

| # | 能力 | 上游 | 本仓 | 状态/端 |
|---|---|---|---|---|
| D1 | 书籍信息 / 目录 / 正文解析 | `WebBook.kt:190/270/395` + `BookInfo.kt` + `BookChapterList.kt` | engine-legado 三链（search→detail→toc→content / explore→…） | ✅ |
| D2 | 目录刷新后定位 | `BookHelp.kt:828`（新旧目录按标题/序号模糊匹配） | server `shelf-updater.ts` | ✅ |
| D3 | 正文缓存 / 预下载 | `BookHelp.kt:238/684/752` + `WebBook.kt:518`（批量预下载） | server 预缓存 + `#606` 起失败也落盘 | ✅ |
| D4 | 精确搜索 / 详情页直出 | `BookList.kt:62-110` | 引擎 `runList` 已实现（+空列表兜底） | ✅ `#617` |
| D5 | 多源聚合搜索 | `SearchModel.kt:127-224`（去重键 `name+author` + 四档分级） | web 归并层已对齐（并发 + 去重 + 分档） | ✅ `#618` |
| D6 | 章节级换源 | `ChangeChapterSourceDialog` + `ChangeChapterSourceViewModel.kt:176`（按章节切源并自动匹配后续章节） | 无 | ⛔（依赖书架/进度状态机；PC 端可做但成本高，且语料价值低） |
| D7 | 书架 UI / 分组 / 排序 / 缓存管理 | `ui/main/bookshelf/*`、`ui/book/group/*`、`CacheActivity` | apps/web `stores/reader` + `shelf-updater` + 前端页面 | ✅（Web 自有形态） |
| D8 | 书签 / 划线 / 高亮规则 / 词典 | `BookmarkDialog` + `HighlightMatcher.kt` + `HighlightRuleMatcher.kt` + `DictDialog` | `core/highlight-rule-matcher.ts` + web stores（`highlight-rules`/`dict`） | ✅ |
| D9 | 段评（本章说） | `ReviewRuleParser.kt:20` + `ReviewColumn.kt:37` + `ReviewDetailDialog` | core `uiMarks`（`#583` 源自绘 UI 通道）+ Web 气泡 | ✅ |
| D10 | 替换净化 | `ReplaceAnalyzer.kt:7` + `ContentProcessor.kt:64` + `ReplaceRule` | core `content/sanitize.ts` + web store `replaceRules` | ✅ |
| D11 | 简繁转换 | `ChineseConverter.kt:15` | core OpenCC（`java.t2s/s2t`） | ✅ |
| D12 | 正文全文搜索 | `SearchContentViewModel.kt` | 阅读器「搜索」tab（`#146`：缓存章节 + 正则 + 跳章） | ✅ `#619`（已由 `#146` 覆盖） |
| D13 | 章节下载服务 | `CacheBookService` + `DownloadService` + `model/Download` | web `downloads` store + server 下载端点 | ✅（形态不同：Web 无前台服务） |

---

## 5. 阅读器 / TTS / 音视频

| # | 能力 | 上游 | 本仓 | 状态/端 |
|---|---|---|---|---|
| E1 | 阅读器翻页/动画/手势 | `PageDelegate` 六种（覆盖/仿真/滚动/平移/无动画/滑动）+ `AutoPager` | apps/web `stores/reader`（scroll/分页 + 自动阅读） | ✅（形态不同、语义对齐） |
| E2 | 文本测量分页 | `TextPageFactory` + `TextMeasure`（Canvas Paint） | Web CSS 分页 | ✅（端差异：浏览器排版更强） |
| E3 | TTS | `TTSReadAloudService`（系统 TTS）+ `HttpReadAloudService`（自定义 HTTP TTS、PCM→WAV、缓存） | web `read-aloud` + `player` store（Web Speech API / HTTP TTS） | ✅（端替代方案见 §9） |
| E4 | 音频章节播放 | `AudioPlayService` + `AudioPlay` + `AudioCacheManager` | web `audio`/`player` store + server `media-resolve` | ✅ |
| E5 | 视频播放 | `VideoPlayService` + `ExoPlayerHelper` | server `hls.ts` + `media-resolve` + web player | ✅ |
| E6 | 漫画阅读 | `ReadMangaActivity` + `ReadManga`（条漫/页漫） | web 漫画阅读器 + `image-bytes` + `webp(-wasm)` + `Rect` 垫片（`#587`） | ✅ |
| E7 | 本地书 PDF | `PdfFile` + `PdfZoomRenderer` | core `local-book/pdf.ts` + Web pdf.js | ✅ 🖥 |
| E8 | 本地书 txt/epub/umd/mobi | `TextFile`/`EpubFile(+EpubToc)`/`UmdFile`/`MobiFile` | core `local-book/{txt,epub,umd,mobi,zip,archive,encoding,sanitize,toc-rules}` | ✅ |
| E9 | 前台服务 / 通知 / 音频焦点 / 媒体按键 / 快捷磁贴 | `BaseReadAloudService`、`MediaButtonReceiver`、`WebTileService` | 无 | ⛔（Android 专有；PC 端替代：托盘/后台 Worker，见 §9） |
| E10 | 墨水屏 / 壁纸取色主题 | `AppConfig.kt:53` + `WallpaperTheme` | 无 | ➖（Web 端无对应场景） |
| E11 | 电量/时间广播 | `TimeBatteryReceiver` | 无 | ⛔（系统广播；Web 可用 Battery API 近似，价值低） |

---

## 6. 导入导出 / 备份 / WebDAV / 书源管理

| # | 能力 | 上游 | 本仓 | 状态/端 |
|---|---|---|---|---|
| F1 | 本地书导入 | `LocalBook.kt:114-320` + `ImportBookActivity`（SAF 扫描） | core `local-book/*` + server `local-book-file.ts` | ✅ 💻 |
| F2 | 外部关联导入（分享打开） | `FileAssociationActivity` + `SharedReceiverActivity` | 无 | ⛔（Intent/分享；Web 可用 File System Access API 近似） |
| F3 | 导出 txt/epub | `ExportBookService.kt:199`（分卷、范围、epublib）+ `ExportChapterContent`/`ExportContentSanitizer` + `fixPic`/`setCover` | core `export/*`（`#620`）+ 图片转存/封面（`#626`） | ✅ 💻 |
| F4 | 备份/恢复 | `Backup.kt:110-155`（可勾选项 + AES + 自动备份）+ `Restore.kt` | server `backup-build.ts`（8 勾选项 + 5 项「本仓无」登记）+ `backup-aes.ts`（AES-128-ECB，密钥 = `md5Hex` 前 16 字符）+ `GET /api/backup/options` / `POST /api/webdav/backup`·`restore` | ✅ `#621` 💻（单条目快照 + `included` 解决「没勾 vs 勾了为空」；全 zip 不加密，只加密敏感条目 —— 与上游一致） |
| F5 | WebDAV 同步 | `AppWebDav.kt:41-334` + `lib/webdav/`（sardine 式） | core `webdav.ts` + web `sync` store | ✅ |
| F6 | 书源导入导出 / 分享口令 | `SourceSharePassphrase.kt` + `BookSourceActivity` | core `source-share-passphrase.ts` + server 端点 + web | ✅ |
| F7 | 书源校验 | `CheckSource.kt` + `CheckSourceService` + `SourceVerificationHelp.kt:149` | server `doctor-patrol.ts` + `source-caps.ts`（30s 巡检 + 168h 周期） | ✅ |
| F8 | 规则订阅自动更新 | `RuleSub` + `RuleUpdate.kt:21-26` | server `shelf-updater.ts` | ✅ |
| F9 | 二维码扫码 | `QrCodeActivity`（ZXing + 相机） | 无 | ➖ **不做**（`#622` 归档：PC 端扫码要 `getUserMedia` + 逐帧解码，而「书源搬 PC」已由分享口令/粘贴覆盖 ⇒ 收益/成本不划算） |
| F10 | 局域网备份直传 | `LanBackupTransfer.kt` | 无 | ➖（PC 端已有 WebDAV/文件导出） |
| F11 | 旧数据迁移 | `ImportOldData.kt` | 无 | ➖（一次性迁移工具，语料无关） |

---

## 7. 服务端能力 / API / 调试

| # | 能力 | 上游 | 本仓 | 状态/端 |
|---|---|---|---|---|
| G1 | 本地 HTTP + WebSocket | `web/HttpServer.kt:27` + `WebSocketServer.kt:8`（NanoHTTPD 绑本地端口） | apps/server（REST + SSE + 120s 动作闸） | ✅ 💻 |
| G2 | ContentProvider API | `api/ReaderProvider.kt:21`（封面/目录/正文/刷新） | REST 路由（形态转换：ContentProvider → HTTP） | ✅ 🌐 |
| G3 | 远程管理 API | `api/controller/{BookSource,RssSource,ReplaceRule,BookSourceCheck,Review}Controller` | server 对应端点（sources / replace / doctor / source-ui 等） | ✅ |
| G4 | 调试 WebSocket | `web/socket/{BookSourceDebug,BookSearch,RssSourceDebug}WebSocket.kt` | 工坊试跑（`#555`~`#559`：URL 真求值 / 物料自动取 / 0 命中四态诊断 / 留痕开关） | ➖ **等价覆盖**（`#623` 归档：上游那条 WS 的价值是「手机没有调试器，把日志推给 PC」；PC 端本来能看进程日志，再开一条 WS 只是换通道。若要做，正确形态是「试跑面板内的实时日志流」，不是复刻三个 socket） |
| G5 | MCP 服务 | `service/McpService.kt` + `web/mcp/McpToolServer.kt` | 无 | ➖（Web 定位不需要，除非用户明确要求） |
| G6 | JS 书源引擎 | `JsSourceEngine.kt:37-208`（JS 单文件源 + 归一化 + 调试格式化） | 无 | ⛔（上游私有形态，语料 0 命中） |
| G7 | 自动任务 | `AutoTaskRunner` + `AutoTaskJobService`（JobScheduler） | 无 | ➖（PC 端用 cron/计划任务替代，不做进 App） |
| G8 | 崩溃收集 / 帮助检索 / App 更新 | `CrashHandler`、`HelpTextSearch`、`AppUpdateGitHub` | server `crash-log.ts`、`log-sink.ts`；更新走 desktop | ✅ / ➖ |
| G9 | 阅读进度云同步 | `AppWebDav.kt:287-334` + `ReadBook.kt:815-831` | core `book-progress.ts` + web `sync` store | ✅ |

---

## 8. 编号化任务清单（`#611`~`#627`，**除 `#622`/`#623` 归档为「不做」、`#627` 挂在源侧待修外全部落地**）

> 排序原则：**先根因后症状** → **先安全后功能** → **一处修带多个源** → **端匹配**。
> 每项都给了验收标准（可独立复核，符合铁律②）。

| 编号 | 任务 | 上游依据 | 本仓现状 | 端 | 工作量 | 验收标准 |
|---|---|---|---|---|---|---|
| `#611` | **求值器「每次独立 isolate」**（step1+step2+step3 **全部落地，默认开**）：jsLib 在独立 bindings 求值，规则求值 `chainTo` 到它（父可读、写落本层），替代现在的 shim/内置名名单止血；step3＝worker 侧同语义 + `node:vm` 真隔离（按 worker 复用 context） | `ScriptBindings.kt:32-46` + `SharedJsScope.getScope()` + `preventExtensions` | L1 `with(__yueduScope)`；worker lib 与 code 同 eval 作用域；`#595/#601/#602/#606` 全靠 shim | 💻 | 大 | ① 源库 `function Map` 不再需要 shim 也不污染宿主；② `#594`/`#601` 两条旧锁改为「结构性不可污染」仍全绿；③ core 全量不回归 |
| `#612` | ✅ **ClassShutter 敏感类可达面审计已落地**（2026-10-25）：反射/`ProcessBuilder`/`Runtime`/`File*`/`nio.file`/`System.exit`/`com.script`/dao 在 `java.*` 桩的暴露面 | `RhinoClassShutter.kt:47-191` | 落地前 `JAVA_NEST_SKIP` 只挡了一部分；现为 `selector/java-shutter.ts`（49 全名 + 16 包前缀，宿主 + worker 双侧） | 💻 | 中 | ✅ 可达面清单见 `java-shutter-audit-2026-10-24.md`；危险类调用抛错而非返回空串（`java-shutter-612.test.ts` 5/5） |
| `#613` | ✅ **`java.getFile/readFile/getTxtInFolder`（2026-10-25 落地）**：接上 `core/local-book` 与文件层 | `JsExtensions.kt:802-903` | 只有 `importScript/cacheFile/readTxtFile/deleteFile/downloadFile` | 💻 | 小 | 单测覆盖「读本地书 txt/epub」；语料里用到这三个 API 的源从 `is not a function` 前进 |
| `#614` | ✅ **字体三件套已落地**（2026-10-25 深夜）：`queryTTF/queryBase64TTF/replaceFont` | `JsExtensions.kt:1052-1166` + `analyzeRule/QueryTTF.java`（1055 行） | 此前无（漫画源字体反爬静默失败） | 🌐 | 中 | ✅ `core/font/ttf.ts`（轮廓点串 ⇄ Unicode）；自造双字体验证「按轮廓匹配」；真本机 `simhei.ttf` 28562 字形 6/6 自反查一致 |
| `#615` | ✅ **zip 三件套已落地**（2026-10-25；rar/7z 无解码器 ⇒ 留痕空） | `JsExtensions.kt:859-1051` | `core/local-book/{zip,archive}` 已有能力但没暴露到 java 面 | 💻 | 小 | 单测覆盖 zip 内文本/字节读取；语料命中源前进 |
| `#616` | **登录态落盘加密**（已落地，见 §11） | `BaseSource.kt:258-325`（AES 加密存 `userInfo_{key}`） | server `cookies.json` 明文 | 💻 | 中 | ① 落盘内容不再含可读账号/密码；② 兼容读旧明文（迁移一次）；③ 单测「加密→解密往返」 |
| `#617` | 精确搜索 / 详情页直出 | `BookList.kt:62-110`（+`WebBook.kt:536-556`） | ✅ 引擎已实现（`#617 ①`/`①b`） | 🌐 | 小 | ✅ 验收数据见下表（106 源实测命中 0 ⇒ 安全网语义已证实） |
| `#618` | 多源聚合搜索去重/分级 | `SearchModel.kt:127-224`（`mergeItems`） | ✅ 已落地（web 归并层） | 🌐 | 中 | ✅ 同名同作者合并 / 同名不同作者不合并 / 四档分级，web 16/16 锁 |
| `#619` | 缓存正文全文搜索 | `SearchContentViewModel.kt` | ✅ **已由 `#146` 实现**（store `runBookSearch` + `utils/book-search.ts` + 阅读器搜索 tab） | 💻 | 小 | ✅ 已满足（差异：上游「替换净化」开关未提供，其默认亦为关） |
| `#620` | ✅ **导出 txt/epub 已落地**（2026-10-25）：`ExportBookService.kt:199` + `ExportContentSanitizer` | `ExportBookService.kt:375-403` / `getAllContents:732-766` / `ExportContentSanitizer` | 无 | 💻 | 中 | ✅ 导出文件可用；替换规则走 `reader.purify()`（与屏幕同一份净化）；epub 用仓内独立解析器反向验收。⚠️ 不下载正文图片 ⇒ `#626` |
| `#621` | ✅ **备份可勾选项 + AES 已落地**（2026-10-25）：8 项勾选（5 项登记为「本仓无对应物」）+ 口令加密 Cookie/源变量 | `BackupConfig.kt:59-113` + `Backup.kt:60-112/245-262/311-330` + `BackupAES.kt` | server 备份此前是全量、未对齐 | 💻 | 中 | ✅ 备份可只含「书架+书签」；加密备份可恢复；真端到端 25 条通过 |
| `#622` | ➖ **归档不做**（2026-10-25 定）：扫码导入书源（getUserMedia） | `QrCodeActivity.kt:17` | 无 | 🖥 | 小 | 理由：PC 扫码要摄像头权限 + 逐帧解码（引 zxing-wasm），而「手机书源搬 PC」已由分享口令/粘贴覆盖 ⇒ 收益/成本不划算 |
| `#623` | ➖ **归档不做**（2026-10-25 定）：书源/搜索调试 WebSocket | `web/socket/*` | 工坊试跑已等价覆盖（`#555`~`#559`） | 💻 | 中 | 理由：上游那条 WS 解决的是「手机没调试器」，PC 端本就能看日志；要做应是「试跑面板内的实时日志流」，不是复刻 socket |
| `#625` | ✅ **URL → 书源识别已落地**（2026-10-25）：粘贴书籍链接自动选源进详情 | `BookshelfViewModel.kt:70-98` + `AddToBookshelfDialog.kt:134`（三级反查：`,{origin}` → 域名等值 → 遍历 pattern **整串匹配**） | 无（`bookUrlPattern` 仅编辑器可写） | 🌐 | 小 | ✅ 语料自识别 **475/483 = 98.3%**、跨站误判 0 |
| `#626` | ✅ **epub 图片转存已落地**（2026-10-25 深夜）：正文图 + 封面进 `OEBPS/Images/`，章节改相对路径 | `ExportBookService.kt:1065-1097 fixPic()` + `BookHelp.kt:573 getImageSuffix` + `setCover:950` | 此前只保留原 URL | 💻 | 中 | ✅ 真网络端到端 8/8（真 PNG 15770 字节 → zip 内**逐字节相同**）；取不到的图保持原地址不阻断导出 |
| `#627` | ⏸ **挂账（源侧，非引擎缺陷）**：`🔞爱丽丝书屋` 的「正确字体」URL 已失效 | `#614` 验收时实测发现 | 该 URL `alanskycn.gitee.io/teachme/assets/font/Source Han Sans CN Regular.ttf` 实测返回 **HTML** 而非 TTF ⇒ `#614` 补齐后该源仍不还原文字 | 🌐 | 小 | 等源方换 URL / 修规则。本仓已不再静默失败（`describeSfnt` 直接报 `sfntVersion=0x3c68746d`＝`<htm`），**不伪造字体** |

**依赖关系**：`#611` 完成后，`#612` 的审计面会变简单（isolate 内可达面天然变小）；`#616` 与 `#621` 共用同一套 AES 工具，建议一起做。

**落地记录（`#611`~`#626`，按完工顺序；开关 / 护栏列逐项给可复核依据）**：

| 编号 | 进展 | 开关 / 回退 | 护栏 |
|---|---|---|---|
| `#611` | **step1/2/3 全落地**：jsLib 顶层声明改挂**自己的作用域对象**（`Object.create` 原型链 = 上游 `chainTo`），不再写真 `globalThis`；step3 把 worker 侧也改成同语义（lib 独立作用域工厂 + runner 缓存 + lib 函数重绑） | `YUEDU_JS_CHAINSCOPE=1`（**默认开**，`=0` 才关）；`YUEDU_JS_VM`（**默认开**） | core 999 默认 + 三种回退配置各一遍全绿；32 真源码对拍 32/32 |
| `#612` | 已落地：上游 49 全名 + 16 包前缀黑名单（`java-shutter.ts`，宿主 + worker 双侧）+ `System` 三个受保护名抛错 | 无开关（纯补齐语义） | core `java-shutter-612.test.ts` 5/5；完整审计见 `java-shutter-audit-2026-10-24.md` |
| `#616` | 已落地：`login-info:`/`login-header:` 存 AES-256-GCM（透明加解密包在存储层，引擎 6 处读写点零改动）+ `cookies.json` 信封；兼容旧明文迁移一次 | `YUEDU_VAULT_KEY_FILE`（密钥文件，默认 `data/vault.key`）；拿不到密钥 fail-open + warn | facade `secret-vault-616.test.ts` 7/7 |
| `#613`/`#615` | 已落地（2026-10-25）：新增 `selector/java-file.ts`，越界路径抛「非法路径」；语料复查 **0 命中**（482 源里没有源用这几个 API）⇒ 属**补齐上游 API 面**，不是修故障 | 无开关 | `java-file-613-615.test.ts` |
| `#617` | ✅ 已落地（2026-10-25 深夜）：`runList` 在搜索分支判 `bookUrlPattern` **整串匹配**响应 URL ⇒ 用 `ruleBookInfo` 单本直出（复用已抓 body，**不重抓** —— 搜索常是 POST）；另补 `BookList.kt:100` 兜底「列表为空 + 源未配 pattern ⇒ 按详情页解析」。真源对照（106 个带 pattern 的源逐个真跑搜索）：**命中 0/106**（26 个未命中且原列表规则有结果；91 个真跑未抛错）⇒ 该分支是**安全网**而非主路径 | `YUEDU_DEBUG_BOOKURLPATTERN=1` 打 `[bup]` 留痕（判定 + 实际响应 URL） | engine-legado 256/256（`search-bookurlpattern-617.test.ts` 10 条） |
| `#618` | ✅ 已落地（2026-10-25 深夜）：`aggregatePerSrc` 去重键**恒含作者**（`name+author`，上游判据）+ 四档分级排序（完全命中 > 标签命中 > 包含 > 其余；`precision` 丢末档）；聚合视图与源内搜索对话框都已开 `authorAware` | 无开关（纯对齐语义；`#511` 的 relevance 退为档内次级） | web 550/550（`search-merge.test.ts` 16 条，含「同名不同作者不合并」） |
| `#624` | ✅ **已落地**（2026-10-25 晚，随 `#611` step3）：两个 blocker 均已解（按 worker 复用 context / 错误链路改鸭子取值）；32 源验收 23 个真跑 vm 且 `require`/`process`/`Buffer` 全 undefined；`YUEDU_JS_VM=0` 可回退；落地记录见 `vm-isolate-audit-2026-10-25.md` §6 |
| `#620` | ✅ 已落地（2026-10-25 深夜）：core `export/{zip-write,sanitize,txt,epub}`（零依赖、浏览器安全）+ web `utils/book-export.ts`（并发 3/重试 3/保序）+ `ExportBookDialog.vue`。★ 缩进规则经测试纠正为「换行后补 `　　`、首行不缩进」；`mimetype` 第一且 STORED；替换规则复用 `reader.purify()` 不另写一份 | 无开关（`deflate` 钩子缺省则全 STORED，永远能导出） | core `export-620` 13/13 + web `book-export-620` 9/9 |
| `#621` | ✅ 已落地（2026-10-25 深夜）：`backup-build.ts`（8 勾选项 + 5 项「本仓无」登记）+ `backup-aes.ts`（AES-128-ECB，密钥 = `md5Hex` 前 16 **字符**，已与 openssl 逐字节对齐）+ 端点 `GET /api/backup/options` / `POST /api/webdav/backup` / `restore` 收口令。★ 单条目快照 + `included` 解决「没勾 vs 勾了为空」歧义（否则恢复会写空字段）；★ 全 zip **不加密**（只加密敏感条目），与上游一致 | 口令只影响敏感条目；`YUEDU_VAULT_*` 与 `#616` 无关（备份必须能跨机） | `backup-621` 14/14 + 既有 `webdav-backup` 8/8 + 真端到端 25 条 |
| `#625` | ✅ 已落地（2026-10-25 深夜）：`core/source-match.ts`（零 import，`urlBaseOf`/`urlBodyOf`/三级反查/steps 留痕）+ `POST /api/shelf/resolve-url` + `AddByUrlDialog.vue`。★ 两处**显式偏离**上游（先用地址本体匹配 pattern、补 `urlBaseOf` 归一化域名比较），理由写在源码头注 | 无开关（纯新增能力） | `source-match-625` 16/16 + 语料 475/483 自识别、跨站误判 0 |
| `#626` | ✅ 已落地（2026-10-25 深夜）：`core/export/images.ts`（嗅魔数定类型 / `,{…}` 尾巴剥离 / 16 位 hex 定名 / 净化后取清单）+ `epub.ts` 出 `OEBPS/Images/`、封面页与 `<meta name="cover">` + web `fetchImage`（经 `imgSrc()` ⇒ 带源 Referer/Cookie/内联解密）。★ 三条判据：**净化与转存同源**（段评图不下载）· **类型以字节为准**（URL 后缀不可信）· **按补全 URL 去重**（同一张图两种写法只下一次，但两个 rawSrc 都改写）。★ 失败只计数不阻断 | `embedImages`（对话框勾选，默认开） | `export-images-626` 8/8 + `book-export-626` 8/8 + 真端到端 8/8（逐字节比对） |
| `#614` | ✅ 已落地（2026-10-25 深夜）：`core/font/ttf.ts`（1055 行 Java 的移植）+ `java.queryTTF/queryBase64TTF/replaceFont`（L1 直连 + worker 句柄协议）。★ 三条照抄上游：**比较轮廓点串**（不是字形索引）· 坐标是**相对增量**（上游语义，注释写明何时要改绝对）· `glyphId==0` 跳过。★ 新增同步 HTTP **二进制**通路（`binary` + `bytes` + `onBytes`；worker SAB 不解码 / curl 落文件）——返回值仍是字符串，既有 7 个绑定零改动 | 缓存键 = **入参** sha256（`queryTTF(url)` 第二次不下载），内存 8 只；`replaceFont(…, filter)` 第二参形态不变 | `font-614` 5/5 + `java-614` 7/7（含真 worker 池）+ 真本机 `simhei.ttf` 28562 字形验证；⚠️ 上游那只「正确字体」URL 已失效 ⇒ `#627` |

> `#612` 审计另立 **`#624`**：Node 宿主全局（`process` / `Function` / `globalThis`）在 `with(__s)` 仿真沙箱里
> **仍可达**（实测 `require`/`module`/`process.mainModule` 不可达 ⇒ 无 RCE，但 `process.exit()` = DoS、
> `process.env` = 读环境变量）；名字遮蔽挡不住 `Function('return process')()` 逃逸 ⇒ 必须随 `#611` 的
> 真 isolate 一起做（`node:vm` 独立上下文）。当前缓解 = 书源默认跑 worker（`process.exit` 只杀 worker）。

---

## 9. 分端策略（哪些在 Web 端做、哪些在 PC 端做）

### 9.1 Web 端（apps/web，浏览器沙箱）
- **能做且应该做**：阅读器 UI（分页/滚动/漫画）、TTS（Web Speech API + HTTP TTS）、音视频播放（HTML5）、
  书源管理 UI、发现/搜索、段评气泡、划线/词典、扫码（`#622` getUserMedia）、pdf.js 本地书阅读。
- **做不到**：任意文件系统（只有 File System Access API 的「用户授权目录」）、子进程、Chromium、
  前台服务/通知、Intent/分享、系统 TTS。
- **结论**：引擎侧（`packages/core`）必须做到**浏览器可加载** —— 这也是 `net/url-resolve.ts` 等
  「零依赖叶子模块」存在的原因（`#374`）。凡是只能在 PC 端做的，都要走 server API。

### 9.2 PC / 服务端（apps/server + apps/desktop，Node）
- **能做且应该做**：jsLib 下载与落盘（`#607` 已完成）、渲染层（Chromium/CDP）、登录浏览器
  （`browser-login`）、本地书导入（`#613`）、导出（`#620`）、备份（`#621`）、调试 WebSocket（`#623`）、
  巡检（doctor-patrol）、正文缓存全文搜索（`#619`）。
- **服务端没有对应物、需要替代方案的**：系统 TTS → Web Speech / HTTP TTS；前台服务+通知 → 桌面托盘 /
  后台 Worker（desktop）；JobScheduler 自动任务 → cron/计划任务（明确 ➖ 不做进 App）。
- **上游有、明确不做**：Sigma 私有 API、MCP、JS 书源引擎、墨水屏、媒体按键/磁贴、局域网备份直传、
  旧数据迁移。

---

## 10. 上游能力全清单（附录：两份调研的浓缩）

### 10.1 引擎内核（`AnalyzeRule`/`AnalyzeUrl`/`SharedJsScope`/rhino）
- 规则模式六种：XPath / Json / Default(jsoup) / Js / Regex / WebJs；标头 `@CSS:` `@@` `@XPath:` `@Json:` `$.` `$[` `/`。
- JS 嵌入：`<js>`、`@js:`、`@webjs:`、`{{...}}`、`@get:`/`@put:`、`@result`。
- 选择器技巧：`text.`/`href.`/`ownText`/`html`/`all`、`tag!0:3` 排除索引、`[-1,3:-2:-10,2]` 区间、`children.`/`class.`/`tag.`/`id.`/`text.` 前置、`@` 链式、`{$.rule}` 内嵌。
- 正则：`##re##replacement##`（第三段 ⇒ replaceFirst）、`$1`~`$99`、allInOne（`:` 前缀整条正则 + 子规则）。
- URL 选项：method/charset/headers/body/retry/type/webView/webJs/js/bodyJs/timeout/followRedirects/dnsIp/serverID/webViewDelayTime；Query/Form 编码（charset 可指定、已编码不重复）；POST 三种体；data: URI；cookie 合并；限速。
- jsLib：三形态 + ACache + `preventExtensions` + `remove` 时清缓存 + CryptoJS 注入（SecureRandom 补丁）。
- rhino：ClassShutter 黑名单、`chainTo` 父子作用域、SharedGlobalState（按 sourceKey MD5 + generation 失效）、
  编译 LruCache(256)、指令观察取消、`evalJS` 绑定集合（java/source/sourceApi/baseUrl/cookie/cache）。

### 10.2 `java.*` 全组（约 130 个）
环境上下文（`getSource`/`getTag`/`getSourceNavigationContext`/`getBatchContext`）、批量正文 `cacheContent`、
刷新（`refreshBookInfo`/`refreshBookToc`/`refreshContent`）、网络 8、WebView 5、播放器/浏览器 5、验证 1、
脚本/文件缓存 4、cookie 2、下载 2、jsoup 桥 3、编解码 10、时间/编码 5、文本 5、文件读写 7、解压 10、
字体 3、URL/章节 2、UI/日志 5、设备 4、并发原语 3、阅读配置 3。
（本仓已实现面见 §2 表；`#613`~`#615` 三项已全部落地，剩余缺口仅为有意 ➖ / ⛔ 的若干项。）

### 10.3 `JsExtensions.kt` 全函数清单（移植对照表，带上游行号）

| 分组 | 上游行号 | 函数（本仓状态） |
|---|---|---|
| 环境/上下文 | `:127-135` | `getSource` ✅`#723` · `getTag` ✅`#723` · `getSourceNavigationContext` ⛔ · `getBatchContext` ⛔ |
| 批量正文 | `:149` | `cacheContent` ➖（语料 763 源 0 命中 `contentBatch`/`maxBatchSize`，待拍板） |
| 刷新 | `:157-167` | `refreshBookInfo` ✅`#723` · `refreshBookToc` ✅`#723` · `refreshContent` ✅`#723`（宿主事件 + 变量标记，不抛） |
| 网络 | `:176-277` | `ajax` ✅ · `ajaxAll` ✅ · `ajaxTestAll` ✅（`#604`） · `connect` ✅ |
| WebView | `:279-375` | `webView` ✅ · `webViewGetSource` ✅ · `webViewGetOverrideUrl` ✅ |
| 播放器/浏览器 | `:378-437` | `openVideoPlayer` ⛔（Sigma） · `startBrowser` ✅ · `startBrowserAwait` ✅ |
| 验证 | `:442` | `getVerificationCode` ✅`#723`（**降级**：非登录通道明确抛「需浏览器」，不再静默空串） |
| 脚本/文件缓存 | `:455-493` | `importScript` ✅ · `cacheFile` ✅ |
| cookie | `:499-504` | `getCookie` ✅ |
| 下载 | `:518-574` | `downloadFile` ✅（`#604`） |
| jsoup 桥 | `:575-654` | `get` ✅ · `head` ✅ · `post` ✅ |
| 编解码 | `:655-734` | `strToBytes` ✅ · `bytesToStr` ✅ · `base64Decode` ✅ · `base64DecodeToByteArray` ✅ · `base64Encode` ✅ · `hexDecodeToByteArray` ✅ · `hexDecodeToString` ✅ · `hexEncodeToString` ✅ |
| 时间/编码 | `:735-761` | `timeFormatUTC` ✅ · `timeFormat` ✅ · `encodeURI` ✅ |
| 文本 | `:770-791` | `htmlFormat` ✅ · `t2s` ✅ · `s2t` ✅ · `getWebViewUA` ✅ |
| 文件读写 | `:802-903` | `getFile` ✅`#613` · `readFile` ✅`#613` · `readTxtFile` ✅ · `deleteFile` ✅ · `getTxtInFolder` ✅`#613` |
| 解压 | `:859-1051` | `unzipFile` ✅`#615` · `un7zFile` ✅`#615` · `unrarFile` ✅`#615` · `unArchiveFile` ✅`#615` · `getZipStringContent` ✅`#615` · `getRarStringContent` ✅`#615` · `get7zStringContent` ✅`#615` · `getZipByteArrayContent` ✅`#615` · `getRarByteArrayContent` ✅`#615` · `get7zByteArrayContent` ✅`#615` |
| 字体 | `:1052-1166` | `queryBase64TTF` ✅`#614` · `queryTTF` ✅`#614` · `replaceFont` ✅`#614` |
| URL/章节 | `:1167-1187` | `toNumChapter` ➖ · `toURL` ✅ |
| UI/日志 | `:1189-1228` | `toast` ✅ · `longToast` ✅ · `log` ✅ · `logType` ✅ |
| 设备 | `:1229-1267` | `randomUUID` ✅ · `androidId` ➖ · `openUrl` ✅（`#604`） · `showBrowser` ✅ |
| 并发原语 | `:1305-1358` | `singleFlight` ➖ · `lock` ➖ · `tick` ➖ |
| 阅读配置 | `:1360-1372` | `getReadBookConfig` ➖ · `getReadBookConfigMap` ➖ · `getThemeMode` ➖ |

> 统计：✅ 96 · 🔨 **0** · ➖ 12 · ⛔ 4（Sigma/Android 专有）。原 🔨 20 项归入 `#613`~`#615`，均已落地（2026-10-25）。
> 本仓还有上游没有的：`java.net.URL`/`HttpURLConnection`（`#605`，上游是真 JDK 类所以不在 JsExtensions 里）、
> `MessageDigest.update`（`#603`，补齐 JDK 契约）、`webp`/`Rect`/`Bitmap` 等图形垫片（`#587`）。

### 10.4 `WebJsExtensions.kt` 桥清单（WebView 内 JS 面）

上游 `request(funName, jsParam, id)` 分发的异步函数（`WebJsExtensions.kt:152`）：
`importScript` · `run` · `ajaxAwait` · `connectAwait` · `getAwait` · `headAwait` · `postAwait` ·
`webViewAwait` · `webViewGetSourceAwait` · `decryptStrAwait` · `encryptBase64Await` · `encryptHexAwait` ·
`createSignHexAwait` · `downloadFileAwait` · `readTxtFileAwait` · `importScriptAwait` · `getStringAwait`。
同步直调（`:170-216`）：`toast`/`longToast`/`log`/`ajax`/`connect`/`get`/`post`/`head`/`getStringList`/`getString`。
另：`upConfig`（`:39-43`）+ 注入脚本（`:239-427`，`java/cache/source` 对象名随机化 + Promise 化桥）。

本仓对应：服务端「注入 JS → CDP 渲染」路径（`net/render.ts` + server `renderer.ts`），
以及 `java.webViewGetSource`/`startBrowserAwait` 的 RPC 通道。**不是 1:1 移植**（端形态不同），
语料里 `@webjs:` 命中率低，故 ⛔。

### 10.5 引擎外功能面（上游模块地图）
书架/书籍（Book 实体、两种书架 UI、详情/编辑、目录刷新定位、换源两级、分组、缓存管理、下载服务、书签、
封面、远程书籍）、搜索/发现（聚合、历史、范围、精确、正文全文）、阅读器（六种翻页、自动阅读、图文混排、
漫画、PDF、TTS 两种、音频/视频、替换净化、简繁、段评、划线、阅读配置、正文编辑、页脚模板）、
导入导出（本地书 5 种格式、外部关联、导出服务、备份/恢复/加密/局域网、WebDAV、二维码、分享口令）、
RSS（获取、规则/默认解析、阅读、排序、收藏、源管理、调试、规则订阅、RssJsExtensions）、
其它（自动任务、Web 服务、HTTP API 5 类控制器、调试 WebSocket、MCP、JS 源引擎、书源校验、主题、词典、
键盘助手、通知、磁贴、媒体按键、崩溃、更新、帮助检索）。

---

## 11. 已结案台账（本轮与近轮，便于回溯）

| 编号 | 问题 | 真因 | 修法 | 复验 |
|---|---|---|---|---|
| `#595` | NULL_DEREF 65 源 | 源库 jsLib 的 `function Map` 顶掉宿主内置 `Map` | 内置名不 hoist + `this.<内置名>(` 放行 | 65 源全链路 2→25 |
| `#597` | `toArray is not a function` | Java List 语义缺失 | `attachJsonMapMethods` 补 `toArray` | core 938 |
| `#598` | `Illegal return statement` | code 在 eval（Script 上下文）执行 | 失败后包 IIFE 重试（L1+worker 同判据） | core 941 |
| `#600` | RSS 源变量恒空 | RSS 引擎没有 `source-var:` 持久层 + `loginUrl` 从未执行 | `primeSourceVariable`（读→初始化→落盘） | 剧迷 `$$$` 落盘 |
| `#601` | `this.getHeaderMap is not a function` | 与 `#595` 同一条链（宿主桩 `new Map` 被劫持） | `new.target` 双语义 shim + collect 收 shim + worker 回指 | 得奇全链路通、晋江发现页 566 |
| `#602` | `Proxy is not a constructor` | worker 内置名手写名单漏 `Proxy` | 名单由宿主下发（单一来源） | 4 源 |
| `#603` | `d.update is not a function` | `MessageDigest` 只实现 `digest()` | 按 JDK 契约补全套（宿主+worker） | 2 源 |
| `#604` | `openUrl`/`downloadFile`/`ajaxTestAll` 缺失 | 上游有、本仓没有 | 三处落点补齐（宿主+worker+hostRpc） | 兽人小说站全链路通 |
| `#605` | `.openConnection is not a function` | `java.net.URL` 整棵树落兜底 | 新增 `java-net.ts` + worker `__yueduOpenConnection`（JDK 四条硬语义） | 花花短剧全链路通 |
| `#606` | importScript 拉取五层缺陷 | 中文 URL 未编码 / 20s 超时 / 静默失败 / rpc 静默空 / 失败不落盘 | 五项分别修 + `encodeUrlForCurl` | G社 search 30 条 |
| `#607` | `data is not defined`（看着像 jsLib 时序） | jsLib 下载慢且**不落盘** ⇒ 吃光行动预算 ⇒ `Reload` 未定义 | `primeJsLibCached`（内存→磁盘→网络，异步）+ 兜底 8s + 失败 hint | 包子 home 120s→25.7s / 二次 0.38s |
| `#608` | 行动预算错误不可读、不可配 | input 是对象（前端只渲染字符串）；上限硬编码 | 改可读中文 + `YUEDU_RUN_TIMEOUT_MS` | facade 86 |

---

## 12. 风险与建议（给下一轮）

1. **`#611` 是本清单里唯一「改架构」的项**，动之前先把它拆成可回退的小步（建议顺序：
   先把 jsLib 求值搬进独立 bindings 对象（L1 已是 `with(__yueduLibScope)`，只需让「写入不落 globalThis」），
   再处理 worker 侧的 lib/code 同作用域问题）。每一步都要有「`#594`/`#601` 旧锁仍绿」的护栏。
2. **安全两项（`#612`/`#616`）不要拖**：它们不依赖任何其他项，且 `#616` 有现成的 AES 工具（`java-bridge` 里就有）。
3. **语料价值密度**：`#613`/`#615` 各只带 1~4 个源，但实现成本极低（接既有能力），适合与 `#616` 同批做掉。
4. **端属性要持续维护**：本表每加一项就标端，否则「PC 端能做的功能被排到 Web 端做」会反复发生
   （历史上 `local-book` / `hls` 都踩过）。
