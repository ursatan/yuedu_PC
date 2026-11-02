# 2026-11-02-11 · #725 登录头同域门槛 + Regex 列表全匹配（含 `:` allInOne）落库

**日期**：2026-11-02
**编号**：`#725`（收口：第十轮遗留的两套在途改动）
**改动面**：`packages/core`（`net` / `selector` / `__tests__`）· `packages/engine-legado/src/engine.ts` · `packages/engine-rss/src/engine.ts`
**未动**：`data/**` · `scripts/**` · `apps/web/**` · `apps/server/**` · `docs/live/backlog.md`

## 0. 结论（先看数字）

| 事项 | 结果 |
|---|---|
| 登录头同域门槛（`siteDomainOf` / `isLoginHeaderSite` + 各引擎注入点 + `js.ts` URL 管道） | ✅ 入库 · 回归锁 **8/8** |
| Regex 列表全匹配（`regexGroups(all)` 分岔 + `analyze.ts` 四处 `rawJson` 入口） | ✅ 入库 · 回归锁 **6/6** |
| `:` 前缀 allInOne（`splitSourceRule(..., allInOne)`，与列表全匹配同批） | ✅ 入库 · 探针确认单值入口不回归 |

### 「此前只写代码未落库」的来龙去脉

这两套改动是**第九轮（`#716`~`#720`，提交 `3a6d62f`）期间另一路在同一工作区写下的**，不是第十轮产物。

第十轮（`#721`~`#723`，提交 `192e221`）只做 legado 对齐三批。为避免把「别人留下、尚未验证」的 hunk 带进那次提交，
当时用 `git hash-object -w` + `git update-index --cacheinfo` **按内容挑出只含本轮改动的 blob** 暂存
（见 `docs/rounds/2026-11-02-10-legado-batch4-721-723.md` §1 与 §8-2），完整版本留在工作区。

结果是：代码在工作区、`HEAD` 里没有；`git grep HEAD` 当时确认 `isLoginHeaderSite`、`allInOne`、`url?: string` 管道在 `HEAD` 全无。
本轮 `#725` 的职责就是**把这两套补验证、补文档、整文件提交入库**，不再做新功能。

## 1. 工作区归属盘点（提交前）

| 文件 | 归属 | 处理 |
|---|---|---|
| `packages/core/src/net/url-resolve.ts` | 登录头同域门槛 | 提交 |
| `packages/core/src/net/index.ts` | 同上（re-export 两个新函数） | 提交 |
| `packages/core/src/selector/js.ts` | 同上（HTTP 头求值管道加 `url` 参数） | 提交 |
| `packages/engine-legado/src/engine.ts` | 同上（`getSourceHeaders(url)` / 详情请求判定） | 提交 |
| `packages/engine-rss/src/engine.ts` | 同上（`loginHeaders(ctx, url, sourceUrl)`） | 提交 |
| `packages/core/src/selector/regex.ts` | Regex 列表全匹配 | 提交 |
| `packages/core/src/selector/analyze.ts` | Regex 列表全匹配 + `:` allInOne | 提交 |
| `packages/core/src/selector/rule-analyzer.ts` | `:` allInOne（`splitSourceRule` 第三参） | 提交 |
| `packages/core/src/__tests__/login-header-site.test.ts`（untracked） | 登录头锁 | 提交 |
| `packages/core/src/__tests__/regex-list-all-matches.test.ts`（untracked） | Regex 列表锁 | 提交 |
| `apps/web/src/components/ReaderOverlay.vue` · `stores/reader.ts` · `utils/reader-mode.ts` · `apps/web/tests/reader-mode-569.test.ts` | **他人**（`#712` 阅读模式） | **排除** |
| `packages/core/src/site-customize.ts` · `__tests__/site-customize-567.test.ts` | **他人**（`readerModeAppliesTo` 放开 book） | **排除** |
| `data/kv.json.bak718` · `tmp/**` | 备份/探针产物 | **排除** |

四个混合文件（`js.ts` / `analyze.ts` / `rule-analyzer.ts` / `engine.ts`）的未暂存 diff 逐 hunk 核对后**全部属于这两项**，
没有夹带他人改动 ⇒ 本轮按**整文件**提交（不再做 blob 手术）。

