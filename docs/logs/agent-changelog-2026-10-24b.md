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


---

## 16 · `#605` `java.net.URL` + `HttpURLConnection`（含类桥对表）

### 先对表：语料类名 × 已实现类

方法（可复用）：从 `data/sources/book-482` + `imported-sources.json` 抓全部 `Packages.<pkg>.<Class>`，
截到「类」这一级；再用**运行时遍历** `makeJavaPackages()` 的 own keys 得到「真实现」集合
（走 Proxy 兜底的假类不会出现在 own keys 里）⇒ 差集即缺口，按「涉及源数」排序。

结果：本仓 128 条已实现路径、语料引用 72 个类、**缺口 33**。Top（源数）：

| 类 | 源数 | 结论 |
|---|---|---|
| `org.jsoup.Jsoup` | 12 | **误判**（jsoup 桥由 `withOrgPackage` 挂，不在 `makeJavaPackages` 里） |
| `java.io.BufferedReader` / `InputStreamReader` | 7 | 宿主有（`makeIoNs` 之前没合并流面）→ 本轮补上；worker 本来就有 |
| **`java.net.URL`** | 6 | ★ 本轮主角（`openConnection`） |
| `java.lang.StringBuilder` | 5 | 上游有，但语料里只做字符串拼接 ⇒ 不优先 |
| `java.math.BigInteger` | 4 | 上游有；语料用于 RSA 分块，收益低（已有 `BigInteger` 的替代路径） |
| `javax.net.ssl.SSLSocketFactory` / `java.net.InetAddress` / `Socket` | 4 | 同步 TCP 在服务端做不了（Node 的 net 是异步）⇒ **有意不实现**（不编造「延迟 0ms、ok=true」） |
| `cn.hutool.*` / `io.legato.kazusa.*` | 4/5 | 第三方 App 的库，**上游也没有** ⇒ 不实现 |

> 另有 33 个里的 `java.net` / `java.util.concurrent`（2 源）是正则截断产生的命名空间误报。

### `java.net.URL` + `HttpURLConnection`（上游是真 JDK 类）

番茄系与花花短剧**不用 `java.ajax`**，而是手写 HTTP 客户端：

```js
var c = new Packages.java.net.URL(url).openConnection();
c.setRequestMethod('POST'); c.setDoOutput(true);
for (var k in headers) c.setRequestProperty(k, headers[k]);
c.setConnectTimeout(20000); c.setReadTimeout(25000);
var os = c.getOutputStream(); os.write(bytes, 0, bytes.length); os.flush(); os.close();
var code = c.getResponseCode();
var is = (code >= 400) ? c.getErrorStream() : c.getInputStream();
var enc = String(c.getHeaderField('Content-Encoding') || '');
if (enc.indexOf('gzip') >= 0) is = new Packages.java.util.zip.GZIPInputStream(is);
var rd = new Packages.java.io.BufferedReader(new Packages.java.io.InputStreamReader(is, 'UTF-8'));
while ((line = rd.readLine()) != null) sb += String(line);
```

本仓此前 `java.net` 整棵树落兜底 Proxy ⇒ `openConnection is not a function`。

新增 `selector/java-net.ts`（宿主，`wireJavaNetTransport` 注入传输）+ worker 侧 `__yueduOpenConnection`
（走 `rpc('http')`）。**四条 JDK 硬语义**都照做并锁进测试：

1. `openConnection()` **不发请求**，`getResponseCode()/getInputStream()/connect()` 才发（否则 set 系列无意义）；
2. **≥400 时 `getInputStream()` 抛**，错误体只能从 `getErrorStream()` 取；
3. `getPort()` 未显式给时 **-1**，`getDefaultPort()` 才是 80/443；
4. `BufferedReader.readLine()` 末尾返回 **null**，且 CRLF 可切、以换行结尾不多给空行。

另：两侧都**强制 `Accept-Encoding: identity`** —— 本仓的流是**文本**面（curl / SAB worker / rpc 回来的都是
已解码字符串），让站点压缩等于把二进制塞进 utf8 解码器。`GZIPInputStream` 仍实现（非 gzip 原样透传），
因为源会**无条件包一层**（`enc.indexOf('gzip')>=0` 只是它的判断，写的源未必靠得住）。

**实机（`v661.json`）**
| 源 | r2 | 现在 |
|---|---|---|
| 花花短剧APP | `.openConnection is not a function` | **全链路通**（search 50 / detail 45 / toc 45） |
| 🍅番茄漫画(APP) | 同上 | 该错消失，前进到源自己的业务错误「设备池为空」（设备注册被风控，非 API 缺失） |
| 🍅番茄小说(APP) | `NOT_A_FUNCTION` | search 10；detail 仍是 `NULL_DEREF`（源内另一处，未定位） |

测试：`java-net-605.test.ts` **5/5**（URL getter / 惰性发送 + POST body + header / ≥400 抛 / gzip / readLine）。
