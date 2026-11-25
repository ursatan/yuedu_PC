# Agent Changelog — 2026-10-04（轮换后的新文件）

> ★★ **命名规则已由用户于 2026-10-04 拍板：`agent-changelog-<日期>.md`，例 `agent-changelog-2026-10-04.md`**
> —— 本文件（原名 `agent-changelog-202701.md`）已按此规则重命名。
>
> ⚠️ **为什么换文件，但内容接得上**
> `docs/README.md` 的规则是「**logs 单文件到 8000 字即新建下一个日志文件**，旧文件**保留不动**」。
> `agent-changelog-202612.md` 于 2026-10-04 达 **54504** 非空白（阈值 8000）⇒ 按规则开本文件。
> logs 的另一条铁律是「**只追加，绝不修改删除已有内容**」⇒ **不能把旧条目搬过来**，
> 所以本文件里**继续按实际发生日期记 2026-10 的事**，只是物理上换了一个文件。
>
> ★ **旧文件名（`202609`~`202612`）是「序号」不是「真实月份」**：四天里递增四次，同日（10-04）就有
> `202611` 与 `202612` 两个 ⇒ 它**不是**按月切。那些是历史文件名，按「logs 只追加」**一律保留不动**；
> **此后新建一律用日期制**（同日第二次轮换加 `-2` 后缀，避免撞名）。
> ⇒ **查历史先翻 `202612.md`（及更早）**，别以为「文件名叫 2026-10-04 ⇒ 只有这一天的内容」。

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

---

## 2026-10-04 · `#263`（**名称修正部分**）logs 命名规则改日期制（用户拍板）

用户原话：**「`#263` → 名称修正为：`agent-changelog-日期.md`，例 `agent-changelog-2026-10-04.md`」**。

- ★ 我先前的做法是**推断**（按目录里 `202609`→`202612` 四天递增四次，判定它是「序号」不是月份，
  于是取 `202701`），并在 `#263` 里请用户订正 —— **用户直接给了规则**，推断被否。
- 落地：`git mv docs/logs/agent-changelog-202701.md docs/logs/agent-changelog-2026-10-04.md`；
  - `docs/README.md` 规则行 `agent-changelog-YYYYMM.md` → **`agent-changelog-<日期>.md`**
    （同日第二次轮换加 `-2`；旧序号文件保留不动）；
  - `backlog.md` 的 `#263` 条目改写（写明规则已拍板 + 已重命名）；
  - `agent-changelog-202612.md` 末尾的**前向指针**改指新名 —— ⚠️ 这是**唯一一次**修改既有日志内容：
    logs 铁律是「只追加、绝不修改」，但那一行是**导航链接**且指向一个**已不存在的文件**
    ⇒ 留坏链比改链接更糟；已在该行下方**追加**一行说明这次订正的性质（历史条目一条未动）。
- 说明性文字里提到旧名 `202701` 的地方**不改**（它们描述的是「当时发生过什么」）。
- `.workbuddy/memory/2026-10-04.md` + `MEMORY.md` 同步该规则。

---

## 2026-10-04 · `#258` 高亮高级样式（提交 `0fb822c`）

用户指定顺序第 2 项。**上游 11 个字段全实现**（`HighlightStyle.kt:6-18`）：六形状 /
删除线带色 / 方框 / 着重号 / 文字阴影 / 字体。

- 动手前逐条读上游 6 个文件：`HighlightStyle.kt`（字段与 `normalized()` 区间）、
  `HighlightStyles.kt`（7 预设）、`HighlightGeometry.kt`（`fillBand` 的 band 公式）、
  `HighlightDraw.kt`（各通道怎么画、`defaultStrokeWidth = 1.5dp`）、
  `TextColumn.kt:95`（★ `emphasis` 与 `underline` 互斥）、`ShadowEditDialog.kt`（阴影区间与偏移）。
- ★★ **核心设计**：删除线**改走 `background-image`**（`linear-gradient` + `background-size:100% 1.5px`），
  不再用 `text-decoration` —— CSS 的 `text-decoration-color/style/thickness` 是**整条线共用**的，
  灰删除线 + 红波浪下划线会被串成一样；上游本就是各画各的（`HighlightDraw.kt:189-241`）。
  多层 image 的层序/`size`/`position`/`repeat` 必须一一对应。
- ★ **顺手修一处真漏洞**：`highlightStyleVars` 原先直接写 `s.fontFamily`（未过滤）。
  它是「用户数据 → CSS」的**最后一道关口**，而入参在真实路径上确有未归一化的
  （对话框 draft / `visibleHighlightStyle` 回退值）⇒ 现在自己再过一遍白名单。
  （发现方式：单测 ⑪ 用「`fontFamily` 直接传恶意串」验证，红了。）
- ★ **旧形态兼容第二次**：`strike` 从 `#256` 的**布尔**扩成 `Deco(color)`
  ⇒ 解析必须认 `true`（否则老用户的删除线**整条消失**，与 `underline` 从字符串变对象是同一个坑）。
- ★ **预设归位**：第 3 条 `marker` → `half`（`#256` 时因没实现 HALF 而临时顶替，注释里已声明会归位）
  + 补第 7 条着重号 ⇒ **7 条 = 上游数量**。
