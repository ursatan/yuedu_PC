# Trae 交接文档（2026-10-10）

> 目的：Trae 接手一部分开发任务，能**正确继续开发**，并**顺利交接回来**。
> 本文档是唯一入口；细节按下面的「真相源地图」按需展开，**不要凭记忆猜**。

## 0. 项目一句话

插件式解析引擎（Legado 书源 / AppleCMS 影视 / RSS 订阅）；Electron 桌面端与 Web 自托管**共用一个 Fastify 服务**（3000 端口归用户，服务端无热更新）。TS / Node ≥22 · Vue 3 · Fastify · pnpm。本地 git，**无远端**；参考源码 `F:\legado`（**不入库**）。

## 1. 真相源地图（改哪、看哪）

| 要做的事 | 唯一真相源 |
|-|-|
| 报任务编号 / 挂账 / 看还剩什么 | **`docs/live/backlog.md`**（编号唯一源，下一可用号在文件头） |
| 当前状态 / 主线顺位 | `docs/live/project-status.md` |
| 长结论 / 上游取证 | `docs/live/agent-notes.md` → 14 个 `notes-*.md`；主题长文 `.workbuddy/memory/topics/` |
| 每日流水 | `docs/logs/agent-changelog-<日期>.md`（只追加，同日多批 -2/-3） |
| 已结案编号原文 | `docs/archive/backlog-done-index.md`（按批次）· `backlog-full-20261006.md`（快照） |
| 工作区记忆 | `.workbuddy/memory/`（当日 `<日期>.md` 追加 · `MEMORY.md` 长期笔记） |
| 上游 Legado 语义 | `F:\legado` 源码（引用必带 文件:行号）；第三方能力查文档 |

## 2. 三条铁律（违反 = 白干）

1. **不猜测、不虚构**：字段/默认值读 `F:\legado` 源码逐条提取；别把旧结论当事实。
2. **不做「源报错才修」**：先归因到**缺陷类别**、修对**整类**；判「站点侧」前必须引擎内复现（判「源真坏」只看硬证据：DNS/拒连/重置/证书/404·410）。
3. **兜底必须留痕**：catch 兜底必须 `warnOnce` / 可观测。

## 3. 高频坑速查（全文见 `.workbuddy/memory/MEMORY.md`「高频坑速查」节）

- **同一判据写两处必然漂移** ⇒ 抽唯一实现（门控：前端 `source-gate.ts` · 服务端 `source-caps.ts`）。
- 改服务端 ⇒ `sh apps/desktop/build-server.sh` → 临时实例冒烟 → **告知重启 3000**；只改前端 ⇒ `pnpm --filter @yuedu/web build`，不用重启。
- `build-server.sh` 不碰 web dist；**重建 dist 前 `mv` 旧目录出仓库**（沙箱拦批量删除）。
- **3000 归用户**：冒烟一律临时实例（`PORT=xxxx YUEDU_DATA_DIR=<副本> YUEDU_BOOK_DIR=data/sources/book-482 node apps/desktop/server-bundle.mjs`，后台跑、用完精确杀 pid，**禁 taskkill node.exe**）。
- 每轮小步提交；**行尾自检 `git diff --numstat`**（混合行尾文件经编辑 ⇒ 整文件被翻转，numstat 全文件 +/- 即翻转，按原行尾转回）。
- 提交**排除用户数据**：`data/sources/book-482/*.json` 的 ` M`、`tmp/*.mjs`、`.tmp-*/`。
- `server-bundle.mjs` 被 gitignore ⇒ bundle 产物 grep 用**稳定代码符号**（中文注释被 esbuild 去掉）。
- 测试：`npx tsx --test src/**/*.test.ts`（node test runner）；core 全量 >120s 用后台跑；判失败以**单包隔离复跑**为准。typecheck 报告要写明跑了哪几包。
- bash heredoc/-e 会吃反引号与反斜杠 ⇒ 复杂脚本落盘 `.mjs`/`.mts`；python heredoc `python - << 'PYEOF'` 最稳（写文件保 LF，原文件 CRLF 就保 CRLF）。
- **fetch 跨主机重定向会剥 Cookie**（fetch 规范，`#384`）；`/api/run` body 白名单：`{sourceId, action, keyword?, page?, filters?, id?, extra?, nextUrl?}`（新字段必须显式加进解构，否则静默丢弃）。
- 探针纪律：禁并行、真 CDP 鼠标、`NODE_OPTIONS=--no-network-family-autoselection`（#332 双栈 DNS）、hash 路由；详版见技能 `yuedu-ui-probe`。
- 批量跑源基线见技能 `yuedu-batch-baseline`；源诊断流程见技能 `legado-source-triage`。

