# Handover-Manual 自举手册（新 Agent 从这里开始）

> 摘要：读完这一篇就能开工，不需要任何对话上下文。开工第一句话建议是「读 `docs/live/handover-manual.md`，
> 先跑第 3 节的健康检查，再按 `project-status.md` 的待办继续」。

---

## 1. 这是什么 / 在哪

把 Android 阅读 App **Legado（开源）** 的书源解析引擎与阅读器**全功能移植**到 **PC（Electron）+ 浏览器（Web，自托管）**，
并保留同一个后端服务；另含 **AppleCMS(MacCMS)** 影视源引擎。

| 项 | 值 |
|---|---|
| 代码 | `F:\yuedu_PC`（本地 git，**无远端**；`git add <显式路径> && git commit`） |
| 参考实现 | `F:\legado`（Kotlin/Android，**只读**，一切语义以它为准） |
| 运行时 / 包管理 | Node ≥ 22 · pnpm workspaces（`packages/*` + `apps/*`） |
| 服务 | `3000`（Fastify + 静态托管 `apps/web/dist`） |

**现状一句话**：引擎主干可用，应用层（阅读/书架/发现/播放器/字典）已完成主体；剩余失败绝大多数是**站点侧**
（域名失效 / 限频 / 验签变更）。

> ⚠️ **数字的口径与时间**（别把旧数字当现状）：
> · **最近一次全量基线 = `data/baseline/2026-09-25-r3.json`（622 源）**；其后只跑过定向复核（原文件已于 2026-11-25 删除，现行保留 `bn*` / `r21..r28` / `bz*`）
>   （`recheck-2026-09-25` / `abold-2026-09-25` / `rulebridge-2026-09-25`，均 33 源）。
> · 「search 通过 326/557（59%）、目录 100%、正文 87%」出自 **2026-09-23 那轮全量分析**，
>   **尚未按 09-25 基线重新统计** —— 引用时请注明日期，或先跑一次全量基线再更新（见 §3.4）。
> · 测试/类型检查的**当前实测值**见 §3.2（2026-09-28 实测）。

```
packages/core/                 与引擎无关的通用能力
  src/contract/                契约类型（types.ts / engine.ts）—— **前端与引擎的唯一接口**
  src/selector/                规则求值器（Legado AnalyzeRule 等价）：js.ts(L1) / analyze.ts / css|xpath|jsonpath|regex
                               / jsoup-select.ts（jsoup 伪类兼容）/ java-bridge.ts（Rhino Java 类桥）
  src/net/                     HTTP、URL/选项解析、渲染、登录域名
  src/sandbox/worker-pool.ts   沙箱 worker 池（`WORKER_SRC` 是**模板字符串源码**）
  src/dom/index.ts             DOM 后端（jsdom，换后端只改这里）
packages/engine-legado/        Legado 书源引擎（engine.ts 主战场）
packages/engine-maccms/        AppleCMS 影视引擎
packages/facade/src/hub.ts     源注册/状态/用户数据/行动调度（超时预算、变量存储）
apps/server/src/index.ts       Fastify REST（/api/sources、/api/run、/api/sources/:id/login…）
apps/desktop/                  Electron + build-server.sh（打包成 server-bundle.mjs）
apps/web/                      Vue3 + Vite 前端（ReaderOverlay.vue = 阅读浮层）
scripts/baseline.mjs           全量/定向基线（回归护栏）
data/sources/book-482/         语料（实测 484 个 JSON 含 bookSourceUrl；363 带 exploreUrl）
data/baseline/*.json           历次基线快照（**当前有效 = 2026-09-23.json**）
tmp/                           探针与临时产物（**被 .gitignore 忽略**）
```

> 注（2026-11-25）：上文 `2026-09-23.json` 原文件已删除，现行保留 `bn*` / `r21..r28` / `bz*`。

---

## 2. 铁律（摘要，详版见 `memory.md`）

1. **不猜测、不虚构**（字段/默认值读源码；第三方行为查文档）
2. **按类别修，不按源修**（先归因到**缺陷类别**，修引擎里对该类所有源生效的能力）
3. **判「站点侧」前必须有引擎内复现**（引擎自己发请求 + 用源自身公式复算 + 原样重放）
4. **兜底必须留痕**（`warnOnce`/可观测；静默兜底＝反复出现的形同问题）

---

## 3. 跑起来

### 3.1 交付四步（**改了 core/engine/server 缺一步就是「改了没生效」**）

