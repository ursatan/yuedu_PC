# 净化（替换）规则（二）：作用范围 · 手动集 · 两套入口 · 不做的取舍

> 主题分册之二（`#263` 2026-10-06）：承接 [`notes-replace.md`](notes-replace.md)（生效模型）。
> 全文快照 → `../archive/notes-replace-full-20261006.md`；上下游行号出处齐全，别凭印象改结论。

## 5. 第 ③ 层：手动规则集（`manualReplaceRuleIds`）—— **本仓未做**

`ReadBook.manualReplaceRules()`（`ReadBook.kt:212-224`）：需 `AppConfig.manualReplaceRule == true`，然后按
`book.config.manualReplaceRuleIds` 从全库 `findByIds()` 取规则，拆成 title / content 两组。
★ **`findByIds` 没有任何过滤**（`ReplaceRuleDao.kt:90-91`）⇒ 手动模式下：**不看 `isEnabled`**（停用的规则照样
生效）、**不看 `scope` / `excludeScope`**（手动勾了就生效）。
★ 它的 `enabled`（`ReadBook.kt:122`）= `title.isNotEmpty() || content.isNotEmpty()` ⇒ 手动模式一旦有选中项，
就**短路掉本书开关**，并且**替代**掉 scope 筛出来的规则集。入口 `ManualReplaceRulesDialog`
（`ReadBookActivity.kt:811`，菜单项只在 `AppConfig.manualReplaceRule` 为真时可见 —— `:540`）。

## 6. 设置页 vs 阅读界面：**同一张表，两套入口**

| 界面 | 上游入口 | 能改什么 |
|---|---|---|
| **设置 → 净化** | `ReplaceRuleActivity` + `ReplaceEditActivity` | 规则**本身**：增删改、启停、`scope`/`excludeScope`、`scopeContent/Title/Source`、正则、超时。**全局生效**（它就是那张全局表） |
| **阅读界面** | 阅读菜单 | ① `menu_enable_replace` → 本书开关（`:536-539`/`:810`；`manualReplaceRule` 为真时**隐藏**）② `menu_manual_replace_rule` → 手动挑规则（`:540`/`:811`）③ `menu_effective_replaces` → 起效列表（`:905`）④ 选中文字菜单 `menu_replace` → 用选中文字**新建**一条规则（`:1293-1309`，预填 `pattern = 选中文字`、`scope = 书名;源URL`） |

⇒ **区别只在三处**：① 设置页改**规则内容**（所有书共用那份）；② 阅读界面「开关」改**这本书要不要跑**；
③ 阅读界面「起效列表」看**这一章真的改了什么**，且 ✕ 会去**停用那条全局规则**。

## 7. 本仓（yuedu_PC）的落地对照

| 上游机制 | 本仓 | 说明 |
|---|---|---|
| 全局表 + `scope` 过滤 | ✅ | `utils/replace-rules.ts` 的 `effectiveRules()`（照抄 DAO 的 WHERE，含 `??` 空串命中一切） |
| `AppConfig.replaceEnableDefault` | ✅ | `GlobalReaderPrefs.replaceEnableDefault`；设置 → 净化有开关 |
| `Book.ReadConfig.useReplaceRule` | ✅ **`#260` 补上** | 存在 `books.readConfig` 列（**列早就有**，映射层原先恒写 `null`）⇒ 无需迁移 |
| `Book.getUseReplaceRule()` 三级回落 | ✅ | `useReplaceRuleFor()`（纯函数 + 单测）；`isEpub` 本仓无此形态，只判 `isImage` |
| `effectiveReplaceRules`（起效列表） | ✅ **`#260` 补上** | `reader.effectiveReplaceIds`；`applyReplaceRules()` 的 `used` 回填 |
| 繁简转换伪规则 | ✅ | 起效列表列出 `chineseConverterType > 0` 的那条，✕ 置 0（与上游同语义） |
| 选中文字「替换」→ 新建规则 | ✅ | 预填 `pattern` + `scope = 书名` |
| `manualReplaceRuleIds`（手动规则集） | ❌ **决定不做** | 见 §10 |
| `scopeSource`（校正书源内容） | ❌ **决定不做** | 见 §10 |

⚠️ 本仓的**有意差异**（已在 `utils/replace-rules.ts` 文件头登记）：超时**不自动禁用**规则（JS 单线程中断不了）
⇒ 改用「灾难性删除护栏」（单条删 >50% 且 >200 字时本次不采用 + 留痕）；`@js:` 脚本同理**中断不了**。

## 10. `manualReplaceRuleIds` / `scopeSource` —— **为什么不做**（2026-10-04 查证）

用户问「我们是否需要做，做与不做造成的影响是什么」。**结论：都不做**。

### `manualReplaceRuleIds`（手动规则集）—— 上游的「全局互斥第二模式」

字段在 **`Book.ReadConfig`**（`Book.kt:513`，**跟着书走**），开关是**全局**的 `AppConfig.manualReplaceRule`
（`AppConfig.kt:682-684`，**默认 false**）。开启后：① 阅读器菜单里「启用替换」**消失**、换成「手动规则集」
（`ReadBookActivity.kt:537-539`）② **全局互斥** —— 一开影响**所有书**，不是每本书自己的选择
③ 手动集非空时**完全接管**，每本书自己的 `useReplaceRule` **失效**（`ReadBook.kt:1273-1275`）
④ 规则来源 `findByIds(*ids)` ⇒ **只按 id 查**：**无视 `isEnabled`、无视 `scope`/`excludeScope`**
⑤ 但仍按 `scopeTitle`/`scopeContent` 分流到标题 / 正文 ⑥ 候选列表 = 全部规则**只排除「纯书源规则」**，
**不排除 `isEnabled=0`** ⇒ 能选中「已停用」的规则并用它。

**不做的影响**：用户用「全局规则 + `scope` 过滤 + 每本书的 `useReplaceRule`」能达到**绝大多数**效果；少的
是「为某本书临时挑几条规则、且**故意无视它们的启用状态与作用范围**」这个能力。
⚠️ **代价不对称**：这个功能的语义是**反直觉**的（③④⑥ 三条都会让用户以为出 bug）；上游把它**藏在全局开关
后面**（默认关闭）。⇒ 本仓**不做**；若将来真要做，**先确认 ③④⑥ 是否照抄**（用户拍板），别默默按上游实现。

### `scopeSource`（校正书源内容）—— 上游只用在**导入书源**那一刻

出处只有 `ImportBookSourceViewModel`（3 处）与 `ImportRssSourceViewModel`（2 处）—— 把规则跑在**书源 JSON
文本**上，并配 `useSourceReplacement` 开关让用户选「原样 / 校正后」。`findEnabledBySourceScope()` 的 SQL 是
`WHERE isEnabled = 1 and scopeSource = 1` —— **不看 `scope` / `excludeScope`**（那个时刻还没有「书名」上下文）。

**不做的影响**：本仓**没有源内容编辑 / 导入替换这条链路**（也没有那个「用不用校正版」的选择界面）⇒ 无从
落地。本仓前端规则对话框**根本没有 `scopeSource` 勾选框**（只有「作用于正文 / 作用于标题 / 启用」）⇒
**不会产生**这类规则，也就不会出现「勾了但没效果」的静默失效。
⇒ 本仓 `effectiveRules()` 里那个 `kind === 'source'` 分支是**预置但无调用方**（留着为将来接这条链路时
不用改数据结构）。
