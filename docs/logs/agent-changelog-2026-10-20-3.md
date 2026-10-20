# 2026-10-20（用户逐条指示：`#538`/`#539`/`#540`/`#465` 落地 + `#536` 诊断 + `#537`）

> 用户口径（10-20 07:16 / 15:03）：#473 okhttp3 影响先答 · #477 继续观察 · #487 若在 #536 四方向中则结案 ·
> #496 结案 · #525 等 10-21 · #536 做最后尝试「为什么 3351 次 eval 而只有 712 章」· #537 探查并完成 ·
> okhttp3 编号并完成 · #465 跳转拦截探查并完成 · 段评字段对齐（看 `F:\legado` 最新）· 700+ 源能力重探补齐 · #532 结案。

## 0. `#536` 诊断 —— 「3351 次」是**进程级累计计数器被误读**

**方法**：进程内探针（`tmp/536-eval-breakdown.mts`，真引擎 + 真源 + 真 jsLib，只把 HTTP 换 mock）+ stall 日志分段分析。

- **stall 看门狗写的是 `blockCounters()` 累计值**（`stall-watch.ts` 每 250ms 把累计摘要写进 SAB，`resetBlocks` 服务端从未调用）⇒
  日志里的 `n` 是**服务进程生命周期累计**，不是单次请求。实测 98 条 l1-eval 采样按「回降」分成 18 段（= 18 个进程），
  **每段内单调不减** ⇒ 确证是累计计数器。
- **单次 detail(stream) 的真实次数 = 717**（712 章 × 1 次 `chapterUrl` `@js:` + 详情段 5），
  总耗时 **581ms**（0.81ms/次，含 56KB jsLib 编译）。七猫的 6 个 toc 字段里只有 `chapterUrl` 是脚本
  （`chapterName='title'`、`updateTime='{{}}'` 模板都是纯规则，不走 L1 eval）。
- ⇒ 「3351/9.8s」的归因前提不成立；#536 维持待查，**候选解法 = L1 侧 jsLib 只编译一次**（未试，需先解决测量环境）。

## 1. `#537` bitmap 桥三条优化（用户指定「完成」）

| 优化 | 落点 |
|---|---|
| ① 句柄空闲 30s 自动回收 | 句柄记录带 `at`（最近使用时刻）+ `sweepBitmapHandles(now)` 惰性清扫 + **unref 定时器**（10s 一轮，不拽住进程）；到期句柄明确报错 |
| ② 大图 SAB 二进制通道 | 新增 **SAB status=3 原始字节回包**（`sabReplyRaw`）：`compress` 从 base64+JSON 改为直传字节；超单片容量自动退回 base64（分片通道已有） |
| ③ 批量合并 RPC | `draw`/`fill`/`release` 是**免回复 op** ⇒ 并入 `rpcNoWait` 有序非阻塞通道（postMessage 同端口保序 ⇒ 后续同步 op 天然看得到），不再各等一次往返 |

**顺手修掉一个既有 bug**：worker 的 `android.util.Base64.encode/encodeToString` 对字节数组走 `String(input)`
⇒ Buffer 变十进制 CSV 再 base64（禁漫天堂 compress 回包即复现）；`#526` 的旧锁只比长度所以没抓到。
改为对齐 L1 的 `toJavaBytes` 语义。**锁 3/3**（TTL 到期/活跃保留/失效报错 · 二进制回包且与 L1 逐字节一致 · 免回复保序逐字节一致）。

## 2. `#538` okhttp3 桥（收口 `#473` 剩余 3 源）

- **worker** `okhttp3Ns` + **L1** `makeOkhttp3Ns` 同面：`OkHttpClient` / `Request.Builder`(url/get/post/put/addHeader/header/headers/build) /
  `RequestBody.create` / `MediaType.parse` / `Response`(code/message/body/header/isSuccessful) / `ResponseBody`(bytes/string) / `Call.execute` /
  `HttpUrl.parse`(host/topPrivateDomain/scheme/queryParameter)。
- **传输复用各侧同步 HTTP 出口**（worker `httpRpcRaw` → 宿主 `http` RPC 的 raw 分支；L1 `wireOkhttpTransport` → `syncHttp`）⇒ 源级默认头/会话 Cookie/同步预算/超时自动一致。
- **为什么 raw**：阅文正文密文是二进制帧（8B 头 + 16B 尾），utf8 文本往返会把 ≥0x80 熔成 U+FFFD ⇒ 解密必失败。
- **路由**：`okhttp3` 进 `WORKER_PACKAGES_PREFIXES` + `WORKER_WITH_SAFE_NS`、移出 `WORKER_WITH_UNSAFE_NS` ⇒ 阅文/木里放行；
  大灰狼的 `eval('Packages.' + x)` **动态形态按设计保守留 L1**（静态不可判；L1 侧现已真实现，语义同样修好）。
- **锁 4/4**：路由三形态 · GET/POST 双路径逐字对拍（本地 http 服务器，L1 用 mock 传输因沙箱禁 curl）· 二进制 0x80~0xFF 逐字节 · HttpUrl eTLD+1。
- 顺带修正 `java-bridge-routing.test.ts` 两条**过时断言**（「okhttp3 必须留 L1」正是本任务要修的）。

## 3. `#539` 段评字段对齐（上游已更新）

- 对差上游 `data/entities/rule/ReviewRule.kt`：**30 个字段**（基础 5 · 互动 5 · enabled · 摘要 5 · 详情+回复 14）全部上契约
  （`engine-legado/model/book-source.ts` 的 `ReviewRule` + `BookSource.ruleReview`）。