```bash
export PATH="/usr/bin:/bin:$PATH"                    # ★ 每条 bash 命令都要前置
cd /f/yuedu_PC && sh apps/desktop/build-server.sh    # ① 重打 bundle（约 1.5s）
# ② 重启 3000 —— 必须用 PowerShell（bash 的 taskkill 在本机是静默失败）
#    netstat -ano | grep ":3000 .*LISTENING"  拿 PID
```

```powershell
Stop-Process -Id <PID> -Force -ErrorAction SilentlyContinue
Get-NetTCPConnection -LocalPort 3000 -State Listen -ErrorAction SilentlyContinue   # 应为空
```

```bash
# ③ 启动（后台）+ ④ 健康检查（★ 别用 curl localhost：本机 http_proxy 会把它拦成 502）
cd /f/yuedu_PC && PORT=3000 YUEDU_SERVER_DIR=apps/desktop YUEDU_BOOK_DIR=data/sources/book-482 \
  YUEDU_CMS_DIR=apps/server/sources/cms YUEDU_COOKIES_FILE=data/cookies.json \
  node --max-old-space-size=4096 apps/desktop/server-bundle.mjs > /f/yuedu_PC/tmp/server-3000.log 2>&1 &

node -e "fetch('http://127.0.0.1:3000/api/sources').then(r=>console.log('HTTP',r.status)).catch(e=>console.log('DOWN',e.message))"
```

> **日常起服务请双击 `start-server.bat`**（自动探测 node、启动前检查端口占用；**必须保持纯 ASCII**；
> **关窗即停**是有意设计）。**复核代码改动时换端口**（3401/3402/3405）—— 旧进程占着端口时新实例会
> `EADDRINUSE` **静默起不来**，请求全打旧 bundle。

**只改前端**：`pnpm --filter web build`（服务端按请求读 dist，构建完即生效，**不用重启**）。
前端没有 vue-tsc 脚本，用 `vite build` 当校验（能抓语法/编译错）。

### 3.2 测试与类型检查

```bash
cd /f/yuedu_PC && pnpm -r typecheck    # 期望：无输出
cd /f/yuedu_PC && pnpm -r test         # 期望（2026-09-28 15:47 实测）：629 条 = 620 通过 + 9 条环境失败
```

**实测分包数字（2026-09-28）**：core **332**（327 通过 / 5 失败）· engine-legado **205**（201 / 4）·
engine-maccms **40**（全过）· facade **33**（全过）· apps/server **19**（全过）。
**9 条失败全部是环境问题**（沙箱禁止 spawn curl），判据见下：
- **已知失败（环境，非代码）**：core 的 5 条 js-ajax-headers + 1 条 sab-chunked-rpc；engine-legado 的 4 条 java.ajax 头。
  判据：`YUEDU_DEBUG_SYNCFETCH=1` 会看到 `[syncfetch] curl 失败 … spawnSync curl EBUSY`
  —— **沙箱禁止 spawn curl**，放开沙箱/换机器即通过。**别把这些失败当归因依据，也别去「修」。**
- ⚠️ `pnpm -r test` 时 **core 失败会让 pnpm 提前退出**（不跑后面的包）⇒ 看全量要按包分别跑。
- ⚠️ `apps/server` 的登录窗口用例要真启动 Chromium（~25-40s）⇒ 跑测试时**不要再并行跑 CPU 重活**。

### 3.3 单源诊断（最常用）

```bash
cd /f/yuedu_PC
node tmp/diag-sources.mjs 绿柠 腾讯漫画          # 全链路：搜索→详情→目录→正文，输出数量或错误原文
MODE=detail node tmp/diag-sources.mjs 起点中文   # 只跑某一段
KW=剑来 node tmp/diag-sources.mjs 少年梦阅读      # 指定搜索词
```

### 3.4 基线（回归护栏）

```bash
node scripts/baseline.mjs --concurrency 3 --tag 2026-09-28            # 全量（机器必须空，约 30 分钟）
node scripts/baseline.mjs --only "绿柠,星空小说" --concurrency 1 --tag recheckN   # 定向（定性用）
node scripts/baseline.mjs --diff data/baseline/A.json data/baseline/B.json        # 对比（按 source id 匹配）
node tmp/diff-stages.mjs A.json B.json                                # 阶段级明细
```

> 跑批量前必读 `memory.md` 的「批量任务纪律」；失败归因顺序见本文件 §5.3。

---

## 4. 诊断工具箱

