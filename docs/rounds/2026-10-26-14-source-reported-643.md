# `#643` 用户实测 11 条（第 13 轮）

> 2026-10-26 · 用户提交 11 条实测报错。本轮口径不变：**先查上游 `F:\legado`，按移植做**；
> 拿不到上游依据的，明写「本仓自有增强」，并把取证栈落盘到 `tmp/r643/`。

---

## 0. 一句话结论

11 条里 **6 条真因在引擎侧并已修**（`#6` 正文实体、`#9` 目录空数组、`#10` JSON 字符串头、
`#3` 播放器分流、`#1` 渲染层挑战页留痕 **+ 空列表缓存钉死**），**4 条是站点/外部服务侧**
（`#3`番茄听书封禁、`#4`聚合 API 后端挂、`#11`路由 404、`#10` WAF 人机验证），
**1 条未复现**（`#2` 木里书屋），**1 条已完成数据解读待优化**（`#8` 七猫 perf）。

---

## 1. 逐条结论

| # | 现象 | 真因（取证） | 归属 |
|-|-|-|-|
| **1** | aff 分类 0 卡片 | 站点挂 **Cloudflare**：静态抓 5795 字节 / 渲染层 28688 字节，**都是** `Just a moment…`（`cf:true`，卡片 0）。**外加**空结果被 `browseCache` 钉 120s | 站点盾 + **引擎两处已修**（见 §2.5/§2.6） |
| **2** | 木里书屋 巅峰榜单 正文空 | **未复现**：真链路 detail 1928 章 → content 69 段 / 2133 字 / `&nbsp;`=0 | — |
| **3** | 书旗听书用视频播放器 | 引擎下发 `media.format:'audio'` 正确；前端 `isAudio` 只认 `detail.kind==='audio'`（该源 `bookSourceType=0` ⇒ `kind='book'`） | **引擎（前端）已修** |
| **4** | 番茄聚合 exploreUrl | `http://101.35.133.34:5000/` 与 `/api/discover/style` 均 **502**（`upstream connect failed`）⇒ 空 body ⇒ `JSON.parse` 抛 `Unexpected end of JSON input` | 外部服务 |
| **5** | 番茄听书 目录 0 | 详情 API `…/multi-detail/v/` 回 **403「路由已封禁」**（换 book_id 一样）⇒ `bookId` 空 ⇒ 目录 0 章 | 站点封禁 |
| **6** | 恋爱呀 正文大量 `&nbsp;` | 正文链缺上游两步（`HtmlFormatter.formatKeepImg` 的 `(&nbsp;)+`→空格 + `unescapeHtml4`） | **引擎已修** |
| **7** | 爱丽丝 `Malformed URL: undefined/all/order/…` | 源 `GetUL()` = `JSON.parse(source.getVariable()).sourl`，而变量袋里**没有 `sourl`**（只有 `xy*` 表单态）⇒ `undefined` | 源侧（+ 源自己的守卫写错，见 §3.4） |
| **8** | 七猫聚合 3863 章 74.32s | `[wt]` 分段：稳态 `n=1000 total≈24ms`；慢在**并行启动大量 worker 的冷启动 + 排队**（7724 次 worker 往返） | 引擎（已解读，未改） |
| **9** | 搬山人 目录 0 | 源规则 `@css:.chapter_list li.volume_chapter` **过期**（真页面是 `<li>`，引擎实测 79 章）+ 引擎把「命中 0 条」返 `undefined`（键被 `JSON.stringify` 丢掉） | **引擎已修** + 源需改一行 |
| **10** | uu书库 只第一页 100 章 | `java.post` 第三参是 **JSON 字符串**被静静忽略 ⇒ Referer 丢失（**已修**）；但站点按 UA 分流：源里写的移动 UA → **403 错误信封**（不重定向），桌面 UA → **307 → /WAF/VERIFY/CAPTCHA** | 引擎已修 + 站点人机验证 |
| **11** | 番茄短剧 `play?vid=…` 404 | 裸 curl 同样 404（`<title>404 Not Found</title>`） | 站点路由不存在 |

---

## 2. 已修的 5 处（含上游依据）

### 2.1 `#6` 正文实体两步净化（`engine-legado/src/engine.ts`）

上游 `BookContent.kt:252-255` 的顺序是**两步、且分居删标签前后**：

```kotlin
if (content.contains("&")) content = HtmlFormatter.formatKeepImg(content)   // 含 (&nbsp;)+ → 空格
...
if (content.indexOf('&') > -1) content = StringEscapeUtils.unescapeHtml4(content)
```

