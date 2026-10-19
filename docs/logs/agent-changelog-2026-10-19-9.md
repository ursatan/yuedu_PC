# 2026-10-19（`#528` org.jsoup 剩余 API + `#529` Jsoup.connect）

> 用户口径：「先收掉 `#528`，`#529`」。

## `#528`：org.jsoup 剩余 API（`select.Elements` · `clone` · `text(写)` · `child` · `parseBodyFragment`）

**目标源**：🔍 找书啦·求书互助（`ruleToc.chapterList` 全脚本形态：`new Elements()` → 克隆去徽标 → 造盒 → `add` → `return out`）。

**实现（两侧同批）**：
- `JsoupDom`（唯一 DOM 实现）加 `clone`（深拷贝、新身份、脱离原树）· `setText`（`Element.text(String)` 设值）· `child(index)` · `descById`。
- 宿主 `makeElementList` 重构：抽出模块级 `makeJsoupElement`（供 `clone`/`child`/`Document.child` 复用），
  元素加 `text` 两形态 / `clone()` / `child(i)`；列表加 `Elements.add(el)`（**同时**维护 `arr` 与 `list`）。
- worker 侧对位：`mkList` 同款（`__nid`/`__desc` + `add`）、`Jsoup.parseBodyFragment`、`jsoup.select.Elements`，
  新增 `rpc('dom')` 三个 op（`clone` 回**描述符** / `setText` / `child`）。
- 路由：`WORKER_PACKAGES_PREFIXES` 加 `org.jsoup.select.Elements`。

**结果**：**锁 L1 9 → 8**（放行 找书啦）。回归锁 `orgjsoup-strresponse-522.test.ts` **6/6**（`⑤` 为 `#528` 形态、worker 与 L1 逐项对拍）。

⚠️ **未闭环**：找书啦 `搜索`(10 条)/`详情` ✓，但**目录仍 0 章** —— 改造前该脚本必抛 `add is not a function`（也是 0），
现在不抛但仍未产成章节；直连详情页确有 `reply-item`/`request-book-name` ⇒ 待判「站点回复动态加载」vs
「引擎对 JS 返回元素数组的消费路径」⇒ 登记 **`#531`**。

## `#529`：`org.jsoup.Jsoup.connect`（HTTP 客户端构建器）

**目标源**：Aff（`connect(url).method(Connection.Method.DELETE).header(...)×N`）· novelapi.baidu（`connect(result).ignoreContentType(true).ignoreHttpErrors(true).execute().bodyAsBytes()`）。

**实现（两侧）**：
- 宿主 `makeJsoupConnection`（js.ts）：`method(Method[,k,v])` / `header` / `data` / `userAgent` / `referrer` /
  `cookie` / `timeout` / `ignoreContentType` / `ignoreHttpErrors` / `execute()` → `Response{body() bodyAsBytes()
  statusCode() code() status() headers() header() contentType() toString()}`；
  ★ **传输复用 L1 的 `syncHttp`**（= `java.ajax` 同一条 HTTP 出口）⇒ 源级默认头 / 闸页过闸 / 同步预算 / 超时**自动一致**，不另起第二条通道。
- worker `makeWorkerJsoupConnection`：同面构建器，传输复用本文件的同步 `httpRpc`。
- `org.jsoup.Connection.Method.*`：两侧用**字符串常量**对齐（`String(Method.DELETE) === 'DELETE'`）。
- `SyncHttpRequest.method` 类型放宽到 `DELETE/PUT/PATCH/OPTIONS`（传输层本就原样交 `fetch`，此前只是类型收窄）。
- 坏地址抛**与上游同款** `Malformed URL: <url>`（`#464` 语义，源靠它做兜底分支）——两侧一致。
- 路由：加 `org.jsoup.Connection`（`Jsoup.connect` 本身已被 `org.jsoup.Jsoup` 前缀覆盖）。

⚠️ **已知边界**：`bodyAsBytes()` 由**已解码字符串**再转 `Uint8Array`（同步出口只有字符串）⇒ 二进制响应可能失真；
语料两处都是 base64/ASCII 正文，不受影响（已写入头注）。

**验证**：回归锁 `⑥`（Method 枚举 + 构建器链式 + 坏地址同文案）· **core 全量 747/747** ·
真源：找书啦（搜索/详情 ✓）· 金银/格格党网/点众阅读/存书啦 在 worker 下与 L1 结果一致（`#522` 批已记）。

**产物**：`server-bundle.mjs` 重打（18.4MB，已 grep `makeWorkerJsoupConnection` / `org.jsoup.Connection` 前缀）· **:3000 已重启**（613 legado 源）。

## 留账

`#530` `pnpm check:caps` 扩全 API 清单 · `#531` 找书啦目录 0 章定位。
