# 悦读（yuedu_PC）开发者文档 v0.2

> **适用基线**：`c5be11f`（tree `ce7e79b`，R15 合并后的公开快照）。所有路径、行号、测试数字均在该提交上核对；核不准的只写文件名。
> **读者**：第一次接触本仓库、需要把 Web / 服务端 / 桌面端跑起来并改代码的开发者。
> **口径**：本文把「公开快照」与「内部仓库」分开写。快照裁剪造成的「脚本缺失 / docs 很少」不作为缺陷。
> **配套**：架构决策见 [`../adr/README.md`](../adr/README.md)；书源写法见 [`source-authoring.md`](./source-authoring.md)。
> **入口**：四册的选册入口见 [`README.md`](./README.md)；文案用词见 [`terminology.md`](./terminology.md)（11 组唯一叫法，改 UI 文案前先查）。

---

## 目录

1. [项目一句话与阅读顺序](#1-项目一句话与阅读顺序)
2. [仓库结构与包职责](#2-仓库结构与包职责)
3. [环境要求与开发启动](#3-环境要求与开发启动)
4. [构建与发布](#4-构建与发布)
5. [测试与门禁](#5-测试与门禁)
6. [服务端架构](#6-服务端架构)
7. [代理安全边界](#7-代理安全边界)
8. [源执行链路与引擎柜](#8-源执行链路与引擎柜)
9. [前端结构](#9-前端结构)
10. [后续迭代（服务端 16 条有效项）](#10-后续迭代服务端-16-条有效项)
11. [贡献约定](#11-贡献约定)
12. [未验证清单](#12-未验证清单)
- [附录 A 命令速查](#附录-a-命令速查)
- [附录 B 环境变量](#附录-b-环境变量)
- [附录 C 路由簇](#附录-c-路由簇)

---

## 1. 项目一句话与阅读顺序

悦读是一个**本地优先**的阅读平台：Electron 提供主窗口，Fastify 服务端负责源解析、缓存、备份与进度同步；仓库把 Legado 书源、AppleCMS（maccms）、RSS、TVBox 等源规则解析成统一门面，但**不携带任何源规则**。

建议阅读顺序：

1. §2 结构 → §3 启动，先把服务端与 Web 跑起来；
2. §5 测试与门禁，知道改哪里该跑哪条命令；
3. §6 服务端架构 → §7 代理安全边界（改 `/api/proxy` 前必读）；
4. §8 源执行链路，理解一次 `run` 怎么落到引擎；
5. §10 后续迭代，避免重复评估已完成/已撤回的项。

---

## 2. 仓库结构与包职责

### 2.1 顶层布局

```text
yuedu_PC/
├─ apps/
│  ├─ server/        Fastify 5 服务端
│  ├─ web/           Vue 3 + Vite 前端
│  └─ desktop/       Electron 主进程 + 构建/打包脚本
├─ packages/
│  ├─ core/          契约、选择器、网络门禁、沙箱、存储、TTS、导出、诊断
│  ├─ engine-legado/ Legado 书源引擎
│  ├─ engine-maccms/ AppleCMS 影视引擎
│  ├─ engine-rss/    RSS 订阅源引擎
│  ├─ engine-tvbox/  TVBox / CatVod / drpy 引擎
│  ├─ tvbox-config/  TVBox 配置层（只依赖 core；facade 与 engine-tvbox 共用）
│  ├─ facade/        EngineHub、导入器、加密、zip、WebDAV 客户端
│  ├─ sidecar-jvm/   jar 源的可选 JVM 侧车
│  └─ sidecar-py/    Python 源的可选 CPython 侧车
├─ scripts/          文档体检 / 发布自检 / Release 正文（公开快照仅 3 个）
├─ data/             运行期数据目录（不入库）
└─ pnpm-workspace.yaml / tsconfig.base.json / package.json
```

工作区定义见 `pnpm-workspace.yaml:1-5`：`packages/*` 与 `apps/*` 都是 workspace 包；`pnpm install` 报「all 14 workspace projects」（13 个包 + 根）。

依赖方向：

```text
apps/web ──HTTP──> apps/server ──> packages/facade ──> packages/core
                                   apps/server ──> packages/engine-* ──> packages/core
apps/desktop ──spawn──> apps/server（bundle 或 tsx）
```

`packages/facade` 当前只依赖 `@yuedu/core` 与 `@yuedu/tvbox-config`（导入分诊与 TVBox 配置展开的纯函数；R22 起**不再依赖** `@yuedu/engine-tvbox`）；`hub.ts` 不 import 任何引擎实现。该边界由 [ADR-0003](../adr/ADR-0003-forbid-facade-to-engine.md) 冻结。

两条实测（改依赖前先跑，命中即越界）：

```bash
git grep -n "@yuedu/engine-" -- packages/facade    # 0 命中（R22 起）
node -p "Object.keys(require('./packages/facade/package.json').dependencies).join(',')"
# @yuedu/core,@yuedu/tvbox-config
```

`tvbox-config` 是**配置层而不是引擎**：外壳解开 / 模型归一 / 分诊 / CMS 投影 / 仓库形态，**只依赖 `core`**（无网络、无状态、无引擎实例）；`engine-tvbox` 原样 re-export 这些名字，对外 API 零变化（`packages/engine-tvbox/src/index.ts:12-40`）。取数动作（`home`/`category`/`search`/`detail`/`play`）仍在 `engine-tvbox`。

### 2.2 各包职责与入口

| 包/应用 | 包名 | 入口 | 职责与关键文件 |
|---|---|---|---|
| `packages/core` | `@yuedu/core` | `packages/core/src/index.ts` | 契约（`src/contract/`）、选择器（`src/selector/`）、网络门禁（`src/net/`）、JS/DOM 沙箱（`src/sandbox/`）、KV / 用户数据 / 源库（`src/store.ts`、`src/user-store/`、`src/source-store/`）、TTS（`src/tts/`）、导出（`src/export/`）、诊断（`src/diag/`）。子路径通过 `packages/core/package.json` 的 `exports` 白名单导出。 |
| `packages/engine-legado` | `@yuedu/engine-legado` | `packages/engine-legado/src/index.ts` | Legado `bookSource` 兼容实现；`engine.ts` 动作分发，`model/` 是规则模型，`schema/book-source.schema.json` 是 117 字段真值。 |
| `packages/engine-maccms` | `@yuedu/engine-maccms` | `packages/engine-maccms/src/index.ts` | AppleCMS 的 `list/detail/play` 接口与 XML/JSON 归一。 |
| `packages/engine-rss` | `@yuedu/engine-rss` | `packages/engine-rss/src/index.ts` | RSS/Atom 解析、列表/正文规则、登录与环境变量。 |
| `packages/engine-tvbox` | `@yuedu/engine-tvbox` | `packages/engine-tvbox/src/index.ts` | TVBox 配置展开、CatVod/drpy/jar/py 源适配。 |
| `packages/tvbox-config` | `@yuedu/tvbox-config` | `packages/tvbox-config/src/index.ts` | TVBox **配置层**（不是引擎）：外壳解开、模型归一、分诊、Guard 映射、CMS 投影、相对路径、仓库形态。依赖只有 `@yuedu/core`；`engine-tvbox` 对它原样 re-export。 |
| `packages/facade` | `@yuedu/facade` | `packages/facade/src/index.ts` | `EngineHub`（`hub.ts`）：源注册、编译、`run/verify`；`importer.ts`；`secret-vault.ts`；`zip-writer.ts`；`webdav.ts`。 |
| `packages/sidecar-jvm` | `@yuedu/sidecar-jvm` | `packages/sidecar-jvm/src/index.ts` | 惰性启动 JVM、编译 `assets/SpiderRunner.java`、DEX/JAR 处理。 |
| `packages/sidecar-py` | `@yuedu/sidecar-py` | `packages/sidecar-py/src/index.ts` | 启动 CPython 子进程，按行协议执行 `assets/runner.py`。 |
| `apps/server` | `@yuedu/server` | `apps/server/src/index.ts` | 进程入口；`app.ts` 装配 Fastify 与路由；`routes/` 路由簇；`__tests__/` 与包内 `*.test.ts`。 |
| `apps/web` | `@yuedu/web` | `apps/web/src/main.ts` | Vue 3 + Pinia + Element Plus；`src/api.ts` 是 `/api` 薄封装；`vite.config.ts` 开发代理。 |
| `apps/desktop` | `@yuedu/desktop` | `apps/desktop/main.js` | Electron 主进程；`build-server.mjs` 打服务端 bundle；`prepare-dist.mjs` 准备打包资源。 |

### 2.3 阅读器的三个 composable（R13 拆分后）

开发者文档的目录结构必须反映这三处，**不能再写「全在 ReaderOverlay」**：

| 职责 | 文件 |
|---|---|
| 页内导航（`navBack` / `navGo` / `navForward` / `navReload`） | `apps/web/src/composables/useReaderFrameNav.ts`（`navBack` 在 `:112`） |
| HTML 壳与报文桥 | `apps/web/src/composables/useReaderHtmlShell.ts`（入口 `:88`） |
| 工具栏显隐 / 常显配置 | `apps/web/src/composables/useReaderToolbar.ts`（入口 `:39`） |

`ReaderOverlay.vue` 仍是最大的单文件：**7,385 总行 / 7,125 非空**（`wc -l` 与 `grep -c "[^[:space:]]"`）。它现在主要负责模板、样式与状态编排，导航/壳/工具栏逻辑已下沉到上述三个 composable。

相关：字典 `useReaderDict.ts`、嗅探 `useReaderSniff.ts`、自动翻页统计 `useReaderAutoPage*.ts` 簇、键盘 `useReaderKeyboard.ts`、分页 `useReaderPaging.ts`。

### 2.4 `data/` 与 `docs/`

- `data/` 是默认运行期数据目录（`YUEDU_DATA_DIR` 可覆盖），源库 `data/yuedu.db`、缓存、日志、Cookie 都在这里；`.gitignore` 已忽略 `data/*.json`、`data/yuedu.db*`、`data/blobs/`、`data/seed/` 等。
- 仓库与发布包**不包含源**；启动时源库为空是预期状态（启动日志会打印「源库为空（…）：安装即空库是预期状态」）。
- 公开快照的 `docs/` 随附读者文档：`README.md`、`guides/`（四册 + 索引 + `images/README.md`）、`adr/`（6 篇 + 索引）、`ref/`（3 篇：入口 chunk 评估 + 环境变量清单 + 视觉基线变更记录），共 **17** 篇 `.md`（`git ls-files 'docs' | grep -c '\.md$'`）；内部报告与历史归档不随快照发布。`pnpm check:docs` 只统计树内可见的篇数（`node scripts/docs-size.mjs` 实测「17 个 .md；超标 0 个」）。

### 2.5 公开快照裁剪说明（不是缺陷）

| 现象 | 公开快照 | 内部仓库 | 结论 |
|---|---|---|---|
| 根 `package.json` 脚本 | 7 个（`typecheck` / `test` / `test:all` / `check:docs` / `check:web-el-registry` / `docs:check` / `inject:snapshot`） | 18 个，含 `check:release` / `check:web-core` / `yuedu` | 裁剪，不是缺陷 |
| `scripts/` | 22 个（`docs-size.mjs` / `check-release-clean.mjs` / `release-notes.mjs` / `cycle-check.mjs` / `probe-sandbox-r25.mts` / `check-docs-numbers.mjs` / `inject-snapshot.mts` / `inject-endpoints.json` / `stress-tests.mjs` / `guardrail-selftest.mjs` / `check-version-sync.mjs` / `check-arch.mjs` / `flk-probe.mjs` / `check-log-query.mjs` / `test-count.mjs` / `env-inventory.mjs` / `lint.mjs` / `check-no-explicit-any.mjs` / `check-no-important.mjs` / `release-checksums.mjs` / R54 新增 `capture-guide-shots.mjs`（手册配图采集）/ R69 新增 `build-worker-src.mjs`（worker 构建 + 漂移门）） | 另有 5 个内部脚本（`src.mts` / `source-tdd.mts` / `gen-app-icon.mjs` / `run-node-cpu.ps1` / `probe-203-read-aloud.mjs`） | 裁剪 |
| `docs/` | 16 篇（README + 四册 + 2 个索引 + 6 篇 ADR + 2 篇 ref + `images/README.md`；连根目录 3 篇共 19 篇），`docs-size` 超标 0 | **947** 篇（含内部报告与归档；`node scripts/docs-size.mjs` 实测），`docs-size` 超标 0 | 裁剪 |
| `pnpm yuedu` / `scripts/source-tdd.mts` | 不存在 | 存在，`README.md:59-62` 与之一致 | 裁剪 |

`start-server.bat` 的 4 处本机绝对路径（旧 `:24/:43/:152/:220`）已在 R34 改为 `%~dp0` 推导仓库根；P2-bat 关闭（见 §10）。

### 2.6 R34 度量口径（数字只许引用脚本输出）

PP-03 的约束：UI/运行期/视觉三类数字**先落脚本、再引用**；与 12-20 评估原值有差异时写清口径差，不是谁错。

| 指标 | 当前值 | 取数命令 |
|---|---:|---|
| 对比度失败（`audit-contrast`，自足对） | 失败 **0** 处（R37 起点 72；`pairs` **266** —— R49 品牌标拆成「容器 + 字形」少 1 对，R57 `.toast-more` +1，R58 `.dlg-x` +1，R59 任务中心行 +1，R60 关闭控件配色统一 +23，R62 `.rd-toolset-x` 改复用 `.dlg-x` 删两条自足对 −2，见 §5.2 注） | `node apps/web/scripts/audit-ui.mjs --json` |
| 小字号（`audit-font-11`） | ≤11px **289** 处（≤11.5px **440**；R59 任务中心的状态角标用了 `--fs-2`(11px) +1；R62 只删配色覆盖、未动字号，脚本现值 440） | 同上 |
| 假按钮（`audit-fake-button`） | `@click` **117** 处（R37 起点 140，R38 改 21 处；R50 首页统计回到 4 卡 = 回到 R38 之后的数；R58 `CategoryScroller` 的 `.pop-close` 由 `span` 换成真按钮 −1；R106 隐藏态左缘菜单的 `li @click` 换成 `<button role="menuitem">` −1） | 同上 |
| `@media`（`audit-media`） | **27** 块 / 16 个文件（R37 加 1 块全局减少动效兜底；R50 撤掉 R49 首页 5 卡的 2 条折行；R51 播放失败骨架加 1 条 `prefers-reduced-motion`） | 同上 |
| `outline: none\|0`（`audit-focus`） | **35** 处（R37 未增减；焦点改用 `:focus-visible` 补环，不靠删 `outline`） | 同上 → `focus.outlineNone` |
| 触控目标 <32px（`audit-touch`） | 交互选择器里显式写死高度 **<32px 2 处**（阅读浮层小窗的 22px 控件与源管理器 `.src-ops > .btn.mini`；下界口径，padding 撑出来的高度静态算不出） | 同上 → `touch.smallTargets` |
| 减少动效兜底（`audit-reduced-motion`） | 组件级 2 个 `.vue`（`CoverImage` / `ReaderOverlay`）+ 全局 1 处 `styles/theme.css` | 同上 → `reducedMotion.files` |
| 侧车包内环（`scc-sidecar-jvm`） | 包内环 **0** 个 | `node scripts/cycle-check.mjs packages/sidecar-jvm` |
| bat 写死路径（`bat-abs-path`） | 写死本机绝对路径 **0** 处 | `grep -nE '[A-Za-z]:\\\\' start-server.bat` |

口径差（与 §9.4 的评估值对照）：

- 对比度：评估 **307** 是 DOM 节点（含继承背景与 Element Plus 内部样式）；脚本只判「同一条规则同时给了 `color` 与 `background`」的**自足对**（242 对），因此 72 是「静态可判定失败」的下界，继承背景的 1,087 处单列 `unpaired`，不是通过。
- 小字号：评估 **293 / 444**，脚本 **288 / 438**；差 5–6 条来自 `@font-face`/`@keyframes` 内声明与 `rem` 折算口径，脚本只数规则内的 `px` 字面量。
- 假按钮：评估与脚本都是 **140**（同一正则 `<(div|span|li)\\b[^>]*?@click`）。
- `@media`：评估 **22 块 / 15 个 `.vue`**，脚本 **25 块 / 16 个文件**（含 `styles/theme.css` 的 2 块，且按 `<style>` 块计）。
- 运行期：`measure-firstscreen.mjs` **R96 起两档口径**（`--profile slow\|fast`，档位表写死、不给任意数值入参）：
  `slow`（默认）= RTT 150 ms / 400 kbps 的**压力档**，只用于与 R92–R95 的历史数字做回归对照；
  `fast` = RTT 40 ms / 1.6 Mbps 的**判决档**，§7 的「≤4,000 ms」按这一档判（见 [`R96-firstscreen-profiles.md`](../ref/R96-firstscreen-profiles.md)）；
  **R92 起**改为「**LCP 稳定窗口**采样」（条数连续 3 s 不增即收敛，硬上限 60 s），并补了 `setFocusEmulationEnabled` + `bringToFront`
  —— 不加这两行 headless 下 LCP 恒为 `null`（R92 实测）。**R93 起**静态资源走构建期 `.gz`；
  **R94 起**启动期不再等「删除墓碑全量」与「净化规则」（见 [`R94-firstscreen-requests.md`](../ref/R94-firstscreen-requests.md)）；
  **R95 起** `/api/*` 的文本响应按需 gzip（见 §6.3.1 与 [`R95-api-compress.md`](../ref/R95-api-compress.md)）。
  完整链路（真实服务端 + 1058 条源）同一脚本、同一台机器的实测：

  | 轮次（档位） | 变更 | LCP 中位数 | 请求 / 传输 | DCL / load |
  |---|---|---:|---|---:|
  | R92（压力档） | — | 25,924 ms | 38 / 1,280 kB | ≈17.7 s |
  | R93（压力档） | 静态 `.gz` | 14,492 ms | 42 / 702 kB | ≈6.2 s |
  | R94（压力档） | 墓碑增量 + 规则延后 + 去 ico | 11,248 ms | 45 / 562 kB | ≈6.3 s |
  | R95（压力档） | API 文本响应 gzip（§6.3.1） | 8,496 ms | 45 / **418 kB** | ≈6.3 s |
  | R96（压力档） | 纯口径改动（对照） | 8,656 ms（±2% 噪声） | 38–45 / 418 kB | ≈6.2–7.6 s |
  | R96（判决档） | 同上，1.6 Mbps 首测 | 3,680 ms | 40–47 / 658–850 kB | ≈1.7–2.1 s |
  | R97（压力档） | 占位图 WebP（§6.3.1） | 10,912 ms（**LCP 换人，见下**） | 47 / 452–461 kB | ≈6.3 s |
  | R97（判决档） | 同上 | **2,916 ms** | 39–40 / **556–603 kB** | ≈1.7–2.1 s |
  | R98（判决档，缩略图开） | 封面缩略图（§6.3.1） | 2,816 ms | 46–56 / 622–723 kB | ≈1.7–2.0 s |
  | R98（判决档，缩略图关，A/B） | 同上 | 2,880 ms | 39–48 / 565–777 kB | ≈1.7–2.0 s |

  400 kbps 的传输下限：R92 25.6 s、R93 14.0 s、R94 **11.2 s**、R95/R96 **8.4 s** ⇒ **压力档曾经始终贴着带宽下限**。
  **判决档 3,680 → 2,916 ms（R97）≤ 4,000 ⇒ §7 的「先 ≤4,000」达成**；自有占位图已从 97 kB 降到 33 kB（R97）。
  ⚠️ **R98 的判决档两组落在噪声内，不许当作「缩略图无效」**：当日上游 3 个封面主机 4.2–5.7 s 超时 + 1 个 403，
  封面请求数 6/10/几笔不等、失败按 0 B 计，而占位卡（LCP 元素）的绘制时刻正是由这些超时决定 ⇒ 端到端 LCP 衡量的是
  「第几笔封面超时」。R98 改用两条可复现证据：真实封面单张 **55,155 → 10,908 B（−80.2%）**、隔离通道 10 张
  **312,074 → 78,830 B（−74.7%）**；要拿端到端差额，等上游恢复后用 `YUEDU_COVER_THUMB=0` 开关背靠背 A/B。
  ⚠️ **压力档 R97 的 10.9 s 不能当回退看**：那张 33 kB 的 WebP 在 11.2 s 画出来（R96 的 97 kB JPEG 在稳定窗口内
  根本没画出来，LCP 停在 8.3 s 的文字），**LCP 元素换成了更大的占位卡**，而 FCP 反而 8.4 → 8.0 s ⇒ 压力档已从判据降级为留档。
  ✅ **R105 起压力档改用确定性夹具**（`measure-firstscreen --fixture`）：本地固定字节页面（hero 160 kB + 8 张 ×24 kB 缩略，
  零上游/零外链），连跑 3 次 **7,576 / 7,612 / 7,604 ms（波动 0.5%）**，±100 kB ⇒ **+1,996 / −1,980 ms**（理论 1,953）；
  参数表默认值由 `firstscreen-fixture-105` 值等锁死，真实上游模式保留但只留档
  （见 [`R105-fixture-lcp.md`](../ref/R105-fixture-lcp.md)）。
  ⚠️ 首次启动仍要看另一头：R94 的 run1 是 14,868 ms（chrome profile 无墓碑水位 ⇒ 仍全量）；R95 之后带宽不再是首次启动的
  主导项（一次采样 14,364 ms，ttfb 2.2 s）。**R108 把这份「2.2 s」拆开了**（`YUEDU_BOOT_TRACE=1`）：
  发布包冷启动到首次 `/api/health` = **2.08–2.25 s**（R108 时 2.49–2.67 s，R110 把 opencc 字典改成惰性后收回来），
  其中 **V8 解析 20.7 MB bundle ≈1.30 s（打包层，F-21 一期；二期 = jsdom 7.31 MB 拆分，判据 ≤900 ms 未达）** ＋
  **装配段 ≈655 ms**（读表 1135 行 **291**（R111 加了 `mmap_size`+`cache_size`，原 537）/ detect+compile 63 / 路由与 store 194 / listen 80 / 收尾 28，F-22 一期）；
  「用户库打开」是**异步**的，不在关键路径（R95 那条归因已更正），见
  [`R108-boot-accounting.md`](../ref/R108-boot-accounting.md) 与 [`R110-lazy-opencc.md`](../ref/R110-lazy-opencc.md)。
  更早的 **18,136 ms 是「load 后 2 s 取值」的历史口径，与稳定窗口值不可比**，方法见
  [`R92-firstscreen-lcp.md`](../ref/R92-firstscreen-lcp.md)、[`R93-static-gzip.md`](../ref/R93-static-gzip.md)、
  [`R94-firstscreen-requests.md`](../ref/R94-firstscreen-requests.md)、[`R95-api-compress.md`](../ref/R95-api-compress.md)、
  [`R96-firstscreen-profiles.md`](../ref/R96-firstscreen-profiles.md)、[`R97-cover-webp.md`](../ref/R97-cover-webp.md)。
- 视觉：`visual-baseline.mjs` 3 页 × 3 视口 = 9 图，同机连跑**三次** 0 像素差；基线图已在 R36 入库（见 §2.7）。
- FLK-01 取证：`node scripts/flk-probe.mjs --single 10 --full 10`（单跑/全量各 10 次，输出红率与失败日志）；R34 本机实测单跑 **0/10**、全量 **0/10**，未复现 ⇒ 按「没样本不许改」未动测试与产品代码。
- 架构五条：`node scripts/check-arch.mjs` 实测 **5/5**——包内环 0、裸 `fetch` **8 处**（回环自调不计，R39 目标 0）、facade 无 `@yuedu/engine-`、reader store 导出冻结 6 个、Web 不跨层 import 服务端。

### 2.7 视觉基线怎么用（R36 / B12 起）

基线图在 **`apps/web/tests/visual/baseline/`**：`shelf` / `discover` / `settings` 三页 × `1440x900` / `1024x768` / `768x900` 三档 = **9 张**（共约 0.84 MB）。页面与视口的改名口径以脚本里的 `NAME` 表为准（路由是 hash 形态：`/shelf`、`/discovery/books`、`/settings`）。

三条命令（复制即可执行；必须先有服务在跑，默认 `127.0.0.1:3000`）：

```bash
# ① 采集/更新基线 —— 人工动作，写完必须记 changelog（见下）
#    R50 起本机可用 Edge（Chromium 同内核）：--chrome "%ProgramFiles(x86)%\Microsoft\Edge\Application\msedge.exe"
#    （Linux/macOS 同理：--chrome 指向 chrome / chromium / microsoft-edge 的可执行文件）
#    768×900 在默认 --settle 400 下可能截到未绘制的黑屏 ⇒ 统一用 --settle 1500 采集与比对
node apps/web/scripts/visual-baseline.mjs --url http://127.0.0.1:3000 --update --settle 1500
# ② 比对（本地硬判据：差异 >0 ⇒ exit 1；缺基线 ⇒ exit 2）
node apps/web/scripts/visual-baseline.mjs --compare --url http://127.0.0.1:3000 --settle 1500
# ③ 跨平台宽松档（CI 用：允许 2% 像素差）
node apps/web/scripts/visual-baseline.mjs --compare --tolerance 0.02
```

体积约束**写死为评审线**：单图 **≤300 kB**、9 张合计 **≤2 MB**；超了先查是不是把整页长截图或动图带进来了，不是抬上限。

`--update` 的审批要求：只在**确认视觉变更是有意的**之后使用，并同步在 [`../ref/visual-baseline-changelog.md`](../ref/visual-baseline-changelog.md) 追加一行「日期 / 改了哪些图 / 为什么 / 谁批准」。为了让比对变绿去刷基线，等于把尺子折断。

差异图落在 `tmp/visual-diff/<图名>.png`（红点 = 不同像素，控制台同时打印差异包围盒 `范围 WxH@x,y`）；`tmp/` 已被 `.gitignore` 忽略，所以「基线入库、差异图不脏工作区」。

CI 是**软门**：`.github/workflows/ci.yml` 的 ubuntu job 在 `web build` 之后跑 `--compare --tolerance 0.02`，带 `continue-on-error: true`（先报警不拦，稳定两轮后转硬门）。该 job **不起服务、也不保证 runner 有 Chromium** ⇒ 脚本会打印 `[skip]` 并 `exit 0`，环境缺失不会让 CI 变红。

**R57 / B12 接线：检测器的负例自证。** 软门回答「有没有变化」，但没有任何东西验证过「真改了样式它会红」——一个永远绿的检测器等于没有检测器。所以补一条**硬步骤**（CI 已接，无 Chrome / 未构建时自己 `[skip]` exit 0）：

```bash
node apps/web/scripts/visual-guard-selftest.mjs          # 自起 dist 静态服务（随机端口，零依赖）
node apps/web/scripts/visual-guard-selftest.mjs --json --route /settings --var --bg-1
```

判据是「自身对照」，不依赖基线图：截 A → 注入 `--bg-1` 覆盖 → 截 B → 撤销覆盖 → 截 C。
① A vs B **≥ 2%**（连 CI 的 2% 宽松档都能拦住）；② A vs C **≤ 0.1%**（同屏重截不抖，否则自证结论不可信）。
R57 实测：**58.238% / 0.000%**。

⚠️ `--chrome` 要与基线**同一个浏览器**：本机基线用 Edge，而 Chrome 与 Edge 的原生 `<input type=file>` 文案不同（「未选择任何文件」vs「未选择文件」），
混用会在 `settings-1440x900` 上出现 0.028% 的假差异（远小于 2% 软门，但本地硬判据会红）。

---

## 3. 环境要求与开发启动

| 项 | 要求 | 本轮实测 |
|---|---|---|
| Node.js | `>=22.18.0`（根 `package.json` 的 `engines`） | v22.23.4 |
| pnpm | `11.24.0`（`packageManager` 字段） | 11.24.0 |
| 操作系统 | 服务端/Web 跨平台；桌面打包面向 Windows | Linux（本轮只验证服务端/Web/单测/构建） |
| Python | 可选，仅 TVBox py 源需要 | 未验证 |
| JDK | 可选，仅 jar 源需要；无 JDK 时 jar 源报「缺少适配层」但不影响启动 | 未安装（1 条用例跳过） |
| Chrome/Chromium | 可选，反爬「有头过盾」与远程浏览器需要 | 未验证 |

### 3.1 安装

```bash
pnpm i
# 无法下载 Electron 二进制时（CI/离线）：
pnpm install --ignore-scripts --prefer-offline --child-concurrency=1
```

代价：Electron 可执行文件不会下载，`pnpm --filter @yuedu/desktop start` / `dist` 不可用；Node 单测仍可跑。

### 3.2 启服务端（默认 3000）

```bash
pnpm --filter @yuedu/server dev     # 文件变更自动重启
pnpm --filter @yuedu/server start   # 直接跑一次
```

服务端只监听 `127.0.0.1`（`apps/server/src/index.ts:21`），端口由 `PORT` 控制（默认 3000，`apps/server/src/app.ts:342`）。

```bash
curl -s http://127.0.0.1:3000/api/health
curl -s http://127.0.0.1:3000/api/diag | head
```

### 3.3 启 Web（5173，代理到 3000）

```bash
pnpm --filter @yuedu/web dev
```

- Vite 固定 `5173`（`strictPort: true`），`/api` 代理到 `http://127.0.0.1:3000`；可用 `YUEDU_API_PROXY` 改目标（`apps/web/vite.config.ts`）。
- 前端所有请求都走相对路径 `/api`（`apps/web/src/api.ts`），生产由服务端托管 `apps/web/dist`，因此同源。

### 3.4 启桌面端

```bash
node apps/desktop/build-server.mjs     # 前置：先构建服务端 bundle
pnpm --filter @yuedu/desktop start
```

- 桌面端默认端口 3100，`--server-only` 形态默认 3000（`apps/desktop/main.js:56-78`）。
- `main.js` 优先 spawn `server-bundle.mjs`；找不到时回落 `pnpm --filter @yuedu/server start`（`apps/desktop/main.js:1878-1889`）。
- 打包态数据目录走 `app.getPath('userData')`；开发态默认仓库 `data/`。

### 3.5 数据目录与端口速查

| 形态 | 数据目录 | 端口 |
|---|---|---|
| 源码跑 server | `$YUEDU_DATA_DIR`，否则 `<repo>/data` | `PORT`，默认 3000 |
| 源码跑 desktop | 桌面偏好 / 仓库 `data` | 默认 3100 |
| 打包 `YueDu.exe` | `%APPDATA%\<productName>` | 3100 |
| 打包 `YueDu.exe --server-only` | 同上 | 3000 |

---

## 4. 构建与发布

### 4.1 本地构建三步（README 口径）

```bash
pnpm i
node apps/desktop/build-server.mjs     # 生成 apps/desktop/server-bundle.mjs 等
pnpm --filter @yuedu/web build         # 生成 apps/web/dist（含 .gz 副本，R93）
```

`build-server.mjs` 实际产出（`apps/desktop/build-server.mjs:9-11`）：

- `apps/desktop/server-bundle.mjs`（服务端单文件 ESM，体积由构建日志打印）
- `apps/desktop/dom-worker.mjs`（DOM 后端常驻 worker）
- `apps/desktop/batch-child.mjs`（批处理子进程）
- 复制 `css-tree` 的 `patch.json` 与 jsdom 的 `xhr-sync-worker.js`

### 4.2 桌面绿色包

```bash
pnpm --filter @yuedu/desktop dist
# = node prepare-dist.mjs && electron-builder --win
```

- `prepare-dist.mjs` 会**重新构建** Web 前端，拷贝 `apps/web/dist`、sidecar 资产，按模式处理源目录。
- 发布模式：`YUEDU_RELEASE=1 node apps/desktop/prepare-dist.mjs`，不拷源并清理上次残留。
- electron-builder 配置在 `apps/desktop/package.json` 的 `build`：唯一 target 是 `zip`，`asarUnpack` 包含 bundle/worker/web-dist/sidecar 资产。
- **原生模块（D-15 / R103）**：`prepare-dist.mjs` 还会把 `sharp` 的运行时闭包（`sharp` / `@img/colour` /
  `@img/sharp-win32-x64` / `detect-libc` / `semver`，共 **21,230,225 B**）从 pnpm store **复制**到
  `apps/desktop/native-modules/`（该目录 **gitignore**，每次打包重建），再由 `build.extraResources`
  放到 `resources/app.asar.unpacked/node_modules` —— 这是 `server-bundle.mjs` 里
  `await import('sharp')` 唯一能找到它的位置（Node 沿 bundle 所在目录向上找 `node_modules`）。
  ⚠️ **别改成 `files` + `asarUnpack`**：那两套是按 `dependencies` 收集 node_modules 的，
  `apps/desktop` 没有生产依赖 ⇒ 显式 glob 会被丢掉（实测 `--dir` 产物里是空目录，见
  [`../ref/R103-desktop-sharp-packaging.md`](../ref/R103-desktop-sharp-packaging.md)）。
  代价：解包 **+20.2 MiB**、发布 zip **+8,775,968 B**（≈ +7.4%）；`YUEDU_COVER_THUMB=0` 可整体退回原图。

### 4.3 GitHub Release 流程

`.github/workflows/release.yml`：

1. 触发：push tag `v*`，或手动 `workflow_dispatch`（可 `dry_run`）。
2. `pnpm install --frozen-lockfile`。
3. 校验 tag 与 `apps/desktop/package.json` 的 `version` 一致。
4. `node apps/desktop/build-server.mjs`。
5. `YUEDU_RELEASE=1 node apps/desktop/prepare-dist.mjs`。
6. `node apps/web/scripts/check-bundle-budget.mjs`（R48：发版也过首屏字节门，产物就是上一步刚重建的 `dist`）。
7. `node scripts/check-release-clean.mjs apps/desktop/web-dist apps/desktop`。
8. `electron-builder --win --config.directories.output=release-ci`。
9. `node scripts/release-checksums.mjs --dir apps/desktop/release-ci --version "$VERSION" --base-url …`
   生成 `SHA256SUMS.txt` + `update.json`，随后同脚本 `--check` 自校（清单 ↔ 校验和 ↔ 磁盘三方一致）。
10. `node scripts/release-notes.mjs` 生成 `release-body.md`，并把校验和附在正文末尾。
11. `softprops/action-gh-release` 发布 **zip + `SHA256SUMS.txt` + `update.json`** 三个附件。

版本号规则：`1.0.<YYMMDD><两位序号>`，三处一致（`apps/desktop/package.json`、关于页、zip 名）。当前 Web 包版本 `1.0.26122001`。

> 待实机验证：本轮是 Linux，没有执行 electron-builder 打包与 Windows 绿色包验证；发布工作流在 CI 的 `windows-latest` 上成立。

### 4.3.1 桌面端「检查更新…」（R48 MVP）

托盘菜单 → `检查更新…` → 读 `releases/latest`（或 `YUEDU_UPDATE_MANIFEST` 指向的清单）→ 比版本
→ 确认后下载 zip 并校验 sha256 → **校验不通过直接丢弃下载包**（当前版本零改动）
→ 确认重启后生成 `apply-update.ps1`（备份安装目录 → 解压 → 失败回滚 → 启动新版）。

- 只支持**绿色 zip 解压目录**（安装目录不可写时提示手动下载，不动任何文件）；
- `YUEDU_UPDATER=0|false|off|no` ⇒ 菜单项**不渲染**（不是点进去才报错）；
- 未签名 exe 更新后首次启动仍可能被 SAC 拦：这不是更新链路能解决的，需要代码签名。

设计与边界（含为什么不用 `electron-updater`）见 `docs/ref/R48-release-trust-review.md`。

### 4.4 发布前自检

```bash
node scripts/check-release-clean.mjs
```

判定口径是「JSON 能解析出 `bookSourceName`」或存在 `book-482/`、`cms/` 目录，不是全文 grep（`scripts/check-release-clean.mjs:11-27`）。公开快照实测：`已解析 2 个 JSON；硬证据 0 处；提示 0 处`，退出码 0。

**R66 追加（B3 闭环口径）**：发版可信的判据是「Release 附件 / `SHA256SUMS.txt` / `update.json` 三方证明是同一个包」，
加上「替换失败旧版还能起」。本地可复算的部分已自动化（`apps/desktop/tests/release-closure-66.test.mjs`：两份 zip 同批生成、
改一个字节自校必红、空目录退出码 2、workflow 附件名与脚本常量同名）；**真机两步**（旧版落地 → 检查更新替换 → 坏 sha 拒收）
仍需真发一次版，执行清单见内部文档 `docs/ref/R66-release-closure-checklist.md`（不随公开快照发布）。

> **R73 已真机执行**（`1.0.26122301`，tag `v1.0.26122301`）：五项全绿 —— 三附件可下载、`Get-FileHash` 与
> `SHA256SUMS.txt` 四处（含 GitHub API `asset.digest`）逐字一致、旧版 `1.0.26122001` 能起、换名脚本真实执行后新版能起、
> 坏 sha 拒收且旧目录零改动。两条由此固化的口径：①**`Get-FileHash` 只能对 Release 上的那一份做**（CI 重打包的 zip
> 与本地包 sha 必然不同）；②版本号是**三处同步**（`apps/desktop` + `apps/web` + 可选的 `version.json`），
> 漏改 `apps/web` 会被 `build-gate` 用例当场拦下（R73 踩过一次）。取证明细见 `docs/rounds/2026-12-23-147-r73.md`。
>
> **R74 补发 `1.0.26122302`**：只为修正「包内 `apps/web` 版本仍是旧号」，功能与 `1.0.26122301` 完全相同
> （CHANGELOG 已写明「可不升级」）。补发流程与 R73 一致：`build-server` → `prepare-dist` → `electron-builder`
> → `release-checksums` 生成 + 自校 → 推快照 → tag → 工作流。同轮还修了公开仓 CI：**windows job 的测试步改串行**
> （`--workspace-concurrency=1`，上限 30 → 45 分钟），因为 `apps/server` 的登录窗口端到端用例（真 Chromium + 按源 id 固定的
> profile 目录）在并发跑包时偶发失败；取证与取舍见 `docs/ref/R74-ci-windows-concurrency-review.md`。
>
> **R74 补记（windows CI 的真根因）**：串行后仍红 ⇒ 真正的头号原因是 **windows runner 默认 `core.autocrlf=true`**，
> 检出时把 LF 全转成 CRLF，而本仓有大量「读源码 + 正则含 `\n`」与「逐字节比对构建产物」的用例 ⇒ 必然误红。
> 修法三处：`build-worker-src.mjs --check` 比较前归一化行尾、`.gitattributes` 把 worker-parts 与产物钉 `eol=lf`、
> windows job 关 autocrlf 并从 HEAD 重新落盘。另沉淀三条取证法（`::error::` → check-run annotations、annotation 每步上限 10 条、
> `shell: bash` 是 `bash -eo pipefail`）—— 全在 `docs/ref/R74-ci-windows-concurrency-review.md` §5。
>
> **R75 收口**：最后 1 条 `apps/server` 登录窗口 E2E 的失败原因也取到了 —— Chromium 在 runner 上**停在 `about:blank`**
> （导航不生效）⇒ 该 E2E 只在 **GitHub runner** 上 skip（判据用 `GITHUB_ACTIONS`，**不是** `CI`：本机开发环境常设 `CI=true`），
> 本地照跑。至此公开仓 **ubuntu / windows 两个 job 均 success**（R68 起的连续红全部结束）。

### 4.5 首屏预算

R24 起，Web 构建挂了**首屏字节门槛**：`pnpm --filter @yuedu/web build` = `vite build && node scripts/gzip-dist.mjs && node scripts/check-bundle-budget.mjs`（cwd 是 `apps/web`），超标直接 `exit 1`，不允许「顺手加个依赖」把首屏悄悄推大。中间那步是 **R93** 加的构建期压缩（产 `.gz`，见 §6.3.1），单独重跑用 `pnpm --filter @yuedu/web gzip`。

**口径**（`apps/web/scripts/check-bundle-budget.mjs` 里写死，不读环境变量）：

- 首屏 closure = `dist/index.html` 的入口 `<script type="module" src>` + **全部** `<link rel="modulepreload">`（入口的静态依赖，浏览器会同步预载）；
- **不计入** `rel="prefetch"` / `rel="preload"`（含 `as=style`）与动态 `import()` 出来的 chunk；
- 门槛：raw ≤ **2,621,440 B**（2.5 MiB）、gzip ≤ **819,200 B**（800 kB）；gzip 用 `zlib.gzipSync(buf).length`。

**复算**（只读现有 `dist`，不重新构建）：

```bash
pnpm --filter @yuedu/web budget            # 人读格式：达标一行；超标打明细表 + exit 1
node apps/web/scripts/check-bundle-budget.mjs --json   # 结构化结果，给后续轮次复算
```

未构建（没有 `dist/index.html`）时打 `dist 不存在，先 pnpm --filter @yuedu/web build` 并 `exit 2` —— 它和「超标 `exit 1`」是两种失败，别混。

**R33 复算**（阅读浮层 / 音频浮窗 / 导入源对话框改成异步 chunk 后）：当轮 raw / gzip 为 740,489 B / 261,957 B（占门槛 28.3% / 32.0%；已被上条 R37 取代，数字仅存档）；入口 chunk `assets/index-*.js` **360,568 B**，per-chunk 的 `index` 上限同步从 830,000 收到 **500,000 B**（`vendor-element` 220,000 与 closure 两条不动），`manualChunks` 仍分出 vendor 块 **6** 个。降的是「首屏用不到的本仓代码」，形态一律是 **异步 + `v-if="… || everOpened"` 门控（打开过不卸载）+ 空闲预取 + `onError` 重试一次**，不是 `v-if` 摘模板：异步块 `ReaderOverlay-*.js` 338,000 B（gzip 116,465）/ `AudioPlayer-*.js` 25,701 B / `ImportSourcesDialog-*.js` 28,647 B，三个都**不在** `index.html` 的 `modulepreload` 里。

**R124 复算（本轮，发版重建后）**：首屏 **656.44 kB / gzip 236.37 kB**（672,190 B / 242,042 B）、入口 chunk `assets/index-*.js` **370,754 B** —— +142 B 是「发现页/搜索池改读 `pool`（`loadSummary`）+ 模板 6 处 `st.pool.find`」。**R119 复算**：首屏 **656.30 kB / gzip 236.32 kB**（672,048 B / 241,992 B）、入口 chunk `assets/index-*.js` **370,612 B** —— R119 的 +1,156 B 含 R118 目录窗口化（`useReaderChapters`）与 R119 目录重拉共享闸门（`utils/toc-refresh.ts`）。**R115 复算**：首屏 **655.17 kB / gzip 235.87 kB**（670,892 B / 241,542 B）、入口 chunk `assets/index-*.js` **369,456 B** —— R115 的 +173 B 是书架详情页的 3 条采样打点（`openShelfBook`）。**R112 复算**：首屏 **655.00 kB / gzip 235.79 kB**（670,719 B / 241,449 B）、入口 chunk `assets/index-*.js` **369,283 B** —— R112 涨 566 B 是「播放页跳工坊连带关影视详情层（引入 vod store）+ 阅读器本地命中打点（默认零噪音）」。**R109 复算**：首屏 **654.45 kB / gzip 235.62 kB**（670,153 B / 241,272 B）、入口 chunk `assets/index-*.js` **368,717 B** —— 涨的 973 B 是「发现页标题=工坊入口 + 阅读键盘分支 + 源侧目录失效提示」（功能占用，非回退）；⚠️ R106 立的 670,000 B 线因此被超 **153 B**，等 F-21 收回来时重定预算。**R106 复算**：首屏 **653.50 kB / gzip 235.17 kB**（669,180 B / 240,809 B）、入口 chunk `assets/index-*.js` **367,744 B**、`vendor-element` **114,109 B** —— 降的是 dropdown 家族与 tooltip 一起退场（R100 实验 B 的 34.6 kB ＋ 自绘菜单自己多出的 2.4 kB，净 −32,168 B / −4.59%），见 [`R106-native-menus.md`](../ref/R106-native-menus.md)。**R103b 复算（发版重建后）**：首屏 **684.35 kB / gzip 245.73 kB**（700,771 B / 251,626 B）、入口 chunk `assets/index-*.js` **364,778 B**（gzip 245.72 → 245.73 是版本号与关于页日志进包后的压缩微差，raw 未变）。**R100 复算**：首屏 **684.35 kB / gzip 245.72 kB**（700,771 B / 251,622 B）、入口 chunk `assets/index-*.js` **364,778 B**（+59 B：图标态导航项补 `aria-label` 条件绑定）。`vendor-element` 仍 **148,319 B** —— 本轮实测「`el-tooltip` 退场只省 **71 B**」（`el-dropdown` 源码里就 `import { ElTooltip }`），真正的块是整个 dropdown 家族（连 tooltip/popper/floating-ui/scrollbar）**34,604 B**，结论与两次实验数字见 [`R100-tooltip-retire-review.md`](../ref/R100-tooltip-retire-review.md)。**R99 复算**：首屏 **684.29 kB / gzip 245.71 kB**（700,712 B / 251,609 B；R98 时 730.36 / 259.43 kB）、入口 chunk `assets/index-*.js` **364,719 B**（+12 B 噪声）。降的是 `vendor-element` **195,428 → 148,319 B**：注册表 14 → 11（删死代码 `el-menu`/`el-menu-item`，把 `el-select`/`el-option` 改成直播页本地导入），另分出 `vendor-element-select` 30,563 B —— 该块**不在** `index.html` 的 `modulepreload` 里（只剩 `vendor-vue` / `vendor-element` / `vendor-core` 三条）。分包规则必须只写 `components/(select|option)/`：把 `scrollbar` 也划进去，`el-dropdown` 会经它把整块拖回首屏。**R98 复算**：首屏 **730.36 kB / gzip 259.43 kB**（747,888 B / 265,656 B）、入口 chunk `assets/index-*.js` **364,707 B**（+108 B：`imgSrc()` 增加 `thumbWidth` 参数；换来封面缩略图单张 −74.7%，见 §6.3.1）。`vendor-element` 仍 **195,428 B**。**R97 复算**：首屏 **730.25 kB / gzip 259.36 kB**（747,776 B / 265,582 B）、入口 chunk `assets/index-*.js` **364,599 B**（+512 B：新增 `utils/cover-bg.ts` 的 `image-set()` 取值与 `CSS.supports` 缓存；换来内置占位图 96,935 → **33,070 B**，见 §6.3.1）。**R94 复算**：首屏 **729.75 kB / gzip 259.16 kB**（747,264 B / 265,382 B）、入口 chunk `assets/index-*.js` **364,087 B**（+335 B：R94 把「净化规则不阻塞 mount」与「墓碑增量水位」写进 `main.ts` / `reader.ts`，另删掉 `index.html` 的 `alternate icon` 一行 —— 首屏请求少一笔 30 kB 的 `/favicon.ico`）。`vendor-element` 仍 **195,428 B**。**R92 复算**：首屏 **729.42 kB / gzip 259.08 kB**、入口 chunk `assets/index-*.js` **363,752 B**（+40 B：R91 的字典错误体收口与 `apiErrorText` 接入；其余分块未变）。**R73 复算**：首屏 **729.39 kB / gzip 259.06 kB**（746,891 B / 265,279 B）、入口 chunk `assets/index-*.js` **363,712 B**（与 R67 持平；gzip 比 R67 少 13 B 是重新构建的压缩微差）。**R67 复算**：首屏 **729.39 kB / gzip 259.07 kB**（746,891 B / 265,292 B）、入口 chunk `assets/index-*.js` **363,712 B**（−908 B：73 处内联错误文本拼接收口成一个共享函数，压缩器更好啃；本轮无新增模块）。**R60 复算**（`pnpm --filter @yuedu/web build` 后取 `--json` 的 `rawBytes` / `gzipBytes`）：首屏 **729.83 kB / gzip 258.90 kB**（747,342 B / 265,109 B）；入口 chunk `assets/index-*.js` **364,620 B**（与 R59 持平：本轮只改模板 class、CSS 与一处服务端逻辑，没有新增入口模块）。**R59 复算**：729.83 / 258.91 kB（747,342 B / 265,121 B）、入口 364,620 B —— 其中记了一次「差 15 kB 就吃进 entry」：任务中心静态引入时 **379,618 B**，改 `defineAsyncComponent` 后回到 364,620。**R58**：729.59 / 258.80 kB（747,101 B / 265,014 B）、入口 364,379 B。**R57**：729.53 / 258.82 kB（747,043 B / 265,031 B）、入口 364,321 B。**R55**：726.61 / 257.63 kB（744,048 B / 263,818 B）、入口 361,326 B。**R37 基线**（base `e478928`）是 723.03 kB / 255.84 kB、入口 **360,459 B**（比 R33 少 109 B：侧栏由 `el-menu` / `el-menu-item` 换成原生 `<nav>` + `<a>`，省下的正好抵掉 skip link 与两处 `inert`）；per-chunk 上限（`index` 500,000 / `vendor-element` 220,000）与 closure 门槛都不动，`manualChunks` 仍分出 vendor 块 **6** 个。入口预算是**顶格**的（R33 的 360,568 B 即上限），所以任何入 entry 的字节都必须从 entry 里省出来 —— 这也是导入源对话框没接背景 `inert` 的直接原因（要 138 B 全局信号，见 §9.4.1）。

**R30 复算**（ElementPlus 按需落地后）：首屏的原值是 1,194,856 B / gzip 415,708 B（占门槛 45.6% / 50.7%），入口 chunk 814,935 B。那次降幅来自两件事（都是「按需」，不是挪 chunk）：`vendor-element-*.js` 939,407 → **195,428 B**（14 个组件深路径注册，不再整包 `import ElementPlus`），全量 CSS 735,431 → **451,805 B**（`vendor-element-*.css` 364,058 → 80,432 B，15 条组件 `style/css` 取代 `dist/index.css`）。改注册表时跑 `node apps/web/scripts/check-el-registry.mjs`。

**R27 复算**（`11e063a`；`pnpm --filter @yuedu/web build` 后取 `--json` 的 `rawBytes` / `gzipBytes`）：首屏 **1,938,818 B / gzip 651,559 B**，占门槛 **74.0% / 79.5%**（即 R24 表里的同一对数）；入口 chunk `assets/index-*.js` **814,750 B**（`ls -l apps/web/dist/assets/index-*.js`），`manualChunks` 分出 vendor 块 **6** 个（`ls apps/web/dist/assets/ | grep -c '^vendor-.*\.js$'`）。与 R24 逐个一致 —— 首屏没有继续长，是因为门槛挂在每次 `build` 里，不是没人看。（**R30 起已被上一条取代**：ElementPlus 按需后首屏降到 1,194,856 B / 415,708 B。）

**R24 实测**（base `5ccdf20` + 本轮，Linux / Node v22.23.4，`vite build` 后 `--json` 原值）：

| 首屏文件 | raw | gzip | 占 raw |
|---|---:|---:|---:|
| `assets/vendor-element-*.js` | 939,407 B | 301,981 B | 48.5% |
| `assets/index-*.js`（入口） | 814,750 B | 276,681 B | 42.0% |
| `assets/vendor-vue-*.js` | 112,810 B | 44,258 B | 5.8% |
| `assets/vendor-core-*.js` | 71,851 B | 28,636 B | 3.7% |
| **合计** | **1,938,818 B** | **651,556 B** | 100% |

> 上表是 **R24 原值**，留作对照：R30 起 `vendor-element-*.js` 由整包注册改按需，降到 195,428 B；
> **R99 起再降到 148,319 B**（删死代码 `el-menu` + 把 `el-select`/`el-option` 改成直播页本地导入，
> 独立块 `vendor-element-select` 不进首屏 preload，见 §4.5 的 R99 复算）。

**达标**：raw 为门槛的 **74.0%**、gzip 为 **79.5%**（改前同口径 3,906,360 B / 1,280,649 B，降幅 −50.4% / −49.1%）。
首屏 CSS 同步从 733,215 B 降到 539,060 B（`vendor-element-*.css` 364,058 + `index-*.css` 175,002，view 级 CSS 随懒加载移出）。

三个原本盘踞首屏的供应商块，现在靠**真延迟**（不是摘模板凑数）离开 closure：

| 块 | 原来为什么在首屏 | 现在靠什么离开 |
|---|---|---|
| `vendor-media` 737,393 B | `MainLayout` 静态引 `PlayerOverlay` → `MediaPlayer`（artplayer + hls.js）；`stores/audio.ts` 静态引 hls.js | `MainLayout` 改 `defineAsyncComponent` + `<PlayerOverlay v-if="player.open \|\| everOpened">`（打开过才常驻）；首帧后 `requestIdleCallback` 空闲预取；`stores/audio.ts` 改 `await import('hls.js')` |
| `vendor-editor` 487,282 B | 入口 → `ReaderOverlay` → `InAppBrowser` → `SiteCustomizeDialog` → `CodeField`（CodeMirror） | `SiteCustomizeDialog` 里的 `CodeField` 改 `defineAsyncComponent` —— **只把对话框改异步不够**（`InAppBrowser` 仍静态引它），真正断开这条链的是编辑器那一层 |
| `vendor-pdf` 445,590 B | 本来就是 `import()`（`PdfPages`） | 未变，仍不进首屏 |

> 口径纪律：把组件从模板里 `v-if` 摘掉也能让 closure 变小，但用户点开还是白等。`tests/firstscreen-async.test.ts`
> 就是防这个的 —— 它要求 `everOpened`、空闲预取、200 ms 提示与 `onError` 重试同时在位。

**明细表怎么读**：按 raw 降序看「占 raw」——占比最大的那几行就是首屏该挪走的依赖；`vendor-*` 的名字直接对应 `apps/web/vite.config.ts` 的 `manualChunks` 分组，业务 chunk 则对应 `src/router/index.ts` 里没拆干净的路由。`--json` 的 `files[].file` 已去掉 `dist/` 前缀，便于跨轮次对比。

### 4.5.1 首屏撞线怎么办（R32）

先分清撞的是哪条线，再动手 —— `node apps/web/scripts/check-bundle-budget.mjs --json` 一次给全。

1. **closure 撞**（`rawBytes` / `gzipBytes`）⇒ 涨的是首屏总预算，看 `files[]` 里最大的那几块。
2. **per-chunk `vendor-element` 撞** ⇒ 先跑 `node apps/web/scripts/check-el-registry.mjs`（= `pnpm --filter @yuedu/web check:el-registry`）：它按模板里的 `el-*` 反查 `src/main.ts` 的注册表，九成是有人改回根导入 `import ElementPlus from 'element-plus'`（整包 939,407 B）。
3. **per-chunk `index` 撞** ⇒ 先看 `docs/ref/entry-chunk-2026-12-19.md`（top 15 组成 + 三个候选 + 实测缩量）再动手拆。入口里 99.54% 是本仓源码、三方代码全在 `vendor-*` ⇒ 拆依赖没用，只能拆「首屏用不到的本仓代码」，且必须按那份文档的形态（异步 + `everOpened` 门控 + 空闲预取），**不许**用 `v-if` 摘模板凑数。
4. **抬阈值是最后手段**：必须在回执 / PR 里写「为什么不能拆」，并**同时**更新本节数字与 `apps/web/scripts/check-bundle-budget.mjs` 的注释 —— 只改一处等于把口径弄成两套。
5. 复算 inject 快照：`node scripts/inject-snapshot.mts [输出路径]` —— 不给路径时重写库内 golden `scripts/inject-endpoints.json`；给路径时写到该路径，并与 golden **逐字节**比对（看 `SNAPSHOT_MATCH=1`）。

---

## 5. 测试与门禁

### 5.1 全仓命令

```bash
pnpm -r typecheck
pnpm -r test
pnpm lint                    # R40：禁 any（apps/web/src）+ 禁裸 !important（样式）
pnpm --filter @yuedu/web test:mount
pnpm check:docs
node scripts/check-release-clean.mjs
```

### 5.1.1 R40 加严后的两道闸（web 类型 + lint）

**类型（`apps/web/tsconfig.json` 显式可见）**

| 选项 | 打开前存量 | 打开后 | 处理方式 |
|---|---|---|---|
| `noUnusedParameters` | 8 错 / 6 文件 | **0** | 未用形参改 `_` 前缀（`PdfPages`/`page-curl`/`regex-android`/`search-url-template`/2 个测试），不改行为 |
| `noImplicitReturns` | 0 | **0** | 直接开 |
| `allowUnreachableCode: false` | 0 | **0** | 直接开 |
| `noUncheckedSideEffectImports` | 0 | **0** | 直接开（`import './x.css'` 必须解析得到） |
| `noFallthroughCasesInSwitch` / `useUnknownInCatchVariables` | 0 | **0** | 本来就随 `strict`/base 生效，这里**显式钉住**防静默放松 |

未开（存量太大，留批次 3，数字为 `vue-tsc` 实测）：`exactOptionalPropertyTypes` 170 错 / 73 文件；`noPropertyAccessFromIndexSignature` 483 错 / 44 文件；`noUnusedLocals` 99 错 / 35 文件。全程**没有**新增 `@ts-expect-error` / `as unknown as`。

**lint（零新依赖，`scripts/lint.mjs` 串两条）**

| 规则 | 脚本 | 口径 | 当前基线 |
|---|---|---|---|
| 禁显式 `any` | `scripts/check-no-explicit-any.mjs` | 剥注释/字符串后扫 `apps/web/src/**` 的类型位置 | 4 处（全在 `PdfPages.vue` 的 pdf.js 动态句柄） |
| 禁裸 `!important` | `scripts/check-no-important.mjs` | 只扫 `.vue` 的 `<style>` 块与 `.css/.scss/.less`，剥 CSS 注释 | 24 处（9 个文件；JS 里拼给第三方站点的样式不计） |

两条都是「存量冻结、只减不增」：新增即在 `pnpm lint` 阶段红，并输出 `文件:行`。**为什么不直接清零**：`!important` 是级联覆盖，逐条删会改变渲染（本轮定死「视觉 0 差异」），烧减排 R42/R44；`PdfPages` 的 4 处 `any` 是动态 `import('pdfjs-dist')` 的类型缺口。负例自检在 `node scripts/guardrail-selftest.mjs`（新增 2 条，故意写一条 ⇒ 必红）。

### 5.1.2 测试脚手架与「静态锁」

- **脚手架**：`apps/server/src/__tests__/helpers/ctx.ts` 收口本包重复：`withTempDir()`（原 `live-store`/`epg-sources`/`site-customize` 三份 `withStore` 各写一遍）、`writeTempScript()`（原 `batch-runner-746/753` 两份 `makeChild`），以及行为断言用的 `startServerApp()`（`createApp()` + `inject`，不 `listen`）与 `startUpstream()`（本地假上游）。
- **`makeCtx` 不统一（本轮结论）**：`git grep -c '^function makeCtx'` 实测 **66** 份，全部在 `packages/{core,engine-*}/src/__tests__`，`apps/server` **0** 份；签名各异（`makeCtx()` / `(html)` / `(http)` / `(pages)` / `(init)`），且 engine 包的测试不能反向依赖 `apps/server`。真统一得先给 core 加一个测试导出面（或独立 `packages/testkit`），属跨包 API 变更，留 R41 专项。
- **静态锁换行为断言**：判据从「源码里 grep 到某段字符串」改成「起 app → 打真请求 → 断言状态码/响应头/字节」。本轮换掉 5 处：`/api/proxy` 缓存头分流（HLS）、文档补丁闸门、封面 4s 预算、备份不带 TTS Key、`/api/diag` 的 `priority`；保留 4 处源码锁（`browser-session` / `verification-731` / `nav-url-731` / `script-rawtext-783`）——它们锁的是 CDP 调用顺序与「唯一实现」，行为断言要真 Chromium、且无法区分「实现是否重复」，理由写在各自测试文件头。


### 5.2 本轮实测（`11e063a`，Windows，Node v22.23.4，`pnpm -r --workspace-concurrency=1 --no-bail test`）

| 包 | 总 | 通过 | 失败 | 跳过 |
|---|---|---|---|---|
| desktop | 119 | 118 | 0 | 1 |
| core | 1548 | 1548 | 0 | 0 |
| web | 895 | 895 | 0 | 0 |
| engine-legado | 366 | 366 | 0 | 0 |
| engine-maccms | 62 | 62 | 0 | 0 |
| engine-rss | 161 | 161 | 0 | 0 |
| engine-tvbox | 182 | 181 | 0 | 1 |
| tvbox-config | 59 | 59 | 0 | 0 |
| sidecar-jvm | 16 | 16 | 0 | 0 |
| sidecar-py | 4 | 4 | 0 | 0 |
| facade | 190 | 190 | 0 | 0 |
| server | 643 | 643 | 0 | 0 |
| **合计** | **4245** | **4243** | **0** | **2** |

- `pnpm -r typecheck`：**12/12** 通过（12 个包带 `typecheck` 脚本；`apps/desktop` 没有）。
- `pnpm --filter @yuedu/web test:mount`：**175/175**，36 个 `.mount.ts`（取数 `git ls-files 'apps/web/**' | grep -c 'mount.ts$'`）。
- **R124 复算**：`test-count` **4,536**（本机 4,534 通过 / 2 跳过；0 fail、13 段 TAP；R124 +1 = 源列表投影「判据字段与全量逐值一致」）· `entry-chunk` **370,754 B**（R124 +142 B：发现页/搜索池改读 `pool` + 模板改用 `st.pool`；首屏 raw 672,190 B）· 挂载用例仍 **181/181**。**R123 复算**：`test-count` **4,535**（本机 4,533 通过 / 2 跳过；0 fail、13 段 TAP；R123 +6 = 服务端 `source-caps-123`，含「重启后 lite 装载」端到端一条）。**R122b 复算**：`test-count` **4,529**（本机 4,527 通过 / 2 跳过；0 fail、13 段 TAP；R122b +4 = 服务端端到端 `detail-cache-122`，且整包跑完能退出）。**R122 复算**：`test-count` **4,525**（+6 = facade `detail-share-122`）。**R121 复算**：`test-count` **4,519**（本机 4,517 通过 / 2 跳过；公开树 4,516 / 3；0 fail、13 段 TAP；R114–R121 共 **+21**）。**R119 复算**：`entry-chunk` **370,612 B**（R119 +1,156 B：R118 目录窗口化 + R119 目录重拉共享闸门；首屏 raw 672,048 B）。**R115 复算**：`entry-chunk` **369,456 B**（+173 B：书架详情采样打点；首屏 raw 670,892 B）。**R113 复算**：`test-count` **4,498**（4,496 通过 / 2 跳过 / 0 fail；2026-12-26 日终串行实测、13 段 TAP；R104–R113 共 +28）。**R112 复算**：`entry-chunk` **369,283 B**（R112 +566 B：跳工坊关详情层 + 阅读器打点；首屏 raw 670,719 B）。**R109 复算**：`entry-chunk` **368,717 B**（R109 +973 B：发现页标题按钮 + 键盘分支 + 源侧正文提示；同一轮首屏 raw 670,153 B）。**R106 复算**：`entry-chunk` **367,744 B**（R106 +2,966 B：自绘菜单逻辑 + 图标态气泡 CSS；换来首屏 −32,168 B，见 §6.3.1 与 [`R106-native-menus.md`](../ref/R106-native-menus.md)）· `el-*` 标签 **8** 种 / **21** 处（dropdown 家族与 tooltip 退场后）。**R103b 复算（2026-12-24 日终全量）**：`test-count` **4,470**（4,468 通过 / 2 跳过；Windows 本机串行实测，0 fail；13 段 TAP。R89–R103 累计 **+43 已全部入册**：R89 +3、R90 +2、R91 +4、R93 +4、R94 +3、R95 +4、R96 +3、R97 +3、R98 +7、R99 +4、R100 +3、R103 +3）· `entry-chunk` **364,778 B**（R100 +59 B；R99 时的 364,719 B、R97 时的 364,599 B、R94 时的 364,087 B、R88 当时的 363,752 B 存档在 §4.5）· `test-mount` **181** 例。R70/R71 时为 4,398 / 363,712 B / 181 例（数字存档；R57 +10、R58 +5、R59 +5、R60 +5、R61 +10、R62 +4、R64 +9、R65 +7、R66 +4、R67 +4、R68 +4、R69 +3、R70 +0、R71 +0、R72 +0、R73–R77 +0、R78 +1、R79 +0、R80 +3、R81 +0、R82 +5、R83 +7、R84 +4、R85/R86 +0、R87 +4、R88 +5；R88 锚点为 4,427）。
- `node scripts/cycle-check.mjs packages/core`：**SCC 0**（376 文件 / 899 条静态 import 边，`exit 0`）。

**2 条跳过都不是失败**：desktop 的集成用例要先构建三产物；engine-tvbox 的「真实规则文件」缺 `data/TVBox/**/007影视.js` 语料。口径是 **Windows 串行全量**（`--workspace-concurrency=1`）—— Linux 上空语料 + 无 JDK 会多 3 条平台跳过（engine-legado / sidecar-jvm / server），总数 4,245 不变；并行抖动值不入册。

> R35 实测（Linux 串行，含本轮新增 12 例）：**4,258 / 4,253 通过 / 5 跳过 / 0 fail**（`node scripts/test-count.mjs`）。上表是 R33 的 Windows 口径，逐包重算留到下一轮；本行与 §5.2 的 `test-count` 锚点是同一份脚本产物。

### 5.3 单包 / 单文件

```bash
pnpm --filter @yuedu/server test
pnpm --filter @yuedu/server exec tsx --test src/__tests__/app-smoke.test.ts
pnpm --filter @yuedu/core exec tsx --test src/selector/css.test.ts
```

服务端测试脚本是 `tsx --test --test-concurrency=1 "src/**/*.test.ts"`（`apps/server/package.json`）。`--test-concurrency=1` 是刻意串行：用例会起临时 SQLite、worker、临时目录，并发会互相抢句柄。

### 5.4 inject 测试（服务端集成）

`apps/server/src/__tests__/app-smoke.test.ts` 是服务端「行为不变」的基线：

- `before()` 里先设置 `YUEDU_DATA_DIR` 到 `os.tmpdir()`，再 `await import('../app')` 并 `createApp()`；
- 用 `app.inject()` 打真实路由，不监听端口；
- 覆盖 `/api/health`、`/api/engines`、`/api/sources`、`/api/diag`、TVBox、直播、缓存、备份、用户数据、系统自检、404、SPA 兜底、CORS；
- 还锁「只读端点两次响应逐字节一致 + 数据目录文件指纹不变」。

写新 inject 用例时：

1. 在 `createApp()` **之前**设置 `YUEDU_DATA_DIR`、`YUEDU_STALL_WATCH=0`、`YUEDU_LOG_SINK=0`、`YUEDU_BATCH_PROCESS=0`、`YUEDU_DOCTOR_PATROL=0`；
2. 不要打上游网络；
3. 收尾 `app.close()` + `dispose()`；临时目录删不掉时吞掉（Windows EBUSY）。

### 5.5 挂载测试（前端）

```bash
pnpm --filter @yuedu/web test:mount
```

- 独立 `vitest.config.ts`，只收 `apps/web/tests/mount/**/*.mount.ts`；
- 默认 node 环境，文件头带 `@vitest-environment jsdom` 的才进 jsdom；
- 与 `apps/web/tests/**/*.test.ts`（node:test + tsx）互不吞并。

### 5.6 性能脚本

不是单测，手动跑、输出 JSON 快照：

```bash
pnpm --filter @yuedu/web exec tsx tests/perf/chapter-paging.ts
pnpm --filter @yuedu/web exec tsx tests/perf/infinite-scroll.ts
pnpm --filter @yuedu/web exec tsx tests/perf/page-curl.ts
```

工具在 `apps/web/tests/perf/_harness.ts`：只采样、不改生产代码；取不到的指标必须写「不可观测」+ 原因；CV > 15% 只做趋势参考，不当门槛。

### 5.7 平台敏感用例

R15 已把 5 条平台敏感断言改成显式 `path.win32` / `path.posix` 构造（desktop 文件关联、桌面形态端口/数据目录、绿色快捷方式、server sidecar 资产 2 条）。本轮 Linux 上这 5 条**全部通过**，但 `.github/workflows/ci.yml` 的 ubuntu + windows 双 job 尚未有首次真实 CI 运行记录，**首次 CI 绿才算最终证明**。

仍需注意：

- 任何需要真实 Chromium/有头浏览器的用例（验证码、远程浏览器、过盾）在无桌面会话的 CI 上不可用；
- `node:sqlite` 会打印 `ExperimentalWarning`，属预期（Node 22）；
- 跨平台贡献时，`pnpm -r test` 的跳过清单要按环境解释，不能把「跳过」当「通过」。

### 5.8 文档门禁

`pnpm check:docs` 扫描 `docs/**/*.md`，按目录分桶：`docs/live` 默认 7,500 非空白字符、报告类 30,000；`docs/rounds` 与 `docs/archive` 不设上限（这两个目录属内部报告与历史归档，不随公开快照发布）；`docs/guides` 与 `docs/adr` 归 `other`，只统计不判超标。计数口径是**非空白字符**（`\s` 全去掉，中文一字算 1），不是字节数。

---

## 6. 服务端架构

### 6.1 进程入口：`apps/server/src/index.ts`

`index.ts` 只做进程级的事：

1. `const { app, port, crashLogDir, onListened, dispose } = createApp();`
2. `app.listen({ port, host: '127.0.0.1' })`（`:23`）；
3. listen 成功后打印构建时间（脚本 mtime）与监听地址，调用 `onListened()`；
4. 监听 `SIGINT` / `SIGTERM` / `exit`，统一调 `dispose()`；
5. `unhandledRejection` / `uncaughtException` 只记录（console + `recordCrash`），**不退出进程**。

注意：它**没有**在退出时 `await app.close()`；Fastify 的连接关闭依赖进程退出与 `dispose()` 的存储收尾。不要随手把 `await` 加到 `exit` 回调里（`exit` 里微任务跑不完）。

### 6.2 `createApp()`：纯装配、不监听

`apps/server/src/app.ts:280` 定义 `createApp(): AppHandle`，返回 `{ app, port, crashLogDir, onListened(), dispose() }`。

关键事实：

- **无参数**。数据目录、端口、各种开关都在装配时从 `process.env` 读取（`DATA_DIR` 见 `app.ts:303`，`PORT` 见 `:342`）。因此测试必须在 `import` / `createApp` **之前**设置 env。
- Fastify 实例：`Fastify({ logger: false, bodyLimit: 256 * 1024 * 1024 })`（`app.ts:1150-1151`）。没有内置请求日志；可观测性靠 `/api/diag`、`server.log`、`stall-report.log`。
- 全局 hook：CORS 白名单；全请求卡死埋点（`onRequest` 开始 `trackStart`，`onSend` / `onResponse` 结束）。

### 6.3 路由装配：簇 + 注册顺序契约

`routes/index.ts` 把路由簇的 import、依赖字面量、注册映射集中起来，但**调用点仍留在 `app.ts` 的原行位置**，因为 `app.printRoutes()` 的节点顺序等于注册顺序，而 inject 行为快照包含整棵路由树。

| 簇 | 注册入口 | 文件 |
|---|---|---|
| 系统/诊断/资产/书架 | `registerSystemClusters` | `routes/system/{assets,diag,shelf,ops}.ts` |
| 源库（10 段） | `createSourceClusters().{list,rule,import,edit,order,remove,variable,health,exportRoute,share}` | `routes/sources/{crud,import,health,export}.ts` |
| TVBox（9 段） | `createTvboxClusters().{…}` | `routes/tvbox/*.ts` |
| 直播/EPG | `registerLiveCluster` | `routes/live.ts` |
| 源医生 | `registerDoctorCluster` | `routes/doctor*.ts`、`routes/doctor/*.ts` |
| 媒体/图片代理 | `createProxyClusters().{get,post}` | `routes/proxy/{guard,get,post,doc-patch,range-hls,upstream}.ts` |
| 浏览器共享/六类缓存 | `registerBrowserCacheCluster` | `routes/system/browser-cache.ts` |
| 音频 | `createAudioClusters().{cache,jobs,admin}` | `routes/audio/*.ts` |
| TTS | `registerTtsCluster` | `tts-routes.ts` + `tts-service.ts` |
| 运行/聚合 | `createRunRoutes().{registerRun,registerRunStream,registerAggregate}` | `routes/run.ts` |
| 登录/Cookie | `createLoginRoutes` | `routes/login.ts` |
| 备份/WebDAV/分享 | `createBackupRoutes` / `createWebdavRoutes` / `createShareRoutes` | `routes/storage/*.ts` |
| 用户数据 | `createUserDataRoutes().{…}` | `routes/user-data.ts` + `routes/user/*.ts` |
| 浏览器远程/验证 | `createRemoteBrowserRoutes` / `createVerifyRoutes` | `routes/browser/*.ts` |
| 媒体解析/音频离线 | `resolveMediaPage` / `createAudioOffline` | `media-resolve.ts`、`routes/audio/offline.ts` |

仍在 `app.ts` 里的内联路由：`/api/internal/renderer`、`/api/health`、`/api/engines`、`/api/site-customize`、静态资源与 SPA 兜底、`/api/*` 404 兜底等。

**运行时路由规模（本轮 `printRoutes({commonPrefix:false})` 实测）**：

- `printRoutes` 共 **212 行**，其中 **211 行**是带方法的路由叶子（无 `HEAD` 路由）；
- `/api/*` 路径节点 **109** 个；
- 方法分布：GET 90、POST 108、PUT 7、DELETE 5、PATCH 1。

> `app-smoke.test.ts` 头注释写「不追求 262 条逐条」，262 是历史数字；当前实际是 **211** 个路由叶子，文档以运行时 `printRoutes` 为准。

### 6.3.1 静态资源与响应压缩（R93 / R95）

`/*` 一条兜底全交给 [`static-serve.ts`](../../apps/server/src/static-serve.ts)（R42 从 `app.ts` 原样搬出）：每次请求重新探测 `apps/web/dist`（构建完不重启即可生效）→ 命中文件走 `createReadStream` + ETag/304；未命中回 `index.html`（SPA fallback）；再没有就回 `FALLBACK_HTML`。`Cache-Control` 判据在 `web-dist.ts` 的 `staticCacheControl()`：`index.html` / 无 hash 资源 `no-cache`，`assets/<name>-<hash>.<ext>` 才 `immutable`。

**压缩（R93 / 优化项 O1）**：构建期用 [`apps/web/scripts/gzip-dist.mjs`](../../apps/web/scripts/gzip-dist.mjs) 给文本类产物各写一份同名 `<file>.gz`；`sendStaticFile` 按 `Accept-Encoding` 在两种**表示**之间选。四条边界（改之前先读代码头注）：

| 边界 | 原因 |
|---|---|
| 只有 `<file>.gz` **更小**且**不旧于原文件**才用 | 陈旧副本 = 下发旧代码；不值得压的文件（极小 html/json）压了反而更大 |
| gzip 变体的 ETag 带 `-gz` 后缀 | 否则「先拿 identity 再要 gzip」的客户端永远命中 304、拿到未压缩内容 |
| 只要存在可用副本就发 `Vary: Accept-Encoding` | 同一 URL 两种表示，不声明会让共享缓存串味 |
| 可压缩扩展名两侧各一份（脚本 / 服务端），用例 `static-gzip-93` ④ 直接对拍 | 各写一份必然漂移 |

没有 `.gz` 的 `dist` 行为与 R23/R92 完全一致（`vite dev` 也不受影响）。桌面端读 `apps/desktop/web-dist/`，`prepare-dist.mjs` 在 `vite build` 之后**显式**再跑一次压缩脚本，并由 `packaging-files` 用例锁住这一行。

实测（入口 chunk）：`363,752 B` → **`124,473 B`**（−65.8%）；弱网首屏见 §2.6。

**`/api/*` 文本响应（R95 / 优化项 O2b）**：静态那半边压完之后，首屏最后一类未压缩字节是 JSON。
[`reply-compress.ts`](../../apps/server/src/reply-compress.ts) 挂在 `app.ts` 的 `onSend`（位置在 `trackEnd` 之前），
五条判据：只压 `application/json` / `*+json` / `text/*`（**`text/event-stream` 除外** —— SSE 是逐帧协议，压了浏览器要等 flush）、
体积 ≥ **1,024 B**、`Accept-Encoding` 要 gzip（**复用** `static-serve.ts` 的 `acceptsGzip`，别写第二份）、
响应已带 `content-encoding` 时跳过、payload 不是 string/Buffer（静态流、代理媒体流）时跳过。
`Vary` **追加** `accept-encoding`（CORS 已写过 `Vary: Origin`，覆盖会让共享缓存串源），
`content-length` 交给 Fastify 按最终 payload 重算。

> ⚠️ **这个 hook 必须是回调式，不能写成 `async`**：CORS 预检在 `onRequest` 阶段就 `reply.code(204).send()`，
> Fastify 对「路由前提前发送」是「挂起到路由结束再补发」；onSend 里只要有一次 `await`
> （连 `await Promise.resolve()` 都算），路由阶段就抢先跑出 `404 NOT_FOUND` 覆盖状态码 ——
> 实测预检 204 → 404，前端所有跨源请求当场全挂。回归锁：`api-compress-95` ③ 与 `inbound-guard-87` ④。

实测（3100 真实数据副本，`content-length`）：`snapshot` 197,647 → **47,252 B**、`sources` 1,946,859 → **530,634 B**、
`prefs` 24%、`diag` 44%；六笔合计 **−73%**。首屏 562 → **418 kB**（见 §2.6）。

**位图资产（R97 / R98）**：图片不走 gzip（本身就是压缩格式），只能**换编码/换尺寸**。
仓库没有图像库前，重编码用 [`scripts/reencode-image.mjs`](../../scripts/reencode-image.mjs)：
headless Chrome 解码 → canvas → `toDataURL`，零依赖、人工动作、产物提交（不进构建）。选型必须**量**：
把候选与原图都缩到**实际显示尺寸**后逐通道比（R97 就是靠这个把「JPEG q0.6 = 49 kB / 差 2.11」与
「WebP q0.8 = 33 kB / 差 1.41」分开的）。已落地的一处：内置占位封面 `default-cover` 96,935 → **33,070 B**，
用 `image-set()` 在同一条 `background-image` 里给 webp + jpg 两档 —— **不能换扩展名**，因为偏好里存的是
路径字符串（老数据会 404）。改这类资产要连带重采视觉基线，见 [`visual-baseline-changelog.md`](../ref/visual-baseline-changelog.md)。

**服务端缩略图（R98 / D-14）**：`/api/proxy?...&cover=1&w=360` 会在**解密之后、存缓存之前**用
[`cover-thumb.ts`](../../apps/server/src/cover-thumb.ts) 把图等比缩到指定宽并转 WebP q78（`sharp`）。
四条不变式：①**必须显式 `&w=` 才转码**（漫画/图集/正文图共用这条路由，不传就一个字节不动）；
②`w` 只认 64–1024 的整数（越界当没给，不 400）；③**动图不缩**（`pages > 1`，只取首帧＝丢内容）、
矢量/非位图不缩；④**fail-open**：解不开、压完更大、已够小 ⇒ 发原图。缓存 key 带 `#w<宽度>`（原图与缩略图
是两份字节）；`YUEDU_COVER_THUMB=0` 可整体退回（安全软件拦 `sharp` 预编译二进制时的退路）。
收益（R98）：真实封面单张 55,155 → **10,908 B**，隔离通道 10 张 312,074 → **78,830 B（−74.7%）**；
代价是首张 45–60 ms 的编码（在 libuv 线程池，不阻塞事件循环）。

### 6.4 依赖注入

服务端有两层 DI：

1. **资源层**：`apps/server/src/app-deps.ts` 的 `createDeps({ dataDir, renderBridgePort })`，构造「给定数据目录就能独立起来」的落盘存储与进程设施：`sourceSubsStore` / `tvboxSubsStore` / `tvboxActiveStore` / `tvboxAssets` / `tvboxPackages`、`liveStore` / `liveEpg` / `epgSourcesStore`、`cacheStore` / `audioCache` / `audioJobHistory`、`browserCfg`、`blobStore` / `userStoreReady` / `userStoreSlot`、`siteCustomizeStore` / `ttsStore`、`webRenderer`（`createLayeredRenderer`）。
2. **路由层**：每个 `registerXxx(app, deps)` 接收一个**显式对象字面量**；`routes/index.ts` 用 `Parameters<typeof registerXxx>` 推导 deps 类型，避免两处漂移。

`createDeps` 有副作用：建目录、装日志卸载、起卡死看门狗、后台初始化缓存、异步打开用户库。它的语句顺序是拆分前 `app.ts` 的逐行顺序，**不许为了好看重排**（头注 `app-deps.ts:23-26`）。

仍留在 `app.ts` 的三类：`EngineHub` 与四个引擎的构造（依赖 `app.ts` 的过盾/验证码/webView 闭包）、源库 `SourceDb` + 迁移 + `SourceDbLayer`、路由簇注册（注册顺序 = `printRoutes` 契约）。

### 6.5 生命周期与 `dispose()`

`apps/server/src/app-dispose.ts` 把退出收尾做成一张表 `DISPOSE_STEPS`（`:62-70`），顺序是契约：

| # | 步骤 | 失败是否吞 | 理由 |
|---|---|---|---|
| 1 | `flushKv` | 是（打日志） | 300ms 防抖窗口内的源变量/登录信息不能丢 |
| 2 | `flushSources` | 是 | 源覆盖层同一纪律 |
| 3 | `closeSessions` | 是 | 关远程浏览器 |
| 4 | `closeUserStore` | 否 | `closeSync`，`exit` 里微任务跑不完 |
| 5 | `closeSourceStore` | 否 | 源库与用户库是同一个 `yuedu.db` 的**两个句柄** |
| 6 | `closeBlobs` | 否 | blob 索引落盘 |
| 7 | `clearPidFile` | 否 | **必须在关库之后**；PID 先消失会让另一个实例抢库 |

`onListened()` 做三件事：写 PID 文件 → 启动离线巡检 → DOM 后端预热。

### 6.6 数据与存储

默认数据目录：`<repo>/data`（`YUEDU_DATA_DIR` 可覆盖，`app.ts:303`）。主要文件/目录：

| 路径 | 内容 |
|---|---|
| `yuedu.db` | 源库 `sources` / `sources_trash` / `source_meta` + 用户数据表 |
| `kv.json` | 源变量、登录信息等 KV（值经 vault 加密） |
| `cookies.json` | 源 Cookie（`sealJsonFile` 加密） |
| `login-info.json` | 源账号/密码（`hub.setSourceLoginInfo`） |
| `session-ua.json` | 过闸后的源 UA |
| `source-health.json` | 源体检五态/质量分/deadUntil |
| `cache/` + `cache-config.json` | 六类缓存中服务端四类 + 配额 |
| `audio-cache/` + `audio-job-history.json` | 音频缓存与任务历史 |
| `blobs/` + `blobs-index.json` | 二进制（封面等） |
| `browser-profiles/` | 每源持久 Chromium profile |
| `spiders/` | 在线 JS 蜘蛛内容寻址缓存 |
| `TVBox/`、`tvbox-assets/`、`tvbox-packages/` | TVBox 本地包/资产/订阅 |
| `tts-engines.json`、`tts-cookies.json` | TTS 引擎配置（可能含 API Key）与 Cookie，两者都是 `sealJsonFile` 加密 |
| `server.pid`、`server.log`、`stall-report.log`、`logs/crash-*.log` | 运维与排障 |

设计要点：

- **源库唯一**：运行时只读 `yuedu.db` 的 `sources` / `sources_trash`；旧的「1 源 1 文件」目录只在首次启动做一次性迁移。
- **两个 SQLite 句柄**：`SourceDb.open`（源库）与 `openUserStore`（用户数据）都开在同一个文件上。好处是备份/迁移只搬一个文件；代价是收尾必须两个都同步关，否则 Windows EBUSY。
- **用户存储可降级**：`node:sqlite` 不可用时回落 JSON 实现，响应头 `x-yuedu-user-store-degraded: 1` 暴露。
- **Cookie / 凭据加密**：`cookies.json`、`tts-cookies.json`、`tvbox-cookies.json`、`browser-profiles/*/ctx-cookies.json` 与 `tts-engines.json`（R84）都用 vault 密钥 `sealJsonFile`；密钥文件 `vault.key` 与它们分离，密钥重建会让旧文件解不开并按空登录态 / 空配置启动。

### 6.7 缓存

`apps/server/src/cache-store.ts` 定义六类：

| key | 名称 | 存储位置 | 默认上限 |
|---|---|---|---|
| `cover` | 封面 | 服务端磁盘 | 300 条 / 50MB / 30min |
| `toc` | 目录 | 浏览器 IndexedDB | 200 条 / 20MB / 不过期 |
| `content` | 正文 | 浏览器 IndexedDB | 200 条 / 50MB / 不过期 |
| `manga` | 漫画 | 服务端磁盘 | 1000 条 / 150MB / 7 天 |
| `image` | 图片 | 服务端磁盘 | 500 条 / 100MB / 7 天 |
| `localbook` | 本地书解析结果 | 服务端磁盘 | 50 条 / 30MB / 24 小时 |

- 元数据 `index.json`：防抖写盘 + 原子替换；缓存字节一个键一个 `<sha1>.bin`。
- 服务端四类有分项上限 + 总上限 `totalMaxBytes`（默认 200MB，`cache-store.ts:139`）；浏览器两类只提供配额配置，不做自动驱逐（避免删掉用户手动离线缓存）。
- 音频缓存独立：`audio-cache/` + `index.json`，默认 2GB，超限只淘汰 `stream`。
- 失败负缓存：`createFailureGate`（`proxy-guard.ts`），URL 15 分钟、host 60s 内 3 次失败短路 5 分钟。
- 封面独立通道：`cover-lane.ts`，与普通网络请求分开排队，避免封面洪峰拖慢 API。

### 6.7.1 保留期清扫（R61 / B4）

`retention.ts` 负责「`data/` 只增不减」这件事，默认口径 **日志 7 天 / 缓存 90 天**：

| 目录 | 天数 | 内容 |
|---|---|---|
| `logs/` | **7** | 崩溃日志、停摆报告、审计行本身（只承诺最近 7 天可查） |
| `cache/` | **90** | 封面 / 漫画 / 图片 / 本地书解析结果（`cache-store` 落盘的那部分） |
| `blobs/` | **90** | 正文块等内容寻址目录 |
| `audio-cache/` | **90** | TTS 朗读缓存 |

- **不碰**：`yuedu.db`、`vault.key`、`server.pid`、`doctor-patrol.json`、`tvbox-packages/`（凭据 / 运行态 / 转存工作区各有归属）。
- 判据：按 **mtime**，不按文件名猜；目录只有变空才删；目录不存在不报错。
- **审计行**：每轮写一行 `logs/audit-YYYY-MM.jsonl`（`{at, action:'retention', deleted, bytes, scanned, logDays, cacheDays, logCutoff, cacheCutoff, byDir}`）——
  删了 0 个也照写，「没清理」与「没跑」必须能分开。
- 调度：`createApp()` 里启动后 **90s** 跑一轮、之后每 24h 一轮，`unref` 不挡退出；清扫**不挂在请求上**（否则会污染慢路由读数）。
- 开关：`YUEDU_RETENTION=0` 关闭、`YUEDU_LOG_RETENTION_DAYS` / `YUEDU_CACHE_RETENTION_DAYS` 改天数。
- 回归锁：`apps/server/src/retention.test.ts`（4 条：只删过期 / 只动四类目录 / 审计与 dryRun / 目录缺失与 env）与
  `apps/server/src/route-timings.test.ts`（3 条）＋ `src/__tests__/diag-slow-routes-61.test.ts`（3 条行为锁）。
- **手动清扫（R64）**：`POST /api/maintenance/sweep` 调**同一份** `sweepRetention`（不是第二套判据），
  返回 `deleted/bytes/scanned/auditFile`；设置页「数据与保留期 → 立即清理过期」就是它。审计行与定时那轮长得一样。
- **数据盘点（R64）**：`GET /api/maintenance/data` 只 `stat`/`readdir`，给**五组固定口径** ——
  缓存（服务端四类合计）/ 朗读音频 / 日志 / 正文块（`blobs`）/ 数据库（`yuedu.db[-wal|-shm]`），外加 `retention` 配置与合计。
  它与「缓存治理」（`GET /api/cache/stats`）**允许不相等**：前者答「磁盘上是什么」，后者答「配额够不够」，
  缓存目录里可能有已判过期、尚未被扫掉的文件。
- **真删 + 压缩（R65）**：SQLite 删行只把页标成空闲（进 `freelist`），**文件不会变小** ⇒
  `POST /api/sources/purge-removed` 在真的删掉条目后接一次 `VACUUM`（返回 `vacuum: {beforeBytes, afterBytes, savedBytes, freelistBefore, freelistAfter}`）；
  `purged === 0` 时**不压**（白跑一遍全库重写）。
  手动入口 `POST /api/maintenance/vacuum`（同一份实现：`SourceDbLayer.vacuum → SourceDb.vacuum`），
  判据看 **`freelistAfter === 0`**，不看「文件一定变小」—— 本来就紧凑时 `savedBytes` 可以是 0，那不是失败。
  字节数用 `PRAGMA page_count × page_size` 算（库的逻辑大小），不受 WAL / 文件系统簇取整影响。

### 6.8 备份与恢复

两条线：

1. **用户快照**：`GET /api/user/snapshot`、`POST /api/user/snapshot/import`，由 `user-snapshot.ts` 组装，WebDAV 也用它。
2. **整库/文件备份**：`routes/storage/backup.ts`
   - `GET /api/backup/options`、`GET /api/backup/modes`
   - `POST /api/backup/inspect`（预检 + token）
   - `POST /api/backup/apply`（恢复，破坏性操作必须 `confirm=1`）
   - `POST /api/backup/export`（导出）
   - `GET /api/webdav/backups`、`POST /api/webdav/backup`、`POST /api/webdav/restore`

`backup-build.ts` 的格式：

```text
yuedu-snapshot.json      主快照（JSON 明文，按勾选项裁剪）
live-sources.json        勾了直播源才有
cookies.json             勾了持久 Cookie 才有；AES(JSON) 的 Base64
runtimeSourceCache.json  勾了源变量才有；同上
```

- 勾选项与上游 Legado 12 项对齐，未支持项列在 `UNSUPPORTED_BACKUP_OPTIONS`。
- 快照里写 `included: BackupOptionId[]`，恢复端只处理 included 字段；否则「没勾」和「勾了但为空」无法区分。
- AES 实现在 `backup-aes.ts`，属敏感区，改动需专项评审。

#### 6.8.1 恢复期写队列（R36 只评估，**未实现**）

**问题**（R35 偏差 3）：`POST /api/backup/apply` 与 WebDAV 恢复都是「一个恢复事务里跨多个 `await`」——解压、写用户库、写源库、落 blobs / `kv.json`。事务挂起期间，别的请求（书架更新、阅读进度、源变量防抖 flush）仍会写入同一个 `yuedu.db`。结果有两种：恢复出来的快照里混进了「恢复期间的新写入」，或者这些新写入被覆盖后静默丢失。两者都不报错，只在用户发现「进度回退了」时才暴露。

两种实现路线（**本轮都不做**，留给后续轮次拍板）：

| 方案 | 做法 | 主要风险 |
|---|---|---|
| A 串行队列 | 恢复开始时把**所有写入口**排进一条内存队列（恢复完成再放行；等待超时回 409/503） | 长事务期间请求堆积、桌面端后台任务被卡；要覆盖**全部**写路由（漏一处等于没做）；前端得能解释 409，否则用户只看到「保存失败」 |
| B 事务级锁 | 进程内一把写锁 + `BEGIN IMMEDIATE`，事务内所有写走同一连接；拿不到锁就带超时等待 | `node:sqlite` 是同步 API，长事务会把事件循环钉住；WAL 膨胀与锁顺序死锁要一起设计；恢复失败时**库外文件**（`blobs/`、`kv.json`）的回滚必须与库一致，否则状态更碎 |

判断依据（下一轮直接可用）：先测「恢复 30 秒内有并发写入」这一场景的实际丢失率——没有样本就不该先写机制（与 FLK-01 同一纪律）。**本轮不实现、不加锁、不改恢复事务**，只把两种路线的代价写在这里，避免下次从零讨论。

### 6.9 TTS

模块：

- `tts-store.ts`：`data/tts-engines.json`，全局开关、默认引擎、双音色；写入先临时文件再 rename，**落盘是 vault 信封**（R84 起 `sealJsonFile` + `0600`；旧明文读到即就地迁移，解不开的留档 `.corrupt-<ts>`，见 [`R84-tts-engines-seal.md`](../ref/R84-tts-engines-seal.md)）。
- `tts-service.ts`：一次合成链路 `全局开关 → 选引擎 → 引擎开关 → core.buildTtsRequest → 宿主 HttpClient → 音频类型判定 → Buffer`；每环失败给稳定 `code` + HTTP status。
- `tts-js.ts`：`@js:` 求值沙箱（网络访问被沙箱封死）。
- `tts-cookies.ts`：引擎级 Cookie 罐。
- `edge-tts.ts`：Edge TTS 语音列表与合成。
- `tts-routes.ts`：`GET/PUT /api/tts/config`、`PUT/DELETE /api/tts/engines`、`POST /api/tts/segment`、`POST /api/tts/speak`、`POST /api/tts/edge/voices`。

默认关闭：首次 `GET /api/tts/config` 返回 `{enabled:false, engines:[]}`；`speak` 在全局关/引擎关/没选引擎时分别回 `TTS_DISABLED` / `TTS_ENGINE_DISABLED` / `TTS_ENGINE_NOT_FOUND`。

安全边界：正文会发往用户配置的第三方地址，这是 HTTP TTS 的固有语义；`tts-engines.json` 可能含 API Key，**不进备份 ZIP**，且磁盘上是加密信封（R84，密钥 `data/vault.key`，与 Cookie 同一套）。

### 6.10 可观测性

- `/api/health`：进程事实（pid/uptime/serverTime），`no-store`，不碰源库。
- `/api/diag`：网络护栏、流量、阻塞计数、内存/峰值、DOM 后端、KV 写队列、封面通道、前台优先级、源库 PRAGMA、**慢路由 top-10（R61）**等。
- `/api/diag.counters`（R89 / `P2-3`）：**零 IO 的吞吐事实** —— 总请求、各方法、各状态类（2xx/3xx/4xx/5xx）、入站闸拒绝数（按错误码）；
  `?reset=1` 与 `/api/diag` 同口径清零。排查「页面偶尔转圈」先看它：没人访问 / 一直 4xx / 被来源闸拒，一眼可分。
  口径细节：`reset` 那次请求**自身**会被计入（计数在 `onResponse` 落），所以 `?reset=1` 之后第一次读到的是 1。
- **慢路由（R61 / B4）**：`route-timings.ts` 在 `onResponse` 里按**归一后的路由**记账（query 丢掉，数字 / uuid / 长 id 段 → `:id`；
  最多 200 条、每条留最近 64 个样本算 p95）。`/api/diag.slowRoutes` 按 p95 降序给 10 条，**只出现过 1 次**的路由恒排最后
  （冷启动的 3s 不该压过稳定 800ms 的接口）；`?reset=1` 与 `net`/`priority` 一起清零。它补的正是 `blocks` 抓不到的**异步慢**。
- `/api/system/errors`：崩溃日志文件与最近记录。
- `/api/system/identity`：app/mode/port/pid/dataDir/sourceDb。
- 日志：`server.log`（log-sink worker 异步落盘）、`stall-report.log`（主线程停摆）、`logs/crash-*.log`（未捕获异常）。
- 卡死取证：`trackStart` 在每个 `/api/run`、`/api/proxy` 与每个请求上登记，看门狗快照能点名「卡死时在飞的是哪个请求」。

没有 Fastify 内置 logger、没有 OpenTelemetry/Prometheus 指标端点；这是当前可观测性的主要缺口之一。

---

## 7. 代理安全边界

`/api/proxy` 是风险最高的一簇。R14 已在 `c5be11f` 合入两个 P0 修复；本节写清**判据、接线与残余面**，改这一簇前必读。

### 7.1 三个模块与唯一判据

| 文件 | 职责 | 关键出口 |
|---|---|---|
| `apps/server/src/proxy-private-guard.ts` | 私网/回环地址分类 + DNS 复核 + `dnsIp` 联合判定 | `proxyTargetVerdict` / `crossOriginPrivateTarget` |
| `apps/server/src/proxy-credential-scope.ts` | 源凭据类请求头只在同站注入 | `scopeProxyCredentialHeaders` / `isCredentialHeaderName` |
| `apps/server/src/site-same.ts` + `site-same.cases.json` | 「同站」唯一口径；server 与 web 各跑同一张 18 条用例表 | `sameSite(a, siteUrl)` |

`site-same.ts` 与 `apps/web/src/utils/source-site.ts` 是**逐字同语义的镜像**；任何一侧改语义，另一侧的用例表会立刻红。语义：去掉 `www.` 后比较 `URL.host`（含端口），互为子域也算同站；空值/不可解析一律当异站。

### 7.2 判定链（GET 半边）

```text
/api/proxy?u=...&sid=...&dnsIp=...
  ├─ guardProxyUrl(u)                     # 只判「拼接坏链 / 非法 URL」→ 400
  ├─ blockCrossOriginPrivateTarget()      # 带 Origin + 目标私网 → 403（DNS 复核 + dnsIp）
  ├─ sourceProxyHeaders(sid)              # 源 header 静态键 + 登录头 + Cookie
  ├─ scopeProxyCredentialHeaders()        # 非同站丢弃凭据类键；Referer/UA 保留
  ├─ refererChain()                       # 两段阶梯，显式 r= > header Referer > 源站 > 资源 origin
  └─ proxyHttp()                          # 上游请求（重定向仍跟随，见残余面）
```

**关键细节**：

- `Origin: null` 的 CORS 例外（`ACAO: null` + `ACAC: true`）只对**非私网**目标发；私网目标不发这组头（纵深防御）。
- `?dnsIp=` 是实际连接地址，必须与 URL 主机**一起判**；否则 `u=http://public.example/&dnsIp=127.0.0.1` 可绕过字符串判定。
- 凭据类键的判据是「键名含 `cookie` / `authorization` / `token` / `login`（大小写不敏感）」，用包含而不是白名单（源 header 键名千奇百怪）。
- 非凭据类（`Referer` / `User-Agent` / `Accept-Language`）必须照常带；丢了会让异站图床整批 403。
- `pan=1` 的网盘 Cookie 按平台取，不经过 `sourceProxyHeaders`，不受同站判据影响。
- 丢弃时打 `[proxy-cred]` 限流 warn（每 host 60s 最多 5 条），格式固定，便于 grep。

### 7.3 方案 A 的现状与排期

**现状（`c5be11f`）**：`sourceProxyHeaders` 把「声明式 `header` 规则的静态键 + 登录头 + Cookie」合并成一个对象，随后统一过同站判据。因此声明式 header 里键名含 `cookie` / `token` / `login` / `authorization` 的项，**跨站取图时也会被丢弃**。

**已拍板方案 A**（用户 2026-12-17 决定，R18-A 落地）：**声明式 `header` 的凭据键跨站保留**（源作者显式写给目标站点），登录头与 Cookie 仍严格同站。

在 R18-A 落地前：

- 不要把「声明式 token 跨站可用」写进源；会 403 并留下 `[proxy-cred]` 日志；
- 不要把 token 塞进 URL 查询串绕过（会进日志与 Referer）；
- 需要跨站凭据的图床，等 R18-A 或用同站图床。

### 7.4 已知残余面

- **重定向型 SSRF 未拦**：公网 host 302 到私网，`proxyHttp` 跟随重定向；网络门禁在 `packages/core/src/net/`，本轮封闭。
- `/api/proxy` 仍接受任意 `u`，安全边界靠「私网判定 + 凭据同站」两层，不是 allowlist。
- 入站侧只有**来源校验**、没有 token：R87 加了「`Host` 必须是回环 + 状态变更方法同源」两道闸（见 §7.4.1），
  但「同机低权限进程」仍可直调 —— 它本来就能读 `data/yuedu.db` / `data/vault.key`，本机 token 已挂账（评审 `R86-auth-review.md`）。
- `bodyLimit` 已按路由细分（默认 16MB / 备份导入 64MB，R23 `SRV-08`）。

#### 7.4.1 入站来源校验（R87 / 方案 B）

`apps/server/src/inbound-guard.ts` 是**纯函数**判定，挂在 `app.ts` 的**第一个** `onRequest` hook 上（早于 CORS）：

| 闸 | 判据 | 挡什么 |
|---|---|---|
| **Host**（所有方法） | `Host` 主机名 ∈ `127.0.0.1` / `localhost` / `::1`（**不校验端口**） | **DNS rebinding**：攻击者域名 TTL 翻成本机后，浏览器视其同源 ⇒ 请求**不带 `Origin`**，旧逻辑当自调放行 |
| **同源**（`POST`/`PUT`/`PATCH`/`DELETE`） | 带 `Origin` 且其主机名不是回环、也不在 CORS 白名单 ⇒ 403 `CROSS_ORIGIN_FORBIDDEN` | 任意本机网页的**简单 POST**（`text/plain` 不触发预检）改写数据 / 停机 |

五条例外（缺一条就会把正常链路打挂）：

| # | 例外 | 原因 |
|---|---|---|
| E1 | `/api/proxy`（含子路径）不看 `Origin` | 沙箱 `srcdoc`（opaque origin）的站点请求带 `Origin: null`，`#326`/`#375` 就是为它开的特例；只读代理 + 私网目标防护已独立成立 |
| E2 | `/api/health`、`/api/system/identity` | 桌面与 `start-server.bat` 的握手/互斥探针（但它们照样过 Host 闸） |
| E3 | `GET /` 与静态资源 | 页面本体；Host 闸仍生效 |
| E4 | **无 `Origin`** 的调用 | 桌面主进程、本机 curl、服务端自调、SSE —— 它们不受浏览器约束；rebinding 那一路已被 Host 闸拦住 |
| E5 | `Origin` ∈ `CORS_ALLOWED_ORIGINS`（`127.0.0.1:5173` / `localhost:5173`） | dev 绕过 vite 代理直连 3000 的调试形态 |

**回退**：`YUEDU_HOST_GUARD=0` ⇒ 两道闸整体失效（不做半开），行为回到 R87 之前。拒绝日志按
「错误 + host + origin」60s 节流（`[inbound] 拒绝 …`），不会把 console 刷满。

回归锁：`apps/server/src/__tests__/inbound-guard-87.test.ts`（4 例：纯函数判据与优先级 / 节流 / 真 app 的
rebinding 读 403 / 三簇状态变更 403 / 无 Origin 与 `/api/proxy` 预检不误伤）。

### 7.5 回归用例

| 文件 | 覆盖 |
|---|---|
| `apps/server/src/proxy-private-guard.test.ts` | 20+ 例：IPv4/IPv6 私网段、`*.localtest.me`、`dnsIp`、`0.0.0.0`、CGNAT |
| `apps/server/src/proxy-credential-scope.test.ts` | 同站保留 / 异站丢弃 / 非凭据保留 / 限流日志 |
| `apps/server/src/site-same.test.ts` + `apps/web/tests/site-same-cases.test.ts` | 同一张 18 条表两侧对跑 |
| `apps/server/src/proxy-ssrf.test.ts` | 跨源私网 403、无 Origin 放行 |

改判据时四条一起跑；只改一侧会红。

---

## 8. 源执行链路与引擎柜

### 8.1 一次 `POST /api/run` 的路径

```text
routes/run.ts
  → parseAction / 参数归一（sourceId、action、keyword、page、id、extra）
  → hub.run(sourceId, action, payload)
    → 取源（SourceDbLayer）→ 编译（engine.compile）→ 能力检查
    → 引擎动作（search/detail/toc/content/...）
      → http（core/net：护栏、UA、Cookie、charset、重定向）
      → 解析（core/selector：Default / CSS / XPath / JSONPath）
      → JS（core/sandbox：vm 或 worker）
    → 归一成 UnifiedItem / UnifiedDetail / UnifiedContent
  → 响应（或 SSE 流）
```

`EngineHub` 的职责边界：

- **注册**：`register(engine)`，按 `kind` 建 Map；`/api/engines` 暴露 `kind/name/capabilities`。
- **编译**：调用引擎的 `compile(raw)`，缓存编译结果与警告。
- **分发**：`run` 只做能力校验与错误归一，不做源特有逻辑。
- **不 import 引擎实现**（[ADR-0003](../adr/ADR-0003-forbid-facade-to-engine.md)）。

### 8.2 四个引擎的能力矩阵

| 能力 | legado | maccms | rss | tvbox |
|---|---|---|---|---|
| home | ✅ | ✅ | ✅ | ✅ |
| category | ✅ | ✅ | ✅ | ✅ |
| search | ✅ | ✅ | ✅ | ✅ |
| detail | ✅ | ✅ | ✅ | ✅ |
| content | ✅ | ❌ | ✅ | ❌ |
| play | ✅ | ✅ | ❌ | ✅ |
| login | ✅ | ❌ | ✅ | ❌ |

证据：各 `engine.ts` 的 `readonly capabilities`；`packages/engine-tvbox/src/engine.ts:155` 是实际值（文件头 `:6` 的「空数组」是注释漂移）。

### 8.3 统一契约

- `SourceKind`：`legado | maccms | rss | tvbox`（`packages/core/src/contract/source-kind.ts`）。
- `UnifiedItem` / `UnifiedDetail` / `UnifiedContent` / `UnifiedChapter`：门面输出（`contract/types.ts`）。
- `EngineError`：12 个 `EngineErrorCode` + `stage` + `trace` + `retryable`（`contract/error.ts:12-24`）。
- 引擎动作的超时、重试、并发由 `core/net` 与路由层控制；引擎内部不自行 sleep。

### 8.4 错误分层（改代码前先定位）

| 层 | 形状 | 消费者 |
|---|---|---|
| 引擎 | `EngineError(code, stage)` | `/api/run`、日志、诊断 |
| 诊断 | 11 个 `DIAGNOSE_CODES` | 前端「失败原因 + 下一步」 |
| 体检 | `FailReason` 四类 | 源健康分布 |
| HTTP | 4xx/5xx + `{error:{code,message}}`；旧端点有 200+`{error}` | 前端 `api.ts` |

新增错误按 [ADR-0005](../adr/ADR-0005-error-codes-new-code-only.md)：选已有面、扩码先扩联合类型、新路由禁止 200+`{error}`。

**R67 追加（前端怎么从响应体取错误文本）**：`api.ts` / `user-data.ts` 里 73 处手写
`String(j.error ?? r.status)` 已全部收口到 `apiErrorText(body, fallback, prefer)`
（唯一实现 `packages/core/src/contract/human-error.ts`，与 `humanizeErrorText` 同一契约出口）。
理由是上表第 4 行的两种形状并存：`{error:{code,message}}` 是**对象**，`String()` 会漏成
`[object Object]`。三段口径——只取文本不翻译、`prefer` 决定 `error`/`message`/`detail` 三档优先级
（等价于原 `??` 链）、全取不到才 `String(fallback)`（所以 `describeRunError(null, 502)` 仍是 `'502'`）。
新代码**不许**再手写拼接；`apps/web/tests/api-error-text-67.test.ts` 第 ④ 条会扫源码面拦下来。

### 8.5 沙箱与网络门禁（敏感区）

- `packages/core/src/sandbox/`：vm 上下文、worker 池（宿主 `worker-pool.ts` **693 行** + worker 源码本体 `worker-src.ts` **2,788 行**，取数 `wc -l packages/core/src/sandbox/worker-pool.ts`；R68 拆开，模板串原样搬进后者）、DOM worker、`java` 桥 Proxy。**未实现方法返回空串**是刻意行为（兼容旧源），也让「静默失败」成为最常见坑（L131）。
  - R69（D-13 第一步）：worker 侧**纯函数**已迁成真 TS —— 源头 `sandbox/worker-parts/*.ts`（`legacy-helpers.ts` **323 行**），`node scripts/build-worker-src.mjs` 用 TypeScript Compiler API 编译成 JS 文本，产物 `sandbox/worker-parts.generated.ts`（**337 行**，**入库**）由 `worker-src.ts` 插值拼回 `WORKER_SRC`。core **仍不出 dist**（`exports` 全指源码，11 个包源码直编）；产物漂移由 `--check`（CI）与 `worker-build-69` 用例守。评审见 `docs/ref/R69-d13-build-step-review.md`。
  - R70（同一构建步骤的第二批）：再迁 **11 个纯函数**，分三块各自独立可 revert —— ①`#540` / B-12 的 RSA·DES 助手（`symIv` / `b64Bytes` / `derLen` / `wrapPkcs1Private` / `wrapPkcs1Public` / `signCharset` / `readSignKey` + 常量 `RSA_ALG_ID`）；②与宿主 L1 同名的 `toKeyBytes` / `decodeAutoCipher` / `digestAlgoName`（迁入后**删掉** part 里对应的 `declare`，否则编译产物里会出现两份实现）；③`cacheNum`（`cache.getInt` 家族数值化）。**零行为变更**：正文逐行照搬，只加类型注解；模板侧只留一条指针注释，行数 **3,966 → 3,886**。
  - R71（D-13 **第二档设计**，零代码改动）：剩下的三块都是「有状态 / 走 IPC」，不能再整段切片 —— `declare` 只能声明**顶层名**，借不到 `runEval` 的每次求值局部（`ruleState` / `localVars` / `bindings`）。判定 **工厂 + 依赖注入**：`createWorkerXxx(deps)` 收 `{ rpc }` / `{ rpc, rpcNoWait, hostProxy, …, state }`，模板只留装配行。实测：`thisScope` 26 行（只依赖 `rpc`）、`cookie` 18 行、`cache` 27 行、`java` 桩 **612 行**（11 顶层 + 5 局部、31 种 RPC）、`runEval` **1,091 行**（模板 28%）；全模板 `rpc` 字面量调用 **119 处 / 50 种方法**。前提已验证：`import type` 在 `ts.transpileModule` 下**整行消失**（产物仍是脚本），构建判据要放宽成「源码只允许 `import type`、产物出现任何 `import`/`export` 才抛」。序列 S1.1→S1.3→S2→S3 每步独立 revert；**S3 是止损点**（S1+S2 后模板 ≈3,207 行）。设计与判据见 `docs/ref/R71-d13-second-tier-design.md`。
  - R72（D-13 第二档 **S1.1 落地**）：`thisScope` 从模板对象字面量改成工厂 `sandbox/worker-parts/stubs-this-scope.ts`（**53 行**，`createWorkerThisScope(deps: ThisScopeDeps): ThisScope`），注入契约放 `sandbox/worker-parts/worker-types.ts`（**38 行**，只放 `type`，被 `import type` 引用、**不进产物**）。模板侧只剩装配行 `const thisScope = createWorkerThisScope({ rpc });`，行数 **3,886 → 3,863**；产物 **337 → 367 行**。构建脚本新增**源文件级**判据（只允许 `import type`，值导入/`export` 立即抛），比原来「只看产物」更早指到出错文件。`worker-build-69` ③ 同时泛化成扫**全部** part 源文件，并加「模板里不许再有 `const thisScope = {`」「产物里不许出现 `import`/`export`」两条。
  - R76（**S1.2**）：`cookie` 桩改成工厂 `sandbox/worker-parts/stubs-cookie.ts`（**63 行**，`createWorkerCookieStub(deps: CookieStubDeps): CookieStub`，10 个方法与 L1 `makeCookieStub` 逐项对齐），`worker-types.ts` 38 → **60 行**；模板 **3,863 → 3,835 行**（3 增 / 31 删，含类CA 那段注释一起搬走），产物 367 → **403 行**。两处刻意「不变」：Proxy 兜底 `() => ''` 保留（未知成员与旧行为逐字一致，靠 D8 契约锁 + 语料回归兜）；`impl` 的参数标 `unknown` 只为过 `noImplicitAny`，编译后消失。
  - R77（**S1.3**）：`cache` 桩改成工厂 `sandbox/worker-parts/stubs-cache.ts`（**60 行**，`createWorkerCacheStub(deps)`，13 个入口：`put`/`get` 持久、`putMemory`/`getMemory` 进程内、`getInt`/`getLong`/`getDouble`/`getFloat` 未命中 → `null`），`worker-types.ts` 60 → **91 行**；模板 **3,835 → 3,802 行**（3 增 / 36 删），产物 403 → **442 行**。`cacheNum` 走 **deps 注入**而不是「从模板借名字」—— 让装配行 `createWorkerCacheStub({ rpc, cacheNum })` 一眼可见依赖面。**S1 三块收口**。
  - R78（**S2**，序列里最大的一步）：`java` 桩（**612 行**、31 种 RPC、11 个顶层依赖 + 5 个每次求值局部）改成工厂 `sandbox/worker-parts/stubs-java.ts`（**668 行**，`createWorkerJavaStub(deps: JavaStubDeps): JavaStub`），`worker-types.ts` 91 → **193 行**；模板 **3,804 → 3,204 行**（14 增 / 612 删），产物 442 → **1,253 行**（java part 编译成 810 行，注释逐行保留）。三条不变量落在类型与用例上：①`ruleState`/`localVars`/`bindings` 由装配行**逐次注入**（`java-rule-bridge` 新增「同池第二次求值读不到上一次 `java.setContent`」）；②`java.util` 那层的**裸 `Proxy`** 改成注入的 `hostProxy`（R68 教训：源脚本 `var Proxy = "1,2,3"` 会让裸构造抛错）；③方法面靠「能力缺口」面板的注册表 ↔ 真 worker `Object.keys(java)` 双向对拍守。顺带修两处口径：`worker-src-68 ④` 行数上界 4,600 → **5,200**（模板缩小但 part 的富注释进产物），`java-showbrowser-582 ②` 的取样从模板改指 part。
  - R79（**S3**，序列最后一步 = 设计里的止损点）：`runEval` 主干改成工厂 `sandbox/worker-parts/run-eval.ts`（**539 行**，`createWorkerRunEval(deps)`，48 个模板顶层常量按引用注入），`worker-types.ts` 193 → **306 行**；模板 **3,204 → 2,788 行**（15 增 / 431 删），产物 1,253 → **1,793 行**（107.5 kB），`PARTS` 5 → 6。**先更正一个口径**：R71 记的「1,091 行」是当时 `runEval` 起止之间的全部内容，其中 657 行是当时还嵌在函数体里的三个桩 —— S1/S2 之后真正要搬的只剩 **430 行**。搬迁是**机械切片**：函数体逐字保留，仅加类型注解与依赖别名，唯一语义级替换是 `require('node:crypto')` → 注入的 `nodeCrypto`。纪律：`localVars`/`ruleState` 仍在函数内新建（用例断言工厂层没有它们）、时序「装配 → natives 快照 → realm → 注入 → runner → finally 复位」不变（`vm-isolate-624` / `chain-*` / `worker-pool` 全绿）。**D-13 第二档四步收口**：模板 4,103 → **2,788**（−32.0%）。
- `packages/core/src/net/`：出站护栏（私网/协议/端口/体积/超时）、DNS 固定、重定向策略、字符集。
- 两处改动必须专项评审：会同时影响四个引擎与 `/api/proxy`；任何「顺手放宽」都会变成 SSRF 或资源耗尽面。

#### 沙箱能做什么 / 不能做什么

策略以 [ADR-0006](../adr/ADR-0006-worker-pool-crash-and-queue-timeout.md)（`Accepted`，R26 落地）为准；实现只在 `packages/core/src/sandbox/worker-pool.ts`，改这四条前先读 ADR 的「与决策的偏差」。

**能**：

| 能力 | 行为 | 证据 |
|---|---|---|
| 超时切断 | 预算到点 `terminate` 该 worker，本次求值以 `JS_TIMEOUT` 结束，主线程继续响应（探针 800ms 预算实测 814ms 切断） | `worker-pool.ts:457` |
| 崩溃补位 | 当前批 `failAll` → 摘死槽 → `refill` → `flush`；池容量下一拍恢复，`__yueduPoolState` 暴露 `{size, alive, refillFailures}` | `worker-pool.ts:542-550`、`:656` |
| 排队 deadline | 入队即记 `deadline`，池全忙/全崩时也按 `timeoutMs` 以 `JS_TIMEOUT` 结束（不再无限等） | `worker-pool.ts:301`、`:638` |
| 日志脱敏 | `java.log` / 超时日志 / `EngineError.rule` 共用 `sandbox/redact.ts`，凭据串输出 `token=***`，源地址与中文正文不受影响 | `sandbox/redact.ts:2-8` |

**不能**（vm 模式的注入白名单，`worker-src.ts:2276-2296` 的 `__yueduWebGlobals`）：

- `process` / `require` / `Buffer` / `module` / `global` **一律不注入** —— worker 线程里的 `require` 是 Node 注入的，给了就等于 RCE。
- `console` **不在注入表里**，但 **Node 会给每个 vm context 带上宿主 `console`**（R29 探针实测 realm 内 `typeof console === 'object'`）：
  也就是说 `console.log` 打得出来、但**不脱敏**，会绕过 `redact()`。规则要打日志请用 `java.log`，不要写 `console.log`。
- 注入的是「无害 Web 面」：`URL` / `URLSearchParams` / `TextEncoder` / `TextDecoder` / `atob` / `btoa` / `structuredClone` / `performance` / `crypto` / `AbortController` / `fetch` / 计时器（`worker-src.ts:2276-2296`）。
- 隔离**不是**「进了 vm 就绝对安全」：contextified 对象只暴露显式注入的键，且每次求值按「内置键清单 + 值快照」复位（`worker-src.ts:2202-2274`）。

### 8.6 源健康与巡检

- `/api/sources/health`（GET / POST）与 `/api/doctor/*` 是两条入口，共享 `source-health.json` 的五态与 `deadUntil`。
- 「源医生」巡检按 7 天默认周期跑，报告只报「比上一轮新增/恢复」，避免重复刷老问题。
- 单源体检与全量巡检共用 `diag/source-assert.ts` 的 `FailReason`，不要另造分类。

---

## 9. 前端结构

### 9.1 目录

```text
apps/web/src/
├─ main.ts / App.vue / router.ts
├─ api.ts                # 唯一 /api 薄封装
├─ layouts/MainLayout.vue
├─ views/                # Home / Search / Shelf / Discover / Settings / SourceManager / Workshop / Downloads / Stats / Video / Live …
├─ components/           # ReaderOverlay / ReadStylePanel / ReadAloudBar / PlayerOverlay / SourceDetailOverlay …
├─ composables/          # useReaderFrameNav / useReaderHtmlShell / useReaderToolbar / useReaderPaging / …
├─ stores/               # reader / read-aloud / audio / search / downloads / source …
├─ utils/                # source-site / reader-toolbar / format …
└─ styles/theme.css
```

规模（本轮实测）：`apps/web/src` 共 **81 个 `.vue`**、**145 个 `.ts`**。

Element Plus 组件面（取数 `node apps/web/scripts/check-el-registry.mjs`，锚点 `el-registry`）：这 85 个 `.vue` 里出现 **8** 种 `el-*` 标签、共 **21** 处（R37 把侧栏的 `el-menu` / `el-menu-item` 换成原生 `<nav>` + `<a>`；R99 摘死代码与异步页专用；R106 再把 dropdown 家族与 tooltip 换成原生菜单，见 [`R106-native-menus.md`](../ref/R106-native-menus.md)）；`main.ts` 逐个 `app.use()` 注册 **6** 个，全局样式入口 **7** 条 `style/css`（含 `base`；脚本口径 9 条是因为把异步页本地导入的 select/option 也算进来）。新增标签时必须同时补注册表与样式入口，漏了不会报错，只会渲染成空标签 —— 所以这条判据由脚本反查。

### 9.2 数据流

```text
组件 → store（Pinia）→ api.ts → /api/* → 服务端
           ↑
      composable（页面内状态/副作用）
```

- `api.ts` 统一加 `/api` 前缀、超时、错误归一；不要在组件里直接 `fetch`。
- store 只做状态与派生；网络与副作用放 composable 或 api 层。
- `stores/reader.ts` 已冻结新增导出（[ADR-0004](../adr/ADR-0004-freeze-reader-store-exports.md)）；新功能用独立 store / composable。

### 9.3 阅读器

`ReaderOverlay.vue`（7,385 行 / 7,125 非空）+ 三个 composable：

| 关注点 | 位置 |
|---|---|
| 页内导航 | `composables/useReaderFrameNav.ts`（`navBack:112`） |
| HTML 壳 / 报文桥 | `composables/useReaderHtmlShell.ts`（入口 `:88`） |
| 工具栏 / 常显配置 | `composables/useReaderToolbar.ts`（入口 `:39`） |
| 分页 / 滚动 | `composables/useReaderPaging.ts` |
| 键盘 | `composables/useReaderKeyboard.ts` |
| 听书 | `stores/read-aloud.ts` + `components/ReadAloudBar.vue` |

改阅读器时优先改 composable；`ReaderOverlay.vue` 里的模板与样式改动要跑 mount 测试（**168** 例）。

### 9.4 响应式与可访问性现状（量化）

| 指标 | 数值 | 口径 |
|---|---|---|
| `@media` | 15 个 `.vue` / 22 块（含 `theme.css` 为 16 / 24） | 只统计 `apps/web/src/**/*.vue` |
| 断点 | 1280/1100/1024/900/860/760 等，**无统一三档** | 逐文件 `@media` |
| `MainLayout.vue` / `SearchView.vue` | **无任何断点** | `grep -n '@media'` 无输出 |
| `<button>` | 776 | `grep -o '<button\\b'` |
| `aria-label` | 15 | `grep -o 'aria-label'` |
| `div/span/li` + `@click` | 119 | 正则 `<(div|span|li)\\b[^>]*?@click`（跨行） |
| `font-size` ≤ 11px | 293 | 声明值按 px 计，`rem/em`×16；范围 `*.vue`+`*.css` |
| `transition:` | 78 | `(?<![-\w])transition\s*:`，只统计 `*.vue` |
| `@keyframes` | 26 | 只统计 `*.vue` |
| `prefers-reduced-motion` | 7 处 / 4 文件（`.vue` 6 + `theme.css` 1，其中 2 处是 JS `matchMedia`） | `grep -rn`；R37 前是 6 处 / 3 文件 |

结论：**没有统一三档断点**，布局壳与搜索页甚至没有断点；可点击的 `div/span/li` 仍有 119 处（R38 把最高频的 21 处换成真按钮，见 §9.4.2）。**R37 已修**的是「键盘进不去」这一类：侧栏 13 项、三个浮层的焦点隔离与归还、skip link、全局焦点环、减少动效兜底（见 §9.4.1）。**R38 已修**：对比度失败 72 → 0、容器焦点态、200% 缩放下的设置页分区导航、第一版语义令牌（见 §9.4.2）。**仍未修**：统一断点、剩余 119 处假按钮、阅读器顶栏收起时 `inert` 使键盘无法进入（触屏可点 `ReaderOverlay.vue:4217` 的 `revealHead()`）、≤11px 字号 288（R44）。

### 9.4.1 R37 / B8-1 可访问性骨架（本轮实现）

三条契约，改动都收敛在少数文件里：

| 能力 | 实现位置 | 判据（可复现） |
|---|---|---|
| 焦点隔离 / 归还 | `composables/useFocusTrap.ts`（**40 行**，零依赖，`activate()` / `deactivate()`） | `watch(open, v => v ? activate() : deactivate(), { flush: 'post' })`；Tab 首尾循环，Esc **只转交**调用方（`onEscape`），关闭后焦点回触发元素 |
| 浮层 dialog 语义 | `ReaderOverlay` / `PlayerOverlay` / `ImportSourcesDialog` 根节点 | `role="dialog"` `aria-modal="true"` `aria-label=书名/视频标题/导入源` `tabindex="-1"`；背景 `inert` 见下行 |
| 背景 `inert` | `layouts/MainLayout.vue` 的 `covered` | 侧栏 `.omni-nav` 与 `.omni-main`（含顶栏 + 路由视图）各一处 `:inert="covered \|\| null"` |
| 侧栏键盘可达 | `layouts/MainLayout.vue` 的 `<nav>` + `<a class="menu-item">` | 13 项全是真实 `<a href="#/…">`，`aria-current="page"` **恰一个**，分组标题是纯文本（不进 Tab 序） |
| skip link | `layouts/MainLayout.vue` 首个子节点 | 第一个可聚焦元素，回车把焦点交给 `<main class="omni-content" tabindex="-1">`；平时 `translateY(-200%)` 挪出视口 |
| 焦点环 | `styles/theme.css` 的 `button/a/[role=button]/[tabindex]:focus-visible` | 2px `var(--acc)` + `outline-offset: 2px`；**不加 `outline: none`**（`outlineNone` 仍 35 处） |
| 减少动效 | `styles/theme.css` 末尾的 `@media (prefers-reduced-motion: reduce)` | 开关 = 系统「减少动态效果」；全局把 `animation-duration`/`transition-duration` 压到 **1ms**（不用 `none`，否则 `transitionend` 驱动的逻辑会卡住） |

验证入口（全部可复现，不靠肉眼）：

```bash
node apps/web/scripts/audit-ui.mjs --json        # focus.outlineNone / touch.smallTargets / reducedMotion
node scripts/test-count.mjs --mount             # 177 例（含 a11y-*、R49 品牌标 5 例、R57 Toast 宿主 2 例）
node apps/web/scripts/visual-baseline.mjs --compare --url http://127.0.0.1:<临时端口>
```

两个**故意的取舍**（都因入口预算顶格，360,568 B 不许回涨）：

- 导入源对话框只拿到 `aria-modal="true"`，**没有**背景 `inert`：它渲染在路由视图**内部**，inert 祖先会把它自己一起摘掉；要分档就得引入全局覆盖计数（实测 +138 B），本轮放不下。阅读器 / 播放器是整屏浮层，挂在 `.omni-root` 根上，所以能连路由视图一起 inert。
- 初始聚焦带「有布局盒子」判据（`getClientRects().length`）：浏览器里一定成立；jsdom 无布局 ⇒ 挂载用例里改为断言「Tab 第一下就进浮层」，同时避开 jsdom `focus()` 排的 0ms selection 定时器（会打红播放器用例里「卸载后无定时器」的断言）。

### 9.4.2 R38 / B11-1 语义令牌与可读性（本轮实现）

**第一版只有 8 个令牌**（`apps/web/src/styles/theme.css`，亮/暗各一套，由 `App.vue` 在首帧前把 `data-theme` 写到 `<html>`）：

| 令牌 | 亮色 | 暗色 | 用在哪 |
|---|---|---|---|
| `--fg-primary` | `#1b1e24` | `#e8ecf1` | 正文、主标题、浮层里的主要文字 |
| `--fg-secondary` | `#3a4150` | `#b7bfcc` | 次要文字、URL/代码片段 |
| `--fg-muted` | `#4f586a` | `#a2abba` | 弱提示、计数角标、表头（**不再是 `--muted`**） |
| `--surface` | `#eeeeee` | `#11141b` | 页面/卡片底（= `--bg-1`） |
| `--surface-raised` | `#e2e2e2` | `#1e2330` | 浮层/胶囊底（= `--bg-3`），容器焦点态也用它 |
| `--state-success` | `#166534` | `#34d399` | 成功状态**文字**/图标 |
| `--state-warning` | `#8a5a00` | `#f1b14a` | 警告、待更新角标 |
| `--state-danger` | `#b3261e` | `#ef5d60` | 删除/危险状态文字 |

规矩：**新代码只许用这 8 个令牌，不许再写十六进制色值**（品牌色例外：主色/强调色来自用户主题，用 `--brand`/`--accent`/`--on-brand`）。
落不到这 8 个的场景先提令牌，别在组件里写死 —— 写死的色值只保证一套主题能看。

自查（基线：R38 后 **525** 处；R37 544 ⇒ 令牌定义本身 +16，替换掉 35）：

```bash
grep -rEo '#[0-9a-fA-F]{3,8}\b' apps/web/src --include='*.vue' --include='*.css' | wc -l
node apps/web/scripts/audit-ui.mjs --json            # contrast.failNodes=0 / fakeButtons=119
node apps/web/scripts/audit-ui.mjs --selftest        # 6/6：证明阈值与过滤规则没被改坏
```

同轮落地的还有三件事（判据都可复算）：

- **对比度 72 → 0**：判据是 `audit-ui` 的自足对（`pairs` 243 不减）。`--muted` 在 `--bg-3` 上只有 3.44:1（AA 需 4.5）⇒ 失败节点改用 `--fg-muted`；实心底 `#fff` 改用 `--on-brand`（`contrastOn()` 改成黑白两档各算一次 WCAG 比值取大者：#4F8CFF 上白字 3.22、深字 5.88）；`color-mix()` 半透明底在静态口径里会被当成实色 ⇒ 改成 `--surface-raised` + `--state-*` 文字。
- **假按钮 140 → 119**：21 处 `div/span/li + @click` 换成 `<button type="button">`（源管理开关带 `role="switch"`/`aria-checked`），复位外观写在各自类里；每个批次 ≤5 处一个 commit（首页那批因入口字节回退，改在懒加载视图补 6 处）。
- **`:focus-within` 与 200% 缩放**：`.item-card`/`.card`/`.tbl tr`/`.setting-row`/`.settings-nav` 在子元素聚焦时给容器态；`≤900px` 断点下设置页 15 个分区从「横向滚动条」改 **4 列网格**（720×450 下 `.settings-nav` 无横向溢出，15 项全部可 Tab）。

### 9.4.3 R55 / B11-2 设计档位（字号 6+3 / 断点 5 / 动效 3 / 按钮 3）

档位表落在 `apps/web/src/styles/theme.css` 的 `:root` 注释里（唯一口径），**新代码只许用令牌**：

| 组 | 档位 | 令牌 |
|---|---|---|
| 正文六档 | 10.5 / 11 / 11.5 / 12 / 12.5 / 13 px | `--fs-1` … `--fs-6` |
| 标题三档 | 15 / 19 / 26 px | `--fs-title` / `--fs-h1` / `--fs-display` |
| 装饰字 | ≥29px（图标字、封面占位、品牌字形）单列 | `--fs-display-sm` 38 / `--fs-display-lg` 60 |
| 断点五档 | 1280 / 1100 / 1024 / 860 / 760 px（`@media` 里必须写死：CSS 变量进不去媒体查询） | — |
| 动效三档 | 120 / 160 / 240 ms | `--dur-1` / `--dur-2` / `--dur-3` |
| 按钮三档 | 22 / 26 / 32 px（触控目标 ≥32） | `--btn-h-1` / `--btn-h-2` / `--btn-h-3` |

守卫：`node apps/web/scripts/check-design-scale.mjs [--json|--update]`

- 判据四类：字号不在六档 + 三标题档（且 <29）⇒ 越档；`@media` 宽度不在五档 ⇒ 越档；
  `transition` 里出现裸时长（`1ms` 兜底除外）⇒ 越档；`.btn*` 的 `height/min-height` 不在三档 ⇒ 越档。
- **存量按文件登记**在 `apps/web/scripts/design-scale-baseline.json`，**只许减少**；收缩后跑 `--update` 把基线一起改小（diff 里能看见）。
- 本轮实测（R55 → R56）：动效 **115 处 → 0 越档**（`transition` 时长全部换成 `--dur-*`，`animation` 的循环时长不动）、
  按钮 30px → **`--btn-h-3`(32)**；R56 把字号 **117 处**、断点 **13 处**全部并入档位 ⇒ 四类**均为 0 越档**，
  基线文件随之归零（从「只许减少」升级为「一律为 0」）。
- 改字号/断点必须同时做三件事：`check-design-scale` 为 0、重采 9 张视觉基线、在 `docs/ref/visual-baseline-changelog.md` 记一行。
- **R58：按钮高度改成显式三档**（原来只给 padding，实测撑成 36 / 29 / 22 ⇒ 同一行里与 32px 下拉框并排就「有高有低」）。
  现在 `.btn` / `.btn.sm` / `.btn.mini` 直接写 `height: var(--btn-h-3|2|1)`、竖向 padding 归零、横向 padding 不变，
  并给 `.btn` 加 `justify-content: center` + `white-space: nowrap`；守卫只数裸 px，所以**不会**把 22/26 记进「小触控目标」。
- 回归锁：`apps/web/tests/design-scale-55.test.ts`（令牌在册 / 动效与按钮 0 越档 / 字号与断点等于基线）。

### 9.4.4 R57 / B9 反馈与长任务（三件，都已接上宿主）

**① Toast 的三条规则**（`src/toast.ts` + `src/components/ToastHost.vue`）：

| 规则 | 口径 | 为什么 |
|---|---|---|
| 计时用 `realTtl` | 带 `action` 的 toast 停留 ≥8s，**定时器与展示时长必须同一个值** | R50 只抬了展示时长、定时器仍用 4.2s ⇒ 带「详情」的巡检播报还没点到就消失（R57 修） |
| 悬停暂停 | `mouseenter` 停表并记剩余时间，`mouseleave` 按剩余时间续上 | 要读那条播报时不该被倒计时抢走 |
| 折叠不静默 | 同屏 6 条，超出计数进 `dropped`，宿主显示「+N 条更早」，点击清零 | 原来超限直接 `splice`，脚本循环 toast 时用户完全不知道反馈被吞 |

**② 路由进度细条**（`src/route-progress.ts` + `src/components/RouteProgress.vue`）：
`router.beforeEach` 起表、`afterEach`/`onError` **归零**（不做减法：重定向会让 `beforeEach` 多跑一次）；
**延迟 160ms 才显示**（chunk 命中缓存时闪一下比不显示更糟）；只反映真实等待，不做假进度。
`prefers-reduced-motion` 下换静态满条（否则全局兜底把动画压成 1ms ⇒ 变成闪）。

**③ 浮层入历史**（`src/overlay-history.ts` + `MainLayout.vue` 接线）：
书籍详情 / 阅读器 / 影视详情 / 播放器都是 `MainLayout` 根部的浮层，开浮层时 `history.pushState` 压**一条同 URL** 的记录（合并原 state，不覆盖 vue-router 的 `current/back/forward`），
浏览器后退 = 关**最上层**一层，**hash 不变**；用户点 ✕ 关闭时收掉多压的那条。
层序（从底到顶）：影视详情 → 播放器 → 阅读器。栈顶已被导航覆盖时**绝不** `back()`（否则会把整页退掉）。

回归锁：`tests/toast-57.test.ts`（realTtl / 悬停 / 折叠计数）、`tests/route-progress-57.test.ts`（快导航不闪、慢导航显示且必收）、
`tests/overlay-history-57.test.ts`（四条历史语义）、`tests/mount/toast-fold.mount.ts`（宿主真的画了 6 条 +「+4」、悬停真的停表）。

### 9.4.5 R58 / 关闭控件统一（`.dlg-x`）+ 换源面板

用户口径：「各界面/浮层的关闭功能，有的是『关闭』、有的是『✕/X』⇒ **全部统一成 ✕**」；「换源面板底部『关闭』与顶部 ✕ 重复」。

- **唯一关闭控件** `.dlg-x`（`styles/theme.css`）：32×32（按钮档 3）、字形 `✕`（U+2715）、`aria-label/title=关闭`、
  `:hover` 用 `--bg-2`。头部里靠右由 `.dlg-head .dlg-x { margin-left: auto }` 一条规则负责，不再每个对话框写内联 `style`。
- **不再有「关闭」文字按钮**：全仓 `.vue` 里 `>关闭</button>` = 0（`tests/close-controls-58.test.ts` ① 逐文件扫）。
  原「底部关闭 + 顶部 ✕」并存的 7 个对话框（新增网址 / 导出书 / 分享口令 / 分组管理 / 源订阅 / 源变量 / 封面编辑）**删掉底部那颗**，
  关闭只留一处；只有底部入口的（备忘 / 生效替换 / 高亮 3 个 / 站点定制 / 源登录 / 选择器 / 新建源向导 / 影视详情 / 播放器 / 阅读器小窗 …）
  就地换成 `✕`，`data-*` 选择器与处理函数**原样保留**（既有挂载用例仍能点到）。
- **换源面板**（`SourceSwitchDialog.vue`）：删 `dlg-foot` 与那条 `border-top` 横条；顶部 ✕ 走 `.dlg-x`；
  控制行的源数下拉与「⟳ 重新搜索」从 `.sm`(26) 提到 32 档；`.sg-wrap` 自带的 `margin-bottom: 10px`（左栏场景的间距）
  在 `.sw-ctrl` 里 `:deep()` 归零 —— 它就是「同一行有高有低」的直接原因。
- 回归锁：`apps/web/tests/close-controls-58.test.ts`（5 条：无文字关闭 / `.dlg-x` 尺寸 / 按钮三档显式 / 换源面板无底部横条 / `.sg-wrap` margin 归零）。

**R60（用户 2026-12-22 实测）三处收口：**

1. `.dlg-x` **默认态**改成与 `.btn` 同一体系：`background: var(--bg3)` + `border: 1px solid var(--line2)`，hover 变 `--bg4` + `--acc-dim` 蓝边
   （原来只有 hover 才出色块）。阅读器 / 播放器 / 影视详情标题栏的 ✕ 本来就挂这个类，一起生效。
2. 另有 **11 个特性类**（`vc-x` / `tts-x` / `msv-x` / `vf-x` / `al-set-x` / `rd-cv-close` / `rd-toolset-x` / `lclose` / `es-close` / `sp-close` / `pop-close`）
   在各 scoped 样式末尾追加同色覆盖（同选择器后置 ⇒ 生效），避免「有的有块、有的没块」。**例外**：toast 里的 ✕（`.toast .x`）保持无块 ——
   它在彩色 toast 卡片内部，加色块会变成「块中块」（回执备查）。
3. 书籍详情页「继续阅读 / 开始阅读 / 加入书架 / 删除书籍」从 `.btn.mini`(22) 提到 **`.btn`(32)**，与影视详情「▶ 播放」同高；
   侧滑目录把「↻ 更新目录」从标题栏移到「筛选 + 正倒序」行右侧（`margin-left: auto`，按钮档 2 = 26px ≈ 筛选框 26px），
   标题栏只剩 4 个 tab + ✕ ⇒ 不再换行；换源面板控制行 `flex-wrap: nowrap` + 分组下拉可压缩（`flex: 1 1 150px`）⇒ 恢复一行。
- 回归锁：`apps/web/tests/ui-close-and-buttons-60.test.ts`（5 条，含「草稿 RSS 源也能自动取文章页」的服务端源码锁）。

**R62（用户 2026-12-22 实测）浮层头部同高 + 关闭圆角：**

1. **同排只能一档高** —— 头部一开始是 `.btn.mini`(22)，同一行的关闭是 `.dlg-x`(32) ⇒ 一行两档。高亮规则管
   理对话框的三枚动作（导入 / 导出 / ＋ 新建）与书内备注对话框的「＋ 新建」全部提到 **`.btn`(32)**。
2. **`rd-toolset-x` 不要再单写盒子** —— 它原来只有 `background:none; border:0`（R60 只补了配色）⇒ 无圆角、
   尺寸随内容。现在模板写 `class="dlg-x rd-toolset-x"`：盒子/圆角/配色都由 `.dlg-x` 给，
   `rd-toolset-x` 只留作探针与挂载用例的稳定选择器。
3. 通用守卫：任何 `*-head` 里若 `.dlg-x` 与 `.btn.mini` 并存即判红。**唯一例外**是 `VDetailOverlay.vue:vd-head`
   —— R50 已用 scoped `.vd-head .btn.mini { height: 32px … }` 显式提到 32px（改 class 会连带改宽度/字号，没有必要）。
- 回归锁：`apps/web/tests/dialog-head-buttons-62.test.ts`（4 条）。

### 9.4.6 R59 / B9 任务中心（三源合一）

用户口径：「后台在跑什么，得有一个地方看得见」——体检、下载、书架更新原来各自只在**发起它的那个页面**可见。

- **纯逻辑** `src/utils/task-center.ts`：`healthRow()` / `downloadsRow()` / `buildTaskRows()`。
  口径：一次都没跑过的体检/下载**不占行**；百分比拿不到时给 `null`（UI 画不确定态，不假装 0%）；
  运行中的行恒排最前，其余按更新时间倒序。有失败的任务标 `failed`，不许报「已完成」。
- **注册表** `src/stores/tasks.ts`：给「视图临时发起、没有全局 store」的动作用（例：设置页「书架批量更新」）。
  `start` 幂等（同 id 覆盖）、`finish` 只改状态不删行、上限 **12** 条且只丢最旧的已完成、`clearFinished` 不动运行中。
  **不落盘**：刷新后任务中心为空是预期（服务端任务有各自的恢复路径，别在这里造第二份真相）。
- **界面** `src/components/TaskCenter.vue`：右下角胶囊（**有任务才出现**）→ 非模态面板；行内给「查看」（跳 `to`）/
  「中止」（仅体检这类可取消的）/ 收起；Esc 只关面板、不抢焦点。
- **接入**：`MainLayout` 挂载 + 设置页 `runShelfUpdateNow()` 首尾 `tasks.start/finish`；
  体检与下载**不改 store**，由组件读现有状态派生（避免同一状态两处维护）。
- **入口字节**：组件走 `defineAsyncComponent`（见 §4.5 R59 复算，静态引入会 +15,239 B）。
- 回归锁：`tests/task-center-59.test.ts`（5 条：百分比边界 / 体检行 / 下载行 / 排序 / 注册表上限与幂等）、
  `tests/mount/task-center.mount.ts`（4 条：无任务不出胶囊 / 打开面板 / 「查看」跳转 / 收起后胶囊消失）。

### 9.4.7 R64 / 数据与保留期（设置页新分区）

- **位置**：设置 → 「数据与保留期」（`section === 'data'`，紧跟「缓存治理」）。
- **组件** `src/components/MaintenancePanel.vue`：五组固定行（缓存 / 音频 / 日志 / 正文块 / 数据库）+ 合计 +
  「刷新」「立即清理过期」；数据库行另有「压缩数据库」（R65，`POST /api/maintenance/vacuum`）。取数只经 `src/utils/maintenance.ts`
  （面板里**不许**出现 `fetch('/api/…')`）。
- **口径**：保留天数（7 / 90）**只从接口显示**，前端不硬编码、不自己算「哪些文件过期」；
  清扫由服务端 `sweepRetention` 完成（见 §6.7.1）。
- **合同**：设置页分区数从 15 → **16**；`tests/mount/settings-view-smoke.mount.ts` 的 `SECTIONS` 与新面板桩要同步，
  `tests/mount/r38-nav-buttons.mount.ts` 改用「最后一个」定位「关于」（不再写死下标）。
- 回归锁：`apps/web/tests/maintenance-64.test.ts`（3 条：分区渲染 / 端点唯一 / 保留期不硬编码）、
  `apps/server/src/__tests__/maintenance-64.test.ts`（3 条：五组形状 / 只读 / 手动清扫与审计）。

### 9.5 前端测试

- `apps/web/tests/**/*.test.ts`：node:test + tsx，跑纯逻辑 / store / api；
- `apps/web/tests/mount/**/*.mount.ts`：jsdom + `@vue/test-utils`，跑组件挂载；
- 性能脚本 `apps/web/tests/perf/*` 手动跑，不进 CI。

---

## 10. 后续迭代（服务端 16 条有效项）

评估报告原列 18 条。剔除 2 条受公开快照影响的误报后，**16 条有效**；P2-bat 已在 R34 关闭。状态以 `c5be11f` 起算、R34 增量单独标注。

| ID | 问题 | 影响 / 证据 | 建议修法 | 状态 |
|---|---|---|---|---|
| P0-1 | 回环代理 + `Origin: null` 可被跨源打内网 | `/api/proxy` 可读本机服务 | R14 已加私网判定 + DNS 复核 + `dnsIp` 联判 | **已修（R14）** |
| P0-2 | 源凭据跨站外发 | 源 Cookie/登录头可能发给图床 | R14 已加同站凭据裁剪 | **已修（R14）**，方案 A 见 R18-A |
| P1-1 | `app.ts` 过大、DI 隐式 | 曾 1.2 万行；现拆出 `app-deps.ts` / `app-dispose.ts` / `routes/index.ts` | 继续按路由簇外移，保持注册顺序契约 | **决策关闭（R47 收口，2,602 行）**：剩余块是跨路由闭包/装配强耦合，见 [`R85-backlog-audit-schedule.md`](../ref/R85-backlog-audit-schedule.md) |
| P1-2 | `/api/*` 无入站鉴权 | 只靠 127.0.0.1 + CORS；本机进程可调 restart/shutdown | 本机 token 或 Unix socket；先评估桌面端调用点 | **部分（R87）**：`Host` 闸 + 状态变更端点同源闸（179 个）已落地，token 挂账，见 §7.4.1 与 [`R86-auth-review.md`](../ref/R86-auth-review.md) |
| P1-3 | 错误形状不统一 | 4 套面并存；少数 200+`{error}` | 只约束新代码（[ADR-0005](../adr/ADR-0005-error-codes-new-code-only.md)） | **已收口（R91）**：唯一一处 `200 + {error}`（`/api/dict/query`）改成 400/502 + `{error:{code,message}}`，并加静态门禁（`dict-error-91` ④）；20 处 `{ok:false}` 与 6 处 `{code,message}` 按 ADR 保留，清单见 [`R91-error-shapes.md`](../ref/R91-error-shapes.md) |
| P1-4 | 文档/脚本漂移 | 5 脚本 + 17 根脚本 + 768 docs 只在内部；`start-server.bat` 4 处写死本机绝对路径 | 快照不修；仅修 bat 路径 | **降级**为 P2-bat（R34 已修 bat） |
| P1-5 | 静态资源同步读 | `readFileSync`（license/静态托管）阻塞事件循环 | 启动时预读或 `createReadStream` | **已修（R23 `SRV-06`）**：静态走 `createReadStream` + ETag/304；残留的 `readFileSync` 只读启动期小配置 |
| P1-6 | 无可用 CI | `.github/workflows/ci.yml` 已写但无首次运行记录 | 先让 ubuntu job 绿，再加 windows | **已达成（R75）**：ubuntu 17 步 / windows 4 步，两 job 均绿（R74 修 CRLF，R75 修最后 1 条 E2E） |
| P1-7 | TTS Key 明文 | `tts-engines.json` 的 `writeFileSync` 无 chmod/加密（`tts-store.ts:54`） | 复用 vault 的 `sealJsonFile`；与备份排除联动 | **已修（R84）**：信封 + 旧明文迁移 + 坏文件留档，见 [`R84-tts-engines-seal.md`](../ref/R84-tts-engines-seal.md) |
| P1-8 | 测试默认超时偏紧 | 慢机 / 首次 jsdom 初始化易抖动 | 统一 `--test-timeout` 或按套件覆盖 | **已修（R89）**：`node:test` 侧默认无超时（无需改）；真正偏紧的是 vitest 的 `testTimeout` 5 s ⇒ 挂载用例放宽到 **20 s**（`vitest.config.ts`），漂移锁 `apps/web/tests/mount-timeout-89.test.ts` |
| P2-1 | 全局 `bodyLimit` 256MB | 单路由可吃满内存 | 按路由细分（备份/导入单独放宽） | **已修（R23 `SRV-08`）**：默认 16MB，备份/导入 64MB（`body-limits.ts`） |
| P2-2 | 无 OpenAPI / schema | 211 条路由靠读代码 | 生成只读 JSON Schema/OpenAPI，不引入运行时依赖 | **已修（R90）**：`node scripts/gen-openapi.mjs` 从路由 golden 生成 [`openapi.json`](../ref/openapi.json)（**215 路径 / 276 操作**，HEAD 95 条省略；`--check` 漂移门 + `openapi-90` 语义对账），零运行时依赖。R104 新增 `GET /api/sources/summary` 后由 214/275 升到 215/276 |
| P2-3 | 可观测性只有 diag | 无指标端点 / 请求日志 | 轻量 `/api/metrics` + 慢请求采样 | **已修（R89）**：`/api/diag.counters`（总数/方法/状态类/拒绝数，零 IO）+ R61 的慢路由 top-10；刻意不引 Prometheus/OTel（硬约束 1） |
| P2-4 | 双 SQLite 连接同一文件 | 收尾顺序敏感；Windows EBUSY 风险 | 合并为单连接或明确所有权 | **决策关闭**：所有权与收尾顺序写进 `app-dispose.ts` 与 §6.6；合并会丢「备份只搬一个文件」的好处 |
| P2-5 | 路由快照靠 inject | 211 叶子变化无显式基线 | 单独的路由树快照测试（排除顺序噪声） | **已修**：`__fixtures__/routes.golden.txt`（与顺序无关，`UPDATE_ROUTES_GOLDEN=1` 显式重录） |
| P2-6 | dispose 仍有缺口 | `index.ts` 退出不 `await app.close()` | 在非 `exit` 路径补 close，`exit` 保持同步 | **决策关闭**：`dispose()` 全同步（`closeSync`）；`exit` 里微任务跑不完，`void close()` 会在 Windows 留文件锁 |
| P2-7 | env 无校验 | 端口/目录/超时拼错时静默回落 | 启动时集中校验并 fail-fast（保留兼容默认） | **已修（R88）**：`env-check.ts` 校验 43 个变量（非法值 warn + 回落，`YUEDU_ENV_STRICT=1` fail-fast）；全量表 [`env-inventory.md`](../ref/env-inventory.md) 覆盖 122 个，未文档化 **0** |
| P2-bat | `start-server.bat` 写死路径 | 4 处本机绝对路径（旧 `:24/:43/:152/:220`） | `%~dp0` 推导仓库根 | **已修（R34）**，`bat-abs-path` = 0 |

> 已撤回：P2-8「docs 体检超标」——公开快照只有 1 篇，`check:docs` 通过；内部 768 篇超标 0。这是快照裁剪，不是缺陷。

> **R63 追加（方向性评估，不是缺陷项）**：内部评估文档 `docs/ref/general-site-adapter-feasibility-2026-12-22.md`
> **不随公开快照发布**（与其它 `ref/` 评估同口径，见 §2.5 裁剪表）。结论一句话：
> 可用现有 L1~L4 渲染层做「页面分析 + 资源嗅探 + 输出分派」，但 **frame/shadow 穿透与网络监听
> 只能落服务端渲染层**（Web 阅读壳是跨域 `srcdoc`，拿不到 `contentDocument`），且页面规则只做「无源时兜底」。

---

## 11. 贡献约定

1. **小步提交、按主题拆分**：一个提交只做一件事；文档改动与代码改动分开。
2. **不 push main、不 force-push、不 amend/rebase**；分支命名 `agent/<主题>-<日期>`。
3. **不 `git add -A`**：逐文件 `git add`，避免把 `data/`、截图、临时脚本带进去。
4. **敏感区改动前专项评审**：`packages/core/src/sandbox`、`packages/core/src/net`、`secret-vault.ts`、`backup-aes.ts`、`source-share-passphrase.ts`、`proxy-guard.ts`、`apps/desktop/main.js`、发布流程。
5. **`data/` 不入库**：源库与抓取语料涉及版权合规，见 `NOTICE.md`。
6. **文档口径**：非空白字符计数；`docs/guides` 每册 ≤30,000，ADR ≤7,500；超了拆册并在索引串联。
7. **行号引用**：以当前 base 为准；核不准就删行号只留文件名，不猜。
8. **测试**：改服务端跑 `pnpm --filter @yuedu/server test`；改前端跑 `test` + `test:mount`；跨包改动跑 `pnpm -r typecheck`。

---

## 12. 未验证清单

1. **Windows 桌面端 GUI**：托盘、桌面浮窗、文件关联、绿色包启动、系统语音，本轮无 Windows 环境。
2. **electron-builder 打包**：未执行 `dist`，发布工作流未在 CI 实跑。
3. **JVM / Python 侧车**：JDK 未安装；jar / py 源端到端未验证。
4. **真实 Chromium 能力**：验证码、有头过盾、远程浏览器未在无桌面会话环境验证。
5. **真实源语料**：`data/yuedu.db` 为空，Legado 0 源矩阵、TVBox 真实规则文件用例跳过。
6. **移动端 / 窄屏**：只做了静态断言，未做真机触屏与 360~768px 验证。
7. **ADR-0001 的三批 strict 错误量**：未实测，第二批范围待定。
8. **方案 A（R18-A）**：未落地，图床跨站凭据行为待复测。

---

## 附录 A 命令速查

```bash
pnpm i                                   # 安装
pnpm -r typecheck                         # 12 包类型检查
pnpm -r test                              # 全量（数字以 `node scripts/test-count.mjs` 为准，勿手抄）
pnpm --filter @yuedu/web test:mount       # 181 例挂载（vitest，20s 超时）
pnpm check:docs                           # 文档体检
node scripts/check-docs-numbers.mjs        # 三册数字对账
node scripts/env-inventory.mjs            # 未文档化 env（应为 0）
node scripts/gen-openapi.mjs --check      # 只读 OpenAPI 漂移（R90；产物 docs/ref/openapi.json）
node scripts/check-release-clean.mjs      # 发布自检
pnpm --filter @yuedu/server dev           # 服务端 3000
pnpm --filter @yuedu/web dev              # 前端 5173
node apps/desktop/build-server.mjs        # 服务端 bundle
pnpm --filter @yuedu/web build            # 前端产物
```

## 附录 B 环境变量

| 变量 | 作用 | 默认 |
|---|---|---|
| `YUEDU_DATA_DIR` | 数据目录 | `<repo>/data` |
| `PORT` | 服务端端口 | 3000（桌面 3100） |
| `YUEDU_LOG_SINK` | 异步日志落盘 | 开 |
| `YUEDU_STALL_WATCH` | 主线程停摆看门狗 | 开 |
| `YUEDU_JS_VM` | `0` 回退 worker 全局求值 | vm |
| `YUEDU_JS_CONTENT_TIMEOUT_MS` | 正文纯计算超时 | 20000 |
| `YUEDU_NET_MAX_BODY_MB` | 文本响应体积上限 | 内置 |
| `YUEDU_TOC_CONC` / `YUEDU_TOC_CONC_MAX` | 目录并发模式 / 上限 | 内置 |
| `YUEDU_DOCTOR_PATROL` | 源医生巡检 | 开 |
| `YUEDU_BATCH_PROCESS` | 批处理子进程 | 开 |
| `YUEDU_CSP` | `0` = 关闭桌面主窗的 CSP（Report-Only）注入（R39，排查白屏/资源被拦时用） | 开（仅报告不拦截） |
| `YUEDU_RETENTION` | `0` = 关闭保留期清扫（R61，见 §6.7.1） | 开 |
| `YUEDU_LOG_RETENTION_DAYS` | 日志保留天数（R61；`0` 合法 = 全清） | 7 |
| `YUEDU_CACHE_RETENTION_DAYS` | 缓存 / 正文块 / 朗读音频保留天数（R61） | 90 |
| `YUEDU_HOST_GUARD` | `0` = 关闭入站来源校验（`Host` 闸 + 状态变更同源闸，§7.4.1） | 开 |
| `YUEDU_ENV_STRICT` | `1` = 启动期 env 校验改为 fail-fast（非法值直接抛错，默认只 warn + 回落） | 关 |
| `YUEDU_COVER_THUMB` | `0` = 关闭封面缩略图（`/api/proxy?…&w=` 原样转发上游原图，见 §6.3.1；R98 加） | 开 |

> **全量清单**：[`../ref/env-inventory.md`](../ref/env-inventory.md) —— 由 `node scripts/env-inventory.mjs --write` 从代码扫出
> （当前 **123** 个变量：启动参数 29 / 运行期开关 83 / 仅测试 11），漂移门 `--check`。本表只写最常用的一批（带默认值）。
>
> **启动期校验（R88 `P2-7`）**：`apps/server/src/env-check.ts` 对 43 个「语义明确」的变量做类型/取值判定——
> 端口必须 1–65535、开关只收 `0`/`1`、整数不收小数与 `0`（保留期除外）、路径不收空值；非法值默认
> **warn + 丢弃该变量**（= 回落读取点自己的默认值），`YUEDU_ENV_STRICT=1` 时改为启动即抛错。
> `YUEDU_DATA_DIR` 写成相对路径只提示不改值（历史兼容）。
>
> 新增 env 必须同时：① 在本节或全量表里出现；② 若属启动参数，在 `env-check.ts` 的 `ENV_SPECS` 里登记；③ 跑 `--write` 重生成全量表。

---

## 附录 C 路由簇

> 本节补 R64 留下的缺口（目录里挂着「附录 C」，正文一直没有）。**路由的真值不在本文**，只在两处：

| 真值 | 位置 | 规模 | 漂移门 |
|---|---|---:|---|
| 路由快照（`#ARCH-03`） | `apps/server/src/__fixtures__/routes.golden.txt` | **375 行** = 5 行注释 + 370 条 `METHOD PATH`（GET 与自动补的 HEAD 各算一条） | `pnpm --filter @yuedu/server test routes-snapshot` |
| 只读 OpenAPI | [`../ref/openapi.json`](../ref/openapi.json) | **215 路径 / 276 操作**（HEAD 省略 95；无 request/response schema —— 路由本身没有 schema，刻意不编造） | `node scripts/gen-openapi.mjs --check` |

**簇文件**：`apps/server/src/routes/` 下 9 个（`index.ts` 是装配与「deps 并集」注释，其余 8 个按业务分簇：`user-data` / `live` / `media` / `run` / `login` / `doctor` / `dict` / `site-customize`）。`app.ts` 现在只做装配，
具体实现见各簇的 `registerXxx(deps)`。

**路径前缀分布**（`routes.golden.txt` 按前两段归组，前 10 族占 274 / 370 条）：

| 前缀 | 条数 | 前缀 | 条数 |
|---|---:|---|---:|
| `/api/user` | 71 | `/api/audio` | 16 |
| `/api/sources` | 69 | `/api/verify-code` | 12 |
| `/api/tvbox` | 27 | `/api/tts` | 10 |
| `/api/live` | 20 | `/api/webdav` | 10 |
| `/api/doctor` | 18 | `/api/local-books` | 8 |

其余 22 族（`/api/backup` 7、`/api/system` 7、`/api/verify` 6、`/api/assets` 6、`/api/share` 5、`/api/network-proxy` 5、
`/api/review` 5、`/api/sessions` 4、`/api/site-customize` 4、`/api/cache` 4、`/api/maintenance` 4、`/api/shelf-update` 4、
`/api/browser` 3、`/api/proxy` 3、`/api/source-subscriptions` 3、`/api/blobs` 2、`/api/diag` 2、`/api/diag.counters` 2、
`/api/engines` 2、`/api/health` 2、`/api/media-resolve` 2、`/api/run` 2，外加单条的 `/api/cookies`、`/api/aggregate`、
`/api/dict`、`/api/internal`、`/api/shelf`、`/api/source-ui`）。

**三项纪律**（改路由前必读）：

1. **只许按簇加/改**，不要往 `app.ts` 里塞内联路由 —— 该文件已从 4,020 行降到 2,602 行，回涨没有收益；
2. 重录快照必须先人工 diff：`UPDATE_ROUTES_GOLDEN=1 pnpm --filter @yuedu/server test routes-snapshot`，
   只接受「路径集合按预期变化」，不接受顺序/格式抖动（`URL.pathname` 在 Windows 上写不进文件的老坑已修，见 R64）；
3. 加完路由要同步 OpenAPI 产物 `node scripts/gen-openapi.mjs`（`--check` 会拦漂移），并看一遍 §7.4.1 的两道入站闸是否该放行（新端点默认**受**同源闸保护）。

---

*本文为 v0.2，基线 `c5be11f`。测试与路由数字均为本轮实测；未实测项已列入 §12。*