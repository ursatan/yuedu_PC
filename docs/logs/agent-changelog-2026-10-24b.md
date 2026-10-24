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


---

## 17 · `#607` jsLib 时序（真因不是时序）+ `#608` 行动预算

### `#607`：从「data is not defined」挖到「jsLib 不落盘」

现象：包子漫画/G站漫画 explore home 报 `RULE_PARSE:NOT_DEFINED:data is not defined`，看着像
「jsLib 没就绪就用」（时序问题）。实机取证（`action=home` + `YUEDU_DEBUG_JS_FAIL=1`）发现真因是：

```
[legado] jsLib 远端下载失败：…/jsLib.js · 耗时 60185ms · curl exit=28（508 bytes received）
[legado] jsLib 远端下载失败：…/js/common.js · 耗时 60179ms · curl exit=28（150897 bytes received）
[hub] 动作总耗时超 120000ms 上限，提前返回错误
[legado] exploreUrl 脚本执行失败：Reload is not defined
```

⇒ **不是时序**：qyyuapi 此刻半死（收到 508 字节后卡住），本仓 jsLib 下载是**同步 curl、60s/库、只存进程内 Map**，
两个库 = 120s，正好吃光行动预算，规则连 `Reload` 都没定义。

对照上游 `SharedJsScope.evaluateJsLib`（`:231-260`）：下载**写进 ACache 磁盘缓存** ⇒ 一个源只慢一次。
本仓的移植缺失就是**没有磁盘缓存**。

**修法（三件，全有测试锁）**
1. **`primeJsLibCached`（新增，`#607`）**：action 入口处（`primeSourceState` 之后）**异步**把 jsLib 灌进
   `内存 → 磁盘 → 网络` 三处。用 `ctx.http`（异步，不阻塞事件循环），按剩余预算裁剪超时（单库 ≤25s）；
   落盘键 `jslib:<md5(url)>`（与上游 ACache 文件名同算法）。5 条回归锁住：首次下载+落盘 /
   **磁盘命中不发请求** / 失败不写盘（不能把一次失败固化成永久空）/ 映射表多库 / 内联不下载。
2. **同步 curl 兜底超时 60s → 8s**：正常路径已被异步 prime 覆盖，兜底绝不能再吃预算。
3. **失败显式化**：`Reload is not defined` 现在会追加
   `（该源 jsLib 未加载成功：包子漫画/jsLib.js、js/common.js —— 源内 Get/Map/Reload 等会未定义…）`，
   并且**发现页路径也带 hint**（它把错误变成一条 ERROR 分类，原本不经 RULE_PARSE 包装）。

**实机效果**：包子 home 首次 120s → **25.7s**、二次 **0.38s**（负缓存 + 不再重复下载）。
站点恢复后第一次就能落盘、之后永久秒开。

### `#608`：行动预算 vs 上游「单请求 60s」

上游只有**单请求** `callTimeout=60s`（`HttpHelper.kt:62`），**没有**「一次动作」的总预算 —— 所以慢源在 App 里会一直转圈。本仓为了「HTTP 请求必须有界」设了 `runTimeoutMs`（默认 120s）。

两个真问题：
1. **超预算错误是对象 input**（`{runTimeout:true,…}`），而前端 `apps/web/src/api.ts:626` 只渲染
   `typeof detail.input === 'string'` ⇒ 用户只看到「请求失败」，看不出是预算用尽。改成可读中文长句，
   并说明「上游没有这道闸、可用 `YUEDU_RUN_TIMEOUT_MS` 调整」。
2. 不可配 ⇒ 加 env `YUEDU_RUN_TIMEOUT_MS`（毫秒）。3 条回归锁：超预算→NETWORK@request 且 input 是字符串 /
   预算内正常返回 / 缺省 120s。

结论：这不是 bug，是**产品取舍**（取舍本身写进了错误文案，用户能自己调）。

## 18 · legado 全功能比对（两份源码调研 + 编号化清单）

用户要求「从引擎到功能做一次详细评估」。做法：两个调研 agent 分别啃上游**引擎内核**与**引擎外功能面**，
再拿本仓 `packages/*` + `apps/*` 的模块清点逐项对表。产物 `docs/live/legado-parity-2026-10-24.md`
（7 节比对表 + 编号化任务清单 + 优先级结论）。要点：

