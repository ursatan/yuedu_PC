# 2026-10-18（`#497` 方向评估：stall 实证归因 × 重写与否 × AI/定制化路线）

> 前情：评估进行中遇停电中断一次，续跑完成。全程只读（代码/日志/上游源码/外部调研）+ 文档落档；**未改任何服务端代码 ⇒ 无需重打 bundle、无需重启 3000**。

## 取证过程
1. **stall 数据聚合**（`tmp/497-stall-aggregate.mjs`，data/stall-report.log 543 行 + server.log）：272 次 stall/4 天（10-15 占 206）全部为事件循环停摆；stall ms 恒 5.0~5.5s = 看门狗阈值截断（`index.ts:216` 独立线程心跳）；recover p50 4.0s / p90 21.8s / **max 112.9s**；动作分布 category 111/150（74%）⇒ 与「发现页切源卡」体感吻合；在飞含 `/api/run@38s`、`proxy:…@13s` ⇒ 全站请求连坐冻结。
2. **机制链**（代码直读）：`needsJavaBridgeL1`（java-bridge.ts:782）强留 L1 的源 = 当前库 37/246（15%），与 stall 高发源重合（m.63sg/jmcomicqa）；L1 主线程求值（js.ts:2996），`java.ajax`=`execFileSync('curl')`（js.ts:419，block-stats.ts:4 明文），`java.webView`=`spawnSync`（render.ts:187，单次 8896ms）。干净窗口对照：重启后 19min l1-eval n=1893 total 仅 2.8s max 9ms ⇒ 冻结只在 L1 真发 ajax/渲染时。
3. **legado 上游对照**（F:\legado 带行号）：`JsExtensions.kt:176/200/219` ajax 同为同步 `.execute()`，但书源任务全跑 `Dispatchers.IO`（WebBook.kt:44/124/194）⇒ 阻塞隔离在 IO 线程池。修整类 = **L1 求值下 worker 线程**（脚本零改动；审计面：document 绑定/共享单例）。
4. **外部调研**：hectorqin/reader（JVM 重实现）、KOReader legado 插件（Lua 重实现）、Readest（Tauri+AI）、browser-use（AI 浏览代理标准）、Karakeep（自托管 AI 旁路模式）、TranslateBooksWithLLMs（EPUB 翻译需求形态）。

## 结论（详版 `docs/ref/direction-eval-2026-10-18.md`）
- **不重写**；做结构级迭代。性能上限四要素：主线程永不阻塞 / 浏览器按 context 伸缩 / 数据层缓存预取 / 直连渲染双通路分流。
- 路线 **P0~P4 待拍板**：P0 L1 worker 化+stall 埋点+发现页缓存（3~4 人日）→ P1 拓扑（开关+对照）+反检测+凭证（3~5）→ P2 AI 源医生（2~3）→ P3 站点定制层（2~3）→ P4 AI 伴侣/代理（视需求）。

## 落档与挂账
- 新档：`docs/ref/direction-eval-2026-10-18.md`。
- backlog：下一可用号 #488→**#498**（#492~#494 随 10-17 回滚作废）；§5 补 #492~#497；9 个已完成条目移 done-index §BC；§8 加交接行。
- project-status：补 #495/#496（第八十三批）与 #497（第八十四批）行。
- 遗留：#496 待真机确证；#497 P0~P4 待用户拍板（未开工）。

---

# 2026-10-18（`#499` P0-2：stall 埋点闭合归因回路）· P0 开工第一交付

## 做了什么（`apps/server/src/stall-watch.ts`，只加观测、不改业务）

- SAB 布局扩展：在「在飞清单」之后增加 **block 摘要区**（`BLK_LEN_OFF` / `BLK_OFF` / `BLK_CAP=4KB`）；
- 主线程**心跳 ticker 每 250ms** 顺手把 `blockCounters()`（分类 + n + totalMs + maxMs，最多 24 类）
  刷进这块共享内存（零额外定时器；失败静默——取证设施不拖累业务）；
