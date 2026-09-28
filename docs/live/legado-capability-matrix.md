# Legado-Capability-Matrix 能力对照（摘要）

> 摘要：字段与 API 对照 Legado 源码自动生成。「声明/迁移齐」≠「管线消费齐」；**当前真缺口只剩 1 项**
> （`SearchRule` 的 1 个字段），其余未消费项均为**有意不实现**或**服务端消费**。
> 全表（27+11+12+13+2+1 字段逐条对照、74 个 Java API、34 个 `AnalyzeRule` 方法）见
> `../ref/legado-capability-matrix-full-20260928.md`。

---

## 1. 怎么读这份矩阵

| 口径 | 含义 |
|---|---|
| **声明** | 契约类型里有该字段 |
| **迁移** | field-map 里做了旧格式 → 新格式映射 |
| **管线消费 ✅** | `engine.ts` 真的读该字段并执行该规则 |
| **服务端 ✅** | 元数据/开关类由 `apps/server` 输出给前端（**本就不该出现在引擎里**） |
| **🚫** | 有意不实现（依赖 Android / 需人工） |
| **⏸** | 数据集 0 覆盖，按需再做 |
| **❌** | **真缺口** |

> 关键结论：`nextTocUrl` / `nextContentUrl` 曾经是「声明 + 迁移都有、管线从未消费」的典型 —— 说明**必须看第三列**。
> ⚠️ 「管线消费」列是**正则启发式**（按字段名在 `engine.ts` 里是否出现判断），可能误报；
> **以单元测试为准**（如 `__tests__/toc-metadata.test.ts`、`pagination.test.ts`）。

---

## 2. 字段真缺口（按实体）

| 实体 | 字段数 | 真缺口 | 备注 |
|---|---|---|---|
| `BookSource` | 27 | **0** | 其余未消费项均「有意为之 / 服务端消费」 |
| `TocRule` | 11 | **0** | |
| `ContentRule` | 12 | **0** | |
| `BookInfoRule` | 13 | **0** | |
| `ExploreRule` | 1 | **0** | |
| `SearchRule` | 2 | **1** | ⚠️ 唯一的真缺口（见下） |

其它规模：**Java API（`JsExtensions.kt`）共 74 个**、**`AnalyzeRule` 公开方法共 34 个**（逐条对照见 ref 全表）。

---

## 3. 当前**未做**的项（其余已完成，逐条见 ref）

| 项 | 状态 | 结论 |
|---|---|---|
| `ContentRule.ruleReview`（段评） | ⏸ **暂缓** | **用户 2026-09 明确要求滞后**（数据集 0 覆盖） |
| `LoginUiV2`（`{version:2}` / `loginUi(state)` / `loginAction(action,state,form)`） | ⏳ 按需 | 数据集 0 覆盖 |
| `BookSource.mainJs`（JS 源）/ `exploreScreen` | ⏸ 按需 | 均 **0/484** 覆盖；真要用再按 `model/jsSource/JsSourceConfig.kt` 整包迁移（属「新引擎」量级） |
| `webJs` 注入取返回值 / `sourceRegex` 真·子资源拦截 | ⏳ **L3 预留** | 需 CDP（装了 `playwright-core` 即启用）；L2 已降级为「渲染后在 DOM 里找 URL」 |
| `callBackJs` / `payAction` | N/A | 依赖 Android WebView 事件回调 / 支付页交互 ⇒ **仅桌面端 + 人工** |
| `BookSource.eventListener`（4/484）/ `customButton`（4/484） | N/A | 同族（Android WebView 事件/自定义 UI） |
| Android 文件/配置类 API（`downloadFile` / `cacheFile` / `getReadBookConfig` / `get7z*`） | 不实现 | 服务端不适用 |
| `BookSource.mainJs` / `eventListener` / `ruleBookUrlPattern` | ⏳ 待做 | 见上（前两项同族） |
| `TocRule.isVolume` / `isVip` / `isPay` / `updateTime` | ✅ **已实现** | ⚠️ **清单里同名项在别处标 ⏳ 待做（历史追加导致的自相矛盾）⇒ 以单元测试为准** |

