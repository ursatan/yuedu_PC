# 2026-10-19（`#523` worker 侧 `document` / `window` · 路由守卫改成员白名单）

> 用户口径：「下一步 做 `#531`，然后 `#523`」——`#531` 见 `agent-changelog-2026-10-19-10.md`。
> `JavaImporter` 半边已随 `#526` 落地，本批补的是**剩下那一半**。

## 真因与量（先读源码 + 语料量，不猜）

- 宿主（L1）的 `document` 是当前内容**真实的 jsdom Document**（挂账 `#92`：腾讯漫画正文页把
  `eval("!!document.getElementsByTagName('html')")` 算进 nonce，缺它整条正文规则崩）。
- worker 里既无 DOM 也无 jsdom ⇒ 此前用 `js.ts` 的 `HOST_DOCUMENT_RE = /\bdocument\s*[.[(]/`
  **文本暴匹配**：只要脚本里出现 `document.` 就强留 L1 —— 代价是这些源的 `java.ajax`
  继续在主线程 `execFileSync` 同步阻塞（`#497` 实证的 stall 家族）。
- 语料量（`.tmp-531/doc-usage-523.mts`）：**631 源中 27 源**提到 `document`，其中 25 源并非
  Java 硬桥锁 ⇒ 只因这条守卫留 L1；而它们的 `document` 绝大多数写在 **webView / webJs 的载荷
  **字符串**里（那段代码在渲染页里跑，我们这边的求值器根本不执行它）。
- ★ 另发现一处**既有缺口**：`window` 没有任何守卫 ⇒ 引用 `window` 的脚本落 worker 后
  `window is not defined`（宿主 L1 里 `window` = globalThis，worker 里却不存在）。

## 实现

**① worker `document`（只读 DOM facade，活节点仍在宿主）** —— `sandbox/worker-pool.ts`

- 惰性 getter：只有脚本**真读** `document` 才 `rpc('dom','parse')` 一次（与挂账 `#92` 的
  「不读就 0 次解析」不变量一致）；内容取宿主随 `__yueduRuleContent` 下发的 `String(this.content)`
  —— 与 L1 `documentOf(running)` 解析的**是同一份字符串**。
- 面：`documentElement` · `body` · `head` · `title` · `getElementsByTagName` · `getElementById` ·
  `querySelector(All)`；元素 `nodeType/nodeName/tagName/id/className/outerHTML/innerHTML/textContent/
  getAttribute/hasAttribute/…`（三个随 DOM 变的读法走实时 RPC）；集合 = 真数组 + `length` + `item(i)`。
- ★ `getElementsByTagName` **含根自身**：宿主 `JsoupDom.parse` 的根就是 `documentElement`，
  而 `dom.select` 是 jsoup 语义（**不含自身**）⇒ 不补根会让 `getElementsByTagName('html')` 恒空
  ⇒ 探针取到 `false`（nonce 错）。为此新增 `rpc('dom','desc')`（按 nid 取描述符，`descById`）。
- 取不到内容（元素 / JSON 内容）⇒ **不定义** `document`（宁可 ReferenceError，也不给假文档 ⇒ 不静默错值）。

**② worker `window` = 全局对象本身**（与 L1 同语义：浏览器里 `window` 就是 globalThis）⇒ 顺手补上既有缺口。

**③ 路由守卫：文本暴匹配 → 成员白名单**（`selector/js.ts`）

- 名单与 facade **同一张**（`DOCUMENT_WORKER_MEMBERS`）；守卫把名单内的访问整体抹掉后，
  还剩任何 `document` ⇒ 留 L1（名单外成员 / 裸 `document` / `document[…`）。
- 另加「**内容须是可下发的字符串**」（`RULE_CONTENT_KEY` 存在）——否则 worker 拿不到要解析的内容。

## 验证

- 新锁 `packages/core/src/__tests__/document-worker-523.test.ts` **3/3**：① `document`/`window`
  **L1≡worker 逐字一致**（含 `getElementsByTagName('html')` 含根语义、`documentElement.nodeName`、
  `getElementById`、`querySelector(All)`、`document.title`、`window === globalThis`）且**真落 worker**
  （无 `l1-eval` 采样）；② **惰性**（不读 document ⇒ 0 次额外 parse，两条路径都断言）；③ 守卫三条
  反例（名单外成员 / 裸 `document` / 元素内容 ⇒ 留 L1）+ 一条对偶（白名单 + 字符串内容 ⇒ worker）。
- **core 753/753** · **engine-legado 240/240** · `tsc --noEmit` 零错误。
- **路由量**（`.tmp-531/l1-count-523.mts`，631 源）：仍留 L1 **33 → 27** ⇒ **释放 7 源**
  （Aff · 可乐小说 · 🔞爱丽丝书屋 · 🔊听友M · 📷🔞萌图社 · 📂霹雳书屋 · 📷🔞爱妹子；**全部带 `java.ajax`**）。
  ⚠️ 同时有 1 源从「旧守卫放行」变成「留 L1」（裸 `document`）——那是**修正**：它此前落 worker 必抛
  `document is not defined`。
- **真源对拍**（`.tmp-531/searchurl-parity-523.mts`）：可乐小说(searchUrl) 与 Aff(searchUrl) 在
  L1 与 worker 下**逐字一致**（`document` 只在载荷字符串里 ⇒ 语义零变化）。
  ⚠️ 这两源线上 search 仍 0 条，但它们的 searchUrl 带 `{"webView":true}` + 站点 PoW/`__signData`
  ⇒ 走渲染器那条路，**属站点/渲染侧既有现状，与本批无关**（已留痕，未记成回归）。

**产物**：`server-bundle.mjs` 重打（18.4MB，已 grep `__yueduDocument` / `DOCUMENT_WORKER_MEMBERS`）·
**:3000 已重启**。

## 留账

`#530` `check:caps` 扩全 API 清单 · `#532` 七猫 v3.9.61 出版书正文（epub/zip）。
