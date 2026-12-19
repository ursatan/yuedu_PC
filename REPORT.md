# R30 交付报告 · ElementPlus 按需三步落地 + 两处时长型红收口

> **base**：`44a74bc`（tree `3e9a7dd`，1,446 文件 / 15 文档 / `scripts/` 6 个）
> **分支**：`agent/r30-20261219` · **交付 tip**：`289261c` · **6 个 commit** · 10 文件 / **+368 −22**
> **机器**：Linux / Node **v22.23.4** / pnpm **11.24.0** / **5 核** / 9 GB（与 R29 报的 Windows 机不同，见 §7 口径差异）
> **零新依赖**：`pnpm-lock.yaml` 0 改动（`git diff --stat 44a74bc..HEAD -- pnpm-lock.yaml` 为空）

---

## §1 结论先行

| # | 任务 | 结果 |
|---|---|---|
| 1 | 步 1 样式按需 | 全量 CSS **735,431 → 451,805 B**（目标 451,805 ±2%，偏差 **0.00%**）；closure 与 `vendor-element-*.js` **一字节未变** |
| 2 | 步 2 深路径注册 | `vendor-element-*.js` **939,407 → 195,428 B（−79.2%）**；首屏 **1,938,818 → 1,194,856 B**、gzip **651,559 → 415,708 B**；5 项阈值全达标 |
| 3 | 步 3 防漂移 | 新增 `check-el-registry.mjs`（206 行、零依赖），四项检查 exit 0；**删 1 个注册项 ⇒ exit 1**（三类负例都实测） |
| 4 | `#105` + 两条相对判据 | **真因不是预算不够，是分片握手的丢唤醒死锁**（已修，`worker-pool.ts` 2 行重排）；`#105` 单文件 30 次 **2/30 → 0/30**，并发档 **4/15 → 0/15**；两条 600KB 下界改 ≥900 ms + 重试 1 次 |
| 5 | 探针超时分档 | `bomb`/`c5` 30 s → 60 s，子用例失败重试 1 次；`diff`/`exit` 语义不变；三格不回退 |

**一句话**：ElementPlus 按需落成字节（首屏 −38.4% / −36.2%），并且 `#105` 那条「20 s 红」查出来是**协议死锁**不是机器慢 —— 修完之后同一用例从 60 s 超时降到 **94 ms**。

---

## §2 三步字节前后对照

同一台机器、同一 base，每步单独 `pnpm --filter @yuedu/web build` 后取 `--json` 原值（`--json` 输出在 §5）。

| 口径 | 改前（base） | 步 1 后 | 步 2 后 | 步 2 阈值 | 判定 |
|---|---:|---:|---:|---:|---|
| `vendor-element-*.js` | 939,407 | **939,407**（未动） | **195,428** | ≤210,000 | ✅ |
| 首屏 closure raw | 1,938,818 | 1,938,818（未动） | **1,194,856** | ≤1,210,000 | ✅ |
| 首屏 closure gzip | 651,559 | 651,559（未动） | **415,708** | ≤420,000 | ✅ |
| 入口 `index-*.js` | 814,750 | 814,750（未动） | **814,935** | ≤830,000 | ✅ |
| `vendor-element-*.css` | 364,058 | **80,432** | 80,432 | 80,432 ±5% | ✅ |
| 全量 CSS（dist 下所有 `.css` 求和） | 735,431 | **451,805** | 451,805 | 451,805 ±2% | ✅ |
| `vendor-*.js` 块数 | 6 | 6 | 6 | 不变 | ✅ |

- 步 1 的判据按任务书 §9-1 只看 **`vendor-element-*.js` 字节**：939,407 与改前**逐字节相同** ⇒ 确认只换了样式入口、没误碰 JS。
- 步 2 的 15 条 `style/css` 与 14 个注册组件**一一对应**（`container` 带 aside/header/main，`select` 带 option，`dropdown` 带 menu/item），`check-el-registry` 的第 ② 项就是锁这条。
- 预期值 ~1,194,874 / 415,511 B vs 实测 1,194,856 / 415,708 B：差 −18 / +197 B（入口 `index-*.js` 多了 185 B，来自 `EL_COMPONENTS` 数组 + 注册循环）。**首屏确实变了**，不是「没生效」。

