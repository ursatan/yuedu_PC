# 净化（替换）规则：上游 Legado 的「全局 / 本书」生效模型

> 来源：`F:\legado`（LegadoTeam/legado @3.26082823），逐条读源码得出（**每条都带文件:行号**）。
> 用途：回答「设置 → 净化（全局起效）与 阅读界面（本书起效）到底怎么区别生效」，
> 并作为本仓 `#260` 的落地依据。**别凭印象改这里的结论**（本仓铁律：不猜测、不虚构）。

---

## 0. 一句话结论

上游**没有**「全局规则表 / 本书规则表」两张表。**只有一张全局表 `replace_rules`**，
「本书级」是**三层机制叠出来的**：

| 层 | 载体 | 作用 |
|---|---|---|
| ① 规则本身的**作用范围** | `ReplaceRule.scope` / `excludeScope` | 这条规则**对哪些书**生效（按**书名/源名子串**筛） |
| ② 本书的**开关** | `Book.ReadConfig.useReplaceRule: Boolean?` | 这本书**要不要跑**净化（`null` = 跟全局默认） |
| ③ 本书的**手动规则集** | `Book.ReadConfig.manualReplaceRuleIds: List<Long>` | 这本书**只用手动勾的那几条**（**替代**全量，不是叠加） |

三层里只有 ② 是本仓 `#260` 补的（①本仓早已实现；③本仓未做，见 §6）。

---

## 1. 实体与查询（`ReplaceRule` / `ReplaceRuleDao`）

`ReplaceRule`（`ReplaceRule.kt:26-65`，**主构造器 14 字段**）：`id / name / group / pattern /
replacement / scope / scopeTitle / scopeSource / scopeContent / excludeScope / isEnabled /
isRegex / timeoutMillisecond / order`（列名 `sortOrder`）。

**规则是全局的** —— 表里没有 `bookUrl` 之类的字段（`@Entity(tableName = "replace_rules")`）。

「对这本书生效的规则」由 **SQL 查出来**（`ReplaceRuleDao.kt:100-114`）：

```sql
-- 正文（scopeTitle 那条同构）
SELECT * FROM replace_rules WHERE isEnabled = 1 AND scopeContent = 1
  AND (scope LIKE '%'||:name||'%' OR scope LIKE '%'||:origin||'%' OR scope IS NULL OR scope = '')
  AND (excludeScope IS NULL OR (excludeScope NOT LIKE '%'||:name||'%'
       AND excludeScope NOT LIKE '%'||:origin||'%'))
ORDER BY sortOrder
```

★ 所以「作用范围 `scope` 留空 = 对所有书生效」——**这才是上游最常用的「本书级」手段**：
给《斗破苍穹》单独写一条规则，就在 `scope` 里填书名。

★ 注意 `scope LIKE '%'||:name||'%'` 是**子串**匹配，`:name` 必须是**完整书名**才会命中；
另外 `name` 为空串时 `LIKE '%%'` **命中一切**（上游行为，照抄别「顺手修好」）。

---

## 2. 生效链路（`ReadBook` → `ContentProcessor`）

正文加载时（`ReadBook.kt:1270-1287`，另一处同构在 `:1404-1421`）：

```kotlin
val contentProcessor = ContentProcessor.get(book.name, book.origin)
val manualRules = manualReplaceRules(book)                                   // ← 第 ③ 层
val titleRules   = manualRules?.title   ?: contentProcessor.getTitleReplaceRules()
val replaceEnabled = manualRules?.enabled ?: book.getUseReplaceRule()        // ← 第 ② 层（+③ 短路）
val contents = contentProcessor.getContent(
    book, chapter, content,
    replaceEnabledOverride   = manualRules?.enabled,
    titleReplaceRulesOverride   = manualRules?.title,
    contentReplaceRulesOverride = manualRules?.content,
)
```

`ContentProcessor.getContent()`（`ContentProcessor.kt:101-237`）里：

```kotlin
val replaceEnabled = replaceEnabledOverride ?: (useReplace && book.getUseReplaceRule())
val contentRules = contentReplaceRulesOverride ?: contentReplaceRules   // ★ 替代，不是相加
if (contentReplaceEnabled) {                                            // = replaceEnabled && 规则非空
    effectiveReplaceRules = arrayListOf()
    mContent = mContent.lines().joinToString("\n") { it.trim() }         // ★ 逐行 trim 是这个分支的副作用
    contentRules.forEach { item ->
        val tmp = ...替换...
        if (mContent != tmp) effectiveReplaceRules.add(item)             // ★「起效」= 真的改了正文
        mContent = tmp
    }
}
```