### EOL 噪音清理

`analyze.ts` 的 `HEAD` 版本为纯 CRLF，工作区有 21 行 LF-only（新写入块沿用 LF 造成）。
提交前整文件归一为 CRLF：`git diff --numstat` 从 **47/29** 降到 **25/7**，`webJsResult` 处的纯换行差异消失。
（`js.ts` / `rule-analyzer.ts` 本就全 CRLF；`url-resolve.ts` / `regex.ts` / 两个 `engine.ts` 本就全 LF，未动。）

## 2. 登录头同域门槛

### 2.1 上游依据

- `AnalyzeUrl.kt:139-141`：`getHeaderMap(hasLoginHeader && isLoginHeaderSite(mUrl))` —— **登录头只发给源同站请求**；
- `AnalyzeUrl.kt:154-170`：按公共后缀表取 eTLD+1 比源域与目标域，**无法判定时返回 `true`**（保持旧行为，不误拦）；
- `BaseSource.getHeaderMap(hasLoginHeader = false)`：**无 URL 的取头**（脚本 `source.getHeaderMap()`、worker RPC）默认**不含**登录头。

为什么必须做：封面/图床/CDN 多在第三方域，跨域携带 `Cookie`/`Authorization` 会被对方风控拦（实测常见 403），
且等于把登录态外泄给第三方；反过来「同站子域」不能误拦（登录后首页/详情页都在同站）。

### 2.2 实现

| 文件 | 行号 | 改动 |
|---|---|---|
| `packages/core/src/net/url-resolve.ts` | `56` | `MULTI_LABEL_SUFFIXES`（常用多级后缀表，零依赖叶子，不引 `tldts` 以免打进前端 bundle） |
| 同上 | `75` | `siteDomainOf(url)`：先截 `@js:`；非 http(s) ⇒ `null`；hostname 小写 + 去尾点；IPv6/IPv4 整串；多级后缀取三段，否则最后两段 |
| 同上 | `108` | `isLoginHeaderSite(target, source)`：任一侧 `siteDomainOf` 为 `null` ⇒ `true`；否则比较相等 |
| `packages/core/src/net/index.ts` | `1266` | re-export `siteDomainOf` / `isLoginHeaderSite`（保持既导入面，引擎从 `@yuedu/core` 取） |
| `packages/core/src/selector/js.ts` | `819` / `1000` / `1031` / `1188` / `1457` / `1677` / `1699` / `2733` / `3692` / `4349` | 各 HTTP 注入点签名 `defaultHeaders?: (url?: string) => …` |
| 同上 | `841` / `910` / `3163` / `3967` / `4008` / `4758` / `4885` / `5052` | 调用处传 `String(url)` / `spec.url` / `raw` / `u`；`createJsEvaluator.baseHeaders(url?)` 注释改为「同站请求才有的登录头」 |
| `packages/engine-legado/src/engine.ts` | `735` | `getSourceHeaders(url?)`：只有「拿到 URL 且同站」才合并 `__loginHeader`（无 URL 保持上游默认不带） |
| 同上 | `3365` | 详情请求头注入处 `isLoginHeaderSite(url, rule.bookSourceUrl)` |
| `packages/engine-rss/src/engine.ts` | `345` | `loginHeaders(ctx, url?, sourceUrl?)` 首行 `if (!url || !isLoginHeaderSite(url, sourceUrl)) return {}` |
| 同上 | `396` | 调用改 `this.loginHeaders(ctx, r.url, rule.sourceUrl)` |

### 2.3 回归锁 `packages/core/src/__tests__/login-header-site.test.ts`（**8 条**）

`siteDomainOf`：eTLD+1 归并（大小写/尾点/端口）· 多级后缀三段（`com.cn` / `co.uk` / `co.jp`）· IP 整串（含 `[::1]`）·
非 http(s)/相对地址/空值 ⇒ `null` · `https://host@js:'data:…'` 截断后只取 host。
`isLoginHeaderSite`：同站（子域/端口/多级后缀）⇒ `true` · 跨站（CDN/不同 IP）⇒ `false` · 任一侧不可判定 ⇒ `true`。