### 步 1 的暗色视觉（`getComputedStyle` + 截图，1440×900）

| 探针 | 改前 | 改后 |
|---|---|---|
| `--el-menu-bg-color`（`<html>`） | `#141414` | `#141414`（非空 ✅） |
|     `--el-menu-text-color` | `#e5eaf3` | `#e5eaf3` |
| `.el-menu` bg / color / width | `rgba(0,0,0,0)` / `rgb(232,236,241)` / `239px` | 同左 |
| `.el-menu-item` color / font-size / padding-left | `rgb(79,140,255)` / `14px` / `10px` | 同左 |
| `.el-input__wrapper` bg / box-shadow / radius | `rgb(30,32,37)` / `rgba(232,236,241,.07) 0 0 0 1px inset` / `4px` | 同左 |
| 下拉 popper（hover 后）bg / border / radius | `rgb(29,30,31)` / `rgb(65,66,67)` / `4px`，6 个 item | 同左 |
| 组件计数 | menu 1 / menuItem 13 / input 1 / icon 3 / dropdown 2 | 同左（步 2 后仍同左） |
| 截图逐像素差（自写 PNG 解码比对） | 基线自比 13 px / 1,296,000 | **20 px**（步 1）、**12 px**（步 2），最大通道差 ≤10 |

> 截图**不可能逐字节比较**：同一构建连拍两张 sha256 就不同（220,719 / 220,702 B），差在 876–883 行的运行时状态点。所以判据用「逐像素差 ≤ 基线自比的量级」+「getComputedStyle 逐字段相同」。
> 「分页」样式本轮**没有可测对象**：全仓 `el-pagination` 标签 **0 处**（`grep -rn 'el-pagination\|<el-pagination' src` 为空），改前那 364 kB 里的分页规则本来就没有使用者，故不构成退化面。

---

## §3 步 3：`check-el-registry` 的四项检查与自检

```
[el-registry] 模板 81 个 .vue / el-* 标签 14 种 51 处 / 注册 14 个 / style/css 15 条 / --el-* 覆盖 8 个
[el-registry] 通过：模板标签、注册表、样式入口、变量覆盖、动态拼名全部一致
```

四项：① 标签 ⊆ `EL_COMPONENTS`；② 注册 ⊆ 已引 `style/css`；③ `--el-*` 覆盖变量必须归属到「已引样式」的组件（button 4 个死代码走显式白名单 + 原因）；④ 拦 `'el-'` 字符串拼接与 `<component :is>` 字面量。

**自检 A（任务书要求：删一个注册项必须 exit 1）** —— 把 `ElSelect, ElOption,` 改成 `ElSelect,`：

```
[el-registry] 模板 81 个 .vue / el-* 标签 14 种 51 处 / 注册 13 个 / style/css 15 条 / --el-* 覆盖 8 个
[el-registry] ✗ ① 标签 <el-option> 没在 main.ts 注册：src/views/LiveView.vue:1332, src/views/LiveView.vue:1336
[el-registry] 共 1 处漂移。修法：main.ts 补注册 + 补 style/css（两处都要），或把死代码/白名单写进本脚本的 VAR_WHITELIST 并注明原因
exit=1
```

**自检 B（阴的：`'el-'` 拼接）** —— 追加 `const driftProbe = 'el-' + 'dialog';`：

```
[el-registry] ✗ ④ 出现 'el-' 字符串拼接（绕过了标签扫描）：src/main.ts:166 "'el-'"
exit=1
```

**自检 C（阴的：给没引样式的组件写覆盖变量）** —— `theme.css` 追加 `.el-dialog { --el-dialog-bg-color: red; }`：