- **状态四分类**：✅ 已实现 / 🔨 需要做 / ⛔ 做不了（Android 端能力）/ ➖ 不需要（产品取舍）；
  每项再标端属性（🖥 仅浏览器 / 💻 仅 PC/服务端 / 🌐 两端）。
- **引擎侧还欠的「根」只有一个**：`#611`「每次求值独立 isolate」。上游 `getShareScope()` 每次新建
  `ScriptBindings` 再 `chainTo`（父可读、写落本层）；本仓 L1/worker 复用宿主作用域，`#595`/`#601`/`#602`/`#606`
  全是止血（shim / 内置名名单 / 名单下发 / 编码），没有从根上避免污染。
- **安全两项**：`#612`（Rhino ClassShutter 敏感类可达面审计：反射/Process/File/System）、
  `#616`（登录态 cookies.json 明文落盘，上游是 AES 加密存 CacheManager）。
- **明确不做**：Sigma 私有 API（openVideoPlayer/setWebCookie/refreshExplore）、MCP、自动任务调度、
  墨水屏、媒体按键/磁贴、`androidId`、Canvas 分页 1:1 复刻（Web 有更好形态）。
- **端能力做不了**：前台服务/通知、SAF、ContentProvider（已转 REST）、系统 TTS（已用 Web Speech/HTTP TTS）。
- **13 个编号任务**（`#611`~`#623`）按「一处修带多个源 + 安全优先 + 端匹配」排序，
  详见比对文档 §8。下一轮建议从 `#611`（架构根）与 `#612`/`#616`（安全）开工。

## 19 · `#611` step1：求值作用域 chainTo 化（架构根，第一步）

**上游依据**：`modules/rhino/.../ScriptBindings.kt:32-46` 的 `chainTo` —— jsLib 求值进**独立 bindings**，
规则求值 `bindings.chainTo(sharedScope)` ⇒ **父层可读（jsLib 走原型链）+ 写只落本层**。
本仓旧行为是「jsLib 顶层声明直接写**真 `globalThis`**」，这正是 `#595`/`#601`（65 源）的架构性根因；
现在的 `new.target` 双语义 shim 只是把「顶掉」换成「挂影子」，**污染仍在**。

**step 1 只做最小可回退的一步**（按文档 §12 的建议顺序）：
1. `hoistStmts(names, target='globalThis')` 新增挂点参数 ⇒ jsLib 的声明改挂它自己的 `__yueduLibScope`；
2. 规则求值层 `Object.create(libScope)` 当**本层**（写落本层、读走原型链），并把绑定 `Object.assign` 进本层
   —— 因为 `this` 从 `globalThis` 换成本层对象后，`this.getHeaderMap()` 走的是**属性查找**，
   不查作用域链，少了这一步 `this.*` 全 undefined（这一步是踩出来的）；
3. `collect` 里内置名改收 `__yueduLibScope[n]`（本次刚挂的 shim），保住「`new Map` 原生 / `Map(x)` 源库」双语义。

**开关**：`YUEDU_JS_CHAINSCOPE=1`，**默认关**（`#491` 纪律：核心 eval 路径必须可回退）。
护栏＝core 全量在「开 / 关」两种模式**各跑一遍**（`chain-scope-611.test.ts` 4 条：旧行为不倒退 · 新语义成立 ·
`Map` 双语义 · 绑定可见）。step 2 = worker 侧同语义 + 真源码验收后翻默认。

## 20 · `#612` ClassShutter 敏感类可达面审计（含一份探针取证）

不靠读代码猜，写探针用**真求值器**问「脚本能碰到什么」（`tmp/probe-612-reach.mts`）。两个结论：

- **`Packages.*` 侧没有可利用面**：`Runtime`/`ProcessBuilder`/`Class`/`File`/`nio.file`/`javax.script`/`dao`
  全部 `undefined`（与上游「不可见」一致）。唯一**偏离**是 `Packages.com.script.ScriptEngine` ——
  上游整包被挡，本仓因为「未知路径兜底成空串」变成**可调用**。
