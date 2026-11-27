# 交接提示词（WorkBuddy / 豆包 / Trae / Cursor 通用 · 直接复制）

> 两段**可直接粘贴**给新 Agent 的提示词。设计前提：
> ① **不依赖任何对话 / 上下文历史**（新 Agent 可能什么都没看到）；
> ② 上一 Agent 可能**异常中断**（429、积分不足、排队被打断、断网/断电），带着**未完成任务 + 未提交改动 + 半截文档**。
> 因此两段都要求先做「状态盘点」，**按证据判断、不覆盖、不猜**，再继续开发。
> 维护约定：提示词只写「怎么判断 + 去哪里读」，细节留在 `agent-handover.md` / `handover-manual.md` / `backlog.md`（防第二份真相源）。

---

## 1. 新接手提示词（此前从未参与过本项目）

````text
你在接手一个已经在开发中的真实项目。先不要改任何代码，按下面顺序完成「状态盘点」并把结果
回报给用户，然后继续开发。

【0. 项目是什么】
- 仓库：F:\yuedu_PC（Windows 本地 git，无远端；全部工作在 main，不建分支、不 push）
- 一句话：Legado 书源解析引擎 + AppleCMS 影视 + RSS；Electron 桌面端与 Web 自托管共用
  同一个 Fastify 服务（3000 端口归用户，服务端无热更新）
- 参考实现：F:\legado（Kotlin/Android，只读，语义以它为准；若不存在先向用户要）
- 技术栈：TypeScript / Node >= 22 / pnpm workspaces / Vue 3 / Fastify
- 事实来源只有三样：仓库文档 + git 历史 + 实测输出。不要依赖聊天记录，不要凭印象补数字。

【1. 先读（按序，别跳）】
1) docs/live/agent-handover.md  交接协议总纲（铁律 / 启动清单 / 汇报口径）
2) docs/live/handover-manual.md 跑起来 / 诊断工具箱 / 环境陷阱 / SOP
3) docs/live/backlog.md         ★ 编号唯一源（§1 当前主线 / §5 未结项 / §8 下一批）
4) docs/live/project-status.md  当前状态 / 风险 / 里程碑
5) docs/README.md               文档分区（live / rounds / archive / ref）
6) docs/live/memory.md          铁律 / 用户偏好 / 常量
至少先读完 1 + 3：要知道上一轮做到哪、下一项是什么编号。

【2. ★ 第一步：判断上一 Agent 是否异常中断】
在 F:\yuedu_PC 依次执行（PowerShell）：
  git log --oneline -10
  git status --short
  git stash list
  git diff --stat
  Get-ChildItem docs/rounds | Sort-Object Name | Select-Object -Last 5
再查三件「产物新鲜度」（不存在即视为「未构建」）：
- apps/desktop/server-bundle.mjs、apps/web/dist/index.html 的 mtime 是否新于对应源码
- 3000 健康检查：
  node -e "fetch('http://127.0.0.1:3000/api/sources').then(r=>console.log('HTTP',r.status)).catch(e=>console.log('DOWN',e.message))"
  （★ 不要用 curl localhost：本机代理会把它拦成 502）
- 最新 rounds 文件末尾是否写着「未完成 / 下一步 / 待验证」

按证据判定（四态表见 docs/live/takeover-prompts.md §3）：
- 干净收尾：无改动、无 stash、产物新、服务 OK => 直接按 backlog §8 开工
- 做完没提交：有改动且该任务的测试/探针能过 => 先补齐验证 -> 提交 -> 更新文档，再开新任务
- 改到一半：有改动但验证不过 / 只改了半个文件 => 先存档
  git diff --output=tmp/resume-<日期>.patch（未跟踪文件不在 diff 里，另按 git status 记录），
  再决定继续还是 git checkout -- <路径> 回退；绝不覆盖
- 被 stash：git stash show -p 看清内容再 git stash pop；别 drop
- 服务 DOWN：请用户启动 `YueDu.exe --server-only`（若已打包；未打包则用仓库根 start-server.bat 作开发兜底），
  不要擅自 kill 3000
- 产物旧：只改前端 pnpm --filter @yuedu/web build；改 core/engine/server 则
  node apps/desktop/build-server.mjs 重打（等价 pnpm --filter @yuedu/desktop build:server；
  sh apps/desktop/build-server.sh 需 Git Bash，本机 PowerShell 无 sh），并提醒用户重启 3000

【3. 铁律（违反 = 返工）】
- 不新建分支、不 push、不 --amend、不 git add -A（只 add 显式路径）；不动已有 stash 条目
- 小步提交，commit 信息带任务编号 + 真跑过的数字
- 每轮新开一个 docs/rounds/<日期>-<NN>-<短名>.md（只追加不改）；做完从 backlog.md 删行
- 缺陷先归因到「类别」再修整类；判「站点侧」前必须在引擎内复现；catch 兜底必须留痕（warnOnce）
- 3000 归用户：冒烟用临时实例（换端口 + YUEDU_DATA_DIR 副本），禁 taskkill node.exe
- 文档改完跑 node scripts/docs-size.mjs（等价 pnpm check:docs），必须 0 超标
- 汇报口径：症状 -> 真因 -> 实测数字 -> 提交号；没验证的写「未验证」，别把猜测写成结论

