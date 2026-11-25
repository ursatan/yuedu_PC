# yuedu_PC 项目长期约定

## ① 引擎侧问题：**先查上游 legado，按移植做，不要自己发明方案**

本地上游源码在 **`F:\legado`**（保持与最新版同步）。遇到任何「引擎能力/语义」类问题
（规则求值、jsLib、URL 分析、DOM/JSON 解析、登录、渲染层、编码、缓存…），固定顺序：

1. 在 `F:\legado` 找到**对应实现**（`app/src/main/java/io/legado/app/model/analyzeRule/*`、
   `help/JsExtensions.kt`、`data/entities/BaseSource.kt`、`modules/rhino/**` 等）；
2. 搞清楚上游**为什么这么写**（数据从哪来、谁在什么时机调用、失败怎么兜）；
3. **按上游语义移植**，把「上游文件:行号」写进代码注释与 changelog；
4. 只有上游确实没有等价能力时，才做本仓自有设计，并显式标注「上游无对应实现」。

理由：本仓是 legado 的 web 端移植，**语义漂移就是 bug**。
反例（2026-10-24）：`#595`/`#601` 一开始靠手写兜底试错，绕了两轮；
后来查到上游 `SharedJsScope.getScope()` + `ScriptBindings.chainTo()`（每次求值独立 isolate、
jsLib 走原型链）才一次定位真因。**先查上游能省掉整轮试错。**

## ② 结论必须能独立复核

修复要给「取证栈/最小复现 + 单发实跑 + 回归测试」三件套之一以上；
跑批量期间本机 DNS 会抖（大量 60s 超时是噪声），**结论必须单发复核**。

## ③ 文档纪律

`docs/live/*.md` 单文件 ≤ 7500 **非空白字符**（`node scripts/docs-size.mjs` 卡；注意是
`pnpm check:docs` 那把脚本，**不是字节数**）；
改完必须跑：`npx tsc -p <pkg> --noEmit` + 相关包全量测试 + `check:docs`。
live 文档只留**结论 + 指针**，过程与踩坑进 `docs/logs/`；加行超限就折短旧流水，不抬阈值。

## ④ 测量纪律：先证明「测的就是那条路」

本仓最贵的两次返工都出在**对照实验测错了对象**：
- `#628`：探针改写规则时漏了 `@js:` 前缀（`compileBookSource` 的产物**保留原文前缀**）
  ⇒ 对照档退化成字面量、根本没求值 ⇒ 得出过「`java.base64Encode` 占 3.8ms/章」的**假归因**。
- 同一批：`PROBE_NOLIB=1` 清空 jsLib 会**打断 `tocUrl` 签名链**（0 章），该对照同样无效。

⇒ 固定做法：① 对照档先验「输出/路径与预期一致」，再比时间；② wall time 本机波动 **±25%**，
只报区间；结论优先用 **profile 热点是否消失**、**`blockCounters` 计数**这类不受负载影响的证据。

## ④b wall time 波动 >±25% 时，**禁止用它做 A/B**

`#629` 一天里同份代码跑出 3.76 / 4.83 / 5.81 ms/章（本机 4 核 i3-4160，且自己还在并行跑探针）。
在那个噪声带宽里，我先后"发现"过 bind、大 bindings、合批三个"瓶颈"，全被更干净的对照推翻。

**能下结论的三类证据（按可信度）**：
1. **受控微基准**（`tmp/probe-eval-cost-629.mts`）：无网络、同一池纯求值循环、多次取**最小值** ⇒ 稳定 ±5%。
2. **worker 侧分段计时**（`YUEDU_DEBUG_WORKER_TIME=1`，默认关闭零开销）：把单次 eval 拆成
   natives/pre/lib/bind/run/reset —— 唯一能看清内部构成的东西。
3. **HOST 侧 `pool.eval` 往返 p50/p95/max**：区分「执行慢」与「排队久」。

profile 的 self time 在时间摊到长尾时基本无用。

## ④c 性能结论必须**以 bundle 生产链路为准**

`start-server.bat` 跑的是预打包 `apps/desktop/server-bundle.mjs`，**改源码不生效**。
`#628` 提交后 bundle 停留在前一天 ⇒ 用户看到的所有 `[stall]` 都是旧代码表现，我们却当成"修复没命中"去查。
⇒ ① 改完 core/selector **必须 `sh apps/desktop/build-server.sh` + 重启再复核**；
② 同一份代码 bundle 2.2s vs tsx 探针 5.0~5.4s（差一倍以上），**只用探针数据会系统性低估成果**。

## ④d 编辑 `worker-pool.ts` 后必跑 `node tmp/strip-worker-backticks.mjs`

WORKER_SRC 是 String.raw 模板串，**注释里一个反引号就截断它**（几百行 TS1443/TS1127）。已踩 6 次。
脚本会自动定位模板串首尾、只剥注释行的反引号。

## ④e 「做不到」三个字要写得极克制

`#628` 我把「我的单次尝试失败」写成了「与 `#624` 结构性冲突、做不到」，
直接导致 `#629` 从一开始就挂错了方向（"reset 策略重设计"）；实际真相是 lib 的 `this` 与隐式全局
落在 realm 全局两条独立原因，`realm.reset()` 一次都不用改。
⇒ 挂账只写「这次因为 X 失败了，尚未排除 Y / Z」，不要写「不可能」。

## ⑤ 提交前必看 `git diff --numstat -w`

工具保存文件可能整篇改写行尾（`worker-pool.ts` 被存成 CRLF，HEAD 是 LF）
⇒ 普通 `git diff` 显示整文件 6931 行，真改动只有 42 行。
`-w` 的 numstat 数量级突变 = 行尾/空白被整体改写，先归一化再提交。

