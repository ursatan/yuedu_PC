# `#657` 目录求值：`java.getString('$.x')` 不再回宿主（33s→6.8s）+ 验证窗僵尸会话 / 源变量 hint

> 2026-10-28 凌晨 · 用户贴 cmd 日志一批（发现页实测 + 两条追问）。

---

## 0. 一句话结论

目录慢的真因是**往返**，不是计算：每章 1~3 次 `java.getString('$.x')` 都要 worker 卡在
`Atomics.wait` 等宿主回信。把「纯 JSON 取值」放到 worker 内就地算之后，qimao 聚合 MD3
**1652 章目录 33.10s → 6.74s**（整条 detail 35.08s → 7.5s）。

---

## 1. 取证链（为什么不猜）

| 观测 | 数字 |
|-|-|
| 用户日志 | `[toc] 3863 章目录 109.57s · conc=16 · worker · l1=0 worker=7724 fast=0` |
| 本机复现（同一源 1652 章） | `33.10s · worker=3302`（**每章 2 次求值**） |
| worker 侧计算合计（118450 作业） | **2658ms** ⇒ 墙钟的 92% 不在计算上 |
| 微基准 `new AnalyzeRule(env).setContent(str).syncGetString('$.url')` | **0.394ms/次** |
| 微基准 `jsonGetString('$.url', 已解析对象)` | 0.403ms/次（**几乎相同** ⇒ 贵的不是求值） |

⇒ 6600+ 次 `rpc('evalRule')` × 每次一次消息往返 + 宿主排队 = 30s 级别的等待。

### 1.1 为什么它没走 `fast`（回答上一轮遗留的疑问）

MD3 的目录规则是
`chapterUrl: @js:QMA.meta.call(this,baseUrl,result) ? java.getString("$.url") : qmChapterUrl(...)`
—— **调 jsLib 函数 + `java.getString`** ⇒ 快路白名单外（`fast-expr.ts`：绑定名/lib 函数/`java.getString`
一律拒绝）。这是**正确**的判定，不能为了快把它放宽。所以只能从「减少往返」下手。

---

## 2. 修法：`__yueduJsonPathGetLocal`（worker 内就地取 JSON 字段）

`worker-pool.ts` 的 `getString` 先试本地，取不了再回宿主：

- 接管条件（**刻意窄**）：规则是 `$` + 纯 `.name` / `[n]` 段（不含 `||`、`##`、`<js>`、`@`、通配、内嵌 `{$.x}`）；
  值是对象，或**能 `JSON.parse`** 的字符串（HTML/纯文本不接管）。
- 转串对齐宿主 `jsonpath.ts` 的 `jsonValueToText`（对象 ⇒ `JSON.stringify`、数字 ⇒ `String`）。
- 一槽 memo：同一章的 `chapterUrl` / `updateTime` 共用同一份 `$`，省第二次 parse。

回归锁 `worker-getstring-local-657.test.ts`（5 条）：本地取值**不进** `evalRule`、数字/对象转串一致、
`$.list[0].n` 支持、`||` 与 HTML 内容**照旧回宿主**（不许越界接管）。

### 2.1 实测（同机、同书、修前/修后各两次）

| | 修前 | 修后 |
|-|-|-|
| `[toc]` | 33.10s（worker=3302） | **6.74s / 6.88s** |
| detail 墙钟 | 35083ms | **7585ms / 7327ms** |
| 章节数 | 1652 | 1652（不变） |

---

## 3. 其它几条

### 3.1 Aff / 刺猬书库：Cloudflare + **验证窗僵尸会话**（`#657` 新修）

两者的列表都卡在 Cloudflare（`[render] 渲染结果仍是过闸/验证页（Cloudflare（Just a moment））`）。
但这次暴露了一个真缺陷：Aff 的日志里**每个操作各卡 9~10s 然后失败** ——
`startScreencast 超时` / `Page.navigate 超时` / 「浏览器会话仍有未收掉的空白标签（已重试 10 轮）」。

原因：`CdpClient.send` 超时是 10s，浏览器一旦卡死，会话**仍然活着** ⇒ 点一次卡 10s、再点再卡，
最后才报 `VERIFY_NAV_FAILED`。修：`verification.ts` 加 `noteCdpResult()` —— **连续 2 次 CDP 失败即判死**，
立刻结束会话并推 `phase='failed'`（文案：浏览器无响应、请重新打开，会自动拉起新浏览器）。
（防御路径；依赖真浏览器，没写单元锁，与既有 `#554` 同口径。）

注：发现页点分类**不拉起**浏览器、试跑**会**拉起 —— 这是设计（发现页走静态 HTTP，试跑走动态取页）；
刺猬书库试跑拿到页面但 0 物料，也是被 CF 挡。

### 3.2 大侠修 `Cannot set properties of undefined (setting 'length')`

与 `#650` **同一个根因**：`sgv.urls.length = 0`，而 `sgv = JSON.parse(source.getVariable())` 里没有 `urls`
（它的初始化守卫 `v===null && Array.isArray(v)` 永假）。已把 `exploreFailHint()` 扩到这条文案
（回归锁加 1 条，共 4 条）。引擎不替源编变量 —— 那会覆盖用户已登录的站源。

### 3.3 uu书库仍 100 章

与 `#648` 同结论，本轮未变更：`maxPage` 解析正常、page-2 请求确实发了（2 次）、AES/Referer 全对，
站点按 UA 分流（移动 UA → `403 {"code":-1}`；桌面 UA → `307 /WAF/VERIFY/CAPTCHA`）⇒ 需先过验证闸。

### 3.4 八叉书库

实测**正常**：category 20 条 / detail 7 章 / 1.5s（用户看到的 4.05s 是机器繁忙时的值）。
顺手把 `源 header 规则异常…已退化为默认 UA` 的日志补上源 id（原日志没有身份，排查只能盲猜）。

---

## 4. 验证

core **1121** 全绿（新增 5）· engine-legado **279** 全绿（hint 增至 4）· `tsc`（core/server/engine-legado）干净 ·
bundle 18.9MB。隔离实例（`tmp/r657` 独立库 + `vault.key`）实测 qimao MD3 两次、八叉书库全链。

> 环境提醒：`tmp/r657` 这种隔离目录必须一起拷 `data/vault.key`，否则 Cookie 解不开会被改名留档，
> 看起来像「登录态丢了」（这是测试环境问题）。
