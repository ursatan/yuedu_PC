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
| `manualReplaceRuleIds`（手动规则集） | ❌ **未做** | 依赖「源内容编辑」那一块界面；且它对 `isEnabled`/`scope` 的**无视**语义反直觉，要做需先与用户确认 |
| `scopeSource`（校正书源内容） | ❌ 未做 | 同上 |

⚠️ 本仓的两处**有意差异**（已在 `utils/replace-rules.ts` 文件头登记）：
`@js:` 替换未实现（命中时跳过 + 留痕）；超时**不自动禁用**规则（JS 单线程中断不了），
改用「灾难性删除护栏」（单条删 >50% 且 >200 字时本次不采用 + 留痕）。

---

## 8. 容易搞错的四点（踩过或差点踩）

1. **`useReplaceRule` 是「开关」，不是「规则集」** —— 它只决定跑不跑；跑哪些由 `scope` 决定。
2. **`null` ≠ `false`** —— `null` 是「跟随全局」，`false` 是「本书显式关闭」。
   持久化时必须保留三态（本仓：整列 `readConfig` 写 `null` vs `{"useReplaceRule":false}`，有单测锁）。
3. **起效列表的 ✕ 改的是全局规则** —— 用户以为「只对这本书关了」，其实那条规则对所有书都停了。
   所以本仓在 ✕ 的确认文案里**明写**这一点。
4. **`manualReplaceRuleIds` 会短路本书开关并替代规则集**（§5）—— 将来做这个功能时，
   别再叠加一次 scope 过滤，那会与上游语义不符。
