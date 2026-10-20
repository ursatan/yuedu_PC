# Capability-Inventory 能力位清单（`#317`）

> **它是什么**：把「按能力位清点，而不是按源修」从**文档原则**变成**可执行物**。
> 旧快照（`../ref/legado-capability-matrix-full-20260928.md`）量的是**书源契约字段/Java API**，
> 没有「能力位」维度、也不含 rss/maccms ⇒ `#314`（RSS 登录缺失）、`#318`（`webViewOnly`
> 误拒 7 源）这类**整块能力缺失**在那个视角下完全不显形，只能靠用户撞出来。

## 0. 机器核对（每次动引擎/契约后必跑）

```bash
node scripts/check-capabilities.mjs
```

口径：上游 Kotlin 实体主构造器的每个字段，要么出现在本仓契约/落点文件里，
要么在 §3 登记表里显式登记（含理由与编号）；两头都不在 ⇒ exit 1。
新引擎/新实体接入时，在脚本 `PAIRS` 里加一行。

## 1. 引擎 × 能力位（本轮实证后的现状）

| 能力位 | engine-legado | engine-rss | engine-maccms | 依据 |
|---|---|---|---|---|
| home / 分类 | ✅ | ✅（分类只来自 `sortUrl`） | ✅ | `#307` |
| search | ✅ | ✅（`searchUrl`） | ✅ | |
| detail / toc / content | ✅ | ✅（文章列表/正文） | ✅ | |
| **源登录**（`loginUrl/loginUi/登录信息族`） | ✅ | ✅ | — | `#314` |
| **单 URL 源**（`singleUrl`） | N/A | ✅ `#318`（列表恒 1 篇 + 正文走渲染层） | N/A | 上游 `RssFragment.openRss:183` |
| webView 渲染正文 | ✅ `#305` | ✅ `renderArticle`（需渲染层） | ✅ | |
| 翻页（跨页通道 / `nextTocUrl`） | ✅ 数组/链式/规则链 | ✅ `#306` + `ruleNextPage='PAGE'` | ✅ | |
| **URL `,{options}` 尾巴**（method/body/headers/charset） | ✅ | ✅ `#328`（原只剥离忽略 ⇒ POST 型源假 SELECTOR_MISS） | ✅ | `core/net/url-prep.ts`；⚠️ `@js:` 型源 header 仍不解析（Lofter 实测不需要） |
| 图片/媒体防盗链代理 | ✅ 类BL | ✅ | ✅ | `proxy-referer` |
| **页面内 JS / 跳转拦截**（`startHtml/shouldOverrideUrlLoading/injectJs`） | ❌ 只注记 | ❌ 只注记 | ❌ | 有意：需真浏览器执行 |
| **源级限频**（`concurrentRate`） | ✅ `#321`（hub 包闸 ctx.http） | ✅ 同左 | ✅ 同左 | core/net/concurrent-rate.ts 唯一实现；⚠️ L1 同步路径不生效（见文件头注释）；`/api/diag` 有 `concurrentRate` 段 |
| JS 换域名跳转壳页 | ❌（需 JS 执行） | ❌ | ❌ | 站点侧判例 `#320` |

## 2. jsoup 选择器支持面（用户 2026-10-07 Ask，权威 = jsoup 1.16.2 源码）

Legado `build.gradle` pin **jsoup 1.16.2**（注释：不要升级，有破坏性变更）。本仓兼容层
`core/src/selector/jsoup-select.ts` + `css.ts` 逐条对源码实现：

- **已实现**：`:eq/:gt/:lt`（改写 `:nth-child`）· `:contains/:containsOwn/:matches/:matchesOwn`
  （无标志 Pattern + `(?i)` 内联标志 + `:has` 嵌套递归）· `:has(inner)`（相对 `>`/`+`/`~`）·
  属性运算符 `= ^= $= *= ~=（正则语义）!=`（不查 hasAttr）· 属性值未加引号容错（类BP）·
  **Legado 专有层**：`ElementsSingle`（`class.X`→`getElementsByClass` / `tag.X` / `id.X` / `text.X` /
  `children` + **索引 DSL** `tag.div.-1:10:2`、`[-1,3:-2:-10,2]` + **`@` 链式**）·
  `getResultLast`（text/textNodes/ownText/html/all/attr）· `&&/||/%%` 组合符。
- **未实现**（jsoup 1.16.2 全集余量）：`containsWholeText / containsWholeOwnText / containsData /
  matchesWholeText / matchesWholeOwnText / matchText`。**语料（486 源文件）使用数全部为 0**
  ⇒ 按「按数据集覆盖度决定是否投入」暂不做（登记 `#327`，出现真实源再实现）。
- 标准伪类 `:not :nth-of-type :root :only-child`（语料 68/38/25/3 处）由 jsdom/nwsapi 原生支持。

## 3. 字段登记表（核对器的豁免名单；每条必须有理由）

| 上游字段 | 处置 | 理由 / 编号 |
|---|---|---|
| `BookSource.ruleReview` | ✅ 字段已对齐（`#539`） | 段评；用户 2026-09 要求滞后（0 覆盖）。10-20 **字段对齐**：ReviewRule 30 字段上契约，字符串旧格式编译时规范化，导入/导出不丢（锁 3/3）。引擎与 UI 未实现 |
| `BookSource.mainJs` / `exploreScreen` | ⏸ 按需 | JS 源协议，**`#540` 重探 733 源 0 非空值**（28 源带 key 但全 null）；要做属「新引擎」量级 |
| `BookSource.customButton` / `eventListener` | N/A | 依赖 Android WebView 交互，服务端不适用 |
| `BookSource.weight` | 有意不实现 | 上游内部排序权重；本仓排序用 `customOrder` |
| `BookSource.concurrentRate` | ✅ 已实现 | `#321` 对齐上游 ConcurrentRateLimiter.kt；source.putConcurrent 未实现（语料 2 例均在 callBackJs 书架事件，不触发） |
| `BookSource.variableComment` | ✅ 前端消费 | 源变量提示文案：`apps/web/src/WorkshopEditor.vue` |
| `RssSource.*`（45 字段） | ✅ 全覆盖 | `#314`（登录族）/ `#318`（singleUrl）后无缺口 |

