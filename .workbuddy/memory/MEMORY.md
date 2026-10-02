# 项目长期笔记（索引 + 铁律 + 硬约束）

> **权威信息在仓库内**：`docs/live/handover-manual.md`（自举手册）· **`docs/live/backlog.md`（待办与编号唯一源）** ·
> **`docs/live/agent-notes.md`（本文件的详细版：协作约定/排查纪律/环境硬约束/项目约定全文）** ·
> `docs/live/project-status.md`（状态/阻塞/已完成）· `docs/live/agent-handover.md`（换账号交接）· `docs/README.md`（四区规则）。
> 工作区目录名是会话时间戳 ⇒ 换账号**不带记忆**；逐批明细见 `docs/logs/agent-changelog-YYYYMM.md`。
> 文档阈值：live 单文件非空白 >5000 先快照/外移再精简 · logs >8000 换月 · 每次改动追加 changelog ·
> **待办清单只允许一份**。阈值口径＝**非空白字符**。

## 项目
插件式解析引擎（Legado 书源 / AppleCMS 影视）+ 全功能移植。Electron + Web 自托管共用一个 Fastify 服务。
TS / Node ≥22 · Vue 3 · Fastify · pnpm。仓库 `F:\yuedu_PC`（本地 git，**无远端**）；参考源码 `F:\legado`（**不入库**）。

## 三条铁律（详见 `docs/live/memory.md` §铁律）
1. **不猜测、不虚构**：字段名/数量/默认值读源码主构造器逐条提取；第三方能力查文档。
   **也不要把文档里的旧结论当事实** —— 已多次发生「文档写的真因是错的」。
2. **不做「源报错才修」**：先归因到**缺陷类别**，修对**整类**生效的能力；判「站点侧」前必须引擎内复现。
3. **兜底必须留痕**：catch 兜底必须 `warnOnce`/可观测。静默兜底是「反复出现形同问题」的温床。

## ★ 交付服务端改动四步（缺一步用户「重启也没用」）
改代码 → `sh apps/desktop/build-server.sh` 重打 bundle → **冒烟（换端口起临时实例打接口）** →
**明确告知重启 3000**。只改前端 ⇒ 重建 `apps/web/dist` ⇒ **同样要重启 3000**（服务端**启动时**读入 dist）。
**本仓没有热更新**；要热更新走 `start-web-dev.bat`（vite 5173 + `/api` 反代，**不碰 3000**）。
⚠️ `vite.config.ts` 必须 `host: true` · bash 里 curl 本机端口必须 `--noproxy '*'`。

## ★ 协作约定（用户 2026-09-28 定；全文见 `docs/live/agent-notes.md`）
- **任务编号唯一源 = `docs/live/backlog.md`**（`#141` 起、`#66`~`#140` 冻结不复用；待拍板 `D1` 起）——
  **要指定做哪一项就报编号**；别在别处维护第二份清单。
- **不新建分支**（全在 `main`）；用户 Add 的支线**完成即三步归档**（project-status 留一行 →
  backlog/archive 留一行 → logs 追加），并**写明回到主线的哪条编号**。
- ★ **每轮小步提交**（防 429 截断后回不到正确进程）；提交前 `git diff --numstat` 自检行尾未翻转。
- ★ **收尾必须同步文档**：`backlog.md` · `logs/agent-changelog-YYYYMM.md`（**追加到文末**）·
  `project-status.md` · `.workbuddy/memory/YYYY-MM-DD.md`（追加）· `MEMORY.md`（只放稳定约束）。
  ⚠️ logs「**只追加、绝不修改删除已有内容**」⇒ 轮换只能新建下月文件。
  ⚠️ **backlog 瘦身绝不能删条目**（它是编号唯一源，删了＝让历史任务「变成不存在」）。
  ⚠️ 瘦身只压长度不删信息：过程搬 `logs/`、历史留 `archive/`（project-status 超限同理：整行原文外移）。
- ★★ **3000 归用户实际使用**（2026-10-02 再强调）：**基线 / 回归护栏 / 批量实测 / 冒烟一律走临时实例**
  （换端口 + 独立 `YUEDU_DATA_DIR` + `YUEDU_KV_FILE` 副本）；**禁 `taskkill /F /IM node.exe`**，
  只关自己记下 PID 的那个。例外：明确要验「用户那台服务」时才打 3000，且先取得同意。
- ★★ **3000 归用户实际使用**（2026-10-02 再强调）：**基线 / 回归护栏 / 批量实测 / 冒烟一律走临时实例**
  （换端口 + 独立 `YUEDU_DATA_DIR` + `YUEDU_KV_FILE` 副本）；**禁 `taskkill /F /IM node.exe`**；
  关实例只关**自己记下 PID** 的那个。例外：只有明确要验「用户那台服务」本身时才打 3000，且先取得同意。