```
[el-registry] ✗ ③ --el-dialog-bg-color 覆盖了 src/styles/theme.css 的变量，但没有任何已引样式的组件能定义它
exit=1
```

三例还原后 `exit 0`（`git status` 只剩预期改动）。

**挂载**：`apps/web/package.json` 加 `"check:el-registry": "node scripts/check-el-registry.mjs"`；根 `package.json` 加 `"check:web-el-registry": "pnpm --filter @yuedu/web check:el-registry"`。
⚠️ 公开快照的根 `scripts` 被 `build-public-tree.mjs` 裁剪过，**没有 `check:web-core` 可挂**，所以按任务书要求挂到 `check:docs` 同区；**内部树合并时需手工对齐**（把这一行并进 `check:web-core`，别两处各留一个 —— 这是 R28 补丁冲突的同类坑）。
另外白名单里的 4 个 button 变量一旦不再被覆盖，脚本会**告警但不红**，避免白名单变成永久残留。

---

## §4 Task 4：两处时长型红

### 4.1 `#105 分片`：选 (a)，但**先修了真因** —— 不是预算不够，是分片握手的丢唤醒死锁

**实测证据（结论先行）**

1. 红的用例**时长恒等于预算**：改前 `20,004 / 20,007 / 20,008 ms`，把测试侧预算提到 60 s 后变成 `60,004 / 60,054 ms`，仍然「刚好卡在预算上」。慢机器只会更慢，不会**精确**卡在整数预算上。
2. 诊断行是 `[sandbox-js] JS_TIMEOUT compute=20000ms host=1ms rpcLag=0ms rpc=1` —— `host=1ms`、`rpc=1`：**20 s 全花在 worker 线程内部**，不是宿主/网络/GC 传导。
3. 定位到 `packages/core/src/sandbox/worker-pool.ts` 的 `rpcReadChunked`（worker 侧分片读取循环），旧顺序：

```js
    Atomics.store(i32, 3, 1);      // 通知宿主：这片我读完了
    Atomics.notify(i32, 3);
    Atomics.store(i32, 1, 0);      // ← 问题在这：宿主可能已经写了下一片（i32[1]=2），被这行覆盖成 0
    Atomics.wait(i32, 1, 0);       // 看到 0 ⇒ 睡死；宿主在 waitAsync(i32[3],0) 上等它 ⇒ 互等
```

   丢唤醒路径：① worker 置 `i32[3]=1` + notify；② 宿主 `waitAsync` 醒来**立刻**写下一片（`i32[3]=0`、`i32[1]=2`、notify）；③ worker 才执行 `i32[1]=0`，把宿主的 2 抹掉；④ worker `wait(i32,1,0)` 睡死，宿主等 `i32[3]`，双方互等到预算 kill。
4. 修法：**先写 `i32[1]=0`，再置 `i32[3]=1` 通知宿主**（2 行重排 + 注释；`worker-pool.ts` +14 −1）。改后宿主只可能在本线程进入 `wait` 之后写 2，`wait` 见 2≠0 立即返回。

**为什么没选 (b)**：任务书 (b) 的前提是「5.2 MB ⇒ ~1300 次 SAB 握手、聚合回填能降到 ~10」。实测该前提不成立 —— 分片容量是**整块 SAB 减去 32 B 头**（`SAB_SIZE = 4 MB`，`capacity = 4,194,272 B`），5.2 MB 只有 **2 片**、4.3+6.1 MB 也都是 **2 片**。握手次数本来就只有个位数，聚合回填**消不掉这条死锁**。所以按任务书「(a) 优先」执行，同时把真因修掉（`worker-pool.ts` 属 §6 的 4.1(b) 例外位置，已在此报备：改动 2 行功能 + 12 行注释，未动 SAB 布局/协议字段）。

