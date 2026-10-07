# Capability-Inventory 能力位清单（`#317`）

> **它是什么**：把「按能力位清点，而不是按源修」从**文档原则**变成**可执行物**。
> 旧快照（`../ref/legado-capability-matrix-full-20260928.md`）量的是**书源契约字段/Java API**，
> 没有「能力位」维度、也不含 rss/maccms ⇒ `#314`（RSS 登录整块缺失）、`#318`（`webViewOnly`
> 误拒 7 源）这类**整块能力缺失**在那个视角下完全不显形，只能靠用户撞出来。

## 0. 机器核对（每次动引擎/契约后必跑）

```bash
node scripts/check-capabilities.mjs
```

口径：上游 Kotlin 实体**主构造器**的每个字段，要么出现在本仓契约/落点文件里，
要么在 §3 登记表里**显式登记**（含理由与编号）。两头都不在 ⇒ exit 1。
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
| **URL `,{options}` 尾巴**（method/body/headers/charset） | ✅ | ✅ `#328`（原只剥离+忽略 ⇒ POST 型 API 源假 SELECTOR_MISS；改复用 core 唯一实现） | ✅ | `core/net/url-prep.ts`（`prepareRequest`/`optionToRequest`）；⚠️ `@js:` 型源 header 仍不解析（Lofter 实测不需要） |
| 图片/媒体防盗链代理 | ✅ 类BL | ✅ | ✅ | `proxy-referer` |
| **页面内 JS / 跳转拦截**（`startHtml/shouldOverrideUrlLoading/injectJs`） | ❌ 只注记 | ❌ 只注记 | ❌ | 有意：需真浏览器执行 |
| **源级限频**（`concurrentRate`） | ✅ `#321`（hub 包闸 `ctx.http`） | ✅ 同左（包闸对全引擎生效） | ✅ 同左 | `core/net/concurrent-rate.ts` 唯一实现；⚠️ L1 同步路径不生效（见该文件头注释）；`/api/diag` 有 `concurrentRate` 段 |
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
| `BookSource.ruleReview` | ⏸ 暂缓 | 段评；**用户 2026-09 明确要求滞后**（数据集 0 覆盖） |
| `BookSource.mainJs` / `exploreScreen` | ⏸ 按需 | JS 源协议，语料 **0/484** 覆盖；要做属「新引擎」量级 |
| `BookSource.customButton` / `eventListener` | N/A | 依赖 Android WebView 交互，服务端不适用 |
| `BookSource.weight` | 有意不实现 | 上游内部排序权重；本仓排序用 `customOrder` |
| `BookSource.concurrentRate` | ✅ 已实现 | `#321`：语义对齐上游 `ConcurrentRateLimiter.kt`；脚本 API `source.putConcurrent` 未实现（语料 2 例都在 callBackJs 书架事件，本仓不触发）⇒ `#331` |
| `BookSource.variableComment` | ✅ 前端消费 | 源变量提示文案：`apps/web/src/WorkshopEditor.vue` |
| `RssSource.*`（45 字段） | ✅ 全覆盖 | `#314`（登录族）/ `#318`（singleUrl）后无缺口 |

## 4. 维护规矩

1. **动引擎/契约 ⇒ 先跑核对器**；出现新缺口 ⇒ 要么实现、要么在本表登记（带理由与编号）。
2. 每个能力位缺口**必须进编号清单**（`backlog.md`）—— 文档里有、清单里没有 = 不会排期 = 不会发生。
3. 「上游语义与 CSS/本仓不一致」**≠ 语料可观测**；动手前先量语料面（教训：类BR 834 处 → 实际 0 故障）。