- 看门狗 worker 判定 stall / recover 时，在报告行末尾追加 `blocks=[{k,n,t,m},…]`。

## 为什么这样做（而不是 stall 时再算）

block 计数器在**主线程**，而主线程停摆时**任何 JS 都不会跑**—— stall 当场算摘要等于算不出来。
只有「主线程健康时持续刷新 + 独立线程的看门狗读取最后一份快照」能拿到卡死前现场
（与既有的 inflight 快照同一套路，见 `stall-watch.ts` 头注释）。

## 实测（`.tmp-499/verify-p02.mts`，模拟 l1-eval/curl-sync 后忙等 6s）

```
[stall] stall ms=5185 inflight=src:fake-test category@0s blocks=[{"k":"l1-eval","n":2,"t":3920,"m":3800},{"k":"curl-sync","n":1,"t":260,"m":260}]
[stall] recover ms=1032 blocks=[{…同上…}]
```

✅ 判据达成：以后每次 stall **一行就能看出是哪类 block 干的、累计多久、单次最大多久**
⇒ 闭合了 `#497` 指出的归因缺口（风暴时段 block 计数器随重启丢失，只能靠推断）。

## P0-1 的现状结论（下一轮开工，设计已定）

侦查后的关键发现（推翻了「L1 要整体搬进 worker」的直觉）：

1. **worker 池早已存在且能力很全**：`packages/core/src/sandbox/worker-pool.ts` 有独立 worker_threads、
   硬超时 terminate、`java.*` 全量桩（log/toast/base64/md5/sha1/put/get/setContent/getElements…）、
   URL 构造 / JSON-Map / ok-Headers / 对称加密**与宿主共用同一份源码注入**。
2. ★ **worker 的 HTTP 是 RPC 回宿主**（`httpRpcSpec`）⇒ worker 内同步等待**不阻塞宿主主线程** ——
   这正是 L1 worker 化的收益来源，也意味着 `java.ajax` 搬进 worker 后**语义天然正确**。
3. 真正的缺口只有四个（都不是「搬运行时」）：
   ① `Packages.*` 命名空间（37 源强留 L1 的主因；`makeJavaPackages` 依赖十几个互相引用的工厂函数，
     **不能整段注入**，要在 worker 内按「惰性命名空间树 + 映射到已有能力」重写，~80 行）；
   ② `JavaImporter`（`with` 语法，需确认 worker eval 非严格模式）；
   ③ `document`（jsdom，HTML 串传 worker 内建）；
   ④ 图片类（`Bitmap`/`Canvas`/`BitmapFactory`，依赖原生编解码）——**继续留 L1**。
4. 分期：**P0-1a** worker 内补 `Packages` 惰性命名空间（覆盖 hutool-digest / java.util.Base64 /
   java.lang.String.getBytes / javax.crypto.Cipher）+ 相应放宽 `needsJavaBridgeL1`（未知包 warn+空，
   与 L1 同语义）⇒ **P0-1b** `JavaImporter` + `document`(jsdom) ⇒ P0-1c 共享单例审计 + 全量回归。

---

# 2026-10-18（`#500` P0-1a：worker 的 `Packages` 覆盖面扩展 + 路由判据数据化）· P0 第二交付

## 做了什么（`packages/core`，无服务端行为变化）

1. **`needsJavaBridgeL1` 数据化**（`selector/java-bridge.ts`）：新增 `WORKER_PACKAGES_PREFIXES`
   （worker 已实现的 Packages 路径前缀表）+ `packagesPaths()`（提取脚本里的全部 `Packages.<路径>`
   字面量）。判据从「出现 `Packages.` 就锁 L1」改为「**路径全部命中前缀表 ⇒ 放去 worker**」——
   未命中任何一条 ⇒ 仍整体留 L1（保守，避免半残功能）。
