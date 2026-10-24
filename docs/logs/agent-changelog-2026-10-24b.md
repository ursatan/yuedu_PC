# 变更日志 · 2026-10-24（续）

> 前序见 [`agent-changelog-2026-10-24.md`](agent-changelog-2026-10-24.md)（第一百一十三~十六批，已满 12000 上限）。
---

## 15 · `#606` importScript 拉取 + `#604` 三个 API（openUrl / downloadFile / ajaxTestAll）

按用户指定的顺序：`#606` → `#604` → `#605` → 141 抽样。本节是两个已结的部分。

### `#606`：qyyuapi 系 jsLib/importScript —— 一条链上叠了 **5 个**缺陷

一开始以为是「站点挂了」。查上游 `SharedJsScope.evaluateJsLib`（`:231-276`）与 `JsExtensions.kt:455-493`
之后逐个剥开，**五个都是本仓缺陷**，每个都会单独让整条链断掉：

| # | 缺陷 | 证据 | 修法（对齐上游） |
|---|---|---|---|
| ① | **中文 URL 没 percent-encode 就交给 curl** | 同一条 `…/sy/js/G站漫画/jsLib.js`：原样 `http_code=000`（0 字节，等满超时）；编码后 `200 / 42618B` | 新增 `net/url-resolve.ts:encodeUrlForCurl`（按 okHttp `HttpUrl.canonicalize`：保留合法 `%XX`、只编码非 ASCII/空格）。两处 curl（`curlSyncFetch` + `engine-legado` 的 jsLib 下载）共用一份 |
| ② | jsLib 下载超时 **20s** | 上游 `HttpHelper.kt:61-62` 是 `readTimeout(60)/callTimeout(60)`；站点实测 25~30s 才吐完 | `--max-time 60`；另加 **5 分钟负缓存**（失败 URL 不再被一次请求内的 4 次 `makeEnv` 反复重下，实测阻塞从 76s 降到一次） |
| ③ | jsLib 下载失败**完全静默** | 失败只 `return null`，症状表现为「函数未定义」，被误判成源缺陷 | `warnOnce` 带 curl 退出码（28=超时/6=DNS/7=连接）与 stderr 尾部 |
| ④ | 宿主 http rpc 失败**静默压成空 body** | `catch { return {body:''} }` ⇒ 上层只看到「内容获取失败或者为空」 | 每 URL 一次 `[rpc-http]` 留痕，带 `name/message/cause.code`（`fetch failed` 之外的真实原因） |
| ⑤ | **失败路径不落盘源缓存** | `persistSourceState` 只在成功 return 前调 ⇒ 一次 RULE_PARSE 就把刚下好的 180KB common.js + 42KB jsLib 全丢，下次从零再下 | 三个 action 的 `catch` 里补 `persistSourceState`（上游 ACache 是**下载即写**，与业务成败无关） |

另：宿主 http rpc 的超时 `8s → 60s`（对齐上游 `readTimeout`）。安全性有保证 —— worker 侧
`beginHostWork/endHostWork` 会把宿主 RPC 耗时「还」给 JS 预算，不会误报 `JS_TIMEOUT`。

**残留（不是缺陷）**：qyyuapi 站点此刻单文件要 25~70s，而 `Reload(url)` 的字面语义就是
**每次强制重新加载**（不吃缓存），叠加「一次 search 要拉 4~6 个远端 js」⇒ 第 3 层缺口是
**行动总预算 60s**（`hub.timeoutMs`，对齐上游 *单请求* `callTimeout`）被多个慢请求累加吃满。
这不是引擎 bug（上游单请求 60s、无行动预算），要么放宽行动预算，要么等站点恢复。
现状：G社漫画/包子漫画 search **30 条**（`#606` 前后是 `RULE_PARSE` 0 条）。

### `#604`：补 3 个 API（都是上游正式版有的）

| API | 语料 | 上游 | 实现要点 |
|---|---|---|---|
| `openUrl(url, mime?)` | 22 源 | `JsExtensions.kt:1239-1269` | 超长 `require` 抛错；**UI 不可用静默 return**（源普遍 `try{…}catch` 改按钮文案，抛错反而显示失败）；落地走 `browser` 通道 |
| `downloadFile(hex\|data:, url)` / `(url)` | 4 源 | `:518-570` | 文件名 `<md5Encode16(url)>.<type>`，`type` 取 `,{"type":"html"}` 选项（**不是**后缀，千白羽/番茄短剧都靠它）；三形态（两参 / `data:` 内联 / 单参下载）；内容存文件层为 data URL（二进制不丢），并写别名键让 `readTxtFile(rel)` 命中 |
| `ajaxTestAll(list, timeout, skip?)` | 2 源 | `:219-234` | 返回 `StrResponse[]`，失败项**保留**（不改下标语义）；⚠️ 语料里它是「Sigma 版特性探测」（`typeof java.ajaxTestAll === 'function'`），**上游正式版也有**，所以实现才是与上游一致 |

三处落点：宿主 `javaScope`、worker 桩（rpc 回宿主，判据不复制）、`hostRpc` 的 scriptFile 分支。
新增回归 `java-bridge-604.test.ts` **7/7**（含「空地址不开窗」「超长必抛」「hex 与 data: 两形态」「worker 三个都在」）。

**实机（`v641.json`，PROFILE=night）**
| 源 | r2 | 现在 |
|---|---|---|
| 🔞兽人小说站 | search 2 / detail **0** | **全链路通**（search 2 / detail 1 / toc 1 / content 6）—— `ajaxTestAll` 探测生效 |
| 🍅番茄短剧·漫剧(APP) | `d.update is not a function` | search 2 / detail 140 / toc 140（content 404 是站点接口，另计） |
| 千白羽论坛 | search 超时 0 条 | search 3 / detail 1 / toc 1 |
| 🔞 Linpx · 🔍找书啦 | 全链路通 | **不倒退**（content 48 / 17） |

### `#606` URL 编码的一个反例（避免了二次编码）

第一版直接 `encodeURI`，被回归测试抓住：`encodeURI` 会把已编码的 `%E7` 变成 `%25E7`
（二次编码 ⇒ 打到不存在的地址）。语料里两种形态同时存在，所以必须**按 `HttpUrl.canonicalize`
逐字符处理**：合法 `%XX` 原样保留（只统一大写），其余非 ASCII/空格才编码。
`curl-url-encode-606.test.ts` 5 条锁住这条（含「同一 URL 过两遍结果不变」）。
