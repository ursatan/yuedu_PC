# Agent Changelog — 2026-13+（轮换后的新文件）

> ⚠️ **为什么文件名是 2027-01，但内容里还是 2026-10 的条目**
> `docs/README.md` 的规则是「**logs 单文件到 8000 字即新建下一个月度文件**，旧文件**保留不动**」。
> `agent-changelog-202612.md` 于 2026-10-04 达 **54504** 非空白（阈值 8000）⇒ 按规则开本文件。
> logs 的另一条铁律是「**只追加，绝不修改删除已有内容**」⇒ **不能把旧条目搬过来**，
> 所以本文件里**继续按实际发生日期记 2026-10 的事**，只是物理上换了一个文件。
>
> ★ **文件名是「序号」不是「真实月份」**：本目录已有 `202609` → `202610` → `202611` → `202612`，
> 四天里递增四次 ⇒ 它**不是**按月切。本文件取 `202701`（沿用「月序递增」的既有做法）。
> ⚠️ 这是**推断**（没有找到明文规定下一个文件名该怎么取）⇒ 已登记进
> [`../live/backlog.md`](../live/backlog.md) 的 `#263`（docs 阈值维护二轮），届时如与实际约定不符请订正。
>
> ⇒ **查历史先翻 `202612.md`（及更早）**，别以为「文件名叫 2027-01 ⇒ 内容都是 2027 年」。

---

## 指针

| 时段 | 去哪看 |
|---|---|
| 2026-10-04 起（`#257` 之后） | 本文件 |
| 2026-10-02 ~ 2026-10-04（`#203`~`#256`、`#260`） | [`agent-changelog-202612.md`](agent-changelog-202612.md)（54KB） |
| 2026-10-01 ~ 10-02（`#201`~`#203`、`#213`~`#215`） | [`agent-changelog-202611.md`](agent-changelog-202611.md)（26KB） |
| 2026-10-01 及以前（`#178`~`#200`） | [`agent-changelog-202610.md`](agent-changelog-202610.md)（19KB） |
| 2026-09 及以前 | [`agent-changelog-202609.md`](agent-changelog-202609.md)（64KB，含第 1~27 批明细） |

---

## 2026-10-04 · `#257` `@js:` 替换实现（提交 `50b1f9a`）

### 先纠正登记里的数字（**别拿旧数开工**）

backlog 原写「用户库 **17 条**规则依赖」。拿库的**副本**（`tmp/257/yuedu-copy.db`）实测：
`replacement` 含 `@js:` 的共 **21 条**（**19 条启用**；作用**正文** 17 / **标题** 6）。
★ 还有一条决定能力面优先级的事实：**21 条里一条都没用 `java.`，也没有一条引用 `chapter`/`book`**
⇒「`java` 加解密族」与「`chapter`/`book` 绑定」都不该挡交付（前者登记为已知差异，后者给最小对象即可）。

### 上游语义：逐条读 6 个文件，不凭印象

`RegexExtensions.kt:32-96` · `RegexJsExtensions.kt` · `StringExtensions.kt:177-190` ·
`ContentProcessor.kt:150-240` · `ReplacePreview.kt:85-96` · `RhinoScriptEngine.kt:237-244`。
完整版在代码文件头 [`apps/web/src/utils/js-replace.ts`](../../apps/web/src/utils/js-replace.ts)，
可复用的表格版在 [`../live/notes-replace.md`](../live/notes-replace.md) §9。**最反直觉的四条**：

1. ★★ **返回 `undefined` ⇒ 插入字面量 `"null"`**：`unwrapReturnValue():237-244` 把 Rhino 的 `Undefined`
   归一成 Kotlin `null`，紧接着 `RegexExtensions.kt:59` 调的是 **Kotlin 的** `Any?.toString()`
   ⇒ `"null"`（**不是** `"undefined"`、**不是**空串）。照抄 + 留痕。