我们只做了后半段 ⇒ `&nbsp;` 原样活到正文。实测：修复前 2478 字含 **160 处**，修复后 **0 处**
（`tmp/probe-run-643.mjs … full`：1557 字 / `含 &nbsp; = 0 处`）。
测试：`content-entity-decode-643.test.ts`（5 条全绿）。

### 2.2 `#9` 目录「规则在、命中 0 条」必须回 `[]`

`chapters: undefined` 会被 `JSON.stringify` **整个丢掉**（前端拿到 `undefined` 与「源没配目录规则」
无法区分）。改成 `return []`，前端才能提示「配了但命中 0 条」。
测试：`toc-empty-array-643.test.ts`（3 条全绿）。

**源侧仍要改一行**：`@css:.chapter_list li.volume_chapter` → `@css:.chapter_list li`。
取证：同一份 HTML 过引擎自己的 `JsoupDom.select` —— `.chapter_list li.volume_chapter` → **0**，
`.chapter_list li` → **79**（`tmp/r643/css-check.mts`）。

### 2.3 `#10` `java.post/get/head` 第三参是 JSON 字符串（双路径同步）

上游 `JsExtensions.kt:629` `fun post(urlStr: String, body: String, headers: Any?)` 内部
`parseJsRequestHeaders(headers)` —— 源传的是**字符串**。我们当对象用 ⇒ 字符串被静默忽略。
修法：`core/selector/js.ts` 加 `normalizeJsHeaderArg`，`core/sandbox/worker-pool.ts` 加
`__yueduHeaderArg`（**同一个判据两处同步**，L1 与 worker 不能只改一处）。
测试：`js-header-json-643.test.ts`（7 条全绿，含真 HTTP 回显服务断言 Referer / Content-Type / body）。

### 2.4 `#3` 播放器按**内容形态**分流（`apps/web/src/components/ReaderOverlay.vue`）

引擎早就下发 `media.format:'audio'`，前端却只看 `detail.kind`。加 `audioByContent`
（有 audio media 且**没有正文段落** ⇒ 当音频），`isAudio = kind==='audio' || audioByContent`。
`vue-tsc` 干净。

### 2.5 `#1` 渲染层挑战页不再静默（`engine-legado/src/engine.ts`）

`ctx.webRenderer` 返回的 HTML 过一遍 `isChallengePage`，命中打一条 warn。
**本仓自有增强**（上游没有等价日志 —— 它的 WebView 是真 Chrome，CF 非交互挑战通常自己就过了）。
aff 实测输出：

```
[render] 渲染结果仍是过闸/验证页（Cloudflare（Just a moment））⇒ 列表大概率为空：
         https___www.asianfanfics.com · https://www.asianfanfics.com/browse?page=1
```

### 2.6 `#1` 附带查出：**空列表被钉进浏览缓存 120s**（`facade/src/hub.ts`）

`#480` 的 `browseCache` 只排除了「撞盾」（`challenges.length`），没排除「空结果」。
aff 的分类走 `…,{"webView":true}` ⇒ **根本不经过 `ctx.http` 的撞盾闸**（渲染层直接给 HTML）
⇒ `challenges` 恒空 ⇒ 一次 CF 挑战页造成的 `items: []` 被缓存 120s。
实测：盾过了再点分类，**13ms / 0 次网络请求**直接命中空结果，看着像「源彻底坏了」。

修法收在**结果形态**上（不枚举原因）：`items.length === 0` 一律不缓存。
测试：`facade/src/__tests__/browse-cache-empty-643.test.ts`（3 条：空不缓存 / 非空仍缓存 / 空→非空可自愈）。
修复后 aff 连跑两次：8121ms / 5413ms —— **两次都真跑渲染**（不再被空缓存挡住）。


---

## 3. 顺带查清的三件事

### 3.1 `{"webView":true}` 不是缺口（更正上一轮的猜测）

上一轮记过「grep 全仓无消费点」——**错**。`engine.ts` 已有 `wantWebView`（对齐
`AnalyzeUrl.kt:280-290` 的 `option.useWebView()`）与 `ctx.webRenderer` 分支。
aff 的 11 个分类 URL 全带这个尾巴，渲染**真的跑了**（category 5~38s，随 CF 过没过而变）。

顺带发现一个**真实的缺口**（本轮未做，记在这里）：`webView` 分支**不经过 hub 的 antibot 重放**，
而重放用的那套浏览器**曾经成功过一次**（日志 `[hub] antibot-replay：… 渲染 81892 字节` + 回收 cookie 3 条，
那一次分类拿到 **30 条**）。⇒ 下一步应让渲染分支复用同一套「过闸浏览器」，而不是各走各的。

### 3.2 出口请求的默认 UA 已对齐上游（`net/user-agent.ts`，新增）