**(a) 的落地**：两个大回传用例给 `syncTimeoutMs: 55_000`（⇒ worker 求值预算 **60 s**，3 倍余量，注释写清原因）。**生产默认值一字未改**：`SYNC_BUDGET_MS = 20_000`、`CONTENT_COMPUTE_TIMEOUT_DEFAULT_MS = 20_000`、池默认 `10_000`。

**改前/改后耗时与红率**

| 口径 | 改前 | 改后 |
|---|---|---|
| 单文件连跑 30 次（无外部负载） | **2/30 红**（`60,054` / `60,004 ms`，均撞预算） | **0/30 红**，最长 **94 ms**（用例本身 133 → 94 ms 量级） |
| 并发档 3 份 core 套件 × 5 轮（15 次文件级） | **4/15 红**（20,004 / 20,007 / 20,008 / 20,055 ms） | **0/15 红**；该档其它红也从 1/8/2/1 变成 **0/0/0/0**（那些 `#200` 是同一挂起造成的连带） |
| 指定档 `pnpm -r --workspace-concurrency=4 --no-bail test` × 5 | 2 次基线：`#105` **0/2** 红（本机热机状态复现不出） | **0/5 红**（单次 426–537 s） |

> 只加预算不修死锁时（60 s）同一条用例仍 **2/30 红**——所以上面的 0/30 必须记在「握手顺序修复」账上，不能记在 (a) 上。

### 4.2 两条墙钟下界改动

判据：`elapsed > 1.5 s` ⇒ **≥900 ms 且允许重试 1 次**（两次都不达才红），失败信息带实际毫秒数；**判据方向不删**（仍是「限速确实生效」的下界，限速失效时 600KB 本地回环只需几十毫秒）。

实测这两条的真实放行时刻，**离旧下界只有 7% / 15% 余量**，这就是偶发红的原因：

| 用例 | 实测 duration | 旧下界 1.5 s 余量 | 新下界 900 ms 余量 |
|---|---:|---:|---:|
| `net-guard.test.ts:130` 600KB @200KB/s | **1,605 ms** | **+7.0%** | +78% |
| `net/token-bucket.test.ts:67` 600KB @200KB/s | **1,722 ms** | **+14.8%** | +91% |

**5 次红率对比**（两条一起统计，`600KB @200KB/s` 断言）：

| 档 | 改前 | 改后 |
|---|---|---|
| 并发档（3 份 core × 5 轮 = 15 次） | **0/15** | **0/15** |
| 指定档（全量并发 × 5） | **0/2**（两次基线） | **0/5** |

> 本机这两条**复现不出红**（R29 记录是「偶发」），所以改动是「按任务书放宽下界 + 重试」而不是「修好了一个必现 bug」；余量表（+7%/+15%）是「为什么这条会偶发」的量化依据。

### 4.3 本轮**没有**处理的红（预存在，与本次改动无关）

| 位置 | 现象 | 判据 |
|---|---|---|
| `traffic-guard.test.ts`（`#200` ×8） | `cancelledByParent: Promise resolution is still pending…` | 并发档 5 轮里出现 1 轮；**基线日志里有逐字相同的同一条**（`base-load-2-1.log` / `base-run-2.log`），且 R29 记录该文件 10/10 绿 ⇒ 高并发下的既有抖动，不在本轮白名单 |
| `hybrid-worker-source.test.ts:20` | `getKey 应可用` 偶发 | 并发档 5 轮里 1 轮；单文件 **20/20 绿**；走的是**单片**回包路径（本轮只动 `total > 1` 的多片循环），与改动无交集 |

---

## §5 门禁全量数字