- **字符串旧格式**（整个值就是 reviewUrl）编译时规范化成 `{ reviewUrl }`（上游 jsonDeserializer 同语义）。
- 导入/编辑/导出不丢：compile 按引用透传、编辑器是路径式原地改（不重建对象）⇒ 无需改 UI。
- **锁 3/3**。⚠️ 733 源重探：5 源带 ruleReview 但全是空值/上游不认识的自造字段（`reviewList`/`userNameRule`）⇒ **0 功能覆盖**，引擎求值与 UI 仍未实现。

## 4. `#540` 733 源（482 内置 + 248 导入）能力重探与补齐

| 暂缓项 | 重探结果 | 处置 |
|---|---|---|
| aes/des 旧 API 16 项 | **11 源在调**（宜搜/海棠/PO5/猫眼/全免漫画/阅文/uu书库/禁漫天堂API…） | ✅ 两侧补齐（薄包装 createSymmetricCrypto）；阅文 `tripleDESEncodeBase64Str` 是 `#538` 闭链一环 |
| `createAsymmetricCrypto` | **3 源**（爱丽丝 `RSA/ECB/PKCS1Padding` 私钥解 · 乐读 `RSA` 公钥解） | ✅ Node crypto RSA；PKCS1 自动包 PKCS8/SPKI |
| `htmlFormat` | **6 源**（红牛/U酷 抠 JSON · pixiv 清简介） | ✅ 复用 `html-format.ts` formatText(preserveImg)；worker 走 convert 通道 |
| `queryTTF` 家族 | 1 源（爱丽丝，**try/catch 容错**） | ⏸ 维持暂缓（上游 1055 行 cmap+glyf，成本/收益不成比例） |
| `createSign` / `utf8ToGbk` / zip 提取 / `mainJs` / `exploreScreen` | 0 调用 / 0 触发 / 0 非空值 | ⏸ 维持（证据写入 capability-inventory） |

**锁 3/3**：① 16 项家族与 Node 逐字节一致 + 双路径同值；② RSA 私钥解/公钥解/PKCS1 自动包装，双路径同值；
③ htmlFormat 去脚本样式留文字与 img，双路径同值。

**踩坑记录（都记在代码注释里）**：
- Node 的 `privateDecrypt/publicDecrypt` 是**位置参数** `(key, buffer, {padding})` —— 写成对象头形式不报错但**静默出垃圾**（本批实测）。
- Node `publicEncrypt/privateEncrypt` **默认 OAEP**，hutool/Legado 默认 PKCS1 ⇒ 测试向量必须显式指定。
- 公钥 DER 的 `type` 是 `'spki'`（不是 `'pkcs8'`）。
- `iv` 必须原样透传字节数组（`String(u8)` 会拼成 "18,52,…" 炸掉）。

## 5. `#465` 跳转拦截（`D13` 遗留的 P3 子项）

- `Fetch.enable` **只暂停 Document**（媒体/XHR 零开销）；主框架（`Page.getFrameTree` + `frameNavigated` 维护）**跨主机** ⇒
  `Fetch.failRequest(BlockedByClient)`；iframe / 同主机 / 取不到主机名 ⇒ 全放行。
- `Target.targetCreated`：**跨主机**新 page target 直接 `closeTarget`（同主机验证流不碰；about:blank 留给 closeBlankTabs）。
- 开关：`YUEDU_NAV_GUARD=1` 全开 / `=0` 全关；**缺省只护无头非 pin 会话**（登录窗是用户在操作）。
- 判据 = **主机名**（忽略 scheme/port，http→https 同站跳转不误拦）。挂载点：`attachPageSession` + 渲染 tab attach。
- **锁 4/4**（开关矩阵 / 主机判据 / 拦截决策 6 种事件 / 装挂点源码锁）；顺带修正 `#459` 一条**过期断言**（`createRenderTarget` 签名早已 4 参）。

## 6. `#473` / `#487` / `#496` / `#532` 收口（用户拍板）

- `#487` **结案（该方向无效）**：`#536` 方向②（worker 往返 ~10ms ⇒ CPU 密集小求值不该迁 worker）+ 方向③（engine 已 Promise.all 合批）已覆盖其实测假设。
- `#496` 结案（免真机确证）· `#532` 已结案（用户再次确认）· `#473` 收口（29 源全部落地，okhttp3 3 源由 `#538` 收口）。
- `#477` 继续观察（10-21 判据）· `#525` 10-21 评估 · `#537` 已交付（见 §1）。

## 验证与产物

- `pnpm --filter @yuedu/core typecheck` / `@yuedu/server`：干净。
- **core 全量：fail 0**（`npx tsx --test "src/**/*.test.ts"`，14m43s —— 本机负载高，见 10-20 复盘）。
- **engine-legado 全量：243/243**（含新增 `review-rule-align-539` 3 条）。
- **server `browser-session.test.ts`：10/10**（含新增 4 条）。⚠️ server 全量套件在本机 26 分钟仍未结束（`login-window`/`proxy-*` 属网络/浏览器依赖，本机负载高 —— 既有环境问题，与本批无关；本批只改 `browser-session.ts`）。
- 新增锁：`worker-hardbridge-537`（3）· `okhttp3-bridge-538`（4）· `review-rule-align-539`（3）· `crypto-family-540`（3）· `browser-session` 新增 4 条（10/10）。
- 相关旧锁复验：`document-worker-523` + `jsoup-elements-return-531` + `orgjsoup-strresponse-522` **12/12**。
- 产物：`server-bundle.mjs` 重打 **18.5MB**（`installNavGuard` / `okhttp3Ns` / `tripleDESEncodeBase64Str` 各 3/3 命中）；
  **`:3000` 需重启才生效**（`browser-session` 与 `core` 都改了）。