## ⑥ 产物与计数复核的两个固定坑

- **bundle 里中文被转义成 `\uXXXX`**（`apps/desktop/server-bundle.mjs`）⇒ `grep 中文` 返回 0
  **不代表没进包**。判据用 ASCII 标识符（env 名 / 新函数名）或转义串。
- **`blockCounters()` 是进程级累计** ⇒ 一个进程里连扫多档并发，必须先 `resetBlocks()`，
  否则后一档把前一档加进来，看起来"单调恶化"其实是累加。


## ⑦ 文档：每轮一个 `docs/rounds/` 文件，**不再压缩旧表**（2026-10-26 `#632`）

- 每轮新开 `docs/rounds/<日期>-<NN>-<短名>.md`：只追加、写完不改、**不限字数**（`check:docs` 对 `rounds/` 不设限）。
- `backlog.md` **只留未完成**：做完就删行；历史靠 `node scripts/rounds-index.mjs` 现算，不再手抄 done-index。
- `docs/logs/` **冻结**（旧 changelog 不删不改，也不新增）。
- 只有「状态」变了才动 `docs/live/`；live 的 7500 上限只约束状态文件，别再把历史堆进去。

## ⑧ 「改了没效果」先查**进程启动时间**，不只是产物 mtime

`start-server.bat` 跑预打包 `apps/desktop/server-bundle.mjs`，**bundle 只在进程启动时加载**。
2026-10-26 实证：bundle 10:10 重打、用户 20-30s 的抱怨来自 10:14 之前起的旧进程（他 10:14 重启后变 5s）。
⇒ 判据：`Get-CimInstance Win32_Process -Filter "Name='node.exe'"` 看 CreationDate 是否**早于** bundle mtime。

## ⑨ 蒸馏自 10-20 ~ 10-21 日志（原文见 `memory/archive/`）

**探针/诊断类（最贵的一条，连踩五次 #551·#553·#555·#557·#559）**
- ★ **探针绝不写第二套求值**：必须复用引擎同一份 `AnalyzeRule` + `createHybridJsEvaluator` + `makeRuleBridge`。
  core 只放**判据**，求值器由调用方注入（`makeProbeEnv().env.jsEval`），core 不自己造引擎。
- ★ **探针 ≠ 端点**：core 单测全绿、端点却因**漏转发参数**（`scopeRule`）而红 ⇒ 改 core 参数必查路由透传。
- 语料三形态都要覆盖：`exploreUrl` 有 json / js / text 三种；text 形态**只修全角 `：：`**，别把 `完结::/wanjie/` 改成单冒号。

**数据与上游语义**
- ★ **先确认「我查的是不是用户那一份」**：dev `:3000` 读仓库内置源 + `data/imported-sources.json`；
  桌面包数据在 `userData/yuedu-data`（`apps/desktop/main.js:974`）⇒ **两者不是同一份**，拿 dev 状态断言用户的源会误判。
- ★ **页面 404 ≠ 源坏了**：先看列表规则是否**自己发请求**（`isSelfFetchingRule()`：`<js>`/`@js:` + `java.ajax|get|post|connect|fetch`）。
  七猫 `bookList` 是 `<js>`，分类 url 只是路由提示、页面 404 是正常形态。
- 发现侧回落（上游 `BookList.kt:85-87`）：`ruleExplore.bookList` **空 ⇒ 整个 `ruleExplore` 被 `ruleSearch` 取代**（非逐字段回落）。
- `getString` = `getStringList().join("\n")`（不是取第一个；我曾按"取第一个"写测试，是测试错）。
- `bookUrlPattern` 本仓**完全不消费**（填错不影响搜索/详情/目录）。

**性能与计数**
- 三种耗时**必须分开记**：`cpu`（成本）· **`单片最长`（会不会卡 UI）** · 墙钟（含让出，会被别的任务污染）。只报墙钟会误判「巡检堵了 620ms」。
- worker 比 L1 **慢 2.2~2.3×**（0.8~0.9 vs 1.7~2.1ms/次）；worker 化的收益是**不堵主线程**，不是 p50。含 `java.ajax` 的脚本才真快（不 spawn curl）。
- 并发去重用**共享 in-flight Promise**，不要 `if (running) return last`（后来者拿到 null/旧快照 = 静默失败）。

**工程卫生**
- ★ **`data/browser-profiles` 含 CF clearance 与登录态 ⇒ 绝不删**。一次性产物（`tmp/` + 根 `.tmp-*`）曾达 5.9GB/13.5 万文件。
- 体积扫描用 python `os.scandir` 递归（1~2 分钟）；**`du` 在本机 F 盘 10 分钟不出结果**。
- `tmp/*.mjs|*.mts|*.py` 在 `.gitignore` 有例外 ⇒ **误删可 `git restore -- tmp/` 找回**（10-08 前那批 .sh/.js 没例外，永久丢失）。
- `@yuedu/core` 全量导入会拖进 jsdom/node:vm（web 端崩）⇒ 用子路径导出（`@yuedu/core/diagnose`）。
- `vite build` 的 `prepareOutDir` 偶发失败（dist 被占/索引、`safe-delete` shim 超时）⇒ `rm -rf apps/web/dist` 再 build。
- Vue 模板里字面量 `'{{page}}'` 会被当插值（编译报 `Property 'page' does not exist`）⇒ 用常量。
- 源医生巡检两条铁律：**首轮只建基线不播报**（存量错误是导入时就有）；**基线必须跨重启**（否则每次重启都算首轮 ⇒ 永久静默）。
- rule-lint 误报纪律：`@js:` + `##` 合法、单个 `##` 合法、JS 里的 `{{` 是普通大括号（L005 因 1212 条假阳性撤销）。