## 3. Regex 列表全匹配（含 `:` allInOne）

### 3.1 上游依据（`AnalyzeByRegex.kt`）

- `getElements`（`:39-51`）：末级 `do { 收集 group(0..n) } while (find())` ⇒ **每个匹配**一条；
- `getElement`（`:16-22`）：末级只收集**首个匹配**的 `group(0..n)`；
- 中间级（`:24-29` / `:52-57`）：`do { append(group()) } while (find())` ⇒ 所有整匹配拼接后再进下一级。

此前本仓 `regexGetElements` 只返回 `[首个匹配的组]` ⇒ 正则列表**恒 1 条**（目录/搜索少条目），
且把每组 `join('')` 成单串 ⇒ 下游 `$n` 组引用（`#721`）拿不到第 2 组。

### 3.2 实现

| 文件 | 行号 | 改动 |
|---|---|---|
| `packages/core/src/selector/regex.ts` | `41` | `regexGroups(rule, text, all)`：**唯一实现**；`all=false` 末级只取首个，`all=true` 收集全部；空匹配 `lastIndex++` 防死循环；中间级拼接全部整匹配 |
| 同上 | `83` / `88` | `regexGetElements` ⇒ `regexGroups(…, true)`；`regexGetElement` ⇒ `regexGroups(…, false)` |
| 同上 | `93` | `regexGetString` 改为 `(regexGetElement(rule, text)[0] ?? []).join('')`（单值入口语义不变） |
| `packages/core/src/selector/analyze.ts` | `14` | import 增 `regexGetElement` |
| 同上 | `1483` / `1812` | 两处 `splitSourceRule(ruleStr, this.isJson, true)`（只有 `getElement`/`getElements` 传 `allInOne`） |
| 同上 | `1512` / `1550` / `1843` / `1905` | 四处 `rawJson ? regexGetElement(...) : regexGetElements(...)`；列表保留捕获组，`rawJson` 单值仍 `join` |
| `packages/core/src/selector/rule-analyzer.ts` | `293` | `splitSourceRule(ruleStr, isContentJson = false, allInOne = false)` |
| 同上 | `296-299` | `allInOne && ruleStr.startsWith(':')` ⇒ 置位并 `start = 1`（剥 `:`） |
| 同上 | `311` | `pushRuleText` 内整段按 `mode:'Regex'` 入列（对齐上游 `SourceRule(tmp, Mode.Regex)`） |

### 3.3 `:` allInOne 与「列表全匹配」共同生效时的单值入口核验

上游 `splitSourceRule` 的 `allInOne` 只在 `getElement`/`getElements` 传 `true`；`getString`/`getStringList` 传 `false`。
本仓同口径，探针（`tmp/` 临时文件，跑完即删，未入库）实测：

| 入口 | 规则 `:<a href="([^"]+)">([^<]+)</a>` | 结论 |
|---|---|---|
| `getElements` | **3 条**，每条含捕获组 `[整段, /1, 一]` … | `:` 剥离 + 列表全匹配同时生效 |
| `getElement` | `["<a href="/1">一</a>/1一"]`（首条、拼接） | 单值口径不变 |
| `getStringList` | **0 条** | `allInOne=false` ⇒ `:` 不剥离，行为与改前一致（不回归） |
| `getString` | `""` | 同上（单值入口未受影响） |

即：新增能力只开在列表入口；`getString`/`getStringList` 仍是原路径。

### 3.4 回归锁 `packages/core/src/__tests__/regex-list-all-matches.test.ts`（**6 条**）

`regexGetElements` 末级 3 条全匹配 · `regexGetElement` 只首条（与列表分岔）· `regexGetString` 首条拼接 ·
中间级 `&&` 先拼全部整匹配 · 空匹配不死循环（`x*` 于 3 字符串 = 4 条）· 无匹配 ⇒ 空列表。

## 4. 验证