上游 `java.post/head/connect` 走 `Jsoup.connect()`，jsoup 自带浏览器 UA；`java.ajax` 由
`AnalyzeUrl` 补 `source.getUserAgent()`（`AppConfig.kt:921` 是桌面 Chrome 串）。
我们此前是「源给什么发什么」⇒ 源没写 UA 时出口是 undici 的 **`user-agent: node`**。
现在统一在 `fetchOnceInner` 与 `workerSyncFetch` 两处补缺省（显式给了就一字不改）。
测试：`js-header-json-643.test.ts` 后 3 条。

> ⚠️ **这条不是 `#10` 的真因**。`#10` 的 UA 是**源自己 header 里写的移动 UA**，引擎照发是对的。
> 记在这里是为了避免下一轮再把「`node` UA」当成 `#10` 的结论。

### 3.3 `#10` 的 UA 分流实测（同一份密文、同一个 Referer，只换 UA）

```
UA=Chrome/131 桌面   → 307  Location: /WAF/VERIFY/CAPTCHA?info=…
UA=Chrome/120 桌面   → 307  同上
引擎的 Android 移动 UA → 403  {"code":-1,"msg":"Error","data":[]}  （35 字节，无 Location）
```

⇒ 移动 UA 那条**既没有 3xx 也没有挑战页特征**，撞盾判据一格都进不去。
`#643` 加的另一格判据是「**最终 URL 落在 waf/verify/captcha/challenge 路径段**」
（`facade/src/hub.ts`，`HttpResponse.url` = 重定向后的地址）—— 它只覆盖桌面 UA 那条路。
要真过闸仍需 `#642` 的验证窗。

---

## 3.4 本轮自己踩的测量坑（记一条，别重复）

`tmp/probe-run-643.mjs` 的 `category` 参数用 `arg.split('=')` 取值 ⇒ **值里自带 `=` 就被切碎**：
aff 的 `…/browse?page={{page}}` 被截成 `…/browse?page`（option 尾巴整段丢失）。
于是「带 webView 的对照组」发的其实是**裸 URL**，一度让我以为「静态抓取就有 30 条、渲染才 0 条」。
改成 `indexOf('=')` 切第一个，再用**静态 vs 渲染 的干净对照**（`tmp/r643/aff-ab.mts`）才拿到真结论：
两者**都是** CF 挑战页。⇒ 老规矩：**先证明测的就是那条路**，再比结果。

---

## 4. `#8` 七猫聚合 74.32s 的数据解读

用户贴的 `[wt]` 分段（`YUEDU_DEBUG_WORKER_TIME=1`）：

```
n=50   total=160ms  lib=7.5   ← 换 worker 的冷启动
n=200  total=293ms  run=127 reset=164   ← 冷启动 + reset 占大头
n=1000 total≈24ms   run≈20  reset≈1.6   ← 稳态
```

- 稳态**单次求值 ~24µs**，不快但也不慢；长尾全在**冷启动与回收**。
- `conc=16 · worker=7724` ⇒ 3863 章一共 **7724 次 worker 往返**（每章约 2 次）。
- 慢的根因是「并行拉起大量 worker 的冷启动 + 排队」，不是「单次 eval 慢」。
- 下一步方向（本轮**未做**）：`RECYCLE_AFTER_EVALS=100` ⇒ `n=100` 就换 worker，周期性重建；
  要么放慢回收，要么把「每章 2 次往返」合批成 1 次。

---

## 5. 取证栈（可复核）

| 文件 | 用途 |
|-|-|
| `tmp/probe-run-643.mjs` | 走 `/api/run` 全链（home→category→detail→content），`PICK=` 选分类 |
| `tmp/r643/detail-once.mts` | 进程内单次 detail，打印 `ruleToc` / `keys` / `chapters` / `tocError` |
| `tmp/r643/css-check.mts` | 用引擎自己的 `JsoupDom.select` 对比候选 CSS 选择器 |
| `tmp/r643/render-aff.mts` | 直接跑渲染层，落盘 `aff-rendered.html`（判 CF 挑战页） |
| `tmp/r643/ua-probe.mts` | 用回显服务看 `java.post/get/head/ajax` 的出口头 |
| `tmp/find-sources-643b.mjs` | 按名称/内容定位 sourceId |

复现方式：`PORT=3411 … node apps/desktop/server-bundle.mjs`（独立端口，避免打到用户实例）。

---

## 6. 待用户动作

1. **重启服务**才吃到本轮修复（用户实例 PID 12876 是 23:51 起的，bundle 已 00:28）。
2. `#9` 搬山人：源规则改一行（§2.2）。
3. `#1` aff / `#10` uu书库：需过 CF / WAF 人机验证 —— 等 `#642` 验证窗实机验证。