## 4. 当前状态（2026-10-10 傍晚）

- 主线 Phase 1~8 全部交付；`#384`（gatekeeper 跨主机 302 两连坑）刚结案（提交 `e0fdac0`），**用户需重启 3000**。
- 用户侧实测问题（包子漫画 403/404）已归因：引擎缺陷已修；书架旧链 404 = 站点 slug 静默变更（`#385` 观察，用户删书重搜即可）。

## 5. 挂账任务（接手候选，详见 backlog.md）

| 编号 | 一句话 | 状态 |
|-|-|-|
| `#151` | gatekeeper 站点挑战自动解证；得间（腾讯 WAF）无放行通路 | ◐ 挂起等源修复 |
| `#316` | `apps/server` webdav-sync 用例并行抖动（单跑 12/12） | ⬜ 待办 |
| `#332` | 双栈 DNS + IPv6 出口不通 ⇒ undici 10s 超时（探针已带 `--no-network-family-autoselection` 规避） | ⬜ 用户侧修复 |
| `#354` | qyyuapi 五源：引擎面已修，剩混淆 sortUrl.js 登录态依赖（cache_api 共享作用域）+ 网络不稳 | ⬜ 等拍板 |
| `#383` | legado 引擎 URL 构造 `startsWith('@js:')` ⇒ 接 core `applyUrlRuleJs`（`#382` 同款中缀形态） | ⬜ 候选 |
| `#385` | 包子漫画各站书/章节 slug 静默变更 ⇒ 书架旧链 404 属站点侧 | ⬜ 观察，引擎无需动作 |

## 6. 接手/交还流程（两边都必须照做）

**接手后（Trae 侧）**：
1. 读本文档 + `backlog.md` + `MEMORY.md` 高频坑节；动手前先看对应 `notes-*.md` 是否已有结论。
2. 领编号：在 backlog 找候选号，做之前把条目抄进你自己的任务清单并声明「我在做 #xxx」。
3. 每轮小步提交（信息里带 `#编号` + 真跑过的数字）；改 core/服务端 ⇒ 重建 bundle 并在回复里写明「需重启 3000」。
4. 结案三步归档：project-status 加行 ⇒ backlog 条目移 done-index（带详版）⇒ logs 追加批次；当日在 `.workbuddy/memory/<日期>.md` 追加记录。

**交还回来（Trae → WorkBuddy）**：
1. 确保工作树干净（除用户数据）；未完成的事**必须已挂账进 backlog**（带编号），别留在聊天记录里。
2. 在 backlog §8「下一批顺序」补一行「Trae 交接回来：做到 #xxx 的哪一步、剩余是什么」。
3. 在 `.workbuddy/memory/<日期>.md` 追加「Trae 交接」段落：改动清单、验证结果、遗留风险。
4. 若改了服务端：确认 bundle 已重建，并明确告知「3000 需重启」。

## 7. 验证基线（交还时的最低门槛）

- `pnpm --filter @yuedu/core exec tsc --noEmit`（及改动到的包）= 0 错。
- 改动包测试全绿（core 当前 644/644 · rss 89/89 · legado 219/219）。
- 有行为变化的：真引擎临时实例冒烟（真数据 × 真语料），别只靠单测。
- 文档护栏：`pnpm check:docs`（live ≤5000 / logs ≤8000 非空白字符）。

## 8. 交接 / 交换提示词（长期协作，直接复制使用）

### 8.1 交给 Trae 开工时（用户 → Trae）