### 4.1 进程内埋点（判「事件循环被谁阻塞」只能用它）

`core/src/diag/block-stats.ts` 的 `blockSamples()` 记录 `l1-eval`（L1 求值，含是否发 HTTP）与
`curl`（同步 curl，`detail` 是 `METHOD URL`）。**不要**用 stdout 重定向 + grep 统计（Node 写文件是异步的，会截断）。

### 4.2 常用探针（`tmp/`；`.mts` 用 `pnpm exec tsx`，`.mjs` 直接 node）

| 探针 | 用途 |
|---|---|
| `diag-sources.mjs` | **全链路逐源诊断**（走 HTTP API，最常用）；打印 EngineError 的 `rule/input/cause` |
| `probe-chain.mts` | **单源全链路 + 原始 I/O**（进程内，不经服务）—— 静默空类失败先用它看中间态 |
| `probe-qm.mts` | 变量链 + **L1 curl 埋点**（`java.ajax` 不经 `ctx.http`，真实 URL 只能从这里拿） |
| `probe-rule-path.mts` | 同一条规则在「jsdom 原生 → `cssGetElements` → `AnalyzeRule.getElements`」三层并排对比 |
| `probe-mem-culprit.mjs` | **内存归因**：逐源跑，每源前 `/api/diag?reset=1` ⇒ 得到「这一个源顶到多少 MB」 |
| `probe-mem-watch.mjs` | 内存 ↔ 已跑源数对齐采样（分辨线性泄漏 vs 锯齿） |
| `probe-jm-ajax-alive.mts` | **前提校验**：`java.ajax` 在本沙箱是否可用（靠它取数的源归因前必跑） |
| `probe-explore-dump.mjs` | 浏览器内 dump 发现页分类区（源脚本结果 + 组件区 + 分类条 chip） |
| `probe-hls-sources.mjs` / `probe-hls-live.mjs` | 播放列表结构取证 / 浏览器侧起播取证（hls.js 报错 + 媒体请求） |
| `find-source.mjs` / `find-series.mjs` | 按名字取源规则原文 / 找「有多集剧」的 CMS 源 |
| 前端探针 | 见「折叠清单」，全部是 CDP 端到端 + 可复核断言 |
| `probe-selmenu-dict.mjs` | **选中菜单时机 + 字典 tab/排序**（真鼠标拖选、请求计数、撞号排序） |
| `probe-dict-html.mjs` | **字典结果渲染**（自起本地假字典站，不依赖外网）：图片补全+代理+真加载、链接新标签、发音按钮接管、**笔顺 GIF 插入播放**、短文本走提示块 |
| `probe-dict-html-unit.mts` | 上面这条的**纯逻辑版**（jsdom 提供 DOMParser，拿真汉典页面跑 `decorateDictHtml`，秒级） |
| `probe-reader-max.mjs` | **阅读浮层「最大化」几何**：面板贴住视口四边、**正文/浮动条宽度逐像素不变**、还原复原、关闭再开不残留 |
| `probe-shelf-manage.mjs` | **书架勾选类**（复选框真鼠标双触发、全选↔反选、空槽、角标完整数字） |

> 完整探针清单（20+ 个前端 CDP 探针与取证脚本）→ [`ref/probe-inventory-20260928.md`](../ref/probe-inventory-20260928.md)

---

## 5. 环境陷阱（每条都踩过）

1. **PATH**：每条 bash 命令前置 `export PATH="/usr/bin:/bin:$PATH"`（本机会周期性丢掉 `/usr/bin`）。
2. **模板字符串源码**：`WORKER_SRC`（`sandbox/worker-pool.ts`）与 `URL_PREP_SOURCE`（`net/url-prep.ts`）里
   **注释中出现反引号会截断模板**（已踩四次）⇒ 改完立刻 `pnpm -C packages/core typecheck`。
3. **行尾**：本仓 CRLF/LF 并存。优先 Edit 工具；python 读写都传 `newline=''`；**写入后立刻 `git diff --stat`**，
   爆表就 `git checkout --` 重做（症状不是报错而是 diff 上千行）。
