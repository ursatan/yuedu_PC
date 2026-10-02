# 项目长期笔记（索引 + 铁律 + 硬约束）

> **权威信息在仓库内**：`docs/live/handover-manual.md`（自举手册）· **`docs/live/backlog.md`（待办与编号唯一源）** ·
> **`docs/live/agent-notes.md`（本文件的详细版：协作约定/排查纪律/环境硬约束/项目约定全文）** ·
> `docs/live/project-status.md`（状态/阻塞/已完成）· `docs/live/agent-handover.md`（换账号交接）· `docs/README.md`（四区规则）。
> 工作区目录名是会话时间戳 ⇒ 换账号**不带记忆**；逐批明细见 `docs/logs/agent-changelog-YYYYMM.md`。
> 写/改文档守 `docs/README.md` 规则（live 单文件非空白 >5000 先快照再精简、logs 8000 字换月、
> 每次改动追加 changelog、**待办清单只允许一份**）。阈值口径＝**非空白字符**。

## 项目
插件式解析引擎（Legado 书源 / AppleCMS 影视）+ 全功能移植。Electron + Web 自托管共用一个 Fastify 服务。
TS / Node ≥22 · Vue 3 · Fastify · pnpm。仓库 `F:\yuedu_PC`（本地 git，**无远端**）；参考源码 `F:\legado`（**不入库**）。

## 三条铁律（详见 `docs/live/memory.md` §铁律）
1. **不猜测、不虚构**：字段名/数量/默认值读源码主构造器逐条提取；第三方能力查文档。
   **也不要把文档里的旧结论当事实** —— 已多次发生「文档写的真因是错的」。
2. **不做「源报错才修」**：先归因到**缺陷类别**，修引擎里对**整类**生效的能力；判「站点侧」前必须引擎内复现。
3. **兜底必须留痕**：catch 兜底必须 `warnOnce`/可观测。静默兜底是「反复出现形同问题」的温床。

## ★ 交付服务端改动四步（缺一步用户「重启也没用」）
改代码 → `sh apps/desktop/build-server.sh` 重打 bundle → **冒烟（换端口起实例打接口）** → **明确告知重启 3000**。
只改前端 ⇒ 重建 `apps/web/dist`，**刷新页面即可**。

★★ **但「刷新页面即可」在 3000 上不成立**（用户 2026-10-01 亲自撞出）：**服务端在启动时读入
`apps/web/dist`** ⇒ 改前端后即使 rebuild 了也**要重启 3000** 才看得到。
**本仓从来没有热更新** —— 3000 发的是**构建产物**，vite dev server 早已停止。
要热更新走 **`start-web-dev.bat`**（纯 ASCII；只起 vite 5173 + `/api` 反代 3000，**不碰用户的 3000**）：
改 `src` 存盘即自动更新，**3000 那个窗口照旧留着**。
⚠️ `vite.config.ts` **必须写 `host: true`**，否则 vite 只绑 IPv6 `[::1]`，浏览器把 `localhost`
解析成 127.0.0.1 就连不上（`netstat` 只会看到 `[::1]:5173`）。
⚠️ **bash 里 curl 本机端口会被本机代理拦成 502**（`upstream connect failed`）⇒ 必须加 `--noproxy '*'`。

## ★ 协作约定（用户 2026-09-28 定；全文见 `docs/live/agent-notes.md`）
- **任务编号唯一源 = `docs/live/backlog.md`**（任务 `#141` 起、`#66`~`#140` 冻结不复用；待拍板 `D1` 起）。
  **要指定做哪一项就报编号**；别在别处维护第二份清单。
- **不新建分支**（全部工作在 `main`）；用户 Add 的支线**完成即三步归档**（project-status 留一行 ->
  backlog 移进 §9 -> logs 追加），并**写明回到主线的哪条编号**。
- ★ **每轮小步提交**（用户 2026-10-01 强调：防 429 截断后回不到正确进程）——一个需求一次提交；
  提交前 `git diff --numstat` 自检行尾未翻转。
- ★ **收尾必须同步文档**：`backlog.md`（§5/§9/附录）· `logs/agent-changelog-YYYYMM.md`（**追加到文末**，时间顺序）·
  `project-status.md` · `.workbuddy/memory/YYYY-MM-DD.md`（追加）· `MEMORY.md`（只放稳定约束）。
  ⚠️ logs「**只追加、绝不修改删除已有内容**」⇒ 轮换只能新建下月文件、旧文件原样保留
  （新文件名是下月但内容含本月条目，这是**有意的**，不是笔误）。
  ⚠️ **backlog 瘦身绝不能删条目**（它是编号唯一源，删了＝让历史任务「变成不存在」；挂账 `#185`）。
  ⚠️ 瘦身只压长度不删信息：过程搬 `logs/`、历史留 `archive/`。
- ★★ **3000 归用户实际使用**（2026-10-02 再强调）：**基线 / 回归护栏 / 批量实测 / 冒烟一律走临时实例**
  （换端口 + 独立 `YUEDU_DATA_DIR` + `YUEDU_KV_FILE` 副本）；**禁 `taskkill /F /IM node.exe`**；
  关实例只关**自己记下 PID** 的那个。例外：只有明确要验「用户那台服务」本身时才打 3000，且先取得同意。

