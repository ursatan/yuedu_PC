# 2026-10-19（`#531` 找书啦·求书互助 目录 0 章）

> 用户口径：「下一步 做 `#531`，然后 `#523`」。本批另登记 **`#532`**（⭐七猫[官方]v3.9.61 出版书正文 epub/zip）。

## `#531`：JS 规则返回 jsoup `Elements` 时的**回流塌陷**

**真因（三层取证，全部在引擎内复跑）**

1. 页面**不是**动态加载：走 `/api/proxy?u=…&sid=…` 抓 `request/512.html`，静态 HTML 里就有
   `h1.request-book-name` / `div.reply-item` ⇒ 排除「站点回复动态加载」。
2. **worker 路径**（生产路径：`needsJavaBridgeL1` 判 `org.jsoup.Jsoup` + `org.jsoup.select.Elements`
   全命中前缀表 ⇒ `false`；`sourceFields` 注入 ⇒ 绑定可克隆 ⇒ 真进 worker）：
   `mkList` 造的元素包装，其 `html/text/attr/select…` 都是**可枚举函数属性** ⇒
   `__yueduSendable` 的 `structuredClone` **必失败** ⇒ 退化成 `String(v)`，
   而 jsoup `Elements.toString()` = **全表 outerHTML 拼接** ⇒ 2 个元素塌成 **1 个字符串**
   （探针实测 `els.length = 1`）。
3. 阶段二 `chapterName` 的 `result` 就是这个字符串，worker 内 `typeof result.hasClass` 不再是
   function ⇒ 脚本抛 `e.hasClass is not a function` ⇒ 整条目录段失败 ⇒ **0 章**
   （与真机 `/api/run` 的 `tocError` 逐字一致）。
4. **L1 路径**另有同族缺口：`result` 是「String 包装 + 桥接」的**假 Document**，其元素面缺
   `clone()/child(i)`、且 `attr(k,v)` / `text(v)` **写形态被静默丢弃** ⇒ `h1.clone is not a function`。

**实现**

- worker `__yueduSendable`（`sandbox/worker-pool.ts`）：元素包装（及元素数组）改送内部 `__desc`
  描述符（`nid/outerHTML/innerHTML/text/attrs` 全可克隆）——与规则桥 `java.getElements` 的
  「描述符回流 → `mkList` 重建」是**同一条通道**，只是方向相反。
- 宿主 `rehydrateWorkerJsoup`（`selector/js.ts`，混合求值器出口 `.then(...)`）：按 **nid 数字** 判定，
  用 **worker 自己那份 `JsoupDom`** 重建**活元素**（`makeElementList`，与 L1 同一份实现）。
  ★ 收益 = **身份不丢**：worker 里 `r.attr('data-rid', …)` 的写入，宿主后续阶段的 `chapterUrl` 读得到。
- 宿主 `attachJsoupMethods`（`selector/analyze.ts`，`result`/`$` 的第三处元素面）补齐
  `clone()`（`cloneNode(true)` → 独立元素）· `child(i)`（子元素，越界 null）· `attr(k,v)` 写 ·
  `text(v)` 写（后两者带 `markDomTouched`，与 `removeAttr/addClass` 同一条纪律）。

**验证**

- 新回归锁 `packages/core/src/__tests__/jsoup-elements-return-531.test.ts` **3/3**
  （① L1 与 worker 逐项对拍 = 3 章 + URL；② 阶段一写入阶段二可读 = nid 身份；③ L1 桥面 `clone/child/写形态`）。
- **core 750/750** · **engine-legado 240/240**。
- 真机（`:3000` 新 bundle）：`/api/run` `detail` ⇒ `chapters=2`、
  `[📋 求书原帖｜我的大宝剑] → …#reply-intro` · `[💬 回复1｜找书啦管理员 ✅：…] → …#reply-403`，
  `tocError` 空；书籍字段（`title/kind/subtitle/tags/summary`）齐。

**产物**：`server-bundle.mjs` 重打（18.4MB，已 grep `rehydrateWorkerJsoup`）· **:3000 已重启**（499 书源 + 1 CMS · 用户源覆盖 247）。

## 留账

`#532` 七猫 v3.9.61 出版书正文（epub/zip 解密链）· `#523` worker `JavaImporter` + `document` · `#530` `check:caps` 扩全清单。