`contentReplaceRules` 的来源（`ContentProcessor.kt:72-81`）：

```kotlin
titleReplaceRules   ← appDb.replaceRuleDao.findEnabledByTitleScope(bookName, bookOrigin)
contentReplaceRules ← appDb.replaceRuleDao.findEnabledByContentScope(bookName, bookOrigin)
```

⇒ **全局表 + 按 scope 过滤 = 这本书要用的规则**。缓存在 `ContentProcessor` 里（按 `书名+源名`
弱引用缓存，`ReadBook`/规则改动时 `upReplaceRules()` 刷新）。

---

## 3. 三个「开关」的区别（**最容易混的一处**）

| 字段 | 位置 | 默认 | 语义 |
|---|---|---|---|
| `AppConfig.replaceEnableDefault` | 全局偏好（`AppConfig.kt:680`） | **true** | **总默认**：没有本书设置时的兜底。= 设置页那个「正文默认启用净化」 |
| `Book.ReadConfig.useReplaceRule` | 书实体（`Book.kt:499`，`Boolean?`） | **null** | **本书开关**：`null` = 跟随上面的全局默认；非 null = 用它 |
| `AppConfig.manualReplaceRule` | 全局偏好（`AppConfig.kt:682-684`） | **false** | **「手动挑选规则」模式的开关**：开了之后本书开关**失效**（见 §5） |

「这本书到底跑不跑」的判据是**唯一的**（`Book.getUseReplaceRule()`，`Book.kt:226-236`）：

```kotlin
config.useReplaceRule?.let { return it }        // ① 本书设过 ⇒ 用它
if (isImage || isEpub) return false             // ② 图片书源 / epub（本地）默认关
return AppConfig.replaceEnableDefault           // ③ 否则跟全局默认
```

★ 注意 **② 与 ① 的顺序**：本书**显式设成 `true`** 时，图片/epub 也会跑净化（`?.let` 在前）。
本仓照抄这一顺序（`apps/web/src/utils/replace-rules.ts` 的 `useReplaceRuleFor()`，有单测锁住）。

---

## 4. 「起效的替换规则」是怎么算出来的（`EffectiveReplacesDialog`）

- 数据源：`ReadBook.curTextChapter?.effectiveReplaceRules`（`EffectiveReplacesDialog.kt:59`）；
- 它是 **`ContentProcessor` 在跑替换时回填的**（`ContentProcessor.kt:193`）：
  **只有真的把 `mContent` 改掉的规则才进这个 List** —— 不是「库里启用的」，也不是「选中的」；
- ★ 只收**正文**替换（`getContent()` 的返回值 `BookContent(sameTitleRemoved, contents, effectiveReplaceRules)`，
  `BookContent.kt:9`）⇒ **标题**专门起效的规则不会出现在这个列表里；
- ★ 是**当前章**的结论（每章重跑，`curTextChapter` 换章即换）；
- 点条目 → `ReplaceEditActivity.startIntent(ctx, item.id)`（编辑那条全局规则）；
- 点 ✕ → `item.isEnabled = false; appDb.replaceRuleDao.insert(item)`
  ⇒ **把那条全局规则停用**（`EffectiveReplacesDialog.kt:110-111`），不是「本书不用」；
- 开头还会插一条**繁简转换**伪规则（`chineseConvert`，`:36` + `:60-64`），✕ 时把
  `AppConfig.chineseConverterType` 置 0 —— 因为简繁转换也确实改正文，不列出来列表就不完整。

---

## 5. 第 ③ 层：手动规则集（`manualReplaceRuleIds`）—— **本仓未做**

`ReadBook.manualReplaceRules()`（`ReadBook.kt:212-224`）：需 `AppConfig.manualReplaceRule == true`，
然后按 `book.config.manualReplaceRuleIds` 从全库 `findByIds()` 取规则，拆成 title / content 两组。