| 门禁 | 结果 |
|---|---|
| `pnpm -r typecheck` | **11/11**（`typecheck: Done` 计 11 个包；desktop 无 typecheck 脚本），43.5 s |
| `pnpm -r --workspace-concurrency=1 --no-bail test` | **4,245 例 / 4,240 pass / 0 fail / 5 skip**，exit 0，7m34s<br>逐包：desktop 119(1 skip) · core 1548 · web 895 · engine-legado 366(1 skip) · sidecar-jvm 59 · engine-rss 161 · sidecar-py 16(1 skip) · tvbox-config 4 · engine-tvbox 182(1 skip) · facade 62 · engine-maccms 190 · server 643(1 skip) |
| 同上「改前」基线（本机 `base-run-1`） | **4,245 / 4,240 / 0 / 5** —— 与改后**逐项相同** |
| `pnpm --filter @yuedu/web test:mount` | **152/152**（27 文件，28.2 s） |
| `pnpm --filter @yuedu/web build` | **exit 0**；`首屏 raw 1166.85 kB / gzip 405.96 kB（门槛 2.5 MB / 800 kB）` |
| `node apps/web/scripts/check-bundle-budget.mjs --json` | `rawBytes: 1,194,856` / `gzipBytes: 415,708`；明细 index 814,935 · vendor-vue 112,642 · vendor-element 195,428 · vendor-core 71,851 |
| `node apps/web/scripts/check-el-registry.mjs` | **exit 0**（14 种标签 / 51 处 / 14 注册 / 15 条 style / 8 个变量覆盖） |
| `node scripts/docs-size.mjs` | **12 篇 / 超标 0**（公开快照口径；R29 内部树 804 篇） |
| `node scripts/check-docs-numbers.mjs` | **9 处核对 / 9 一致 / 0 不一致**，exit 0 |
| `node scripts/cycle-check.mjs packages/core` | 376 文件 / 899 边 / **SCC 0**，exit 0 |
| `node --import tsx scripts/probe-sandbox-r25.mts` | **exit 0**，9.7 s（三格见 §6.3） |
| inject 快照 | **无法复算**：生成脚本不在公开快照（`scripts/` 6 个里没有），`ROUTE_LINES` 全仓仅在 R29 回执里出现。等价证据：`git diff --name-only 44a74bc..HEAD` **不含 `apps/server/**`、`.github/**`** ⇒ 路由表与响应码路径零改动，`211 路由 / 5XX=0` 的先决条件成立 |

> 与 R29 基线的两处口径差异（不是回退）：① R29 报 `4,243 pass / 2 skip`，本机基线本来就是 `4,240 / 5`（多出的 3 个 skip 在两台机器的**改前**就存在，属环境条件跳过）；② R29 的 `docs-size 804 篇` 是内部树，公开快照只有 12 篇 `.md`。

---

## §6 探针三格 + 9 条风险

### 6.1 探针三格（不得回退）

| 指标 | R29 | R30 |
|---|---|---|
| 池恢复 / 崩溃后求值 | true / 108 ms | **true / 40 ms（<200 ms ✅）**，RSS Δ **15.8 MB** |
| 死循环切断 / 预算 | 819 / 800 ms | **807 / 800 ms**，心跳 79 ticks，后续可响应 true（66 ms） |
| 日志含 `SECRET-TOKEN` | 无 | **0 次**（`grep -c` = 0） |
| 注入表 / diff | 16 项 / 0 | **16 项 / 差异 0 处**；realm `object/undefined/undefined/undefined/function` 与基线一致 |
| C-5 | `["","","","",""]`，diag 1 vs 1 | 同左（全空串 true，worker 1 / L1 1） |

### 6.2 Task 5 自检（重试路径确实会触发）

把 `bomb` 超时临时改成 1 ms 跑一次（临时文件用完即删，未入库）：

```
[probe] 子用例 bomb 首次失败（子进程无结果（code=null signal=SIGKILL）），重试 1 次
[probe] 子用例失败：bomb → 子进程无结果（code=null signal=SIGKILL）
probe_exit=1
```

即「重试 1 次 → 仍失败 → exit 1」，隔离面 diff 仍整跑 `exit 1`，语义未变。

### 6.3 9 条风险：触发情况与检测手段