4. **重启服务端必须用 PowerShell**（bash `taskkill` 静默失败）。
5. **改 core/engine 必须重打 bundle 再重启**，否则在跑旧 bundle。
6. **`tmp/` 被 gitignore**：`git add tmp/xxx` 会让整条 add 失败（要 `-f`）。
7. **沙箱守卫会 KILL `tmp/` 下的 `rm`**：清理靠 git 显式路径提交绕开。
8. **长跑/OOM**：服务端用 `--max-old-space-size=4096`；jsdom 30.0.1 实测**无泄漏**。
9. **CDP 三件套坑**（改登录窗口前必读）：① browser target 上**没有 Network 域**（要先
   `Target.attachToTarget(flatten)`）；② `Runtime.evaluate` 在页面加载中不应答（等 3s：5s 超时 → 13ms）；
   ③ **不能用命令行 URL 开页面**，必须 `Target.createTarget({url})`；所有 CDP 命令都要加超时。
10. **代理陷阱**：`curl localhost` 会被 `http_proxy` 拦成 **502**（看着像服务端崩了）⇒ 用 `node -e "fetch(...)"`
    或 `curl --noproxy '*'`。**看到 502/拒绝连接先怀疑代理。**
11. **后台进程会在 Bash 调用结束时被回收** ⇒ 启动 + 探活/探针必须放在**同一次调用**里。
12. **测试里起本地 HTTP 服务必须收连接**（`server.closeAllConnections?.()` 再 `close()`），否则整轮挂死。
13. **tsx/ESM 下没有全局 `require`**，被 `try/catch` 吞掉后**静默降级** ⇒ core 里一律静态 `import`。
14. **语法错自带定位**：`core/selector/js-error.ts` 的 `explainJsError` 会拼「出错行 | 源文本 | 尖号」⇒ 照那行去查规则。
15. **单文件 ESM bundle 不能引入「顶层读 `__dirname` 的带二进制资源包」**（如 `@cwasm/webp`）——
    会把服务端搞成起不来。更稳的做法是**把资源内联成源码常量**（base64 + 同步实例化），
    与 jsdom 的 `xhr-sync-worker.js` 同一策略。验证要**直接起服务端**，别只跑单测（单测走 tsx，暴露不了 `__dirname`）。

16. **`v-html` 注入的 HTML 没有 scoped 属性** ⇒ 组件 `<style scoped>` 里针对它的**后代选择器整条失效**
    （`.rd-dict-html img { … }` 不生效），必须写 `.rd-dict-html :deep(img) { … }`。
    ★ 本轮被探针抓到：`getComputedStyle(发音按钮).cursor` 仍为 `default`（样式没生效），而 DOM 改写是好的 ——
    只靠肉眼看"图好像显示了"会漏掉这类问题。
17. **本机网络层会给「未命中」的外站请求回一句占位文案**（实测：抓 `zdic.net/hans/她犹` 得 404 + 18 字节
    `route snapshot 不存在`）。⇒ 看到**不像站点风格的短文案**时，先怀疑网络层/代理，别急着归因到站点或代码。
    ★ 同类教训：字典/外站抓取的探针要**选真实存在的词条**（`她犹` 不成词 ⇒ 站点 404），
    或干脆**自起本地站点**（`tmp/probe-dict-html.mjs` 就是这么做的）来获得确定性。

### 5.1 「页面全部 failed to fetch / 拒绝连接」
**症状**：页面框架能显示但所有接口失败，刷新后变「127.0.0.1 拒绝连接」，时好时坏。
**判据**：`node -e "fetch('http://127.0.0.1:3000/api/sources')…"` —— DOWN 就是 **3000 上没有服务端**
（用户关掉了 `start-server.bat` 的窗口 / 后台进程被回收），**不是代码问题**。

### 5.2 「大面积网络类失败」的判定顺序（**不要先怀疑站点**）

`memory.md` 已列纪律，这里给判据：① **耗时指纹**（堆在 10s = undici connectTimeout；堆在 60s = 我们自己的
整请求超时）；② **主机离散度**（跨几十上百主机同时失败 ⇒ 本机侧）；③ **DNS 负载探针**；④ **同机三路对照**
（注意代理陷阱）；⑤ **护栏对照**（真回归样本在限流实例下复跑，实测 `0/24 → 22/24` ⇒ 归因自伤型）。

### 5.3 一眼判（新增工具）

- `curl -s 127.0.0.1:3000/api/diag | python -m json.tool` → `guard`（生效护栏）/ `env`（代理事实）/
  `net`（requests / peakInFlight / bytes / truncated / throttledMs / retries / errConnectTimeout / errDns /
  errReset / errTimeout / errOther）/ `blocks`（事件循环阻塞点）。
