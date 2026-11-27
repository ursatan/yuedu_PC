# Handover-Manual 自举手册（跑起来 / 工具箱 / 环境陷阱 / SOP）

> ★ **文档总入口**：[`docs/README.md`](../README.md)（分区职责 · 各文档管什么 · 阈值护栏）。
>
> 读完就能开工，无需对话上下文。**交接协议**看 [`agent-handover.md`](agent-handover.md)；
> **铁律 / 偏好 / 常量**看 [`memory.md`](memory.md)；**环境硬约束**看 [`notes-env.md`](notes-env.md)；
> ⚠️ 全文快照（10-06 `#263`）→ `../archive/handover-manual-full-20261006.md`。

---

## 1. 这是什么 / 在哪

把 Android 阅读 App **Legado** 的书源解析引擎与阅读器**全功能移植**到 **PC（Electron）+ 浏览器（Web 自托管）**，
保留同一个后端服务；另含 **AppleCMS(MacCMS)** 影视源引擎。

| 项 | 值 |
|---|---|
| 代码 | `F:\yuedu_PC`（本地 git，**无远端**） |
| 参考实现 | `F:\legado`（Kotlin/Android，**只读**，一切语义以它为准） |
| 运行时 / 包管理 | Node ≥ 22 · pnpm workspaces（`packages/*` + `apps/*`） |
| 服务 | `3000`（Fastify + 静态托管 `apps/web/dist`） |

```
packages/core/                通用能力：contract(契约) / selector(规则求值) / net / sandbox / dom / diag
packages/engine-legado/       Legado 书源引擎（engine.ts 主战场）· engine-maccms/ = AppleCMS 影视
packages/facade/src/hub.ts    源注册/状态/用户数据/行动调度
apps/server/src/index.ts      Fastify REST（/api/sources · /api/run · /api/user/* · /api/diag …）
apps/desktop/                 Electron 外壳 + build-server.mjs（打包 server-bundle.mjs）
apps/web/                     Vue3 + Vite 前端（ReaderOverlay.vue = 阅读浮层）
scripts/baseline.mjs          全量/定向基线（回归护栏）· data/seed/bookSource.json = 语料（485 源，**不入库**）· 源库 = data/yuedu.db
tmp/                          探针与临时产物（**被 .gitignore 忽略**）
```

**现状一句话**：引擎主干可用，应用层（阅读/书架/发现/播放器/字典）已完成主体；剩余失败绝大多数是
**站点侧**（域名失效 / 限频 / 验签变更）。⚠️ **数字必须带日期**：旧结论「search 通过 326/557(59%)」出自
2026-09-23，**尚未按保留批次（`bz1..bz4`，2026-10-26，400 源）重算** —— 引用时注明日期或先跑全量基线。

---

## 2. 跑起来

### 2.1 交付四步（**改了 core/engine/server 缺一步就是「改了没生效」**）

```bash
export PATH="/usr/bin:/bin:$PATH"                    # ★ 每条 bash 命令都要前置
cd /f/yuedu_PC && node apps/desktop/build-server.mjs    # ① 重打 bundle（Windows 原生；.sh 版需 Git Bash）
# ② 重启 3000 —— 必须用 PowerShell（bash 的 taskkill 在本机静默失败）
#    netstat -ano | grep ":3000 .*LISTENING"  拿 PID
```
```powershell
Stop-Process -Id <PID> -Force -ErrorAction SilentlyContinue
Get-NetTCPConnection -LocalPort 3000 -State Listen -ErrorAction SilentlyContinue   # 应为空
```
```bash
# ③ 启动（后台）+ ④ 健康检查（★ 别用 curl localhost：本机 http_proxy 会把它拦成 502）
cd /f/yuedu_PC && PORT=3000 YUEDU_SERVER_DIR=apps/desktop YUEDU_COOKIES_FILE=data/cookies.json \
  node --max-old-space-size=4096 apps/desktop/server-bundle.mjs > /f/yuedu_PC/tmp/server-3000.log 2>&1 &

node -e "fetch('http://127.0.0.1:3000/api/sources').then(r=>console.log('HTTP',r.status)).catch(e=>console.log('DOWN',e.message))"
```

> **起服务**：正式入口是 `YueDu.exe`（PC 客户端，3100）或 `YueDu.exe --server-only`（同一份 exe，服务+托盘，3000）。`start-server.bat`
> 自 2026-11-24 起**只作开发兜底**（3000；无托盘、无壳级数据目录锁；自动探测 node、启动前查端口占用；**必须纯 ASCII**；
> **关窗即停**是有意设计）。**复核代码改动必须换端口**（3401/3402/3405）—— 旧进程占端口时新实例会 `EADDRINUSE`
> **静默起不来**，请求全打旧 bundle。**只改前端**：`pnpm --filter web build`（服务端按请求读 dist，**不用重启**）。

### 2.2 测试与类型检查

```bash
cd /f/yuedu_PC && pnpm -r typecheck    # 期望：无输出
cd /f/yuedu_PC && pnpm -r test        # 期望（2026-10-07 实测）：**1377 条全绿 0 失败**
```