★ **`findByIds` 没有任何过滤**（`ReplaceRuleDao.kt:90-91`）⇒ 手动模式下：
- **不看 `isEnabled`**：停用的规则照样生效；
- **不看 `scope` / `excludeScope`**：手动勾了就生效。

★ 它的 `enabled`（`ReadBook.kt:122`）= `title.isNotEmpty() || content.isNotEmpty()`
⇒ 手动模式一旦有选中项，就**短路掉本书开关**（`replaceEnabled = manualRules?.enabled ?: book.getUseReplaceRule()`）
**并且替代**掉 scope 筛出来的规则集（`contentReplaceRulesOverride = manualRules.content`）。

它的入口是 `ManualReplaceRulesDialog`（`ReadBookActivity.kt:811`，
菜单项只在 `AppConfig.manualReplaceRule` 为真时可见 —— `:540`）。

---

## 6. 设置页 vs 阅读界面：**同一张表，两套入口**

| 界面 | 上游入口 | 能改什么 |
|---|---|---|
| **设置 → 净化**（规则管理） | `ReplaceRuleActivity` + `ReplaceEditActivity` | 规则**本身**：增删改、启停、`scope`/`excludeScope`、`scopeContent/Title/Source`、正则、超时。**全局生效**，因为它就是那张全局表 |
| **阅读界面** | 阅读菜单 | ① `menu_enable_replace` → 本书开关（`book.setUseReplaceRule`，勾选框，`:536-539`/`:810`；`AppConfig.manualReplaceRule` 为真时**隐藏**，`:537`）② `menu_manual_replace_rule` → 手动挑规则（`:540`/`:811`）③ `menu_effective_replaces` → 起效列表（`:905`）④ 选中文字菜单 `menu_replace` → 用选中文字**新建**一条规则（`:1293-1309`，预填 `pattern = 选中文字`、`scope = 书名;源URL`） |

⇒ **区别只在这三处**：
1. 「设置页」改的是**规则内容**（所有书共用的那份）；
2. 「阅读界面 → 开关」改的是**这本书要不要跑**（`Book.ReadConfig.useReplaceRule`）；
3. 「阅读界面 → 起效列表」看的是**这一章真的改了什么**，且 ✕ 会去改**规则内容**（停用那条全局规则）。

---

## 7. 本仓（yuedu_PC）的落地对照

| 上游机制 | 本仓 | 说明 |
|---|---|---|
| 全局表 + `scope` 过滤 | ✅ 已实现 | `utils/replace-rules.ts` 的 `effectiveRules()`（照抄 DAO 的 WHERE，含 `??` 空串命中一切） |
| `AppConfig.replaceEnableDefault` | ✅ 已实现 | `GlobalReaderPrefs.replaceEnableDefault`；设置 → 净化有开关 |
| `Book.ReadConfig.useReplaceRule` | ✅ **`#260` 补上** | 存在 `books.readConfig` 列（**列早就有**，只是映射层原先恒写 `null`）⇒ 无需迁移；阅读界面「更多 → 替换净化」写它 |
| `Book.getUseReplaceRule()` 三级回落 | ✅ 已实现 | `useReplaceRuleFor()`（纯函数 + 单测）。`isEpub` 本仓无此形态，只判 `isImage` |
| `effectiveReplaceRules`（起效列表） | ✅ **`#260` 补上** | `reader.effectiveReplaceIds`；`applyReplaceRules()` 的 `used` 回填；`EffectiveReplacesDialog.vue` |
| 繁简转换伪规则 | ✅ 已列入 | 起效列表里列出 `chineseConverterType > 0` 的那条，✕ 置 0（与上游同语义） |
| 选中文字「替换」→ 新建规则 | ✅ 已有，`#260` 改共用弹窗 | 预填 `pattern` + `scope = 书名` |
| `manualReplaceRuleIds`（手动规则集） | ❌ **本仓决定不做**（2026-10-04 用户问「要不要做」时查证后定） | 详见下面 §10 |
| `scopeSource`（校正书源内容） | ❌ **本仓决定不做** | 详见下面 §10 |

⚠️ 本仓的**有意差异**（已在 `utils/replace-rules.ts` 文件头登记）：
超时**不自动禁用**规则（JS 单线程中断不了）⇒ 改用「灾难性删除护栏」
（单条删 >50% 且 >200 字时本次不采用 + 留痕）；`@js:` 脚本同理**中断不了**（写死循环会卡页面）。

