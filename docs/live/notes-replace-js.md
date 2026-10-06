# 净化（替换）规则（三）：`@js:` 替换 与 `\b`/`\B` 的 JS 语义

> 主题分册之三（`#263` 2026-10-06）：承接 [`notes-replace.md`](notes-replace.md)（生效模型）。
> 两块的**唯一权威版都在代码文件头**（逐条带上游行号），本文只留「做别的替换相关改动时最容易踩」的骨架。
> 全文快照 → `../archive/notes-replace-full-20261006.md`。

## 9. `@js:` 替换（`#257` 已实现）—— 八个语义要点

权威版：[`../../apps/web/src/utils/js-replace.ts`](../../apps/web/src/utils/js-replace.ts)。

| # | 语义 | 上游出处 | 不照抄会怎样 |
|---|---|---|---|
| ① | **只在 `isRegex=true` 时求值** | `ContentProcessor.kt:190` | `isRegex=false` 走 `String.replace` 字面替换 ⇒ `@js:...` 会**原样插进正文**（上游就是这样，本仓照抄 + 留痕） |
| ② | **逐匹配求值**（不是整段求值一次） | `RegexExtensions.kt:32-60` 的 `while (matcher.find())` | 整段求值 ⇒ `result` 只等于第一处匹配 |
| ③ | 绑定四个名字：`result`（**整个匹配**）/ `chapter` / `book` / `java` | `RegexExtensions.kt:43-49` | 少了 `result` ⇒ 用户脚本第一行就报错 |
| ④ | ★★ **`ScriptBindings()` 建在循环体内** ⇒ **每个匹配一份全新作用域** | `RegexExtensions.kt:45` | 规则里满是 `zk = {...}` / `R = result` 这种**不声明就赋值**的写法；共用一份 ⇒ 跨匹配串味 |
| ⑤ | ★★ **`java` 实例是「每条规则一次」**（`by lazy` 在 `replace()` 内、`while` 之外） | `RegexExtensions.kt:43` | 以为「每个匹配一次」⇒ `java.get` 读不到上一个匹配 `put` 的值 |
| ⑥ | ★★ **返回值要再走一次 Java 的组引用展开** | `RegexExtensions.kt:57-60` + `StringExtensions.kt:177-190` | 用户库规则 `'一个目录'` 的结尾是 `"第".concat("$1","章 ")` —— 那个 `$1` 是**给 Java 展开的**。只当普通字符串塞回去 ⇒ 正文里出现字面量 `第$1章 `（**「看起来差不多对」的静默错误**） |
| ⑦ | 返回 `undefined`/`null` ⇒ 插入字面量 **`"null"`** | `RhinoScriptEngine.unwrapReturnValue():237-244` | 写 `"undefined"` 或空串都不对 |
| ⑧ | 出错 ⇒ **该条规则本次不生效**（正文保持替换前） | `ContentProcessor.kt:196-203` 的 `catch` | 静默改成原文 = 铁律 3 禁止的静默兜底 |

### 9.1 顺手统一的一台机器：非 `@js:` 的字面替换也要展开组引用

`#257` 之前本仓把字面替换串直接交给 JS 的 `String.replace` ⇒ **`$0` 会被当字面量留在正文里**（JS 不认 `$0`，
只认 `$1`…）。库内**启用中**的 `'#26 拆分🔻段落'` 正是 `replacement = '$0\n'` ⇒ 一个**正在发生、只影响
观感**的真 bug。⇒ 现在两条路径**共用** `expandJavaReplacement()`：`$0` = 整个匹配、`$N` 贪心但**只吃到
仍是合法组号为止**（2 个分组时 `$10` = 第 1 组 + 字面量 `0`）。

### 9.2 ★ 两处平台差异（**已量过影响面再定**）

- **分组「存在但未参与匹配」**：JDK 的 `appendReplacement` 有 `start/end != -1` 保护 ⇒ 加**空串**；
  **Android/GNU Classpath 直接 `append(group(n))`** ⇒ `group()` 返回 `null` ⇒ 拼出字面量 **`null`**。
  Legado 是 Android ⇒ 本仓对齐 `null`。影响面实测：27 条启用非 `@js:` 规则 × 真实章节语料 = 274 次匹配
  ⇒ **出现 0 次**（脚本 `tmp/257/diff.mts`）。
- **数字**：Rhino 的数字是 `Double` ⇒ `1+2` 走到 `Any.toString()` 是 `"3.0"`，本仓 `String(3)` 是 `"3"`。
  本机**没有 JVM** ⇒ 无法核实，**如实登记为未对齐**（不猜）。实测库内 21 条 `@js:` 规则**没有一条**返回数字。

### 9.3 沙箱：`with(Proxy)` **必须再套一层 IIFE**（`#257` 实测踩到）

| 写法 | 脚本自己声明的 `function M(){}` | 「不声明就赋值」漏到 `globalThis`？ |
|---|---|---|
| `with (s) { return eval(src) }` | ❌ 被 shadow 成 `undefined` | ✅ 不漏 |
| `with (s) { return (function(){ return eval(src) })() }` | ✅ 可见可调用 | ✅ 不漏 |

**真因**：`with` 的对象环境插在**最内层**，而脚本的 `var`/`function` 声明进的是**变量环境**（= 外层
`new Function` 的函数环境，比 `with` **更靠外**）⇒ `has` 恒真的 Proxy 把**脚本自己声明的每一个名字**都解析走。
**症状**：库内**启用中**的 `'#04 星号修复#JS'` 自带 `function M(x)` ⇒ 求值报 `M is not a function` ⇒ 整条规则
被跳过（**单测与语料校验都没抓到，是最后一步真数据校验暴露的**）。
**修法**：在 `with` 内再套一层 IIFE，让脚本的变量环境变成 IIFE 的函数环境（**比 `with` 更内层**）⇒ 解析顺序
变成「IIFE 的声明 → Proxy → 全局」，声明可见、隐式赋值仍落 Proxy、且**天然不跨匹配残留**。
⚠️ 别用「把 `has` 改成只认自有属性」来修 —— 那样「不声明就赋值」会**漏到 `globalThis`**（上游 ④ 的 per-match
隔离就没了）。取证 / 回归：`scripts/probe-257-shadow-scope.mts`（**已成脚本，14 条断言**）。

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
| 不折算的部分 | **类内 `\b`**（是退格字符 U+0008，不是边界）；**`\b{...}`**（Java 9+ 字素簇边界，JS 无等价物）⇒ 原样保留 + 留痕 |
| 代价 | 折算把 `\b` 展开成零宽断言 ⇒ 规则耗时约 **2~5 倍**（每 3000 字一章约 +120ms） |