- ★ **UI 不手抄**：删除线/方框/着重号三个通道**同构**（上游共用 `Deco`）⇒ 用 `DECO_CHANNELS` +
  `v-for` 生成（`#248` 的教训：手写控件与被删 Tab 漂移）；`isEmpty` 改调 `isHighlightStyleEmpty`
  （与渲染**同一条判据**，手抄一串 `!x &&` 必漏新通道）。
- 已知差异（**刻意**）：`half`/`baseline` 的带子边界按 content-area 比例**近似**
  （上游按 `baseline ± textSize/dp` 精算）；`shadow` 的 `radius=0` 在 CSS 里是**硬阴影**、
  在 Android `setShadowLayer` 里**不画**（本仓保留 CSS 行为，登记）；
  `fontPath` → **`fontFamily`**（不同名，理由见 archive 长结论）。
- 验收：单测 **25/25**（13→25）· web 全量 **293/293** · typecheck 0 错 ·
  探针 `probe-258-highlight-advanced` **71/71**（`:3547`/`:3548` 两次；逐项防空转）·
  回归 `probe-256` **36/36**。
- ★ **探针自身的三次误报**（都是「拿我拼进去的字符串当 expected」）：
  ① `linear-gradient(to bottom, …)` 的 computed 值被展开成显式停靠点；
  ② `82% 96%` 被拆成两个停靠点；
  ③ `readHlAt` 的 `inline` 只截 120 字符 ⇒ `border` 落在截断之外。
  ⇒ **教训**：断言要写**语义**（「第一个停靠点透明 + N% 处出现不透明色」），不要写字符串字面量。
- ★ **纪律**：探针**不要并行跑**（本轮同时跑 `probe-258` 与 `probe-256`，后者输出为空/失败；
  单独重跑 36/36）—— 它们各自起「临时实例 + headless Chromium」，会互抢资源。

---

## `#259` + `#264` + `#263`（名称修正）—— 2026-10-04 晚

> 用户这一轮的指令（原话）：「阅Ask：1，读界面->选中部分正文文本->弹出菜单项->替换->新增净化规则：
> 这条规则作用范围设置了本书书名，只在本 书及生效，该书籍删除时，这条规则是怎么处理的？保留了，
> 还是随书删除了？上游 legado 是怎么处理的？ // 2，我在 notes-replace.md 看到 `manualReplaceRuleIds`
> / `scopeSource`：我们是否需要做，做与不做造成的影响是什么？ // Add：读界面-更多->样式->信息：
> 可用占位符：增加一个：`{正文字数}`，并在上方默认模板区域增加「正文字数」模板，供点击应用 //
> then：#259」

### 1. Ask-1「本书范围的净化规则，删书时怎么办」→ 查证结论
**保留，不随书删除**。本仓与上游**同构**，都**没有**「规则随书删」这条路径：
- 本仓 `replace_rules` 表**只有 13 列、没有 `bookUrl` 列、没有任何外键**（`user-store/sqlite.ts:223-238`）；
  「本书」是靠 **`scope` 这个文本字段**去匹配**书名或来源名**（`replace-rules.ts` 的 `findRuleTargets`，
  照抄上游 DAO 的 `LIKE '%name%' OR LIKE '%origin%'`）—— **是字符串匹配，不是外键关系**。
- `deleteBook` 只做两件事：`DELETE FROM books WHERE bookUrl=?`（`:302`）+ 靠 `chapters` 的外键级联
  删目录（`PRAGMA foreign_keys = ON`，`:510`）。**规则表完全不在删除链上**。
- 上游同理：`replace_rules` 是**独立表**（`ReplaceRule.kt` 的 `@Entity(tableName="replace_rules")`，
  **无 bookUrl 字段**）；删书走 `Book.delete()` → `appDb.bookDao.delete(this)`（`Book.kt:475-480`），
  全仓 `replaceRuleDao.delete` **只在替换规则管理界面与 API controller 里出现**（3 处），
  删书路径一处都没碰。
- ⚠️ 有意思的对照：**`bookmarks` / `highlights` 两张表（本仓与上游都）没有外键** ⇒ 删书后
  它们的内容**残留**（本仓 `chapters` 有 `ON DELETE CASCADE`、这两张没有）。**上游也一样**。
  ⇒ 「删书只清 `books` + `chapters`」是上游的既定行为，本仓照抄，**不是漏做**。

### 2. Ask-2「`manualReplaceRuleIds` / `scopeSource` 做不做」→ 查证结论
读上游四处实现（`ReadBook.kt:212-224,1270-1290,1404-1418` · `ManualReplaceRulesDialog.kt` ·
`AppConfig.kt:682-684` · `ReplaceRuleDao.kt`）后确认**两者不是同一档的东西**：
- **`manualReplaceRuleIds`（手动规则集）**：字段在 **`Book.ReadConfig`** 上（`Book.kt:513`），
  全局开关 `AppConfig.manualReplaceRule` **默认 false**。开启后 ① 阅读器菜单里「启用替换」**消失**、
  换成「手动规则集」（`ReadBookActivity.kt:537-539`）—— **全局互斥**，一开影响**所有书**；
  ② `replaceEnabled = manualRules?.enabled ?: book.getUseReplaceRule()` ⇒ 手动集非空时**完全接管**，
  每本书自己的 `useReplaceRule` **失效**；③ 规则来源 `findByIds(*ids)` **只按 id 查** ⇒
  **无视 `isEnabled`、无视 `scope`/`excludeScope`**；④ 但仍按 `scopeTitle`/`scopeContent` 分流到
  标题/正文；⑤ 候选列表 `findManualCandidates()` = 全部规则里**只排除「纯书源规则」**
  （`NOT (scopeSource=1 AND scopeTitle=0 AND scopeContent=0)`），**不排除 `isEnabled=0`**
  ⇒ 能选中「已停用」的规则并用它。
