# 2026-10-19（`#521` P2 前置：源医生 · 离线诊断底座）

## 为什么先做这个

P2 的判据是「199 个失败源中 ≥10 个由 AI 补丁修复且人审通过」。但「199 个失败」是个**联网**数字，
会随 CF/限流漂移、不可复现。要让人审有据可依，先要有一份**离线、逐源可复现**的分类清单：
哪些是规则缺失、哪些是 JS 语法错、哪些是引擎能力缺口、哪些只是模板写歪。

LLM 只在「有明确补丁形态」的类别上介入（如语法错），不猜。

## 做了什么

`scripts/source-doctor.mts`（`pnpm check:doctor` / `--write` 出报告）：

| 类别 | 判据 |
|---|---|
| `JS_SYNTAX` | `jsLib` / 整段 `@js:` / `<js>` 用 `new Function` 编译（函数体语义） |
| `NO_URL` · `NO_SEARCH` · `NO_TOC_LIST` · `NO_CONTENT_RULE` | 结构必填项 |
| `UNSUPPORTED_API` | okhttp3 / JavaImporter / Bitmap / java.awt |
| `L1_LOCK` | 复用 `needsJavaBridgeL1`（**同一实现，不复制**） |
| `TPL_UNBALANCED` | 只报「`{{` 多于 `}}`」（缺闭合） |
| `SEARCH_NO_KEY` | `searchUrl` 完全没有占位符且非 POST |

## ★ 五个误报坑（都修了，值得记）

诊断工具最怕「狼来了」——误报会把有效信号淹没。

1. **跨字段污染**：第一版把整个规则对象 `JSON.stringify` 再切 `@js:`，把后续字段与 URL 选项尾巴
   拼进 JS ⇒ **443 个**「语法错误」全是假的。改成递归收集**字符串叶子**、逐字段处理。
2. **RSS / VOD 混在语料里**：`book-482` 有 RSS 源（`sourceUrl`+`ruleArticles`，Lofter 就是），
   `imported` 有影视配置（`apiUrl`，红牛/光速等）。拿书源判据量它们 ⇒ 「bookSourceUrl 为空」
   99 个误报。改成先分流 `legado / rss / vod`。
3. **`}}` 比 `{{` 多**：JS 的块结尾、模板串里到处是 `}}` ⇒ 226 个误报。只报「缺闭合」。
4. **顶层 `return`**：`vm.Script` 当顶层脚本会报 `Illegal return statement`，而引擎是**函数体语义**
   ⇒ 判定改用 `new Function`，`vm.Script` 只用来取**行号**。
5. **占位符里的引号**：`{{//link[@rel="alternate"]/@href}}` 直接编译必报
   `missing ) after argument list` ⇒ 编译前把 `{{…}}` 替换成 `x`（引擎也是先替换再执行）。

## 结果（728 源：legado 637 · rss 39 · vod 52）

| 类别 | 数量 |
|---|---|
| `JS_SYNTAX` 语法错误（含个别混合规则待复核） | **28** |
| `NO_URL` / `NO_SEARCH` / `NO_TOC_LIST` | 8 / 12 / 13 |
| `UNSUPPORTED_API`（okhttp3 / JavaImporter / Bitmap） | 14 |
| `L1_LOCK`（仍强留 L1） | 28 |
| `TPL_UNBALANCED` / `SEARCH_NO_KEY` | 7 / 51 |
| `NO_CONTENT_RULE`（合法语义，info） | 10 |

报告：[`docs/ref/source-doctor-2026-10-19.md`](../ref/source-doctor-2026-10-19.md)

## 抽查确认真错（不是工具瞎报）

`🍅木里书屋🍅`：`[["男频","1"]].map([title,id]=>{ … })` —— 数组解构参数缺圆括号
（应为 `([title, id]) =>`），定位到第 18 行。**这类有固定补丁形态 ⇒ P2 的第一批自动补丁候选。**

## 下一步（P2 第二刀）

对 `JS_SYNTAX` 的 28 个做**模板化补丁**（不加 LLM 也能修一批）：
`map([a,b]=>` → `map(([a,b])=>`、缺逗号、未闭合括号等；每个补丁跑「编译通过 + 原源 search/toc 冒烟」
再进人审。LLM 只处理模板覆盖不到的。
