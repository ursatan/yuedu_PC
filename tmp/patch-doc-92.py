# -*- coding: utf-8 -*-
import io
P = 'docs/02-交接文档.md'
s = io.open(P, 'rb').read().decode('utf-8')
done = []

# ── 1) §4.2 顶部插入 类AT ────────────────────────────────────────────────
anchor = '| 类别 | 症状判据 | 提交 | 关键文件 |'
assert s.count(anchor) == 1, ('表头', s.count(anchor))
row = ("\n| **类AT：沙箱缺 `document`/`window` ⇒ 站点环境探针抛错** | 🏷🎨腾讯漫画正文**非确定性失败**（搜索 23 / 详情 119 正常，只有正文偶发 `RULE_PARSE`）；"
 "可乐小说那类「反爬环境检测」同族 | 站点把**浏览器环境探针**算进正文的 nonce 表达式，规则必须 `eval` 它才能解密 `DATA`。"
 "连续抓该章 15 次有 **3 次**出现 `+ (+eval(\"!!document.getElementsByTagName('html')\")).toString() +`，另见 `eval(\"1 * (!window.Array) + 1\")`。"
 "我们（以及 **Legado 的 Rhino**）沙箱里都没有这两个全局 ⇒ `document is not defined` ⇒ **整条正文规则失败** ⇒ 用户看到的是「有时能读、有时读不出」 | 本轮 | "
 "`analyze.ts` 的 `bindings()` 传 `DOCUMENT_THUNK` 工厂 → 求值器（`js.ts` 的 l1Eval）用 "
 "`Object.defineProperty` 在 globalThis 上定义**惰性 getter**：`document` = **当前内容的真实 jsdom Document**"
 "（`AnalyzeRule.documentOf()`，复用 `nodesOf` 的共享 DOM 槽），`window` = **globalThis 本身**（浏览器语义：`window === globalThis`，"
 "`window.Array`/`window.document`/`window.java` 都取得到）。⚠️ 不能用对象展开传 getter（展开会立刻求值 ⇒ 每段 JS 先解析一遍，退回缺陷类 R）；"
 "引用 `document` 的脚本由新加的 `HOST_DOCUMENT_RE` 强制留 L1（worker 无 DOM） |\n")
s = s.replace(anchor, anchor + row, 1)
done.append('§4.2 类AT')

# ── 2) 挂账 #92 → 结案 ──────────────────────────────────────────────────
a = '| `#92`  | 沙箱 eval 缺 `window`/`document`'
assert s.count(a) == 1, ('#92', s.count(a))
i = s.index(a); j = s.index('\n', i)
new92 = ("| `#92`  | ✅ **已结案（2026-09-24，见 §4.2 类AT）** 原：沙箱 eval 缺 `window`/`document` | "
 "**复现 + 取证**：① `tmp/probe-chain.mts 腾讯漫画` → 正文 `document is not defined｜运行期 1:7`；"
 "② 该源**文件里根本没有 `document` 字样** ⇒ 错误只能来自 `eval(页面片段)`；"
 "③ `tmp/probe-92-variants.mjs` 连抓 15 次：**3 次** nonce 表达式含 `+ (+eval(\"!!document.getElementsByTagName('html')\")).toString() +`；"
 "④ `tmp/probe-92-probes.mjs` 30 次抓取枚举出 **21 种探针**，需补的全局只有 `document.*`（`getElementsByTagName`/`children`）与 `window.Array`；"
 "⑤`tmp/probe-92-verify.mts` 线上验收：含探针变体 **2/2 跑通**（修复前恒 0），不含探针 23/23、图片各 65 张。"
 "⚠️ 探针**不是靠取值区分**环境（外面套一元加号 `+true === 1`），而是**靠「没有 document 就抛 ReferenceError」** —— "
 "所以断言值必须是 `\"1\"` 而非 `\"true\"`（本测试一度照直觉写成 `true` 而失败，已按实测改正） |")
s = s[:i] + new92 + s[j:]
done.append('#92 结案')

# ── 3) §6.1 探针表追加 ──────────────────────────────────────────────────
row0 = '| `tmp/probe-jm-decode3.mts` |'
i = s.index(row0); j = s.index('\n', i)
add = ("\n| `tmp/probe-92-probes.mjs` | **站点环境探针枚举**：连抓页面 N 次，把所有 `eval(\"…\")` 表达式按出现次数排出，"
 "并归纳需要的全局对象与成员。与 #92 同类的问题（站点用 JS 探针当反爬闸门）都该先跑它 —— **枚举而非猜测** |"
 "\n| `tmp/probe-92-verify.mts` | **#92 线上验收**：反复取正文页，按「是否含 `document` 探针」分组统计规则通过率。"
 "⚠️ 必须 `setContent(html)` 后再求值（`document` 绑定来自当前内容；不 setContent 会得到 `null` → 报 `Cannot read properties of null`，那是**探针缺陷**） |"
 "\n| `tmp/probe-92-bisect.mts` | 把一条复杂规则**逐步求值**（首次 eval 原语 → 正则捕获 → 洗数据 → 最终 eval），定位到底哪一步炸 |")
s = s[:j] + add + s[j:]
done.append('§6.1 探针表')

io.open(P, 'wb').write(s.encode('utf-8'))
print('交接文档：', done)

# ── 4) 路线图：41 → 42 类 + 记录 ────────────────────────────────────────
P2 = 'docs/移植路线图.md'
t = io.open(P2, 'rb').read().decode('utf-8')
old = '#### Phase 0 滚动修复记录（2026-09-15 → 09-24，共 41 类）'
assert t.count(old) == 1
t = t.replace(old, '#### Phase 0 滚动修复记录（2026-09-15 → 09-24，共 42 类）', 1)
anchor2 = '#### Phase 0 滚动修复记录（2026-09-15 → 09-24，共 42 类）'
add2 = """
#### 2026-09-24 第四批：#92 沙箱缺 `document`/`window`（类AT）

| # | 症状 / 缺陷 | 证据 | 修法与验证 |
|---|---|---|---|
| **#92** | 🏷🎨腾讯漫画正文**非确定性失败**（搜索/详情正常，正文偶发 `document is not defined`） | 该源文件**无 `document` 字样** ⇒ 错误来自 `eval(页面片段)`；连抓 15 次有 **3 次** nonce 表达式含 `+ (+eval("!!document.getElementsByTagName('html')")).toString() +`；30 次抓取枚举出 **21 种探针**，需补的只有 `document.*` 与 `window.Array` | `bindings()` 传 `DOCUMENT_THUNK` 工厂 → 求值器定义**惰性 getter**：`document` = 当前内容的真实 jsdom Document，`window` = globalThis（浏览器语义）；`HOST_DOCUMENT_RE` 强制这类脚本留 L1。线上验收：**含探针变体 2/2 通过**（修复前恒 0），其余 23/23、图片各 65 张 |
| 方法学 | 探针**不是靠取值区分**环境：`(+eval("!!…")).toString()` 里 `+true === 1` ⇒ 浏览器同样是 `"1"`，它是**靠抛错**当反爬闸门 | 断言值曾照直觉写成 `"true"` 而失败 | 按实测改正为 `"1"`，并把「先看一元运算符」写进注释 |
"""
t = t.replace(anchor2, anchor2 + add2, 1)
io.open(P2, 'wb').write(t.encode('utf-8'))
print('路线图：42 类 + 第四批记录')
