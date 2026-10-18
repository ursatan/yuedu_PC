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