```
你在接手 F://yuedu_PC（Legado 兼容解析引擎，Electron+Web 共用一个 Fastify 服务）。
开工前必读，按序：
1. docs/live/handoff-trae-2026-10-10.md（交接协议：铁律/坑/流程/验证基线）
2. docs/live/backlog.md（编号唯一源；只做 §8 顺位指定的编号，或我点名的编号）
3. .workbuddy/memory/MEMORY.md 的「高频坑速查」节
纪律：不猜上游语义（读 F://legado 源码带行号引用）；缺陷先归因到类别再修整类；
每轮小步提交（信息带 #编号 + 真跑过的数字）；git diff --numstat 查行尾翻转；
提交排除 data/ 用户数据与 tmp/、.tmp-*/；改服务端后必须跑
sh apps/desktop/build-server.sh 并提醒我重启 3000。
本次任务：【在这里写编号 + 一句话，例如「做 #383，把 legado 引擎 URL 构造接 core applyUrlRuleJs」】
做完后按 handoff 第 6 节「交还流程」四条收尾，不要自己扩编号范围。
```

### 8.2 Trae 交还回来（用户 → WorkBuddy）

```
Trae 刚在 F://yuedu_PC 完成了一轮开发（编号 #xxx）并交接回来。
请按 docs/live/handoff-trae-2026-10-10.md 第 6 节「交还流程」验收：
1. git log 看它的提交（信息应含 #编号）；git status 确认工作树干净（data/ 除外）
2. backlog.md 确认条目状态已同步、未完成事项已挂账；§8 有没有补交接行
3. 复跑验证基线：改动包 typecheck + 测试单包隔离复跑；改了服务端则 bundle 是否已重建
4. 读 .workbuddy/memory/<当日>.md 的「Trae 交接」段，核对改动清单与遗留风险
发现不符的地方修掉并注明「验收修正」；完成后告诉我还需不需要重启 3000。
```

### 8.3 用户中转口令（双向通用，一句话版）

- 派活：`做 #xxx（编号），按 handoff 协议来` —— 编号是唯一指令源，别口头转述细节。
- 收回：`交接回来 #xxx，按 handoff 验收` —— 验收发现的问题直接修，不用再问。

## 9. 技能 / 工具能否被 Trae 复用？

**结论：可复用其「知识」，不可复用其「执行机制」。**

- WorkBuddy 技能 = 纯 Markdown 说明书（SKILL.md + 可选脚本），**没有运行时依赖**，
  Trae 直接当文档读即可，位置：
  - **用户级（本项目相关，全部在这里）**：`C://Users//SATAN//.workbuddy//skills//`
    - `legado-source-triage`（源诊断流程：清单→归因类别→修整类）★ 最常用
    - `yuedu-batch-baseline`（批量跑源基线：分段/心跳/看门狗纪律）
    - `yuedu-ui-probe`（真浏览器端到端探针套路与踩坑）
    - `legado-entity-contract`（从上游源码提取 TS 契约的方法）
    - `numbered-backlog-workflow`（编号挂账工作流，handoff 第 6 节的依据）
    - `tool-echo-integrity` / `pnpm-symlink-doctor`（排障类）
  - 项目级目录 `F://yuedu_PC//.workbuddy//skills//` 目前为空（项目级技能应放这里，随仓库走）。
- **Trae 侧建议做法**：把上述目录放进它的项目规则/上下文（Trae 的 rules 或 # 引用），
  指令 = 「做源诊断前先读 legado-source-triage/SKILL.md 并照做」。SKILL.md 自包含，
  不依赖 WorkBuddy 运行时。
- **工具层**：技能里引用的命令（pnpm / tsx / curl / node）都是仓库自带或系统已有的，
  Trae 直接执行即可；WorkBuddy 特有的 MCP 工具（sheetagent 等）与本项目无关，可忽略。
- **memory 层**：`.workbuddy/memory/`（MEMORY.md + 每日 log）就是给任何 AI 看的纯文本，
  Trae 必须同样遵守「当日追加」纪律（见 handoff 第 6 节）。
