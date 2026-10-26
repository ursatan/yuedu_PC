# `#644` 用户实测 6 条（第 14 轮）

> 2026-10-27 凌晨 · 用户提交 6 条（发现页 → 书源）。
> 本轮同时**更正了上一轮（`-26-14`）的三条误判** —— 都写在 §3，不回改旧文件（旧 rounds 只追加）。

---

## 0. 一句话结论

6 条里 **2 条是真引擎缺陷并已修**（`#1` CSS 选择漏根、`#3` GET 带请求体），
**1 条本轮连带修好**（`#5` aff 不起 chromium ＝ 空结果被缓存钉住），
**3 条是站点/外部服务侧**（`#2` 木里书屋游客限读、`#4` uu书库 WAF 人机验证、`#6` 爱丽丝源自己的变量袋缺键）。

---

## 1. 逐条结论

| # | 现象 | 真因（取证） | 归属 |
|-|-|-|-|
| **1** | 搬山人 正文 `RULE_PARSE@parse · 没有取得网页` | 源正文规则用 `java.getElements('@css:html')` 判「网页到手没」；我们的 CSS 走 `querySelectorAll`，**只搜后代、不含根自身** ⇒ 恒 0 ⇒ 源抛自己的错 | **引擎已修** |
| **2** | 木里书屋 正文为空 | 章节 API 回 **`{"ok":false,"need_login":true,"guest_remaining":0,"free_chapters":3}`** —— 游客每天限读 3 章、已用尽（裸 UA 直接 403） | 站点侧 |
| **3** | 木里聚合 `NETWORK@request · Request with GET/HEAD method cannot have body.` | 源在 URL 选项里写了 `{"method":"GET","body":"…","headers":{…}}`；我们把 `body`（空串）原样递给 fetch ⇒ undici 抛。上游 `AnalyzeUrl.kt:302-320` 的 `else` 分支**压根不取 body** | **引擎已修** |
| **4** | uu书库 目录只有第一页 100 章 | 站点按 UA 分流：源 header 的移动 UA → 403 错误信封；桌面 UA → 307 `/WAF/VERIFY/CAPTCHA` ⇒ 必须过人机验证 | 站点侧（引擎侧 Referer 已在 `#643` 修好） |
| **5** | aff 未起 chromium，分类无卡片 | **空列表被 `browseCache` 缓存 120s**（`#643` §2.6 已修）⇒ 修好后 chromium **真的起来了**（3918ms），但站点挂 **Cloudflare**，渲染结果仍是 `Just a moment…` | 引擎已修 + 站点盾 |
| **6** | 爱丽丝 `Malformed URL: undefined/all/order/…` | 源 `GetUL()` = `JSON.parse(source.getVariable()).sourl`，变量袋里**没有 `sourl`**（只有 `xy*` 表单态遗留） | 源侧 |

---

## 2. 已修的三处（附上游依据）

### 2.1 `#1` CSS 选择要**含根自身**（`core/selector/jsoup-select.ts`）

`selectJsoup` 的注释原本写着「与 `Element.select` 一致，不含自身」—— **这句是错的**。
真 jsoup 的 `Element.select(query)` = `Selector.select(query, this)`，内部
`NodeTraversor.traverse(root)` **从 root 自己开始** ⇒ `doc.select("html")` 命中 1。

我们把 jsoup 语义套在 DOM 的 `root.querySelectorAll()` 上，它只搜后代 ⇒ 恒 0。
于是搬山人正文规则里那句 `if (documents.size() === 0) throw new Error('没有取得网页，请刷新本章')`
被触发 —— **看着像「站点挂了」，其实是我们少一格**。

修法：`querySelectorAll` 结果**前面补上「自身是否命中」**；判据刻意在 `rootMatches`
里收窄成「**裸标签选择器**」（`html`/`body`/`div`…），并且**只对真元素判定**
（`nodeType === 1`）⇒ 字符串包装不会被迫 `parseHtml`（那段每次求值约 2MB，见 `#198`）。

同步删掉 worker 侧两处**手工补根**的补偿代码（`__yueduDomElement` 与 `__yueduDocument`
的 `getElementsByTagName`）—— 以前靠它对齐，现在补两遍会算成 2 个
（回归锁 `#523` 当场抓到：`worker=2 / L1=1`）。

### 2.2 `#3` GET / HEAD 不带请求体（`core/net/index.ts` + `core/net/sync-fetch-worker.ts`）

上游 `AnalyzeUrl.kt:302-320`：

```kotlin
when (method) {
    RequestMethod.POST -> body?.let { … }     // 只有 POST 取 body
    else -> { /* 改去拆 URL 的 query */ }
}
```