- **Node 宿主侧才是真缺口**：`process` / `Buffer` / `Function` / `globalThis` / `global` **可达**；
  但 `require` / `module` / `__dirname` / `process.mainModule` **全不可达** ⇒ `child_process` 拿不到 ⇒ **无 RCE**。
  残留：`process.exit()`（打挂宿主进程，DoS）、`process.env`（读环境变量）。

修法＝把上游 `RhinoClassShutter.kt:47-191` 的 **49 个全名 + 16 个包前缀**移植成
`packages/core/src/selector/java-shutter.ts`（单一来源），宿主 `java-bridge` 与 worker `worker-pool`
**两侧都接**（worker 源码是字符串 ⇒ 用 `shutterLiterals()` 内联成字面量，与 `JSON_MAP_METHODS_SOURCE` 同手法）；
`System` 的 `load`/`loadLibrary`/`exit` 挂**显式抛错桩**（原来只是 `is not a function`，归因时看不出是「被禁」）。

残留面立 **`#624`**：在 `with(__s)` 仿真沙箱里做名字遮蔽是打地鼠（`globalThis.process`、
`Function('return process')()` 都绕得开），真关死必须 `node:vm` 独立上下文 —— 与 `#611` 同族。
当前缓解＝书源默认跑 worker（`process.exit()` 只杀 worker，池会补位）。
完整审计：`docs/live/java-shutter-audit-2026-10-24.md`。

> ⚠️ 坑：`WORKER_SRC` 是 `String.raw` 模板，**注释里不能出现反引号或美元花括号**（会提前终止模板），
> 第一次改就踩了，esbuild 报 `Syntax error "6"` 定位在注释行。

## 21 · `#616` 登录态落盘加密

**上游依据**：`BaseSource.kt:255-325` —— 账号密码用 `AES(androidId[0..16])` 加密后存 `userInfo_{key}`
（密钥是**设备本地**，不随备份迁移）。本仓此前 `data/cookies.json` 与 `kv.json` 里的 `login-info:*` 全是明文。

做法：**包在存储层**（`createVaultStore`），不是逐点改 —— 登录信息/登录头有 **6 处**读写点
（`engine-legado`×4、`engine-rss`×2、`core/source-login`、`facade/hub`），全都走 `ctx.storage` 这一个接口，
在接口上做透明加解密才不会漏。算法用 **AES-256-GCM**（上游 CBC 无 MAC、可篡改 ⇒ 有意偏离，安全强度更高）；
密钥 = `data/vault.key`（随机 32B，0600，首次启动生成）或 `YUEDU_VAULT_KEY`；
`cookies.json` 改成信封 `{vault:1, data:"<b64>"}`（9 处散落的 `writeFileSync` 收口成 `persistSourceCookies()`）。

兼容：读路径吃旧明文（读到就地加密回写一次），换机/密钥丢失 ⇒ 按空登录态处理并 **warn**（铁律 3）。
`cookies.json` 加密属**本仓自有加固**（上游 `CookieStore` 是明文落 Room），已在文档标注「上游无对应」。

### `#611` step1 补记：两个踩坑（都是实测抓出来的，不是推导）

1. **`this` 从 `globalThis` 换成本层对象后，jsLib 的**裸调用**（`readFl()`）拿不到本层** ——
   V8 非严格模式下裸调用的 `this` 恒为 `globalThis`，而 chain 模式下我们**不再**往 `globalThis` 写 shim
   ⇒ `this.Map(...)` 取到宿主原生 `Map` ⇒ `Constructor Map requires 'new'`
   （`source-lib-map-shim-601.test.ts` / `source-binding-594.test.ts` 当场抓获）。
   修法＝求值前把 jsLib 的每个函数**重绑**到本次作用域对象（上游 Rhino 里顶层 `this` 就是绑定作用域）。
2. **绑定过的函数不能二次 bind**：`collect` 里原本是 `${n}.bind(globalThis)`，
   再 `v.bind(scope)` 时 `this` 仍是 `globalThis`（bound function 忽略后续 bind 的 thisArg）
   ⇒ chain 模式下 `collect` 必须**不 bind**，统一交给重绑那一步。
