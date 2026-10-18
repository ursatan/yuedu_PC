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

# 2026-10-18（`#499` P0-2：stall 埋点闭合归因回路）· P0 第一交付

`stall-watch.ts` 的 SAB 增加 block 摘要区（4KB），主线程心跳每 250ms 刷 `blockCounters()`，
看门狗 stall/recover 行末尾追加 `blocks=[{k,n,t,m},…]`。**为什么走 SAB**：block 计数器在主线程，
而主线程停摆时任何 JS 都不跑 ⇒ 只有「主线程健康时持续刷新 + 独立线程看门狗读最后一份快照」
能拿到卡死前现场。实测：`stall ms=5185 … blocks=[{"k":"l1-eval","n":2,"t":3920,"m":3800}…]`
⇒ 闭合 `#497` 指出的归因缺口。只加观测、零业务风险。
---

# 2026-10-18（`#500` P0-1a：worker `Packages` 扩面 + 路由判据数据化）· P0 第二交付

- `needsJavaBridgeL1` 数据化：新增 `WORKER_PACKAGES_PREFIXES` + `packagesPaths()`，
  判据从「出现 `Packages.` 就锁 L1」改为「路径全部命中前缀表 ⇒ 放去 worker」（未命中任何一条
  仍整体留 L1，保守）。
- worker 扩面（**扩展既有 `__PACKAGES_NS`，不是新造轮子**）：补 cn.hutool 三组 ·
  javax.crypto{Cipher,spec} · Arrays.copyOfRange/copyOf · Base64.getUrlEncoder/getUrlDecoder ·
  java.net.URLEncoder/URLDecoder · nest() 未知路径一次性 warn（铁律 4）。
- 测试 113/113 · core 737/737。
- ★ 收益数据（246 源统计，改写后续打法）：旧判据锁 L1 23 源 · 本表实际放行 3 个且都是既有
  Thread.sleep 豁免 ⇒ **即时收益≈0** ⇒ 催生 P0-1a-2 的「逐源缺口分析」打法。
- 坑：worker 早有 `__PACKAGES_NS`（bindings 注入，会覆盖 globalThis）—— 另起炉灶被覆盖，白干一轮。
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

---

# 2026-10-18（`#502` 修复 `#501` 引入的回归：`Packages.java.security` undefined）· P0 第四交付

## 用户日志暴露的回归（真机实测）

```
[legado] 详情字段「intro」求值失败：Error: Cannot read properties of undefined (reading 'MessageDigest')
  运行期 7:36 | var b = Packages.java.security.MessageDigest.getInstance('MD5')
```

⇒ `Packages.java.security` 是 undefined ⇒ `#501` P0-1a-2 **引入的功能回归**（七猫系签名链断）。

## 真因（与表面症状不同，值得记住）

提交时的 bundle 里，挂载语句 `javaNs.security = javaSecurityNs;` 被插在 `var javaxNs = {` 之前，
而各命名空间**定义**在大补丁里（插在 `var androidNs` 之前 ⇒ 实际在 javaxNs **之后**）⇒
**赋值先于定义执行**，`var` 提升使等式右边是 `undefined` ⇒ `javaNs.security = undefined`
（`Object.keys` 直接不显示该键 —— 所以症状是「键消失」而不是「值为 undefined」）。

## 修法

1. 把整段命名空间定义移到 `var javaNs = {` **之前**（与 `String: JStringImpl` 同一模式）；
2. 挂载方式从「后赋值」改为 **javaNs 定义处直接内联**（`security: javaSecurityNs` 等）。
3. 教训：**该模板（String.raw 内的 worker 源码）里「后赋值」极容易因插入位置变化而踩 var 提升** ⇒
   一律用「定义处内联」，与既有的 `String: JStringImpl` / `UUID` 保持一致。

## 验证

- bundle 重打后 grep 确认含 `math: javaMathNs` / `zip: javaUtilZipNs` / `security: javaSecurityNs`；
- **隔离实例（4003）实测**：跑 hhzyapi detail ⇒ 日志 **MessageDigest 报错 0 条**（修复前每条详情/目录都报）；
- 测试：java+hybrid+worker 113/113。
- ⚠️ 诊断陷阱：`tsx` 直跑源码时存在**编译缓存**，同一次修复先后两次诊断结果不一致 ⇒
  涉及 worker 源码的验证**一律以 bundle + 隔离实例为准**（已记 memory）。

## 同时从用户日志确认的两件事（正向）

1. **`#496` 已生效**：`[hub] antibot: 后台任务撞 WAF ⇒ 跳过（不起有头）· 13txt · /404/404362/`
   —— 书架定时更新撞 CF 不再拉有头（「无结果」是站点侧 CF 变严，可接受：后台静默失败）。