2. **worker 侧扩面**（`sandbox/worker-pool.ts` 的 `__PACKAGES_NS`，**不是新造轮子**）：
   补 `cn.hutool.{crypto.digest,core.codec,core.util}` · `javax.crypto.{Cipher,spec}` ·
   `java.util.Arrays.copyOfRange/copyOf` · `Base64.getUrlEncoder/getUrlDecoder` ·
   `java.net.URLEncoder/URLDecoder` · `toBytes/hexOf` helpers；
   `nest()` 未知路径兜底**加一次性 warn**（铁律 4：兜底必须留痕）。
3. **测试**：`java-*` + `hybrid-*` + `worker*` **113/113**；core 全量 **737/737**。

## ★★ 一个必须先说的数据（改变了 P0-1a 的后续打法）

`.tmp-500/stats.mts` 对真实源库（246 个有脚本的源）统计：

| 指标 | 值 |
|---|---|
| 旧判据锁 L1 | **23 源**（9.3%，不是 `#497` 估的 37/15% —— 口径差异：只算 jsLib+四规则字段） |
| 新判据锁 L1 | 20 源 |
| 我的前缀表**实际放行** | **3 源，且全部只是既有的 `java.lang.Thread.sleep` 豁免** |

⇒ **P0-1a 对当前库的即时收益 ≈ 0**：当前库没有源用到我补的 hutool/javax.crypto 路径组合。

**但仍锁 L1 的源真实在用的路径**（top，三级粒度）才是真正的补表清单：

```
20 × javax.crypto.Cipher      19 × java.security.MessageDigest   13 × java.math.BigInteger
10 × android.util.Base64       9 × java.nio.charset               8 × java.util.UUID
 7 × java.io.BufferedReader    7 × java.io.InputStreamReader     7 × java.util.zip
 7 × java.io.ByteArrayOutputStream  6 × java.security.SecureRandom  5 × java.lang.StringBuilder
 4 × javax.net.ssl              4 × java.net.InetAddress          4 × java.net.URL
```

⇒ **P0-1a-2 按这张表补 worker**（多数有 Node 平替：MessageDigest→crypto、BigInteger→BigInt、
zip→zlib、SecureRandom→randomBytes、io.*→Buffer 行读、StringBuilder→数组 join）——
补到「全命中」的源从 20 降到个位数，P0-1a 才算真正见效。**这就是铁律 2「按类别修、数据驱动」的样子。**

## 踩坑记录（三条，都已修）

1. ★ **worker 里早就有一套 `Packages`**（`__PACKAGES_NS`：java/android/org 三棵树 + nest 兜底，
   经 bindings 注入）—— 我第一版另起炉灶写 `packages-ns.ts` 注入 `globalThis.Packages`，
   **被 bindings 每次 eval 覆盖**，白干一轮。改「扩展既有」后立刻通过。
2. ★ `java.lang.String` 两路**语义不一致**（worker 既有 = base64→文本；宿主 makeJString = 字符串语义）
   ⇒ 这正是旧测试「不许放行」的真实原因。处理：前缀表**先不放行** `java.lang.*`，留待专项对齐（P0-1a-3）。
3. ★ 老坑连踩：`String.raw` 模板里写反引号（注释也不行）／对象字面量内 `key: function(){};` 尾随分号
   在 node 下不合法／`/dev/null` 在 Git Bash 被解析成 `F:/dev/null`。

---

# 2026-10-18（`#501` P0-1a-2：按真实使用补表，锁 L1 的源 27 → 7）· P0 第三交付

## 用户口径落地：「把我导入的源也作为真实源库语料」

**发现此前统计漏了一套源库**：`data/imported-sources.json`（246，UI 导入层）之外，还有
`data/sources/book-482/*.json`（**485 个 Legado 原始格式**，与前者按 id **零重合**）⇒
真实语料 = **731 源去重**（131 个有脚本）。此后所有统计都以两者并集为准。