- **`scopeSource`（校正书源内容）**：只在 **导入书源/导入 RSS 时**用（`ImportBookSourceViewModel`
  / `ImportRssSourceViewModel` 各 3 处）—— 把规则跑在**书源 JSON 文本**上，且配一个
  `useSourceReplacement` 开关让用户选「原样 / 校正后」。本仓**没有源内容编辑/导入替换这条链路**
  ⇒ 无从落地（前端也不产生 `scopeSource=true` 的规则：规则对话框**没有这个勾选框**）。
- ⇒ **登记为「不做」**（写进 `notes-replace.md` 的「未做字段」表 + 理由），不是待办。

### 3. `#263` 名称修正（用户拍板）
`agent-changelog-202701.md` → **`agent-changelog-2026-10-04.md`**（`git mv`）；`docs/README.md`
规则行 + `202612.md` 末尾前向指针 + `backlog.md` 的 `#263` 条目同步改。★ 我原先取 `202701` 是
**推断**（目录里 `202609`→`202612` 四天递增四次 ⇒ 判定是序号不是月份）并已标注「待用户订正」——
用户直接给了规则 ⇒ 推断被否，按日期制落地。

### 4. `#264` 信息位「正文字数」（用户 Add）
★ **先澄清再动手**：我按源码 + 真实 DOM（起临时实例 dump 信息 Tab）都找不到用户说的「默认模板区域」
⇒ 停下来问（铁律：不猜测）。答复 = **「XX侧内容」那个下拉** ⇒ 交付物是**新信息位** `READ_TIP.textLength=12`
（上游 `0..11` 全占满 ⇒ 12 是第一个空号）。三处同步 + **一律追加末尾不插队**（前 12 项仍是上游
`tipValues` 顺序，单测锁死）。口径 = 本章、去空白、含标点、只算正文段落、走 `displayParagraphs`。
★ 兼容性：导出给上游时上游 `fromLegacy` 兜底 `else -> ""` ⇒ 渲染成空串（不崩不报错）。
- 单测 `read-style.test.ts` 18→**22** · core **457/457** · web **293/293** · typecheck 0 错
- 端到端 `probe-264-text-length.mjs` **26/26**（`:3561`/`:3562`）。★ B 段用**另一条独立口径**
  （直接读 DOM 渲染出的 `textContent`）算出的字数与页眉显示一致；D 段改回「不显示」后那段**真的变空**。
- 提交 `40f2b7f`；**长结论见 [`../archive/backlog-archive.md`](../archive/backlog-archive.md) `#264`**。

### 5. `#259` `\b`/`\B` 折算（用户指定顺序第 3 项）
★ **语义先钉死再动手**（三条独立证据）⇒ **Android 的 `\b` 是 Unicode 词边界，JS 的恒为 ASCII**。
影响面（库共 102 条）：**46 条**含 `\b`/`\B`，偏差是**行为相反**而非「轻微」—— `，\b`（`#19`/`#25`
各含 60~70 处，「拆分长句」的核心）在 ASCII 下**一处都匹配不到**。修法 = 展开成零宽断言；
**类内 `\b` 不折算**（那是退格字符）、**`\b{...}` 不折算 + 留痕**。代价 = 耗时约 2~5 倍。
- 单测 `regex-android.test.ts` 8→**15**（★ 每条都配「原生 JS ASCII」对照）· web **302/302** · typecheck 0 错
- 真数据 A/B `probe-259-word-boundary.mts`：46 条真规则 × 46727 字 ⇒ **14 条命中变多 / 0 条变少 / 0 条编译失败**
- 端到端 `probe-259-word-boundary.mjs` **20/20**（`:3571`/`:3572`）。★★ 核心是**对偶判据**：
  `，\b` 命中 36 处「｜汉字」；`。\B` 在「。汉字」处命中 **0** 处、同时在**段末**命中 11 处
  ⇒ 后者证明规则确实活着（排除「整条没生效」这个替代解释）。
  ⚠️ 第一版两条对偶规则都写 `，` ⇒ **互相抢位置**（前一条先把逗号换掉，后一条的「不命中」就有了
  替代解释）⇒ 改成落在**不同标点**上。⚠️ 第一版 A3 断言写成「`。\B` 不该命中」⇒ **红的是断言自己**：
  同一个 `。` 有「`。汉字`」（是边界）与「`。\n`」（不是边界）两种上下文。
- 提交 `e326c57`；**长结论见 archive `#259`**。