## ★★ 高频坑速查（每轮开工先扫一眼；全文见 `docs/live/agent-notes.md`）
- ★ **改服务端（`packages/core` / `engine-*` / `apps/server`）⇒ 必须跑全仓 `pnpm -r typecheck`**
  （只跑单包曾漏 import，全仓才暴露）；⇒ 重打 bundle -> 冒烟 -> **明确告知重启 3000**（四步缺一不可）。
- 改**前端**也得**重启 3000** 才可见（服务端**启动时**读入 `apps/web/dist`）；要热更新走
  `start-web-dev.bat`（vite 5173 + `/api` 反代，**不碰 3000**）。
- bash 里 curl 本机端口**必须加 `--noproxy '*'`**（否则被本机代理拦成 502 `upstream connect failed`）。
- **改文件保留原行尾**：能用 Edit 就别用脚本；脚本读写都传 `newline=''`；改完立刻 `git diff --stat` 核规模
  （爆表＝行尾翻转，`git checkout --` 重做）。
- **模板字符串源码里注释禁反引号**（已踩四次）：`WORKER_SRC` / `URL_PREP_SOURCE` / `sqlite.ts` 的 DDL。
- **列表项作者在 `payload.author`**（顶层 `author` 恒空、不报错）；统一读 `utils/list-item.ts` 的
  `itemAuthor(item)` / `itemLastChapter(item)`。
- **源唯一键 = `id` = `bookSourceUrl` 规范化**（`https://m.weibo.cn` -> `https___m.weibo.cn`）；
  **展示名会重名** ⇒ 日志/报错一律 `源名(id)` 双写。
- **临时数据目录不带用户源变量** ⇒ 依赖源变量的源（如 Linpx 的 `util`）要 `YUEDU_KV_FILE` **副本**做种，
  否则误判「搜索也坏了」。
- **本机 Node 起不了任何子进程**（`execFileSync`/`spawnSync`/`cmd.exe` 全 `EBUSY`）⇒ **L1 的 `java.ajax` 恒空**
  （判据 `[ajax:L1] <- 0 len=0`）。凡 L1 层异常，先证「本机能否 spawn 子进程」再谈归因。
- **沙箱**：`reg.exe`/`Add-Type` 被拦；PowerShell 直接输出常为空 ⇒ `Out-File` 落盘到 `tmp/` 再 Read；
  在 bash 里调 PS 被拦；长驻进程一律 `run_in_background`（前台起会被 SIGTERM）。
- **构建被沙箱批量删除拦住** ⇒ `CODEBUDDY_SAFE_DELETE_ENABLED=0 pnpm --filter @yuedu/web build`。
- **批量任务纪律**：限带宽 ≤线路 30% · 静默后台 `> tmp/<日期>.log 2>&1 &` · 跑前 `/api/diag?reset=1` ·
  **跑期间禁止并发其它网络请求/测试/构建**（否则整轮样本作废，已栽过两次）。
- ★ **「刷新页面即可」在 3000 上不成立**（见上）；★ **换端口复核**：旧进程占端口 ⇒ 新实例静默 `EADDRINUSE`。
- ★★ **服务端「假死/拒绝新连接」先看 `/api/diag` 的 `blocks`**（`#194`）：真因是**事件循环被同步阻塞**
  （`render-spawnSync` spawnSync 起 Chromium 最长 8.9s · `l1-eval` 含同步 HTTP 最长 9.9s），
  **不是**端口/连接耗尽、**不是**内存泄漏（heap 96↔587MB 锯齿，上限 2096MB）。阻塞结束即恢复。
  ⇒ 批量一律**分段跑（每 ~50 源换新实例）+ 低并发**。
- ★ **GBK/GB2312 源「搜索恒 0 条」= 引擎缺陷**（`#197`，已修）：URL 的 `charset` 编码曾是**死代码**
  （先无条件 UTF-8 编码 ⇒ 后按 charset 的替换匹配不到非 ASCII）。症状**静默**。判据：同一 URL
  只换编码方式，GBK 有结果 / UTF-8 为 0 即中。语料 44 源受影响。
- ★★ **「发现页」是两步，不是一步**（2026-10-02）：多数源的 `home` **只返回分类清单**
  （`filters[].options[]`，`items` 为空）⇒ 真正的第一页列表要再打
  `category{filters:{explore:<选中分类 value>}}`（前端 `stores/discover.ts` 就这么做）。
  ⚠️ `verifySource` 现在只打 `home` 就断言 `items>0` ⇒ **好源被误标「校验失败」**（挂账 `#199`）。
- ★ **基线搜索关键词只用 `我的`**（用户 2026-10-02 拍板；上游 `CheckSource.kt:17`），
  不许再加 `剑`/`剑来` —— 统一关键词才能横向比较。
- ★ **判定「源真坏了」只看硬证据**：DNS 失效 / 连接被拒 / 连接重置 / 证书失败 / HTTP 404·410。
  「搜索 0 条」不算（可能只是没这本书）；`searchUrl` 为空的源只能走发现页，也**不算故障**。

## 索引
- `docs/live/agent-notes.md` —— **本文件的详细版**：协作约定全文 · 排查纪律 13 条 · 环境硬约束全文 ·
  批量纪律 · 项目约定全文（主题/封面/发现页/列表项/阅读样式/书内搜索/正文偏移/同步策略/源分组/协议/发布）。
- `docs/live/memory.md` —— 铁律 / 用户偏好 / 术语映射 / 环境常量 / 参考链接。
- 技能：`legado-source-triage`（源报错诊断 + 缺陷类别清单）· `yuedu-ui-probe`（真浏览器探针）· `legado-entity-contract`。