## 逐源缺口分析（`.tmp-501/gap.mts`）—— 数据驱动的补表顺序

对仍锁 L1 的源，列出「用到但 worker 未覆盖」的路径，按「补一个路径能解放几个源」排序：

```
+16 源 java.lang.String · +12 java.security.MessageDigest · +7×3 java.io.{BufferedReader,InputStreamReader,ByteArrayOutputStream}
+5 UUID · +5 io.legato.kazusa.utils.TimeoutCancellationException · +5 StringBuilder · +5 SecureRandom
+4 javax.net.ssl.SSLSocketFactory · +4 java.net.{URL,InetAddress} · +4 BigInteger · +3 charset · +3 zip …
```

## 做了什么

1. **worker 侧**（`sandbox/worker-pool.ts` 的 `__PACKAGES_NS`）新增/对齐：
   - `java.lang.String` **换成宿主 `makeJString` 同款**（第二参区分字节/字符串语义——这是它此前
     被钉住不放行的真实原因）；
   - `java.security.{MessageDigest,SecureRandom}` · `java.math.BigInteger`（BigInt）·
   `java.nio.{charset.Charset,ByteBuffer}` · `java.io.{ByteArrayOutputStream,ByteArrayInputStream,
   BufferedReader,InputStreamReader}` · `java.util.zip.{GZIPInputStream,GZIPOutputStream,
   Inflater,InflaterInputStream}`（zlib）· `java.net.{URL,InetAddress,Socket,InetSocketAddress}` ·
   `javax.net.ssl.SSLSocketFactory` · `android.text.TextUtils` ·
   `io.legato.kazusa.utils.TimeoutCancellationException` · `java.lang.StringBuilder`；
   - `java.util.UUID.randomUUID` 改为返回 `{toString()}` 对象（**对齐宿主**）。
   - 原则：宿主已实现的严格对齐语义；宿主也没有的按 Java 语义实现（那些路径在 L1 下本来就是
     `nest()` 空串兜底 ⇒ 纯增强、不破坏兼容）。
2. **前缀表**（`WORKER_PACKAGES_PREFIXES`）从 14 条扩到 ~40 条，**每行注释标注能解放几个源**。
3. **测试**：java+hybrid+worker 113/113 · core 全量 **737/737**。

## ★ 收益（真实源库实测）

| 指标 | P0-1a | **P0-1a-2** |
|---|---|---|
| 锁 L1 的源 | 27 | **7** |
| 解放去 worker | 3（都是既有 Thread 豁免） | **+20 源（74%）** |

⇒ 这 20 个源的 `java.ajax`/`java.webView` 从「主线程 `execFileSync`/`spawnSync` 阻塞」
变成「worker 内 RPC 回宿主」——**正是 `#497` 实证的 stall 主因**。

## 剩余 7 源的缺口（P0-1a-3 清单）

```
2 源 okhttp3（Legado 的 okhttp 桥，大工程，单独轮次）
2 源 javax.crypto.spec.GCMParameterSpec（简单）
1 源 javax.crypto.Mac.getInstance（HMAC，简单）
1 源 cn.hutool.* 某几个类（木里聚合，需查具体类名）
1 源 io.legato.kazusa…（墨阅，写法待查）
2 源 硬桥（JavaImporter/Bitmap）—— 本来就要留 L1（P0-1b）
```

## 踩坑（两条）

1. **沙箱文件层读取不一致**：`node` 两次 `readFileSync` 同一文件得到不同结果 ⇒ 大段文本替换
   **改用 python + 外部 snippet 文件**（`===A<n>===`/`===B<n>===` 格式），彻底避开转义与读取问题，
   之后所有 patch 都走这条路。
2. **`okhttp3` 本就不锁 L1**（不匹配 `Packages.`，旧判据 `JAVA_BRIDGE_RE` 也一样）⇒ 我测试里
   想当然把它列进「必须留 L1」⇒ 修正。**教训：测试的期望值也要先验证再写。**
