# 净化（替换）规则（一）：上游 Legado 的生效模型（实体 / 链路 / 开关）

> 来源：`F:\legado`（LegadoTeam/legado @3.26082823），逐条读源码得出（**每条都带文件:行号**）。
> 本文件 2026-10-06（`#263`）由单文件**按主题三分册**（原文搬运 + 轻压缩），原文快照 →
> `../archive/notes-replace-full-20261006.md`。**别凭印象改这里的结论**（铁律：不猜测、不虚构）。
> 另两册：作用范围 / 手动集 / 两套入口 / 不做的取舍 → [`notes-replace-scope.md`](notes-replace-scope.md)；
> `@js:` 与 `\b`/`\B` 的 JS 语义 → [`notes-replace-js.md`](notes-replace-js.md)。
> 索引见 [`agent-notes.md`](agent-notes.md)。

## 0. 一句话结论

上游**没有**「全局规则表 / 本书规则表」两张表。**只有一张全局表 `replace_rules`**，「本书级」是**三层机制
叠出来的**：

| 层 | 载体 | 作用 |
|---|---|---|
| ① 规则本身的**作用范围** | `ReplaceRule.scope` / `excludeScope` | 这条规则**对哪些书**生效（按**书名 / 源名子串**筛） |
| ② 本书的**开关** | `Book.ReadConfig.useReplaceRule: Boolean?` | 这本书**要不要跑**净化（`null` = 跟全局默认） |
| ③ 本书的**手动规则集** | `Book.ReadConfig.manualReplaceRuleIds: List<Long>` | 这本书**只用手动勾的那几条**（**替代**全量，不是叠加） |

三层里只有 ② 是本仓 `#260` 补的（①本仓早已实现；③本仓未做）。

## 1. 实体与查询（`ReplaceRule` / `ReplaceRuleDao`）

`ReplaceRule`（`ReplaceRule.kt:26-65`，**主构造器 14 字段**）：`id / name / group / pattern / replacement /
scope / scopeTitle / scopeSource / scopeContent / excludeScope / isEnabled / isRegex / timeoutMillisecond /
order`（列名 `sortOrder`）。**规则是全局的** —— 表里没有 `bookUrl` 之类的字段。

「对这本书生效的规则」由 **SQL 查出来**（`ReplaceRuleDao.kt:100-114`，正文 / 标题两条同构）：

```sql
SELECT * FROM replace_rules WHERE isEnabled = 1 AND scopeContent = 1
  AND (scope LIKE '%'||:name||'%' OR scope LIKE '%'||:origin||'%' OR scope IS NULL OR scope = '')
  AND (excludeScope IS NULL OR (excludeScope NOT LIKE '%'||:name||'%'
       AND excludeScope NOT LIKE '%'||:origin||'%'))
ORDER BY sortOrder
```

★ 「作用范围 `scope` 留空 = 对所有书生效」——**这才是上游最常用的「本书级」手段**（给某本书单独写规则，
就在 `scope` 里填书名）。★ `scope LIKE '%'||:name||'%'` 是**子串**匹配，`:name` 必须是**完整书名**才命中；
另外 `name` 为空串时 `LIKE '%%'` **命中一切**（上游行为，照抄别「顺手修好」）。

## 2. 生效链路（`ReadBook` → `ContentProcessor`）

正文加载时（`ReadBook.kt:1270-1287`，同构在 `:1404-1421`）：`ContentProcessor.get(book.name, book.origin)`
→ `manualRules = manualReplaceRules(book)`（第 ③ 层）→ `replaceEnabled = manualRules?.enabled ?: book.getUseReplaceRule()`
（第 ② 层 + ③ 短路）→ 把 `manualRules?.{enabled,title,content}` 作为 override 传给 `getContent()`。