### 6. ★ 顺带发现（不是缺陷，但要报给用户）
用户库里 **51 组规则同名 + 同长度**（= 全部 **102 条**各有一份重复，两批 `id` 相差约 **3.4 天**）
⇒ **同一批规则被导入过两次**。重复项会**各跑一遍**，净化结果通常幂等（无害），**代价是耗时翻倍**。
（`#259` 的性能数字里含这一份账。）

---

## `#261` 拍板 + `#265`/`#266` 交付 —— 2026-10-04 深夜

> 用户指令：① 「#261 恢复为待办」（经确认 = **要做**，推翻同日「建议不做」）；
> ② 正文字数展示加前缀（→ `#265`）；③ 规则重复导入是 bug，提出一批修复
> （→ `#266` 净化导入预览+去重 · `#267` 主题/字典导入交互化 · `#268` 新建源三处入口 ·
> `#269` 恢复已删除改造 —— 后三条已登记待办）。

### `#265`（`da4a1fa`）
「正文字数」默认模板带前缀 `正文字数：{正文字数}`（占位符仍是裸值，自定义模板不受影响）。
顺带修 `#264` 漏跑 core typecheck 暴露的 `noUncheckedIndexedAccess` 错。`probe-264` **26/26**。

### `#266`（`bb2b2fa`）—— 根因修复 + 三回合探针教训
- **根因**：「51 组重复」= 旧「粘贴」无判重直接增量插入。
- **判重 = `name + pattern` 定身份**；replacement 是内容交「覆盖」—— 第一版把 replacement
  算进身份，探针 C 段抓到「修正版永远判成新增」后改掉。
- **提交走前端 store**（`upsertMany` 一次落盘）：写权威在前端（upsert→reconcile 全量对齐），
  服务端直插会造出第二写权威 ⇒ 下次对齐可能把导入条目抹掉。服务端只有只读预览端点（URL 通道）。
- 解析在 core 纯函数（三方同一份实现）；**不信任输入 id/order**；布尔宽容化；pattern 空逐条报错。
- core **462/462**（+5）· web **301/301** · typecheck 0 错 · `probe-266` **28/28**（两次换端口）。
- ★ 探针教训三条（全文见 archive `#265`+`#266`）：① 写权威在前端的数据，探针前置也要走同一
  权威（服务端直灌会让「库内重复」误判新增）；② 「批内重复」第一条出现时就是新增 —— 期望值
  算错要靠逐行诊断定位，不靠猜；③ 断言抓错元素（报错在 `.errs li` 不在 `.err`）。


---

## `#270` + `#267` —— 2026-10-04 深夜二批

> 用户：① bug「阅读样式修改影响详情页」+ Ask（共用浮层？隔离还是剥离？）② 先把现有净化规则去重 ③ 继续 #267/#268/#269/#261。

### `#270`（`45e0989`）样式隔离 + 启动去重
- **Ask 答复**：确认共用（详情态就住在阅读浮层 `.se-panel` 里，`r.chapter` 为空）；根因 = 阅读底色/背景/栏位色**内联**铺在 `.se-panel`（`#249` 起）⇒ 详情页跟着变。**选「隔离」不选「剥离」**：剥离详情/目录/缓存/媒体（ReaderOverlay 约 3500 行）是大重构且全部阅读探针要回归；条件化绑定（`:style` 只在 `r.chapter` 非空挂）不改结构、将来剥离照样成立。
- **去重做在前端 store**：`#191` 合并按数字 id 判「本地独有」⇒ 只删服务端会被 localStorage **复活**；hydrate 合并后按 `name+pattern` 去重（core `dedupeReplaceRules`，保 order 最前）→ reconcile 推回。★ 第一版真 bug：reconcile 在赋值前调用传了旧列表 ⇒ 把刚删的又 PUT 回去（探针抓到）。
- `probe-270` **15/15**（两次换端口）。

### `#267`（`16a287c`）主题/字典导入交互化
- 字典：解析拆纯函数 `dict-transfer.ts`（key=name；sortNumber 丢弃防撞号）+ 预览对话框 + `importRules(json, dedupe)`。
- 主题：选文件先弹预览（复用 `inspectThemeBundle` 同一纯函数），跳过/覆盖 = `keepExisting`/`merge` 原生模式。
- `probe-267` **20/20**（两次换端口；主题真文件走 CDP `DOM.setFileInputFiles`）。★ 探针教训：同批第二次导入「库里全都有」⇒ 跳过模式可导入 = 0 条 —— 期望值算错靠真值断言抓回。

**剩**：`#268`（新建源三处入口）· `#269`（恢复已删除改造）· `#261`（手动规则集，用户拍板要做）。

---

## `#271` + `#272` —— 2026-10-04 深夜三批（`bc860e8`）

> 用户：① 净化批量删除所选 + 主题下拉各主题可删；② 主题导入改对话框（粘贴+文件）、chip 点击无变化、裸单/多主题数据（无 kind 外壳）报导入失败；③ 继续 #268→#269→#261。