2. `hhzyapi category 请求超时（>12000ms）` 伴随 `PoW 8320 次通过 ⇒ 200` ⇒ 站点侧 PoW 防护慢，
   属「慢」不属「卡」（stall 看门狗的 slow 行也在说「循环仍活」）。

---

# 2026-10-18（`#503` P0-1a-3 收尾：锁 L1 的源 27 → **4**，解放 23 源 = 85%）

## 用户口径落地后的发现（拼写坑）

逐源缺口分析剩余 5 源时发现两个「查了才知道」的问题：

1. **`io.legado` vs `io.legato` 两种拼写都真实存在**：Legado 官方包名是 `io.legado`（1 源），
   但社区源里常拼成 `io.legato`（**5 源**）。我前缀表原来只写一种 ⇒ 反复「补了却没解放」。
   ⇒ 两条都挂（前缀表 + worker Proxy 都挂两份）。
2. **包级 vs 类级路径**：源里常写到**包名**（`cn.hutool.core.util`），而前缀表写到类名
   （`cn.hutool.core.util.StrUtil`）⇒ `p === pre` / `p.startsWith(pre + '.')` 都匹配不上
   ⇒ 补**包级**条目（`cn.hutool.core.util` / `core.codec` / `crypto.digest` / `crypto`）。
3. **裸 `java`**：纸间源用 `!!Packages.java` 做**特性检测** ⇒ 提取出裸 `java` ⇒ 未覆盖。
   放行理由：worker 的 java 树覆盖 lang/util/security/math/nio/io/net/zip，未知子路径走
   `nest()` 空串 —— 与宿主 `makeJavaPackages` 对未知包的「空串 + warn」**同语义，不会更差**。

## 顺带补齐

- `javax.crypto.spec.GCMParameterSpec`（tagLen, iv）+ `javax.crypto.Mac.getInstance`（HMAC）
  —— 听友M / 纸间 的 AEAD 链需要。

## 最终收益（真实源库 731 源）

| 阶段 | 锁 L1 的源 |
|---|---|
| 起点（旧判据） | 33 |
| `#500` 前缀表机制 | 27 |
| `#501` P0-1a-2 补表 | 7 |
| **`#503` P0-1a-3 收尾** | **4** |

⇒ **解放 29 源中的 23 个（85%）**。剩余 4 源：**okhttp3 ×2**（木里聚合 / 阅文集团，Legado 的
okhttp 桥，大工程 ⇒ 单独轮次）+ **硬桥 ×2**（JavaImporter / Bitmap，归 P0-1b）。

## 测试

java+hybrid+worker 113/113（3 个用例的「未覆盖样本」随契约演进换了三次：RandomUtil → Bitmap →
`cn.hutool.core.date.DateUtil`——最后一个才是「L1 也没有」的真未覆盖路径）。

---

# 2026-10-18（`#504` 修复七猫正文：worker `Cipher` 两处语义缺失）

用户实测：🌙 七猫 API 正文 `TypeError: ₁¹ is not a function` · ⭐官方 v3.9.61 点目录不开正文（App 端正常）。

定位（隔离实例三跳）：search/detail 正常（712 章）⇒ content 报
`Packages.javax.crypto.Cipher.getInstance is not a function`（worker 只写了构造函数 + 原型方法，
**缺静态工厂**）⇒ 补 `getInstance` 后露出 `Unknown cipher`（worker 直接传 `'AES'`，node 要
`aes-128-cbc` 这种按 key 长度拼的完整名）。

修法（完整对齐宿主 `makeCipherNs`/`makeCipherInstance`）：静态 `getInstance` + 原型
`init/doFinal`；变换串解析后拼 `aes-{128|192|256}-{cbc|ecb|gcm}` / `des-ede3-*`；GCM 密文
`ct‖tag`（tag 位数取 GCMParameterSpec.getTLen）；ChaCha20 nonce 前补计数器；`init` 兼容
`{iv,tagLength}` 与裸字节。

实测：content ⇒ **38 段 / 2522 字 / 无失败标记**。v3.9.61 这个源在库里没找到（只有 v3.1 / 四合一 /
短剧 / 高清 / 聚合），需用户确认是否已导入。

★ 教训：worker 的 `Packages.*` 子树「**有方法 ≠ 形态对**」——`Cipher` 是静态工厂不是构造函数、
算法名要按 key 长度拼。这类差异在 L1 看不见（走宿主实现），放行到 worker 才暴露成「App 能跑、PC 不能」。
