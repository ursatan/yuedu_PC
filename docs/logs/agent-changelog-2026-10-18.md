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