我们此前一律把 `body` 递给 fetch ⇒ undici 抛
`Request with GET/HEAD method cannot have body.` ⇒ 整条规则 502。
现在两个出口点（`fetchOnceInner` / `workerSyncFetch`）统一：`method !== 'POST'` 就丢掉体。

### 2.3 `#5` 空列表不入浏览缓存（`#643` §2.6，已随本轮 bundle 生效）

aff 分类 11 个 URL 全带 `,{"webView":true}`，请求**不经** `ctx.http` 的撞盾闸
⇒ `challenges` 恒空 ⇒ 一次 CF 挑战页造成的 `items: []` 被缓存 120s
⇒ 用户表现为「chromium 都没起、一直 0 卡片」。修复后实测 chromium 正常启动。

---

## 3. 更正上一轮的三条误判（★ 重要）

| 上一轮说法 | 更正后 |
|-|-|
| 「`{"webView":true}` 全仓无消费点」 | **有**。`engine.ts` 的 `wantWebView`（对齐 `AnalyzeUrl.kt:283`）＋ `ctx.webRenderer` 分支，aff 的分类确实走了渲染 |
| 「搬山人源选择器是 `li.volume_chapter`」 | 现象对，**出处判断反了**：规则不在 `data/sources/book-482/*.json`，而在**用户覆盖层** `data/imported-sources.json`（引擎优先用它）。改源要改覆盖层那一条 |
| 「`#10` uu书库：Referer 丢失是主因」 | Referer 确实丢了、也已修好；但**真因是站点按 UA 分流**（源 header 写的是移动 UA）。见 §2.3 的实测对照 |

**本轮自己又踩了一次测量坑**（与 `#643` §3.4 同类）：`tmp/probe-run-643.mjs` 的 `category` 参数
用 `arg.split('=')` 取值，URL 里自带的 `=` 会把值切碎 ⇒ 「带 webView 的对照组」实际发的是裸 URL。
已改成 `indexOf('=')` 切第一个；真结论改用 `tmp/r643/aff-ab.mts` 的「静态 vs 渲染 同一份 URL 双测」。

---

## 4. 关键取证

**① CSS 含根**（`tmp/r643/bridge-direct.mts`）
```
@css:html                    → 1   （修复前 0）
@css:body                    → 1
@css:.chapter_content_box    → 1
```

**② uu书库 UA 分流**（同密文、同 Referer，只换 UA）
```
UA=Chrome/131 桌面   → 307  Location: /WAF/VERIFY/CAPTCHA?info=…
UA=Chrome/120 桌面   → 307  同上
引擎的 Android 移动 UA → 403  {"code":-1,"msg":"Error","data":[]}  （35 字节，无 Location）
```
⇒ 移动 UA 那条**既无 3xx 也无挑战页特征**，撞盾判据一格都进不去；要过闸只能靠 `#642` 验证窗。

**③ 木里聚合外部 API 回空体**
```
curl 'https://reading.snssdk.com/reading/bookapi/new_category/landing/v/?…version_name=6.9.1.32'
→ status=200 size=0     （源规则 `JSON.parse(result)` 因此抛 Unexpected end of JSON input）
```

**④ 木里书屋站点限读**
```
带源 UA → 200 {"ok":false,"need_login":true,"guest_remaining":0,"free_chapters":3}
裸 UA   → 403
```

**⑤ aff 渲染留痕生效**（本轮新增）
```
[render] 渲染结果仍是过闸/验证页（Cloudflare（Just a moment））⇒ 列表大概率为空：
         https___www.asianfanfics.com · https://www.banshanren.com/browse?page=1
```

---

## 5. 测试与回归

新增 `core/src/__tests__/get-body-and-css-root-644.test.ts`（6 条：CSS 含根 / 后代不重复 /
`clone()` 可用 / 克隆体独立 / GET·HEAD 丢体 / POST 保体 / 默认 UA 非 node）。

三包全量：core **1102** / engine-legado **275** / facade **105** 全绿；
`tsc --noEmit`（core/engine-legado/facade）+ `vue-tsc` 干净；`check:docs` 0 超标。

---

## 6. 待用户动作

1. **重启服务**吃本轮修复（bundle 已重打，用户实例早于 bundle）。
2. `#2` 木里书屋：登录后不限（站点规则，非引擎）。
3. `#4` uu书库：过一次 WAF 人机验证（等 `#642` 验证窗）。
4. `#6` 爱丽丝：源需在变量袋里补 `sourl` 键（源作者侧）。