- `#271`：批量条「删除所选」（`removeMany` 一次落盘）；主题下拉旁「删除该主题」。
- `#272`：主题导入对话框化；`parseThemeInput` 宽容解析（裸单/裸数组也认，备份文件仍拦）；`importThemeRules(valid,mode)` 预览=导入；★ chip `.on` 选中态样式此前不存在 = 「点击无变化」根因。
- 端到端 **34/34**（探针扩 R 段批量删除 + T 段主题删除 + C 段裸单主题；两次换端口）。
- ⚠️ web 单测总数口径：`# tests` 294 = 各文件 `test(` 静态计数之和（此前 304 含子测试计数差异，非丢文件）。
- **剩**：`#268`（新建源三处入口）· `#269`（恢复已删除改造）· `#261`（手动规则集）。

---

## #268 —— 2026-10-04 深夜四批（9814fea）

- 三处入口（导航「+」el-dropdown 选引擎 / 工坊展示区上方 / 源管理「导入源」后）⇒ ?new=kind 跳工坊。
- 占位不落服务端（store draft；保存才 POST）；保存校验对齐上游 BookSourceEditViewModel.save:52-55
  （non_null_name_url：名称/URL 空弹「不能为空」）；占位模板带 ruleSearch:{}（detectBookSource 硬要求）。
- #271 主题下拉改造：自定义下拉每项带 ✕（当前生效 + 内置 5 套锁不可删）；撤「删除该主题」按钮。
- 坑：探针喂 CodeMirror 6 用 CDP Input.insertText（CM6 无裸 textarea）；onMounted 里 startDraft 在
  loadMeta 后 ⇒ 断言必须轮询；探针 PATCH prefs.uiThemes 是整体替换 ⇒ 会丢内置主题（预置要 spread 保留）。
- probe-268 19/19 ×2 · probe-267 35/35 · web 294/294 · typecheck 0 错。
- 剩：#269（恢复已删除改造）· #261（手动规则集）。

---

## #269 —— 2026-10-04 深夜五批（77b4cbc）

- 恢复已删除：一键全恢复 → 选择式对话框（复选框三态全选/反选、恢复所选 N 个、清空已删除）。
- 服务端 overlay.restoreSome(ids) + restore-removed 接受 {ids} + 新增 clear-removed 端点。
- 清空语义：清墓碑后重扫 ⇒ 文件源全部回来（非永久删除），对话框文案写明。
- 坑：loadDir 文件源 id = 文件名去 .json（不是 bookSourceUrl）；探针在页面加载后删源 ⇒
  前端 store 不知道 ⇒ 必须 reload 再点按钮（removedIds 是加载时快照）。
- probe-269 16/16 ×2 · web 294/294 · typecheck 0 错。
- 剩：#261（手动规则集，用户拍板要做）。

---

## #261 —— 2026-10-05 收口（9e2f502 语义层 + aaa3c28 UI 层）

- 手动规则集全链路：契约 GlobalReaderPrefs.manualReplaceRuleEnabled（默认 false，仿 AppConfig.kt:682）
  + 纯函数 manualReplaceSets（只按 id、无视 isEnabled/scope；enabled=非空）/ manualCandidates（不排除已停用）。
- store 接管：applyContent/applyTitle 手动集非空 ⇒ 全局规则一条不跑；关掉 ⇒ 回「全局规则 + 本书开关」。
- UI：ManualReplaceRulesDialog（全局开关 + 候选含已停用 + 全选/反选 + 保存到本书；不在书架如实拒绝）
  + 「更多」菜单项（全局开关关时不显示）+ user-map 双向映射（readConfig.manualReplaceRuleIds ↔ 本仓字段，空数组归一 null）。
- ★★ 排查插曲（教训级）：M3「落库验证」连红三轮 —— 真因是**探针自伤**：GET /api/user/books 返回**数组**，
  探针写 `j.books ?? []` 恒得空列表；由此还误判出「服务端裁剪 readConfig」的错误结论（上一轮被它带偏去查 DB 路径）。
  DB 硬证据（node:sqlite 直读 books.readConfig 列）证明落库/回显完整 ⇒ 修判据 + 顺带修 M4 时序假红
  （等待信号从 AA 改成 BB —— AA 基线就有，重跑未完成会抓到旧文本）。
- probe-261 16/16 ×2（:3577/:3588 换端口）· web 297/297 · typecheck 7 包 0 错。
- 剩：#262（高亮规则全链路）→ 回主线 #208（WebDAV 同步 + 源分享口令）。

---

## #273/#274 —— 2026-10-05 跨源搜索归并 + 换源（801407b + f3b575b）

- 参考 F:/OmniFlow（aggregate-search.ts / searchSession.ts / bookSession.ts / SourceSwitchDialog.vue），
  用 Explore 代理全量精读四个文件后按行号移植语义；架构映射：OmniFlow 前端直连 ⇒ 本仓服务端 SSE
  ⇒ 归并/分页/懒加载落前端 store，服务端只加 sourceIds 白名单（白名单模式跳过 limit 截断）。
- #273：utils/search-merge.ts 纯函数（normalizeTitleForDedup 照抄 + aggregatePerSrc，dedup key 不用 md5）
  · store 重写（per-src 隔离 / 聚合 computed / 前N池+idle懒加载 / 连续3次失败才noMore / 失败源放回idle）
  · SearchView 源chips着色 + 聚合卡「N源」+ 每源直达 + 单源按页平铺。