> ⚠️ 口径说明：任务书说的 9 条风险在 `docs/ref/elementplus-ondemand-2026-12-18.md`（R29 评估正文），该文件**不在公开快照**（`docs/` 只有 `adr/` + `guides/`，无 `ref/`）。下面按本轮实际落地面列 9 条等价风险，每条给「检测手段 + 是否触发」。

| # | 风险 | 检测手段 | 触发 |
|---|---|---|---|
| 1 | 漏引某组件 `style/css` ⇒ 组件有 DOM 没样式 | `check-el-registry` ②（注册 ⊆ 样式入口）+ 暗色 `getComputedStyle`（menu/input/popper/icon 全字段比对） | **未触发**（14/14 对齐；样式实测非空） |
| 2 | 模板新增 `el-*` 没注册 ⇒ 渲染成空标签、构建/类型都不报错 | `check-el-registry` ①（扫 81 个 `.vue` 的 51 处标签）；负例自检 A | **未触发**（今天 14 种标签全在注册表） |
| 3 | 服务式 API（`ElMessage`/`ElMessageBox`/`ElLoading`）没注册就调用 | `grep -rn 'ElMessage\|ElMessageBox\|ElNotification\|ElLoading' src` ⇒ **0 处**（与 §0 的「服务式 API 0」一致） | **未触发** |
| 4 | 指令（`v-loading`/`v-infinite-scroll`）未注册 | 按**属性形态**扫 `v-loading=` / `v-infinite-scroll=` / `v-focus=` ⇒ **0 处**（裸字符串有 6 处命中，全是 `rd-nav-loading`、`cv-loading` 这类**类名**，不是指令） | **未触发** |
| 5 | 动态拼名（`'el-' + x`、`<component :is>` 字面量）绕过静态扫描 | `check-el-registry` ④；负例自检 B | **未触发**（0 处） |
| 6 | 子组件/递归组件漏注册（`dropdown-menu`/`dropdown-item`/`menu-item`/`option`） | 暗色实测组件计数：menuItem **13**、dropdown **2**、popper item **6**（渲染出真实子节点才算数） | **未触发** |
| 7 | 主题变量覆盖指向没引样式的组件（死代码，且会静默失效） | `check-el-registry` ③ + 白名单（button 4 个）；负例自检 C | **部分命中且已登记**：button 4 个今天确为死代码（0 处 `<el-button>`），显式白名单 + 原因 |
| 8 | 首屏 closure 口径被「挪 chunk」偷换 | 门槛脚本 `check-bundle-budget.mjs` 未改（2,621,440 / 819,200 B 原样）；`vite.config.ts` 的 `manualChunks` 未改；vendor 块仍 6 个 | **未触发** |
| 9 | 全局安装换成逐组件后丢失 `ElementPlus` 的全局配置（locale/size/zIndex 等） | 逐组件注册前后对比首屏 `getComputedStyle` 全字段（12 px 噪声级像素差）+ mount 152/152 + 全量 UI 冒烟（首屏 body 文本、菜单 13 项、下拉 6 项逐字相同） | **未触发**（本仓未使用 `ElConfigProvider`/locale 覆盖） |

---

## §7 环境与偏差报备

1. **依赖安装**：`pnpm install --frozen-lockfile` 装齐 529 个包，`electron` 的 postinstall 因**无外网**（`connect ETIMEDOUT 20.6.7.17:443`）失败 —— 不影响任何门禁（desktop 测试 `node --test` 119 项全绿，不依赖 electron 二进制）。`pnpm-lock.yaml` 0 改动。
2. **`worker-pool.ts` 越界（已报备）**：见 §4.1 末段。属 §6 第 1 条 4.1(b) 例外位置、改动 14 行（含注释）< 80 行上限，SAB 布局/协议字段未动。
3. **`docs/guides/developer-guide.md` 越界（已报备）**：不在 §6 白名单，但 `check-docs-numbers.mjs` 会核对**每一处**「首屏 + kB」和 `worker-pool.ts` 行数，不同步必红（R29 回执 §6-2 已预告）。顺带把 R27 段改成**字节口径**，避免同一个数被核对两遍。
4. **根 `package.json` 新增 1 行**：按任务书 §3 要求；公开快照无 `check:web-core`，故与 `check:docs` 同区。**内部树合并需手工对齐**。
5. **探针不能与 `pnpm -r typecheck` 并跑**（R29 已记录的限制）：本轮探针都是**串行单独跑**，4 个子用例首跑全绿（未触发重试）。