> `@js:` 替换在 `#257` 已实现（原先进「未做」清单，现已移出）⇒ 语义见下面 §9。
> `\b`/`\B` 在 `#259` 已按 ICU 折算成 Unicode 词边界 ⇒ 见下面 §11。

---

## 10. `manualReplaceRuleIds` / `scopeSource` —— **为什么不做**（2026-10-04 查证）

用户问「我们是否需要做，做与不做造成的影响是什么」。**结论：都不做**，理由分别是：

### `manualReplaceRuleIds`（手动规则集）—— 上游的「全局互斥第二模式」
字段在 **`Book.ReadConfig`**（`Book.kt:513`，**跟着书走**），开关是 **全局** 的
`AppConfig.manualReplaceRule`（`AppConfig.kt:682-684`，**默认 false**）。开启后：

| # | 上游行为 | 出处 |
|---|---|---|
| ① | 阅读器菜单里「启用替换」**消失**、换成「手动规则集」 | `ReadBookActivity.kt:537-539` |
| ② | **全局互斥** —— 一开影响**所有书**，不是每本书自己的选择 | 同上 |
| ③ | `replaceEnabled = manualRules?.enabled ?: book.getUseReplaceRule()` ⇒ 手动集非空时**完全接管**，每本书自己的 `useReplaceRule` **失效** | `ReadBook.kt:1273-1275` |
| ④ | 规则来源 `findByIds(*ids)` ⇒ **只按 id 查**：**无视 `isEnabled`、无视 `scope`/`excludeScope`** | `ReplaceRuleDao.kt` |
| ⑤ | 但仍按 `scopeTitle` / `scopeContent` 分流到标题 / 正文 | `ReadBook.kt:220-223` |
| ⑥ | 候选列表 = 全部规则**只排除「纯书源规则」**（`NOT (scopeSource=1 AND scopeTitle=0 AND scopeContent=0)`）；**不排除 `isEnabled=0`** ⇒ 能选中「已停用」的规则并用它 | `findManualCandidates()` |

**不做的影响**：用户可用「全局规则 + `scope` 过滤 + 每本书的 `useReplaceRule`」达到**绝大多数**效果；
少的是「为某本书临时挑几条规则、且**故意无视它们的启用状态与作用范围**」这个能力。
⚠️ **代价不对称**：这个功能的语义是**反直觉**的（③④⑥ 三条都会让用户以为出 bug），
做出来还要额外解释「为什么停用的规则也会生效」；而上游把它**藏在全局开关后面**（默认关闭）。
⇒ 本仓**不做**；若将来真要做，**先确认 ③④⑥ 三条是否照抄**（用户拍板），别默默按上游实现。

### `scopeSource`（校正书源内容）—— 上游只用在**导入书源**那一刻
- 出处只有两处：`ImportBookSourceViewModel`（3 处）与 `ImportRssSourceViewModel`（2 处）——
  把规则跑在**书源 JSON 文本**上，并配一个 `useSourceReplacement` 开关让用户选「原样 / 校正后」。
- `findEnabledBySourceScope()` 的 SQL 是 `WHERE isEnabled = 1 and scopeSource = 1`
  —— **不看 `scope` / `excludeScope`**（那个时刻还没有「书名」上下文）。

**不做的影响**：本仓**没有源内容编辑/导入替换这条链路**（也没有那个「用不用校正版」的选择界面）
⇒ 无从落地。本仓前端规则对话框**根本没有 `scopeSource` 勾选框**（只有「作用于正文 / 作用于标题 / 启用」）
⇒ **不会产生**这类规则，也就**不会出现「勾了但没效果」的静默失效**。
⇒ 本仓 `effectiveRules()` 里那个 `kind === 'source'` 分支是**预置但无调用方**（`findRuleTargets` 的
`'source'` 目前没人调）—— 留着是为了将来接这条链路时不用改数据结构。

---

## 11. `\b` / `\B`（`#259` 已按 ICU 折算）

**唯一权威版在代码文件头**：[`../../apps/web/src/utils/regex-android.ts`](../../apps/web/src/utils/regex-android.ts)
（含三条独立证据 + 展开式 + 为什么必须用负向断言）。这里只留结论：