- #274：SourceSwitchDialog（同类限定 + limit 30 + 渐进渲染 + 当前源禁用 + 会话隔离）
  · switchBookSource 双写（旧条目保留）+ 按章节名定位续读（找不到回落第一章）。
- ★ 坑（两次都是「源 kind」）：**源的 kind = 引擎名**（demo/legado/maccms），不是 item 的 book/video ——
  换源对话框直接传 kinds:['book'] 会过滤成空池；修法 = item kind→引擎 kind 映射表。
  另一坑：换源搜索不隔离静态源目录时候选 491 源，沙箱无网全卡 ⇒ 探针实例必须 YUEDU_BOOK_DIR=空目录。
- 探针坑：SourceSwitchDialog 的 S1 waitFor 第一版在 loading 阶段就拿到 truthy 返回（同 #261 M3 自伤款）——
  waitFor 的判据必须等「终态」而不是「元素出现」。
- probe-273 16/16 ×2 · probe-274 12/12 ×2 · web 305/305（+8）· typecheck 0 错。
- 服务端改动（hub.ts + 路由）⇒ **需重打 bundle 并重启 3000**。

---

## #275 —— 2026-10-05 跨源搜索体验改造（284454e）

- 用户五条实测反馈：工具栏一行化（引擎/类型/分组三级筛选带命中计数 + 源筛选框 + 搜索框 + 按钮）；
  候选源从平铺 chips 改 CategoryScroller 风格下拉面板；聚合结果按 kind 分组（「书籍 共N组「kw」」）
  + 固定高滚动容器 + 封面悬浮详情/阅读按钮；来源 chip 显示**源名+耗时**（原误显书名）+ 书名类型标签；
  单源视图点一次即自动搜索 / 刷新本源 / 空态文案 / 1→3 列自适应 / 滚动到底自动翻页 / 新页并入聚合。
- 纯函数 utils/search-scope.ts：engine→type→group 筛选链，options 计数与过滤同池
  （防「下拉里有、选中 0 条」；分组计数 = 命中源数）。store scopeKind 拆 scopeEngine/scopeType/scopeGroup。
- ★ 根因修复（用户报「点单源内容区不更新」）：结果区 v-if `viewHitCount===0` 时单源模板被全局空态
  顶掉 ⇒ `viewSourceId` 非空恒走单源分支。
- ★ 新护栏 MAX_PAGES_PER_SRC=20：demo 类源每页恒有内容，sentinel 常驻视口会无限自动翻页。
- ★ 探针坑两条：① CDP returnByValue 序列化 Vue reactive Proxy 得 `{}`（假象）—— diag 必须
  在页面内先拼**纯字面量**再返回；② 真实网络源在沙箱死法不一（代理/超时 30s+）——
  造「秒拒死源」（bookSourceUrl=http://127.0.0.1:9，ECONNREFUSED 即时失败）测空态最稳。
- probe-273 回归更新 17/17 ×2 · probe-275 新增 11/11 ×2 · web 311/311（+6）· typecheck 0 错。
- 本轮只改前端 ⇒ dist 已重建；**重启 3000 生效**。下一号 #276。

---

## #276 —— 2026-10-05 跨源搜索二轮修正（ffc552d）

- 用户三处纠偏（对 #275）：① 工具栏「筛选源」输入框 → 「源列表」下拉（带筛选框，选中即搜该单源）；
  ② 「候选源」按钮+弹层 → CategoryScroller 分类条（发现页样式：全部 chip + 各源带命中数，▾ 全量下拉自带筛选框）；
  ③ 卡片悬浮按钮照抄发现页 .cover-actions/.cover-btn（底部渐变条横排），「开始阅读/开始播放」→「阅读/播放」，
  单源卡片去底部独立按钮行。
- 复用而非新写：候选源条直接挂 CategoryScroller（拖拽横滚/居中/▾ 弹层全自带）—— 「和发现页样式相同」的最稳实现。
- ★ 探针坑三条：① 本仓「全部引擎」的值是 **'all'** 不是 ''（'' 会被 filterCandidates 过滤成 0 源）；
  ② refreshSource 有 busy 守卫且**静默拒绝**，demo 类源自动翻页会让 busy 几乎常真 —— 测刷新必须「轮询重试」
  （busy 不点，旧 scope 打标记、标记消失才算刷过）；③ 刷新完成后 sentinel 立刻可见 ⇒ cursor 马上被自动翻页推进，
  判 cursor===1 必假红（标记法替代）。
- probe-275 14/14 ×2 · probe-273 17/17 ×2 · web 311/311 · typecheck 0 错。只改前端 ⇒ 重启 3000 生效。下一号 #277。

---

## #277 —— 2026-10-05 跨源搜索三轮修正（02ebf6a）

- 用户两处纠偏（对 #276）：① 源列表下拉被遮挡 + 语义改为「最后一层筛选」；② 悬浮按钮竖排 + 实时统计行。
- ★ 下拉被遮挡根因：`.searchbar { overflow-x: auto }` 把绝对定位 `.src-popup` **整块裁掉**
  （overflow 非 visible 的祖先就是裁剪上下文，z-index 再高也没用）⇒ 去 overflow 改 flex-wrap:wrap。