**实测分包**（10-07）：core **537** · engine-legado **225** · web **325** · server **82** · rss **69** ·
facade **68** · maccms **40** · desktop **31**。已知抖动：`apps/server` `webdav-sync` 偶发**并行顺序**抖动
（单跑 12/12，登记 `#316`）—— 见到只有这一条红就单跑复核，别当场归因。⚠️ core 失败会让 pnpm 提前退出
⇒ 看全量按包分别跑；⚠️ `apps/server` 登录窗口用例要真启动 Chromium（~25-40s）⇒ 别并行跑 CPU 重活。

### 2.3 单源诊断（最常用）

```bash
cd /f/yuedu_PC
node tmp/diag-sources.mjs 绿柠 腾讯漫画          # 全链路：搜索→详情→目录→正文，输出数量或错误原文
MODE=detail node tmp/diag-sources.mjs 起点中文   # 只跑某一段（KW=剑来 指定搜索词）
```

### 2.4 基线（回归护栏）

```bash
node scripts/baseline.mjs --concurrency 3 --tag 2026-09-28            # 全量（机器必须空，约 30 分钟）
node scripts/baseline.mjs --only "绿柠,星空小说" --concurrency 1 --tag recheckN   # 定向（定性用）
node scripts/baseline.mjs --diff data/baseline/A.json data/baseline/B.json        # 对比（按 source id 匹配）
```

> 跑批量前必读 `notes-ops.md` 的批量纪律（限带宽 · 禁并发）。失败归因顺序见 [`notes-ops.md`](notes-ops.md)。

---

## 3. 诊断工具箱

**进程内埋点**（判「事件循环被谁阻塞」只能用它）：`core/src/diag/block-stats.ts` 的 `blockSamples()`
记录 `l1-eval`（L1 求值，含是否发 HTTP）与 `curl`（同步 curl，`detail` 是 `METHOD URL`）。
**不要**用 stdout 重定向 + grep 统计（Node 写文件是异步的，会截断）。

**常用探针**（`tmp/`；`.mts` 用 `pnpm exec tsx`，`.mjs` 直接 node）：`diag-sources.mjs` 全链路逐源诊断（最常用）·
`probe-chain.mts` 单源全链路 + 原始 I/O（静默空类失败先看它）· `probe-qm.mts` 变量链 + L1 curl 埋点 ·
`probe-rule-path.mts` 三层选择器对比 · `probe-jm-ajax-alive.mts` **前提校验** · `probe-mem-*` 内存归因 ·
`probe-selmenu-dict` / `probe-dict-html*` 选中菜单与字典 · `probe-reader-max` / `probe-shelf-manage` /
`probe-explore-dump` / `probe-hls-*` 阅读浮层几何 / 书架勾选 / 发现页 dump / 播放取证。
完整清单（20+ 个 CDP 探针与取证脚本）→ [`ref/probe-inventory-20260928.md`](../ref/probe-inventory-20260928.md)；
写探针的套路与 30+ 条踩坑 → [`notes-probe.md`](notes-probe.md) + [`notes-probe-ui.md`](notes-probe-ui.md)。

---

## 4. 环境陷阱与失败判据（**全文已移入分册，这里只留索引**）

- ★ **环境陷阱**（CDP 三件套 · 测试收连接 · tsx 无 require · JS 语法错定位 · 单文件 bundle 的 `__dirname` ·
  `v-html` 无 scoped · 网络层占位文案 …… 以及 PATH / 行尾 / 代理 / 后台进程回收等）→
  [`notes-env.md`](notes-env.md)（**唯一权威版**）。
- ★ **服务端不可达（`failed to fetch`）· 大面积网络失败的判定顺序 · `/api/diag` 一眼判** →
  [`notes-ops.md`](notes-ops.md)。

---

## 5. 标准开工动作（SOP）

**修「一批源报错」的 7 步**（照做，别跳步）：

0. ★ **先查残留**（`agent-handover.md` §2.1）：`git status --short` · `git stash list` · `ls -lt tmp/ | head`。
1. **复现**：`node tmp/diag-sources.mjs <源...>`，把主观描述变成「数量 + 错误原文」。
2. **归类**：同一错误形态出现在 **≥2 个源** = 引擎类别缺陷（修引擎，不修源）；未命中历史类别 ⇒ 先取证。
3. **读上游**：把 Legado 对应实现读出来，语义/字段逐条写进注释来源，**不猜**。
4. **写探针**：能少写就少写，优先复用现存探针；新探针放 `tmp/` 且**首行写清用途与用法**。
5. **改引擎 + 补回归测试**（`packages/*/src/__tests__/`，断言能区分对/错两种实现）。
6. **验真源**：`--only "<受影响的源>" --concurrency 1` 前后对照，把数字写进提交信息。
7. **提交**：`git add <显式路径>` + 三段式信息 —— ① 症状与判据（含实测数字）② 真因与上游出处 ③ 修法与回归测试。

**收尾**：typecheck + 测试 + 全量基线零回归 → 更新 `legado-capability-matrix.md` / `project-status.md` /
`backlog.md` + 写 `docs/rounds/` 本轮文件（**收尾三步**见 `notes-collab.md`；旧流水在 `docs/archive/logs/`）。
**向用户汇报**：症状 → 真因 → 实测数字 → 提交号。