| 要点 | 结论 |
|---|---|
| 语义 | **Android 的 `\b` 是 Unicode 词边界**（`\b` 的定义**基于 `\w`**，而 ICU 的 `\w` 含中文）；**JS 的 `\b` 恒为 ASCII** |
| ⚠️ 易错点 | **Java SE 的默认** `\w` 是 ASCII ⇒ 照那个印象会得出「`\b` 也是 ASCII」的**错结论**。Legado 跑在 **Android** 上 |
| 偏差方向 | 「**该匹配的没匹配到**」（规则不生效），**不会吞字** —— 吞字是 `\w` 的问题（`#252`，已修） |
| 实测规模 | 库共 102 条规则，**46 条**含 `\b`/`\B`；`，\b` 在 `#19`/`#25` 各出现 60~70 处 |
| 折算后 | 真数据 A/B：**14 条命中变多、0 条变少**（`#19` 0→4、`#25` 0→6、`#26` 1→21） |
| 不折算的部分 | **类内 `\b`**（那是退格字符 U+0008，不是边界）；**`\b{...}`**（Java 9+ 字素簇边界，JS 无等价物）⇒ 两者都原样保留 + 留痕 |
| 代价 | 折算把 `\b` 展开成零宽断言 ⇒ 规则耗时约 **2~5 倍**（每 3000 字一章约 +120ms） |

---

## 9. `@js:` 替换（`#257` 已实现）—— 八个语义要点

**唯一权威版在代码文件头**：[`../../apps/web/src/utils/js-replace.ts`](../../apps/web/src/utils/js-replace.ts)
（逐条带上游行号）。这里只留「做别的替换相关改动时最容易踩」的骨架。

| # | 语义 | 上游出处 | 不照抄会怎样 |
|---|---|---|---|
| ① | **只在 `isRegex=true` 时求值** | `ContentProcessor.kt:190` | `isRegex=false` 走 `String.replace` 字面替换 ⇒ `@js:...` 会**原样插进正文**（上游就是这样，本仓照抄 + 留痕） |
| ② | **逐匹配求值**（不是整段求值一次） | `RegexExtensions.kt:32-60` 的 `while (matcher.find())` | 整段求值 ⇒ `result` 只等于第一处匹配 |
| ③ | 绑定四个名字：`result`（**整个匹配**，不是某分组）/ `chapter` / `book` / `java` | `RegexExtensions.kt:43-49` | 少了 `result` ⇒ 用户脚本第一行就报错 |
| ④ | ★★ **`ScriptBindings()` 建在循环体内** ⇒ **每个匹配一份全新作用域** | `RegexExtensions.kt:45` | 规则里满是 `zk = {...}` / `R = result` 这种**不声明就赋值**的写法；共用一份 ⇒ 跨匹配串味（同一规则的第二个匹配读到上一次的 `zk`） |
| ⑤ | ★★ **`java` 实例是「每条规则一次」**（`by lazy` 在 `replace()` 函数体内、`while` 之外） | `RegexExtensions.kt:43` | 以为「每个匹配一次」⇒ `java.get` 读不到上一个匹配 `put` 的值 |
| ⑥ | ★★ **返回值要再走一次 Java 的组引用展开** | `RegexExtensions.kt:57-60` + `StringExtensions.kt:177-190` | `quoteReplacementJs` **只把 `\` 双写、故意不动 `$`** ⇒ 净效果是「JS 结果里 `\` 是字面量、`$N` 是**分组引用**」。用户库规则 `'一个目录'` 的结尾是 `"第".concat("$1","章 ")` —— 那个 `$1` 是**给 Java 展开的**。只当普通字符串塞回去 ⇒ 正文里出现字面量 `第$1章 `（**「看起来差不多对」的静默错误**） |
| ⑦ | 返回 `undefined`/`null` ⇒ 插入字面量 **`"null"`** | `RhinoScriptEngine.unwrapReturnValue():237-244` + `RegexExtensions.kt:59`（Kotlin `Any?.toString()`） | 写 `"undefined"` 或空串都不对 |
| ⑧ | 出错 ⇒ **该条规则本次不生效**（正文保持替换前） | `ContentProcessor.kt:196-203` 的 `catch (e: Exception)` | 静默改成原文 = 铁律 3 禁止的静默兜底 |

### 9.1 顺手统一的一台机器：非 `@js:` 的字面替换也要展开组引用

`#257` 之前本仓把字面替换串直接交给 JS 的 `String.replace` ⇒ **`$0` 会被当字面量留在正文里**
（JS 不认 `$0`，只认 `$1`…）。库内**启用中**的 `'#26 拆分🔻段落'` 正是 `replacement = '$0\n'`
⇒ 这是一个**正在发生、只影响观感**的真 bug。⇒ 现在两条路径**共用** `expandJavaReplacement()`：
`$0` = 整个匹配、`$N` 贪心但**只吃到仍是合法组号为止**（2 个分组时 `$10` = 第 1 组 + 字面量 `0`）。