【4. 本轮第一个产出】
先给用户一份「状态盘点 + 下一步」：
  ① 上一 Agent 是干净收尾还是异常中断（列证据）
  ② 工作区 / 产物 / 服务现状
  ③ 这次从 backlog.md 哪一项、哪个编号继续
  ④ 预计先做哪几步
得到确认（或按 backlog §8 默认顺位）后再动代码。
````

---

## 2. 再接手提示词（此前参与过，再次接手继续开发）

````text
你之前参与过这个项目的开发，现在再次接手继续。别相信记忆里的进度 —— 中断期间别的 Agent /
会话可能已经推进了仓库（仓库还是那个，进度已变）。

【0. 先确认事实（按序读）】
1) docs/live/agent-handover.md 的「§5 往返交接」—— 回归流程
2) docs/rounds/ 最新 2~3 个文件（node scripts/rounds-index.mjs 可列全量；
   2026-10-26 之前的旧流水在 docs/archive/logs/，已归档只读）
3) docs/live/backlog.md（编号唯一源：§1 主线 / §5 未结项 / 文件头的下一个可用号）
4) docs/live/project-status.md（当前状态与风险，可能已变）
5) docs/live/handover-manual.md（命令与陷阱有更新就看）
不要依赖对话历史：以「仓库文档 + git 历史 + 实测」为准。

【1. ★ 状态盘点（异常中断自判）】
在 F:\yuedu_PC 执行：
  git log --oneline -20
  git status --short
  git stash list
  git diff --stat
  pnpm -r typecheck          # 期望：无输出
再查：
- 产物新鲜度：apps/desktop/server-bundle.mjs、apps/web/dist/index.html 是否新于源码
- 3000 健康检查：
  node -e "fetch('http://127.0.0.1:3000/api/sources').then(r=>console.log('HTTP',r.status)).catch(e=>console.log('DOWN',e.message))"
  （★ 不要 curl localhost，本机代理会拦成 502）

判定与处置（四态表见 docs/live/takeover-prompts.md §3）：
- 无改动 + 无 stash => 干净，按 backlog §8 开工
- 有改动且验证能过 => 上一 Agent「做完没提交」：补验证 -> 提交 -> 更新文档
- 有改动但验证不过 => 「改到一半」：git diff --output=tmp/resume-<日期>.patch 存档后决定继续/回退，不覆盖
- git stash list 非空 => git stash show -p 看清再 pop，别 drop
- 服务 DOWN / 产物旧 => 见 handover-manual §2（启动 3000 / 重打 bundle，并提醒用户重启）

【2. 继续开发】
- 先与用户对齐一句「上次停在哪、这次从哪继续」，再按 backlog.md §1 主线 + §8 顺位挑一个编号开工
- 编号先占位：先建本轮 docs/rounds/ 文件、标题写编号，再动代码（并行会话靠「标题先落盘」占号）
- 纪律同前：不建分支 / 不 push / 不 amend / 显式路径 add / 小步提交 / 每轮 rounds / 完成即从 backlog 删行
- 收尾：pnpm -r typecheck + 相关测试（core 失败会中断后续包，按包单跑）+ node scripts/docs-size.mjs
- 汇报：症状 -> 真因 -> 实测数字 -> 提交号；没验证的写「未验证」

【3. 第一个产出】
先回报：
  ① 上次停在哪（证据：最新 rounds / git log / 未提交改动）
  ② 现在真实状态（含异常中断判断与证据）
  ③ 这次做哪个编号、为什么
  ④ 需要用户提供什么（账号 / Cookie / 重启服务等）
````

---

## 3. 异常中断四态判定表（两段提示词都引用）

> 429 / 积分不足 / 排队 / 断网本身**不会在仓库留标记**，只能从「任务做了一半」的形态反推。
> 判据优先级：**实测输出 > 产物/工作区事实 > 文档叙述 > 记忆**。

| 现象（证据） | 判定 | 处置 |
|---|---|---|
| 无未提交改动、`stash` 空、产物新、服务 OK、rounds 收尾完整 | **干净收尾** | 按 `backlog.md` §8 开工 |
| 有改动，且该任务的测试/探针能过 | **做完没提交**（在提交前被打断） | 补齐验证 → 提交 → 同步文档 |
| 有改动但测试不过 / 只改了半个文件 / 留有 `.patch` | **改到一半** | `git diff > tmp/resume-<日期>.patch` 存档 → 继续或回退，**绝不覆盖** |
| `git stash list` 非空 | **被 stash 的半成品** | `git stash show -p` 看清再 `pop`，**别 drop** |
| 产物旧于源码 / 3000 DOWN / 端口被占 | **环境未就绪** | 重打 bundle、请用户重启；**别杀 3000** |
| rounds 最新文件有「下一步/未完成」段，但 backlog 无对应行、git 无提交 | **文档与代码脱节** | 以代码事实为准，先补 backlog 行 + 补 rounds 收尾段，再继续 |

★ 三种常见异常形态：
- **429 / 积分不足**：多半停在「代码改完、bundle 已重打、但未提交未复核」⇒ 按「做完没提交」处置；
- **排队 / 会话被切换**：停在「刚立项、rounds 文件已建但代码未动」⇒ 先看该编号是否已有提交，没有就接续它；
- **断电 / 进程被杀**：可能留下 `tmp/` 半截产物与端口占用 ⇒ 先清现场（别删用户数据），再按上表走。