## 3b. `java.*` API 登记表（`#530`；核对器豁免名单）

> 清单来源 = IMA 开源阅读助手 `方法-JS扩展类.md` / `方法-加密解密.md` / `方法-登录检查JS.md`（100 项）。
> 已实现 55 项（见 `js.ts` / `worker-pool.ts`），以下 45 项逐条登记处置与理由。

### 已废弃对称加密（16 项）—— 上游 deprecated，推荐 `createSymmetricCrypto`

| API | 处置 | 理由 |
|---|---|---|
| `aes*` / `des*` / `tripleDES*` 旧 API 全家（16 项，见 `JsEncodeUtils.kt`） | ✅ **已实现（`#540`，10-20）** | 上游 deprecated 但「web 需要调用」；**重探 733 源 11 源在调** ⇒ 补成 createSymmetricCrypto 薄包装（两侧同面）。阅文 tripleDESEncodeBase64Str 是 #538 闭链一环 |

### 文件操作（10 项）—— 服务端无本地文件系统

| API | 处置 | 理由 |
|---|---|---|
| `downloadFile`/`getFile`/`readFile`/`unzipFile`/`un7zFile`/`unrarFile`/`unArchiveFile`/`getTxtInFolder` | ❌ 不实现 | 本地文件路径/解压/遍历；服务端不适用 |
| `getZipStringContent`/`getZipByteArrayContent` | ⏸ 暂缓 | 出版书 zip/epub 内文提取（`#532` 关联）；需先实现「hex→zip→entry」管道；**`#540` 重探 733 源仍 0 触发** |
| `getRarStringContent`/`get7zStringContent`/`getRarByteArrayContent`/`get7zByteArrayContent` | ❌ 不实现 | rar/7z 无纯 JS 库可安全集成；上游也仅 Android 原生支持 |

### WebView 专属（1 项）

| API | 处置 | 理由 |
|---|---|---|
| `webViewGetOverrideUrl` | ❌ 不实现 | Android WebView `shouldOverrideUrlLoading` 拦截；服务端无 WebView |

### 字体/编码/非对称加密（6 项）—— 语料 0 覆盖

| API | 处置 | 理由 |
|---|---|---|
| `queryBase64TTF`/`queryTTF`/`replaceFont` | ⏸ 暂缓 | 字体反爬；**重探 1 源**（爱丽丝，try/catch 容错）；上游 QueryTTF.java 1055 行 ⇒ 成本/收益不成比例，强需求再排 |
| `utf8ToGbk` | ⏸ 暂缓 | UTF-8→GBK 转码；Node 无 GBK 编码器，需 `iconv-lite` 依赖；**`#540` 重探 733 源 0 触发** |
| `createAsymmetricCrypto` | ✅ **已实现（`#540`，10-20）** | **重探 3 源在用**（爱丽丝私钥解 / 乐读公钥解）⇒ Node crypto 全实现（set*Key + decrypt/Str/encrypt/Base64/Hex，默认 true）；PKCS1 自动包 PKCS8/SPKI；两侧同面 |
| `createSign` | ⏸ 暂缓 | 签名；**`#540` 重探 733 源 0 调用**（3 个非对称命中全是 `createAsymmetricCrypto`）⇒ 有调用再排（Node `crypto.sign` 可实现） |
| `htmlFormat` | ✅ **已实现（`#540`，10-20）** | 上游 formatKeepImg；**重探 6 源在用**（红牛/U酷 抠 JSON · pixiv 清简介）⇒ 复用 html-format.ts formatText；worker 走 convert 通道。差异：不改写 img src |

### 订阅源异步（4 项）—— AnalyzeUrl 内部方法

| API | 处置 | 理由 |
|---|---|---|
| `getStrResponseAwait`/`getResponseAwait`/`getByteArrayAwait`/`getInputStreamAwait` | N/A | 上游 `AnalyzeUrl` 内部请求方法（非 `java.*` 桥）；本仓 RSS 引擎已有等价实现 |

### 内部/平台专属（5 项）

| API | 处置 | 理由 |
|---|---|---|
| `getSource`/`toURL`/`logType`/`searchBook`/`openUrl` | N/A | 上游内部对象/平台专属；本仓等价物已存在或由前端交互层处理 |

### HTML 格式化（1 项）

| API | 处置 | 理由 |
|---|---|---|
| `htmlFormat` | ⏸ 暂缓 | 上游清理 HTML 保留图片；语料 0 源触发；出现时可用 jsdom 实现 |

## 4. 维护规矩

1. **动引擎/契约 ⇒ 先跑核对器**；出现新缺口 ⇒ 要么实现、要么在本表登记（带理由与编号）。
2. 每个能力位缺口**必须进编号清单**（`backlog.md`）—— 文档里有、清单里没有 = 不会排期 = 不会发生。
3. 「上游语义与 CSS/本仓不一致」**≠ 语料可观测**；动手前先量语料面（教训：类BR 834 处 → 实际 0 故障）。