## ★★ 高频坑速查（每轮开工先扫一眼；全文见 `docs/live/agent-notes.md`）
- ★ **改服务端（`core`/`engine-*`/`apps/server`）⇒ 跑全仓 `pnpm -r typecheck`**（单包曾漏 import）。
- **改文件保留原行尾**：能用 Edit 就别用脚本；脚本读写都传 `newline=''`；改完 `git diff --stat` 核规模
  （爆表＝行尾翻转）。**模板字符串源码里注释禁反引号**（`WORKER_SRC`/`URL_PREP_SOURCE`/`sqlite.ts` DDL）。
- **类型要给前端 import ⇒ 放契约层**（`@yuedu/core/contract`）；根入口会拖 `node:sqlite` 进浏览器包。
- **列表项作者在 `payload.author`**（顶层 `author` 恒空）⇒ 统一读 `utils/list-item.ts`。
- **源唯一键 = `id` = `bookSourceUrl` 规范化**（`https://m.weibo.cn` -> `https___m.weibo.cn`）；
  **展示名会重名** ⇒ 日志/报错一律 `源名(id)` 双写。
- **`ShelfBook` 没有 `lastRead`**（那是 `ReadRecord` 的），书架时间戳是 **`durChapterTime`**；传错字段被静默丢掉。
- **累加型 API 不能用于「恢复备份」**（`addReadTime` 会翻倍）⇒ 用置值版；合并时给明确取舍判据。
- **本地书（`#202`）**：`bookUrl` 由前端算（`encodeItemKey(itemKey(LOCAL_TAG,{fileName}))`，与
  `contractToShelfBook` 对称）；**正文不落库**，章表只存定位（txt 字符偏移 / epub href+fragment）。
- **临时数据目录不带源变量** ⇒ 依赖源变量的源要 `YUEDU_KV_FILE` **副本**做种。
- **环境**（细节见 agent-notes）：本机起不了子进程（`execFileSync`/`spawnSync` 全 `EBUSY`）⇒ **L1 的
  `java.ajax` 恒空**（判据 `[ajax:L1] <- 0 len=0`）· 沙箱拦 `reg.exe`/`Add-Type`/bash 调 PS · PS 输出常空
  （`Out-File` 落盘再 Read）· 长驻走 `run_in_background` · 构建加 `CODEBUDDY_SAFE_DELETE_ENABLED=0`。
- ★★ **服务端「假死/拒绝新连接」先看 `/api/diag` 的 `blocks`**（`#194`）：真因是**事件循环被同步阻塞**
  （Chromium spawnSync 25s / L1 同步 HTTP 27s），不是连接耗尽也不是内存泄漏 ⇒ 批量分段跑 + 低并发。
- ★ **GBK/GB2312 源「搜索恒 0 条」= 引擎缺陷**（`#197` 已修，症状静默；语料 44 源受影响）。
- ★★ **「发现页」是两步**：多数源 `home` 只回分类清单（items 空）⇒ 要再打 `category{filters:{explore:…}}`。
  ⚠️ `verifySource` 只打 `home` 就断言 `items>0` ⇒ 好源被误标「校验失败」（挂账 `#199`）。
- ★ **基线关键词只用 `我的`**（上游 `CheckSource.kt:17`）；**判「源真坏了」只看硬证据**：DNS / 连接被拒 /
  重置 / 证书 / HTTP 404·410。「搜索 0 条」不算（可能只是没这本书）；无 `searchUrl` 也不算故障。
- ★ **批量纪律**：带宽 ≤线路 **45%**（`#200`）· 静默后台 · 跑前 `/api/diag?reset=1` · **跑期间禁并发**
  测试/构建 · 每段新实例 + 就绪门 + 心跳 30s + 停滞看门狗 300s（技能 `yuedu-batch-baseline`）·
  **换端口复核**（旧进程占端口 ⇒ 新实例静默 `EADDRINUSE`）。

## 索引
- `docs/live/agent-notes.md` —— **本文件的详细版**（协作约定/排查纪律/环境硬约束/项目约定全文）。
- `docs/live/memory.md` —— 铁律 / 用户偏好 / 术语映射 / 环境常量 / 参考链接。
- 技能：`legado-source-triage`（源报错诊断）· `yuedu-ui-probe`（真浏览器探针）·
  `yuedu-batch-baseline`（全量基线/源实测）· `legado-entity-contract`（上游实体→TS 契约）。