- 源列表=最后一层筛选：store `pickedSourceId`（scope* 任一变化自动清）；选中 ⇒ 按钮显示源名、
  分类条只加载该源、聚合搜索只对该源发起（候选收窄 ⇒ 统计分母同源）；不选 ⇒ 分组全量。
  下拉点行=选中（不直接搜）；分类条 chip 保留即点即搜。
- ★ 实时统计行（OmniFlow 口径：命中N组·搜索中…｜成功完成：x/y｜搜索中：n｜待手动点击：m）：
  根因 = 旧 ss.status 只在 doSearch finally 写一次 ⇒ 懒加载/单源刷新后统计不动；改响应式 computed。
  分组头加 200+ 上限标示（aggregatePerSrc maxHits=200）；0 命中空态带「成功 x/y · 失败 z」。
- 附带修：picked 定搜重置 sourceStatus 后懒加载源不在状态表 ⇒ fetchPages 开头补注册（否则 chip 无命中数、统计漏计）。
- ★ 探针坑（本轮三条，全是 CDP 时序）：① 同一 eval 里 click 后立刻读 DOM/文案 = 读到 flush 前的旧值
  ⇒ 分两次 eval + sleep；② popup 开着时点按钮 = 把它关了 ⇒ 点行前先查 sp-all 存不存在、不存在才开；
  ③ T9 正则在 strip 空格后的文本上跑就别带空格。
- probe-275 20/20 ×2 · probe-273 17/17 ×2 · web 311/311 · typecheck 0 错。只改前端 ⇒ 重启 3000 生效。下一号 #278。

## #278 —— 2026-10-05 深夜 统计口径 + 工具栏纠偏（aa6d995）

- 用户两图三处：① 位置1 选中单源按钮显示原始 id（URL）应显原名称 + 高度与两侧下拉一致；
  ② 位置2 分类条独占一行（1 个源也占整行）；③ 腾讯漫画单源 135 条，聚合「漫画 26 组」「命中 176 组」纹丝不动。
- ★★ **主根因 = 服务端 `/api/aggregate/search` 路由把 `page` 丢了**（Body 类型/解构都没这字段，
  #273 加 sourceIds 时漏了 page）⇒ 单源自动翻页发的 page:cursor+1 全被当第 1 页重搜 ⇒
  单源 20 页全是首页重复数据 ⇒ dedup 后组数当然不动。**#273 起就带着，demo 源每页同数据所以没暴露**。
- 复现探针先证伪「归并链路坏了」：computed 链是好的（点单源动态加载即时并入）。
  剩余口径差 = 单源视图显**原始条数**、聚合统计 **dedup 后组数**（分话数据 `第N话` 被 normalize 剥掉 ⇒ 135 条塌缩极少组）
  ⇒ 统计行「命中 N 组 · M 条」、分组头「共 N 组 · M 条」（`rawCountByKind` + store rawHitCount/rawKindCounts，全量不 dedup）。
- 位置1 = `pickedName` 查源元数据（原实现查 sourceStatus —— doSearch 清空后退化显示 id）+
  `.searchbar .btn.tb-src-btn` 提特异性对齐 select 高度（`.btn.mini` 2px padding 压过 scoped 单类）。
- 位置2 = 分类条移入独立 `.src-bar-row`（cs-track flex:1，容器满宽即撑满）。
- 附带修：**单源空桶重试卡死** —— 空页不推进 cursor ⇒ cursor watcher 不触发 ⇒ observer 不重挂 ⇒
  连续 3 次空桶重试永不发生（sentinel 在视口内且无滚动时）；补 failCount watcher。
- 探针坑：① 三个 mock 源同 bookSourceUrl ⇒ id 撞车只剩 1 源（唯一键=bookSourceUrl 规范化）⇒ 每源独立端口；
  ② 内容多时 sentinel 在视口外 ⇒ 等待循环里手动 scrollTop 到底触发自动翻页；
  ③ evalJs 模板字符串里的注释**不能带反引号**（老坑再犯一次，SyntaxError）。
- probe-278 **11/11**（mock HTTP 书源：真翻页 15 条 / 每页重复 20 页护栏 100 条 / 双口径断言）·
  probe-273 17/17（选择器更新 .src-bar-row）· probe-275 20/20（T2 判据更新「共N组 · M条」）·
  web 311/311 · typecheck 0 错。**改了服务端 ⇒ 已重打 bundle，需重启 3000**。下一号 #279。

## #279 —— 2026-10-05 深夜 聚合结果分 tab + 源管理筛选行改造（fa7595d）

- a1 结果按类型分 tab（kindGroups 之上加 activeKind/activeGroup；watch 选中类型消失自动回落组数最多类）；
  tab 带「N 组 · M 条」，类内保留 #278 分组头双口径；无结果的类型天然不出现（kindGroups 只含有结果的）。
- a2 移除分类条「全部」chip：它绑的是「回聚合视图」，职责已被 tab + 单源工具条「返回聚合结果」覆盖。
- a3 `.single-head` sticky（top:0 于 .result-scroll）—— 滚动内容工具条钉在容器顶。
- a4 修「输入未搜就报没有命中」：store 加 `searchedKeyword`（doSearch 落地才写），
  searchStarted/空态/统计行/单源「当前查询」全改用它 —— 旧判据 `!!ss.keyword` 把「正在输入」当「搜过」。
