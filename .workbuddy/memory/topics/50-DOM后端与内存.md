# 50 · DOM 后端与内存（OOM 类问题的真因池）

## 🔴🔴 jsdom 结构性内存泄漏（2026-09-17 实测）
**这是 port3000 长跑 OOM 与绿柠 OOM 的真因，不是 Service 缓存的锅（已修正 #53 的定性）。**

实测（`tmp/probe-jsdom-leak.mts`，`--expose-gc` + 两次 `global.gc()`）：
- `new JSDOM(html)` 2000 次 → 堆 **2608MB**（≈**1.3MB/次，不可回收**）
- 加 `window.close()` → 仍 2604MB（close 只阻止**新增**泄漏，救不回旧的）
- **`JSDOM.fragment(html)` → 0 增长且快 40 倍**（1.5s vs 50s）

⇒ 「每次规则求值解析一次 HTML」≈ 每次泄漏 1.3MB → 长跑必然 OOM
（4GB 堆已是止血措施；正常 2GB 只能撑 ~2.5h）。

### 为什么不能简单全切 fragment
- fragment 的 root **没有** `body`/`html`/`head` 选择器语义（实测 `body=null`）
- `doc.evaluate('//a', fragment)` 返回 0（XPath 需要真 Document）
- 而语料里 **300+ 源**用 body/html 选择器、**300+ 源**用 XPath（324 / 309）

### 方案（Task #78）
`parseHtml(html, rule?)` **按规则/内容形态分流**：
需要 XPath 或 body/html/head 选择器 → 真 Document（用完 `window.close()`）；否则 fragment。
+ `xpath.ts` 用 fragment 的 innerHTML 重建真 Document 兜底
（fragment 的 innerHTML 已可用 `defineProperty` 挂原串）。
必须：全量回归 326 例 + 探针（`tmp/stall-test.mjs`、`tmp/diag-sources.mjs`）+ 长跑观测堆曲线。

### 调用面（改之前先看这张表）
`core/src/dom/index.ts` 的 `parseHtml` 被
- `analyze.ts`（内容强制转换 ×3 处、`bridgeDom` 数组映射、`strWithJsoup`）
- `js.ts`（`jsoupSelect`）
使用。

### ⚠️ 配套教训
**OOM 别只看单个源**——绿柠 OOM 是「`$.[*]` 语义错 ×13 倍节点」放大了 jsdom 泄漏；
两者都修才归零（891MB+ → 58MB 稳定）。

## 相关：模块级缓存检查清单
怀疑「越跑越慢/越跑越大」时，按序查：
1. `packages/core/src/dom/index.ts`（jsdom 泄漏，本节）
2. `packages/core/src/selector/regex.ts`（正则缓存）
3. `packages/core/src/sandbox/worker-pool.ts`（worker 生命周期）
4. Service 层缓存（**曾是 #53 的误判方向，实际不是它**）

## 类R：字符串桥接提前 `parseHtml`（2026-09-21，已修）—— jsdom 仍是内存头号成本
- **底噪**：`parseHtml` 单次 **常驻 ~959KB**（`tmp/probe-leak5.mts`，`--expose-gc` 且**循环后再 GC** 仍留存）。
  jsdom 的 JSDOM 实例不能靠 GC 全收 —— 所以**热路径里每次 parse 都是纯亏**。
- **本类缺陷**：`AnalyzeRule.bindings()` 每个 JS 段都桥接 result，而 `strWithJsoup` **立刻** `parseHtml`；
  `$` 与 `result` 还**各桥接一次** → **~2MB/次求值**（实测 `CSS+JS 两段` 1898KB/次，单段 JS 仅 117KB）。
  1500+ 章源（📂书文小说）在详情阶段把 2GB 堆打爆。
- **修**：
  1. `attachJsoupMethods(target, elsArg)` 支持**惰性元素源**（thunk + 记忆化）——
     首次**真正调用 jsoup 方法**才 parse，同一包装内只 parse 一次；
  2. `bindings()` 的 `$`/`result` 复用同一个桥接对象（Legado 里本就是同一个值）。
  → 1898KB/次 → **3KB/次**；书文小说详情 2GB OOM → **1573 章 / heap 159MB**。
- **回归锁**：`string-bridge-lazy.test.ts` + `parseHtmlStats.count`（断言「字符串方法 0 次解析、
  真调 jsoup 才 1 次」）—— 锁的是**惰性**，不是「永不解析」。
- **排查工具**：`YUEDU_TRACE_PARSE_HTML=1` 打印 `parseHtml` 调用栈（一次命中
  `bindings → bridgeDom → strWithJsoup → parseHtml`）。
- ⚠️ **内存对照法**：`未 GC 增长` 与 `强 GC 后增长` **必须分开读**。本次 `jsEval` 单测
  未 GC 9.1MB → GC 后 0.1MB = **无泄漏**（只是垃圾）；若只看未 GC 数字会误判。
- 剩余底噪（未做）：`bridgeDom` 对「字符串数组」仍逐个 `parseHtml`（analyze.ts:152）——
  语料触发面小，暂记账；真踩到时按同样思路惰性化/加缓存。