### 9.2 ★ 两处平台差异（**已量过影响面再定**）

- **分组「存在但未参与匹配」**：JDK 的 `appendReplacement` 有 `start/end != -1` 保护 ⇒ 加**空串**；
  **Android/GNU Classpath 直接 `append(group(n))`** ⇒ `group()` 返回 `null` ⇒ 拼出字面量 **`null`**。
  Legado 是 Android 应用 ⇒ 本仓对齐 `null`。影响面实测：27 条启用非 `@js:` 规则 × 真实章节语料
  = 274 次匹配 ⇒ **出现 0 次**（脚本 `tmp/257/diff.mts`）。
- **数字**：Rhino 的数字是 `Double` ⇒ `1+2` 走到 `Any.toString()` 是 `"3.0"`，本仓 `String(3)` 是 `"3"`。
  本机**没有 JVM** ⇒ 无法核实，**如实登记为未对齐**（不猜）。实测库内 21 条 `@js:` 规则**没有一条**返回数字。

### 9.3 沙箱：`with(Proxy)` **必须再套一层 IIFE**（`#257` 实测踩到）

| 写法 | 脚本自己声明的 `function M(){}` | 「不声明就赋值」漏到 `globalThis`？ |
|---|---|---|
| `with (s) { return eval(src) }` | ❌ 被 shadow 成 `undefined` | ✅ 不漏 |
| `with (s) { return (function(){ return eval(src) })() }` | ✅ 可见可调用 | ✅ 不漏 |

**真因**：`with` 的对象环境插在**最内层**，而脚本的 `var`/`function` 声明进的是**变量环境**
（= 外层 `new Function` 的函数环境，比 `with` **更靠外**）⇒ `has` 恒真的 Proxy 把**脚本自己声明的每一个名字**都解析走了。
**症状**：库内**启用中**的 `'#04 星号修复#JS'` 脚本自带 `function M(x)` ⇒ 求值报 `M is not a function`
⇒ 整条规则被跳过（**单测与语料校验都没抓到，是最后一步真数据校验暴露的**）。
**修法**：在 `with` 内再套一层 IIFE，让脚本的变量环境变成 IIFE 的函数环境（**比 `with` 更内层**）
⇒ 解析顺序变成「IIFE 的声明 → Proxy → 全局」，声明可见、隐式赋值仍落 Proxy、且**天然不跨匹配残留**。
⚠️ 别用「把 `has` 改成只认自有属性」来修 —— 那样「不声明就赋值」会**漏到 `globalThis`**（上游 ④ 的 per-match 隔离就没了）。
取证 / 回归：`scripts/probe-257-shadow-scope.mts`（**已成脚本，14 条断言** ——
A 组 = 旧 vs 新 vs「`has` 只认自有属性」三写法对照，B/C/D = 钉死真实现）。


---

## 8. 容易搞错的四点（踩过或差点踩）

1. **`useReplaceRule` 是「开关」，不是「规则集」** —— 它只决定跑不跑；跑哪些由 `scope` 决定。
2. **`null` ≠ `false`** —— `null` 是「跟随全局」，`false` 是「本书显式关闭」。
   持久化时必须保留三态（本仓：整列 `readConfig` 写 `null` vs `{"useReplaceRule":false}`，有单测锁）。
3. **起效列表的 ✕ 改的是全局规则** —— 用户以为「只对这本书关了」，其实那条规则对所有书都停了。
   所以本仓在 ✕ 的确认文案里**明写**这一点。
4. **`manualReplaceRuleIds` 会短路本书开关并替代规则集**（§5）—— 将来做这个功能时，
   别再叠加一次 scope 过滤，那会与上游语义不符。