2. ★★ **返回值要「再走一次」组引用展开**：`jsResult.quoteReplacementJs()` 再交给 `appendReplacement`；
   而 `quoteReplacementJs` **只把 `\` 双写、故意不动 `$`** ⇒ 净效果「JS 结果里 `\` 是字面量、
   `$N` 是**当前匹配的分组**」。用户库 `'一个目录'` 结尾是 `"第".concat("$1","章 ")` ——
   那个 `$1` 是**给 Java 展开的**。只当普通字符串塞回去 ⇒ 正文出现字面量 `第$1章 `
   （**「看起来差不多对」的静默错误**）。
3. ★★ **`ScriptBindings()` 建在 `while` **循环体内** ⇒ per-match 全新作用域**：
   规则里「不声明就直接赋值」的写法（`zk = {...}` / `R = result`）是 per-match 的，不跨匹配、不污染全局。
4. ★ **`java` 实例是「每条规则一次」**：`val reJsExtensions by lazy { … }` 在 `replace()` 函数体内、
   `while` **之外** ⇒ 同一规则所有匹配**共享** ⇒ `java.put` 下一个匹配能用 `java.get` 读到。
   （「`by lazy`」容易被读成「每个匹配一次」，已实测区分。）

### ★ 顺手统一一台机器，修掉一个**正在发生**的真 bug

`isRegex=true` 且 `replacement` 不以 `@js:` 开头时，替换串本仓原先直接交给 **JS 的** `String.replace`
—— 而 **JS 不认 `$0`**（只认 `$1`…）⇒ 库里**启用中**的 `'#26 拆分🔻段落'`（`replacement = "$0\n"`）
此前把**字面量 `$0`** 写进了正文。⇒ 两条路径**共用** `expandJavaReplacement()`：
`$0` = 整个匹配、`$N` **贪心但只吃到仍是合法组号为止**（2 个分组时 `$10` = 第 1 组 + 字面量 `0`）、
`$` 后既非数字也非 `{` ⇒ 抛错（Java 抛 `Illegal group reference`）。

### ★★ 最值钱的教训：「真数据 × 真语料」抓到单测抓不到的真缺陷

**单测 24/24、web 全量 281/281、typecheck 全绿**之后，把库里**真实的 21 条 `@js:` 规则**
拉到 13418 字真实章节语料上跑，库里**启用中**的 `'#04 星号修复#JS'` 报 **`M is not a function`**。

那条脚本**自己声明了** `function M(x){…}` / `function N(x,y){…}` —— 报错说它「不是函数」。
最小复现（已固化为回归脚本 `scripts/probe-257-shadow-scope.mts` 的 A 组）的决定性对照：

| 写法 | 脚本自己声明的 `function M(){}` | 「不声明就赋值」漏到 `globalThis`？ |
|---|---|---|
| `with (s) { return eval(src) }` | ❌ shadow 成 `undefined` | ✅ 不漏 |
| `with (s) { return (function(){ return eval(src) })() }` | ✅ 可见可调用 | ✅ 不漏 |
| 不用 `with`（绑定走函数参数） | ✅ 可见可调用 | ❌ **漏到 `globalThis`** |

**真因**：`with` 的对象环境被插在**最内层**，而脚本的 `var`/`function` 声明进的是**变量环境**
（= 外层 `new Function` 的函数环境，**比 `with` 更靠外**）⇒ `has` 恒真的 Proxy 把
**脚本自己声明的每一个名字**都解析走了。
**修法**：在 `with` 内**再套一层 IIFE** ⇒ 脚本的变量环境变成 IIFE 的函数环境（**比 `with` 更内层**）
⇒ 解析顺序变成「IIFE 的声明 → Proxy → 全局」：声明可见 · 隐式赋值仍落 Proxy · `result`/`java` 拿绑定 ·
`Math`/`JSON` 回落全局；**附带好处**：IIFE 的函数环境每次调用都是新的 ⇒ `var`/`function` 不跨匹配残留。
⚠️ **不能**改成「把 `has` 改成只认自有属性」—— 那会让「不声明就赋值」**漏到 `globalThis`**。
取证：`scripts/probe-257-shadow-scope.mts`（A/B/C/D 四组，**14 条断言**；`npx tsx` 直跑，不需起服务端）。

★ 为什么单测没抓到：用例覆盖了「**不声明就赋值**」那一半，**没覆盖「自己声明」那一半**。
⇒ 已登记为 [`../live/notes-probe.md`](../live/notes-probe.md) 第 20 条：
**功能面交付必须有一步「真数据 × 真语料」**，且脚本要**逐条打印**命中/未命中/报错。

### 平台差异：**先量影响面再改行为**

- **分组「存在但未参与匹配」**：JDK 有 `start/end != -1` 保护 ⇒ 加**空串**；
  **GNU Classpath / Android 直接 `buffer.append(group(c - '0'))`** ⇒ 拼出字面量 **`null`**
  （两个独立来源：JDK 源码 + *"In JDK … it is replaced with `""`; In android … the string 'null'"*）。
  Legado 是 Android 应用 ⇒ 本仓对齐 `null`。
  ★ **影响面已实测**：27 条启用非 `@js:` 规则 × 真实章节语料 = **274 次匹配 ⇒ 出现 0 次**（`tmp/257/diff.mts`）。
- **数字**：Rhino 数字是 `Double` ⇒ `1+2` 走到 `Any.toString()` 会是 `"3.0"`；本仓 `String(3)` = `"3"`。
  本机**没有 JVM** ⇒ 无法核实 ⇒ **如实登记「未对齐」**，不猜（实测 21 条规则没有一条返回数字）。

### 顺带订正三处冲突文案 + 修好一条坏掉的旧探针

| 位置 | 原文（错） | 改成 |
|---|---|---|
| `ReplaceRuleDialog.vue:94` | 替换为（留空 = 删除；**不支持 `@js:`**） | 替换为（留空 = 删除；`@js:` 开头 = JS 表达式，`result` 是命中文本） |
| `ReplaceRulesPanel.vue:19` | `@js:` 替换**本仓暂不支持** | `#257` 起实现，并写清四个绑定与组引用语义 |
| `regex-android.ts:24` | 「已知未覆盖 ……、**`@js:` 替换**」 | 移出该清单（不属于「正则折算」，由 `js-replace.ts` 单独实现） |

★ `#260` 把净化规则编辑换成**共用对话框**（`ReplaceRuleDialog.vue`），
而 **`probe-144-replace-rules.mjs` 没跟着改**（仍在用已不存在的 `[data-rr-e-*]` / `[data-rr-save]`）
⇒ 本轮按对话框结构修好（**17/17 绿**）。`probe-ui-fixes4-20261001.mjs` 早在 `#260` 就废了，
本轮把它「C 段还用 `[data-rr-e-*]` + 断言 `.rr-sw-track`（已改成复选框 `[data-rr-toggle]`）」
补进失效清单，并把现役替代指向 `probe-253-254` / `probe-144` / `probe-257`。

### 验收

- 单测 `apps/web/tests/js-replace.test.ts`（新）**24/24** —— ③完成值 / ④宽松模式 / **④-b 声明可见** /
  ⑤per-match + 不污染 `globalThis` / ⑥`java` 每条规则一次 / ⑥-b 未实现加解密族抛带说明错误 /
  ⑦`undefined` ⇒ `"null"` / ⑧脚本抛错 / ②-b `$$`·`$&`·串尾 `$`·越界组号抛错 / ⑨未参与分组 ⇒ `null`
  / ⑩`isRegex=false` 不求值 JS / ⑪⑫工具函数 + **4 条真实用户规则原文**（含 `'#04 星号修复#JS'` 骨架）。
  ★ 防空转：先证明 `'abc'.replace(/(a)(b)/, '$0')` **确实是** `'$0c'`（JS 原生把 `$0` 当字面量）。
- web 全量 **281/281** · `vue-tsc` **0 错**。
- `scripts/probe-257-js-replace.mjs`（新）**32/32**，`:3458` **两次跑都绿**。判据 = **同一次页面加载内
  三条规则并存**：A `@js:` 会成功 / B `@js:` **必报错** / C **纯文本对照**：
  A ⇒ 正文出现 **`[JS6]`**（脚本 `'[JS' + result.length + ']'`，`演示正文段落` 恰好 6 字；
  ★ **`[JS6]` 只可能由 JS 算出来** ⇒ 一条断言同时证明「JS 真跑了」+「`result` 绑定对」+「回填正文」，
  且原标记 **12 处全被替换** ⇒ 逐匹配而非只换第一处）；
  C ⇒ `PLAIN_OK`（**管线此刻是活的**，否则 B 的「没变」也可能是「压根没跑」）；
  B ⇒ 正文**仍含**原标记 + console 里留下**点名该规则**的 `@js: 脚本求值失败`（⇒「试过并失败」）；
  C5 成对收尾：停用 A ⇒ `[JS6]` 消失回到原文，**而 C 仍生效**。
  ★ 探针踩到并修掉一处**自身时序缺陷**：`save()` 是 fire-and-forget 的 `reconcileEntity`，
  睡 700ms 就读服务端 ⇒ 两条断言假红 ⇒ 改为**轮询等落盘**并附「切一条后仍是 3 条」的不变量断言
  （已登记 `notes-probe.md` 第 18/19 条）。
- `scripts/probe-257-js-replace-corpus.mts`（新）**3 通过 / 0 失败**：21 条真实 `@js:` 规则 ×
  5 个已抓页面可见文本（46600 字，汉字 13418）⇒ **0 条报错、10 条真命中**，
  `'#04 星号修复#JS'` 从「报错」变成 ✅命中。
- `scripts/probe-144-replace-rules.mjs`（顺手修好）**17/17**。
- `scripts/probe-257-shadow-scope.mts`（新，**回归脚本**）**14/14** —— `npx tsx` 直跑，**不起服务端、
  不碰网络、不碰用户库**。A 组把「旧写法 / 当前写法 / 『`has` 只认自有属性』」三写法摆在一起对照
  （★ 防空转：证明这层 IIFE **不是多余的包装** —— 旧写法对同一条脚本确实报 `M is not a function`）；
  B/C/D 组**钉死真实现** `createJsEvaluator`（声明可见 · 绑定可读 · 全局可读 · per-match · 不跨匹配 ·
  不污染 `globalThis` · 真实规则骨架）。⇒ 下次有人想「简化掉那层 IIFE」，这个脚本会直接红。

### ★ 订正「改了前端必须重打 server bundle」这条错结论（同源错结论第 **3** 处）

`#257` 收尾时全仓 grep 了一遍这个说法，发现它散在三处，**两处已在 `dc5e03b` 订正**，剩下的：
- `.workbuddy/memory/MEMORY.md` 的 ★★★ 条「`build-server.sh` 把 web dist **内联**进 `server-bundle.mjs`
  ⇒ 只 build dist 页面跑的还是旧代码；判据看 `server-bundle.mjs` 时间戳」⇒ **本轮订正**。
- `docs/logs/agent-changelog-202612.md:751` 同一条 ⇒ ⚠️ **logs 是「只追加、绝不修改删除已有内容」**
  ⇒ **不在原地改**，只在此声明：**那条是错的**。

**事实**（本轮读码 + 实测）：`apps/desktop/build-server.sh` 只把 **`apps/server/src/index.ts`** 打成
单文件（第 3 行注释里的「内联」指的是 **jsdom**）；`apps/web/dist` **一行都没被它碰过**。
运行期 `app.get('/*')`（`apps/server/src/index.ts:2572`）**每请求**调 `resolveWebDist()` +
`readFileSync`；而 `resolveWebDist()`（`apps/server/src/web-dist.ts:39-56`）**只返回目录路径、
不内联内容** —— 文件注释本身就写着「回退页的文案承诺『apps/web 构建后自动替换』——只有重新探测才
兑现这句话（**不必重启服务**）」。
★ **实证**：本轮的端到端探针用的 `apps/desktop/server-bundle.mjs` **早于**本次 `pnpm --filter web build`，
而页面里 `@js:` 求值**真的生效**（`[JS6]` 出现 12 次）⇒ 服务的就是新 dist。
⇒ **准确表述**：**改前端只需 `pnpm --filter web build`；`build-server.sh` 与前端无关；
`server-bundle.mjs` 的时间戳不说明任何前端的事。**