- b 源管理页：catbar chips 改引擎下拉（同工坊 engineOptions，不含 demo）+ 源类型下拉（store 加
  `srcSourceType`，切引擎自动清；shownSources 过滤仅 legado 生效）+ 分组/筛选框/排序/仅启用/仅失败标记合一行。
- 探针坑（新）：**Page.navigate 对同文档 hash 变更不触发路由**（B 段第一版查的还是搜索页 DOM）⇒
  用 `location.hash = ...`；**路由路径是 `/source-mgr` 不是 `/sources`**（写错被 catch-all 重定向回首页，
  诊断靠 dump `location.hash` + body.innerText 秒定位）。
- probe-279 **17/17**（mock 书源 ×2 + 注入 video 条目验双 tab）· probe-273 17/17（C3 改走返回按钮）·
  probe-275 20/0 ×2（T4-d/T7 更新为无「全部」chip；首轮 1 个偶发 FAIL 重跑两轮全绿）·
  probe-278 11/11 · web 单测 fail 0 · typecheck 0 错。**只改前端 ⇒ dist 已重建，需重启 3000**。下一号 #280。

## #280 —— 2026-10-05 深夜 统一五页筛选组件（a269faf）

- 用户：统一 跨源搜索/书院发现/影院发现/规则工坊/源管理 的引擎/类型/分组/筛选框四类组件；
  分组计数按类型下钻（无该类型源的分组不显示）；分组选项 = 全部分组/各分组/未分组；
  筛选框搜 名称/URL/注释/分组；统一组件高度与弹出列表样式。
- 实施：① 新组件 `FilterDropdown.vue`（按钮+弹层，弹层样式与 SourceGroupFilter sg-menu 逐值一致、
  高 32px）替换各页原生 select；② 新 util `source-query.ts`：筛选框字段口径唯一实现
  （原来四处各写各的：发现页/工坊只搜 name+URL、源管理漏分组、搜索页源列表只搜 name+URL）；
  ③ 分组下钻 = 各页分组池加类型过滤（发现页 groupPool / 工坊 wsGroupPool / 源管理 srcGroupPool；
  搜索页 groupOptionsOf 本就如此）+ 类型变化自动清失效分组；④ 搜索页分组换 SourceGroupFilter 本体
  （四处同一份组件）；⑤ 高度统一 32px（sg-btn/fd-btn/toolbar input/sp-search input）。
- 附带修：搜索页引擎下拉「全部类型」文案纠错为「全部引擎」（engineOptionsOf 复制粘贴残留）。
- 探针坑：① D2 的 `.sp-search input` 只在源列表下拉打开时渲染（v-if）⇒ 先点开再读；
  ② store 的分组 name 是「未分组」哨兵 `\u0000__ungrouped__`，文案是渲染层译的 ⇒ store 级断言按哨兵匹配；
  ③ **evalJs 模板字符串内注释带反引号 ⇒ SyntaxError（老坑第三次！）** —— probe-275 T1 注释写成
  `#280` 直接炸掉整段 eval；④ probe-278 U2 / probe-275 T1/T6 / probe-279 B1-B4 的原生 select
  选择器全部随统一组件过时 ⇒ 逐一更新（fd-btn / 开 sg-menu 读 li）。
- probe-280 **14/14**（新）· probe-273 17/17 · probe-275 20/20 · probe-278 11/11 · probe-279 18/18 ·
  web 单测 fail 0 · typecheck 0 错。**只改前端 ⇒ dist 已重建，需重启 3000**。下一号 #281。

## #281 —— 2026-10-05 下午 纵向筛选组件宽度统一（2fb0345）

- 用户 Add：引擎/类型/分组筛选组件在书院发现页、规则工坊页纵向排列，宽度应统一 = 分组组件（满宽）。
- 实施：FilterDropdown 加 `full` prop（`.fd-wrap.full` 满宽 + 去 `max-width:200px` ——
  发现页 #280 时的 `:deep(.fd-btn){width:100%}` 其实一直被组件内 max-width 压住）；工坊 `.ws-filters`
  横向 wrap 改纵向 column；两页下拉加 full。
- ★★ 探针竞态（踩两轮定位）：probe-280 注入 4 个 mock 源到 store，但 MainLayout 与 SearchView
  两处 onMounted **并发**调 loadMeta() —— loaded 守卫拦不住 in-flight 的第二个，它的 fetch 早已发出、
  返回时**从 setup 闭包直写 sources.value**，连把 store 实例的 loadMeta 换成 no-op 都拦不住。
  修法 = 注入后开 900ms 静默窗确认 mock 未被覆盖（被覆盖就重注，最多 8 轮），确认后断言才可信。
  另：waitFor 的 fn 抛异常（页面未挂载 TypeError）要按未就绪处理。
- probe-280 **18/18** ×2（+D5-a 工坊纵向 fdW=sgW=218px / +D5-b 书院 fdW=sgW=219px）·
  typecheck 0 错 · web 单测 0 fail。只改前端。下一号 #282，接着做 #262 → #208。