- 幂等 GET 在**连接阶段瞬时失败**会自动重试一次（`YUEDU_NET_RETRY`，**不重试** POST / `ENOTFOUND` / 证书错）。

### 5.4 模型用量 429（**会把你打断在任意时刻**）

原样出现过一次（2026-09-29）：
```
429 您的使用量已超出频率限制，将在 2026-09-30 18:34:43 UTC+8 重置，您也可以切换其他模型继续使用。
```
**这是模型侧配额，不是代码/环境问题**；提示里有**重置时间**，并且**可以换模型继续**。
真正的风险不是「用不了」，而是**它会在任意时刻留下一个「改到一半 / 没提交」的工作区**。

- ★★ **规避的核心只有一条：小步提交。** 本仓无远端，`git commit` 零成本 ⇒
  「改代码 → 跑回归锁/探针 → `git add <显式路径>` → commit」**做完一个单元就落盘**。
  2026-09-29 的损失（`#161` 代码 + bundle 都做完了、卡在提交前）就是没落盘造成的。
- ★★ **文档锚点即时更新**：changelog 一条 + backlog 状态，**别攒着**。
- **少读、精读**：`grep -n` / `sed -n 'a,bp'` 取片段；长输出重定向到 `tmp/*.log` 再 grep。
- **长任务后台 + 证据落 `tmp/`**（`run_in_background: true`），被打断也能拿回产物。

**被打断后的 5 分钟恢复**（详版见 `agent-handover.md` §2.0 与 §4.6）：

```bash
export PATH="/usr/bin:/bin:$PATH"; cd /f/yuedu_PC
git log --oneline -5; git status --short; git stash list   # 残留
ls -lt tmp/ | head -15                                     # 中断点（mtime 最新＝被打断那一步）
ls -l apps/desktop/server-bundle.mjs apps/web/dist/index.html   # 产物新鲜度
grep -c "<本次改动新加的字符串>" apps/desktop/server-bundle.mjs   # 0 ⇒ 产物还是旧的
```
⇒ 见 §2.0 的**处置表**：有残留且测试能过＝「差提交」⇒ **先补齐验证再提交**，别覆盖。

---

## 6. 标准开工动作（SOP）

**修「一批源报错」的 7 步**（照做，别跳步）：

0. ★ **先查残留**（§5.4 / `agent-handover.md` §2.0）：`git status --short` · `git stash list` ·
   `ls -lt tmp/ | head` —— 上一个账号可能被 429 打断在提交前。**有半成品先补齐验证再提交，别覆盖。**
1. **复现**：`node tmp/diag-sources.mjs <源...>`，把主观描述变成「数量 + 错误原文」。
2. **归类**：同一错误形态出现在 **≥2 个源** = 引擎类别缺陷（修引擎，不修源）；未命中历史类别 ⇒ 先取证。
3. **读上游**：把 Legado 对应实现读出来，语义/字段逐条写进注释来源，**不猜**。
4. **写探针**：能少写就少写，优先复用现存探针；新探针放 `tmp/` 且**首行写清用途与用法**。
5. **改引擎 + 补回归测试**（`packages/*/src/__tests__/`，命名点明行为，断言能区分对/错两种实现）。
6. **验真源**：`--only "<受影响的源>" --concurrency 1` 前后对照，把数字写进提交信息。
7. **提交**：`git add <显式路径>` + 三段式信息 —— ① 症状与判据（含实测数字）② 真因与上游出处 ③ 修法与回归测试。

**收尾**：typecheck + 测试 + 全量基线零回归（或可疑项单并发定性）→ 更新 `legado-capability-matrix.md`、
`project-status.md`，并在 `../logs/agent-changelog-YYYYMM.md` 追加本次变更。

**向用户汇报四件事**：症状 → 真因 → 实测数字 → 提交号。

---

## 7. 文档地图

| 想找什么 | 去哪 |
|---|---|
| 约束/偏好/术语/环境常量 | `live/memory.md` |
| 待办 / 阻塞 / 里程碑 | `live/project-status.md` |
| 当前开发计划与范围 | `live/dev-plan.md` |
| 移植阶段 / 兼容 / 回滚 | `live/porting-roadmap.md` |
| Legado 能力对照与缺口 | `live/legado-capability-matrix.md`（全表在 `../ref/`） |
| 新引擎接入契约 | `live/engine-integration-spec.md` |
| 变更记录 | `../logs/agent-changelog-YYYYMM.md` |
| 历史批次明细 / 旧版本快照 | `../archive/` |