> ⚠️ **诚实说明**：本清单是多轮追加的结果，**同名条目出现过两次且状态不一致**（如上表最后一行）。
> 遇到冲突时**不要按清单下结论**，去看 `packages/engine-legado/src/__tests__/` 里的实际断言。

### 3.1 已修的代表性缺口（可在 ref 全表查详情）

`ctx.storage` 跨请求持久 · 登录脚本形态判定（js-browser 误判）· 发现页默认选中第一个分类 ·
Rhino→V8 语法兼容（裸数组解构形参）· 用户源持久化 / 导入源格式识别+预览+去重 · 交互式登录窗口（Cookie 回传）·
`loginUrl` 三形态 + `loginUi` v1 + 登录头 · 脚本内 HTTP 的 URL 构造层 · 空结果 `hint` ·
`exploreKinds` 三种形态 + 分组头 + 交互输入态（`infoMap`）· `hasExploreUrl` / `enabledExplore` ·
worker 池与 L1 的 java API 面对齐 · 目录 `LinkedHashSet` 去重 · `nextTocUrl`/`nextContentUrl` **数组形态** ·
URL 规则**规则链**形态 · 防盗链媒体代理 · 相对链接按**当前页**绝对化 · `TocRule` 前导 `-`/`+` 倒序 ·
规则前导 `@` 剥离 · 空属性不得绝对化成站点根 · 源级 Cookie jar · `imageDecode`/`coverDecodeJs` ·
`loginCheckJs` 响应拦截器 · `StrResponse` 兼容对象 + `Packages` 桥 · Rhino 顶层声明提升（`this.foo()`）·
`java` 摘要/密钥 API。

---

## 4. 工作方式（本矩阵的用途）

1. **动手前先重跑**：`node scripts/gen-capability-matrix.mjs`（按 P0→P2 补「管线消费」列）。
2. **每个缺口配单元测试**（分页两形态见 `engine-legado/src/__tests__/pagination.test.ts`：数组 / 链式 /
   规则链 tocUrl / 正文数组）。
3. **真实源验证**（例：速读谷 链式 1803 章 / 112 段；代理端点 20867 bytes image/jpeg）。
4. **按数据集覆盖度决定是否投入**：0 覆盖的协议（`mainJs`/`exploreScreen`）不做。

---

## 5. 已知问题（本矩阵的诚实说明）

- **worker 池「JS 构造请求」漂移已修**：根因是 worker 内 java 绑定与 L1 手抄副本漂移
  （`createSymmetricCrypto` 缺 `encrypt/decrypt`、`decryptStr` 不吃 `byte[]`、11 个 API 缺失）⇒ 已全量对齐并加「API 面对齐」测试。
- **独阅读网 `loginUrl` 仍未通**：`this.auto_reg()` 提升已生效、AES key 派生已修
  （`hexDecodeToByteArray(digestHex(secret,"SHA-256"))` → 32 字节），但**站点响应仍无法解密**
  （`wrong final block length`）⇒ 疑站点侧密钥/算法已变，**未定案**。
- **「详情 0 章」诊断（`scripts/diagnose-zero-chapter.mjs`，44 源均匀抽样）**：详情可用 **19/44**；
  失败分布：搜索侧 13（401/403/404、响应空、规则未匹配、搜索阶段 RULE_PARSE）、网络 5、detail RULE_PARSE 4、toc 若干。
  ⇒ 结论：**搜索侧失败率（30%）高于详情侧**；「`ElementsSingle` 含自身」这个 P0 修复正是搜索 `bookUrl` 取不到的主因之一。
- **`toNewRule` 的 `#`→`##`** 是 Legado 自身语义（旧语法单 `#` 是替换分隔符），v1 源的 CSS id 选择器 `#list`
  会被转义 —— **上游既定行为，不建议「优化」**。
- 「迁移映射」列已生效：`compileBookSource` 先判 `isLegacyFlatSource`（v1 独有键）再走 `migrateLegacySource`
  （对齐 `ImportOldData.kt`）。

> 需要逐字段/逐 API 的原始对照表 ⇒ `../ref/legado-capability-matrix-full-20260928.md`；
> 生成时间与脚本见该文件头部。