| 命令 | 结果 |
|---|---|
| `pnpm -r typecheck` | ✅ 全包通过（core / engine-legado / engine-rss / facade / apps/web / apps/server 均 `Done`，`error TS` 0 条） |
| `login-header-site.test.ts` | **8 pass / 0 fail** |
| `regex-list-all-matches.test.ts` | **6 pass / 0 fail** |
| `get-element-vs-elements.test.ts` | **7 pass / 0 fail** |
| `self-closing-diff.test.ts` | **5 pass / 0 fail** |
| `placeholder-binding.test.ts` | **7 pass / 0 fail** |
| `pnpm --filter @yuedu/core test`（全量） | 见 §4.1 |
| `pnpm --filter @yuedu/engine-legado test` | 见 §4.1 |
| `pnpm --filter @yuedu/engine-rss test` | 见 §4.1 |

### 4.1 全量结果

| 包 | 结果 | 耗时 |
|---|---|---|
| `packages/core` | **1254 tests / 1254 pass / 0 fail** | 427.1s |
| `packages/engine-legado` | **303 tests / 303 pass / 0 fail** | 251.8s |
| `packages/engine-rss` | **135 tests / 135 pass / 0 fail** | — |

新锁在全量里确实执行（TAP 中 `ok 618 - siteDomainOf…` 起为 `login-header-site` 8 条，随后 `regex-list-all-matches` 6 条）。

## 5. 改动文件清单

| 文件 | +/−（相对 `192e221`） | 要点 |
|---|---|---|
| `packages/core/src/net/url-resolve.ts` | +77 | `siteDomainOf` / `isLoginHeaderSite` / 多级后缀表 |
| `packages/core/src/net/index.ts` | +1/−1 | re-export 两个新函数 |
| `packages/core/src/selector/js.ts` | +22/−22 | HTTP 头注入点加 `url` 参数（L1 + worker RPC + TTF） |
| `packages/core/src/selector/regex.ts` | +45/−26 | `regexGroups(all)` 唯一实现 + 单值/列表分岔 |
| `packages/core/src/selector/analyze.ts` | +25/−7 | 四处 `rawJson` 分岔 + 两处 `allInOne=true`（EOL 已归一 CRLF） |
| `packages/core/src/selector/rule-analyzer.ts` | +16/−1 | `splitSourceRule(..., allInOne)` |
| `packages/engine-legado/src/engine.ts` | +21/−5 | `getSourceHeaders(url)` + 详情请求同站判定 |
| `packages/engine-rss/src/engine.ts` | +8/−4 | `loginHeaders(ctx, url, sourceUrl)` |
| `packages/core/src/__tests__/login-header-site.test.ts` | 新增 · 8 条 | 登录头同域锁 |
| `packages/core/src/__tests__/regex-list-all-matches.test.ts` | 新增 · 6 条 | Regex 列表全匹配锁 |
| `docs/rounds/2026-11-02-11-login-header-regex-list-725.md` | 新增 | 本文 |

## 6. 结案与 backlog 合并建议（交总控，**未直接编辑** `docs/live/backlog.md`）

```
#721 → 结案：$n 捕获组引用（group 片段）落地，8 条锁；`##` 替换串不回归。
     证据：docs/rounds/2026-11-02-10-legado-batch4-721-723.md · 提交 192e221
#722 → 结案：@webjs: 走渲染通道（ctx.renderHtmlScript），不可用降级空串 + @webjs degraded，3 条锁。同上。
#723 → 结案：第 4 批 JS 面（refreshBook*/getSource/getTag/canOpenSourceUi/getVerificationCode），L1+worker 双路，5 条锁；
     parity 文档 273-279 行修正。同上。
#724 → 停手待拍板：contentBatch / maxBatchSize / java.cacheContent 语料 763 源 0 命中；推荐不做（选项 A）。
#725 → 结案：登录头同域门槛（siteDomainOf/isLoginHeaderSite + 三引擎注入点 + js.ts URL 管道，8 条锁）
     + Regex 列表全匹配 + `:` allInOne（regexGroups 分岔 / analyze 四处 / splitSourceRule 第三参，6 条锁）。
     证据：docs/rounds/2026-11-02-11-login-header-regex-list-725.md（与本条同提交）
DOM 自闭合（审计称 #188「未实现」）→ **审计误判**：已实现于 dom/index.ts（VOID_TAGS :74 / expandSelfClosing :83 /
     parseHtml 单一出口归一 :192-198），无需新编号。
```