`ContentProcessor.getContent()`（`:101-237`）：`replaceEnabled = replaceEnabledOverride ?: (useReplace && book.getUseReplaceRule())`；
`contentRules = contentReplaceRulesOverride ?: contentReplaceRules`（★ **替代，不是相加**）；跑替换时
`mContent = mContent.lines().joinToString("\n") { it.trim() }`（★ **逐行 trim 是这个分支的副作用**），
且 `if (mContent != tmp) effectiveReplaceRules.add(item)`（★「起效」= 真的改了正文）。
`contentReplaceRules` 来源（`ContentProcessor.kt:72-81`）= `findEnabledByTitleScope` / `findEnabledByContentScope`
⇒ **全局表 + 按 scope 过滤 = 这本书要用的规则**（按 `书名+源名` 弱引用缓存，规则改动时 `upReplaceRules()` 刷新）。

## 3. 三个「开关」的区别（**最容易混的一处**）

| 字段 | 位置 | 默认 | 语义 |
|---|---|---|---|
| `AppConfig.replaceEnableDefault`（`AppConfig.kt:680`） | 全局偏好 | **true** | **总默认**：没有本书设置时的兜底 |
| `Book.ReadConfig.useReplaceRule`（`Book.kt:499`，`Boolean?`） | 书实体 | **null** | **本书开关**：`null` = 跟随全局默认 |
| `AppConfig.manualReplaceRule`（`AppConfig.kt:682-684`） | 全局偏好 | **false** | **「手动挑选规则」模式的开关**：开了之后本书开关**失效** |

「这本书到底跑不跑」的判据是**唯一的**（`Book.getUseReplaceRule()`，`Book.kt:226-236`）：① 本书设过 ⇒ 用它；
② `isImage || isEpub` ⇒ 默认关；③ 否则跟 `AppConfig.replaceEnableDefault`。
★ 注意 **② 与 ① 的顺序**：本书**显式设成 `true`** 时，图片 / epub 也会跑净化（`?.let` 在前）。本仓照抄这一
顺序（`apps/web/src/utils/replace-rules.ts` 的 `useReplaceRuleFor()`，有单测锁住）。

## 4. 「起效的替换规则」是怎么算出来的（`EffectiveReplacesDialog`）

- 数据源：`ReadBook.curTextChapter?.effectiveReplaceRules`（`:59`）；由 **`ContentProcessor` 在跑替换时回填**
  （`:193`）：**只有真的把 `mContent` 改掉的规则才进这个 List** —— 不是「库里启用的」、也不是「选中的」；
- ★ 只收**正文**替换（`BookContent(sameTitleRemoved, contents, effectiveReplaceRules)`，`BookContent.kt:9`）
  ⇒ **标题**专门起效的规则不会出现在这个列表里；★ 是**当前章**的结论（换章即换）；
- 点条目 → `ReplaceEditActivity.startIntent(ctx, item.id)`（编辑那条**全局**规则）；
- 点 ✕ → `item.isEnabled = false; appDb.replaceRuleDao.insert(item)`（`:110-111`）⇒ **把那条全局规则停用**，
  不是「本书不用」；
- 开头插一条**繁简转换**伪规则（`chineseConvert`，`:36` + `:60-64`），✕ 时把 `AppConfig.chineseConverterType`
  置 0 —— 简繁转换也确实改正文，不列出来列表就不完整。

## 8. 容易搞错的四点（踩过或差点踩）

1. **`useReplaceRule` 是「开关」，不是「规则集」** —— 它只决定跑不跑；跑哪些由 `scope` 决定。
2. **`null` ≠ `false`** —— `null` 是「跟随全局」，`false` 是「本书显式关闭」。持久化必须保留三态
   （本仓：整列 `readConfig` 写 `null` vs `{"useReplaceRule":false}`，有单测锁）。
3. **起效列表的 ✕ 改的是全局规则** —— 用户以为「只对这本书关了」，其实那条规则对所有书都停了。本仓在 ✕ 的
   确认文案里**明写**这一点。
4. **`manualReplaceRuleIds` 会短路本书开关并替代规则集** —— 将来做这个功能时别再叠加一次 scope 过滤。