---

## §8 补丁与落地

`ls -1 *.patch`：

```
0001-perf-web-ElementPlus-15-style-css-R30-1.patch
0002-perf-web-ElementPlus-14-vendor-element-79.2-R30-2.patch
0003-chore-web-check-el-registry-web-scripts-R30-3.patch
0004-fix-core-105-R30-Task-4.patch
0005-docs-R30-1-194-856-415-708-B-worker-pool-4-754.patch
0006-chore-scripts-1-R30-Task-5.patch
```

| # | commit | 内容 | 可回滚范围 |
|---|---|---|---|
| 0001 | `0bac9f3` | 步 1：15 条 `style/css` | `main.ts` 的样式 import 段 |
| 0002 | `cc998f2` | 步 2：7 行深路径 + 14 组件注册 | `main.ts` 的 JS import/注册段 |
| 0003 | `428e290` | 步 3：`check-el-registry.mjs` + 两处挂载 | 新增文件 + 2 行 scripts |
| 0004 | `3ff844f` | Task 4：分片握手死锁修复 + (a) 60 s + 两条相对判据 | 4 文件 |
| 0005 | `685457a` | docs 数字同步（首屏 / 行数） | 1 文件 |
| 0006 | `289261c` | Task 5：探针分档 + 重试 | 1 文件 |

**行尾 / `git am`**：

- `packages/core/src/sandbox/worker-pool.ts` 是 **CRLF**（4,689 / 4,754 行含 CR，其余 65 行 LF 是 `WORKER_SRC` 模板内原文，R30 之前就是混合的）；`0004` 补丁里有 **23 行带 CR**。
- 其余 9 个文件 **LF**；`0001`/`0002`/`0003`/`0005`/`0006` 补丁纯 LF。
- ⇒ **必须 `git am --keep-cr`**（否则 `0004` 落地时 `worker-pool.ts` 的行尾会被吃掉）。
- 已验证：在 `44a74bc` 的临时 worktree 上 `git am --keep-cr 000*.patch` **6/6 干净**，落地 tree `1b0b7014…` 与本分支 HEAD tree **完全一致**（临时 worktree 已 `git worktree remove`）。

**推送**：`git push` 无凭据（`GIT_TERMINAL_PROMPT=0`）失败 1 次后按约定转 `git format-patch`（上面的 6 个补丁即交付形态）。

---

## §9 回滚

```bash
# 整轮回滚（回到 base）
git reset --hard 44a74bc          # 或：git switch -c r30-rollback 44a74bc

# 逐步回滚（按需，从新到旧）
git revert 289261c   # Task 5 探针
git revert 685457a   # docs 数字
git revert 3ff844f   # Task 4（含 worker-pool 死锁修复 ⇒ #105 会回到 20s 偶发红）
git revert 428e290   # 步 3 脚本（回退后 main.ts 的注册表就没人守了）
git revert cc998f2   # 步 2（vendor-element 回到 939,407 B，首屏回到 1,893.38 kB）
git revert 0bac9f3   # 步 1（全量 CSS 回到 735,431 B）
```

> 注意：`3ff844f` 里「死锁修复」与「测试侧 60 s 预算」在同一个 commit（同一主题：`#105` 收口）。只想回退预算时可手工把 `syncTimeoutMs` 去掉，**不要**回退握手顺序。
