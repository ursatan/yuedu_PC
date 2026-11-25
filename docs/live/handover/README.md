# 多 Agent 交接总入口（Handover Hub）

> **这是任何 Agent 平台接手 `yuedu_PC` 的第一站**（WorkBuddy / Trae / Cursor / 自建 agent 通用）。
> 目标：**3 分钟内**知道「项目是什么、先读什么、第一条命令是什么、最容易踩什么坑」。
> 维护约定：本文件**只做入口与索引**，不复制其它文档的内容（内容变了这里不会漂）。

---

## 0. 项目一句话

插件式解析引擎（**Legado 书源 / AppleCMS 影视 / RSS 订阅**）；**Electron 桌面端与 Web 自托管共用一个
Fastify 服务**（3000 端口归用户，服务端**无热更新**）。TS / Node ≥22 · Vue 3 · Fastify · pnpm。
本地 git（**无远端**）；参考源码 `F:\legado`（Kotlin/Android，**只读**，一切语义以它为准）。

---

## 1. 必读顺序（按编号来，不要跳）

| # | 读什么 | 拿到什么 | 耗时 |
|---|---|---|---|
| 1 | **本文 §3 环境硬约束** | 不踩「重启没生效 / 跑在用户数据上」这类事故 | 1 min |
| 2 | [`../memory.md`](../memory.md) | **四条铁律** + 高频坑速查（违反代价最高） | 3 min |
| 3 | [`../backlog.md`](../backlog.md) 表头 + §8 | **编号唯一源**：还剩什么、下一批做什么、下一可用号 | 2 min |
| 4 | [`../project-status.md`](../project-status.md) | 当前状态、近期已完成、里程碑 | 2 min |
| 5 | [`../../README.md`](../../README.md) | 文档总索引、目录结构、常用命令 | 2 min |

读完这 5 步就能开工。**要跑起来/查命令/查环境陷阱** ⇒ [`../handover-manual.md`](../handover-manual.md)。

---

## 2. 文档地图（哪个文档管什么，别再问）

| 想知道 | 去看 | 注意 |
|---|---|---|
| 报任务编号 / 挂账 / 还剩什么 | **`../backlog.md`** | **编号唯一源**，不要自建清单 |
| 当前状态 / 主线顺位 | `../project-status.md` | 待办不在这里 |
| 铁律 / 偏好 / 术语 / 常量 | [`../memory.md`](../memory.md) 或 [`../../archive/memory/MEMORY-snapshot-20261018.md`](../../archive/memory/MEMORY-snapshot-20261018.md)（旧记忆，已归档） | 长期约束 |
| 每天做了什么 | [`../../memory/YYYY-MM-DD.md`](../../memory/) | append-only |
| 跑起来 / 命令 / 环境陷阱 / SOP | [`../handover-manual.md`](../handover-manual.md) | 自举手册 |
| 换 WorkBuddy 账号 | [`../agent-handover.md`](../agent-handover.md) | 含「第一句话」台词 |
| 外部平台（Trae 等）历史交接 | [`platforms/trae-2026-10-10.md`](platforms/trae-2026-10-10.md) | 已归档，仅作史实 |
| 架构决策 / 方向评估 | [`../../ref/architecture-audit-2026-10-17.md`](../../ref/architecture-audit-2026-10-17.md) · [`../../ref/direction-eval-2026-10-18.md`](../../ref/direction-eval-2026-10-18.md) | 规划在 [`../../ref/roadmap-2026-10-18.md`](../../ref/roadmap-2026-10-18.md) |
| 某个专题的深度笔记 | [`../agent-notes.md`](../agent-notes.md) → 14 篇 `notes-*.md` | 按主题查 |
| 工作流技能（诊断/基线/探针…） | [`../../skills/`](../../skills/) | 每个技能一个 `SKILL.md` |

---

## 3. ⚠️ 环境硬约束（违反 = 事故，逐条有血的教训）

1. **3000 无热更新**：只改前端 ⇒ `pnpm --filter @yuedu/web build` 重建 dist、**不用重启**；
   改 `core`/`engine-*`/`apps/server` ⇒ `sh apps/desktop/build-server.sh` **重打 bundle + 告知用户重启**。
   ★ 判据：grep bundle 里本轮新符号（"补丁完成" ≠ 含最新改动）。
2. **3000 归用户**：冒烟一律起**临时实例**（换端口 + `YUEDU_DATA_DIR` 副本，源库随 `yuedu.db`），
   **禁 `taskkill node.exe`**（按 PID 杀）；副本冒烟 finally 不要 `rmSync`。
3. **改源走 `PUT /api/sources/:id`（传完整 raw）**：立即生效 + 自动落盘、免重启；
   直接改 `data/imported-sources.json` 会被运行中实例的内存态覆盖（修复白丢）。
4. **不猜不虚构**：字段/数量/默认值必须读源码逐条确认；判「站点侧问题」前必须**引擎内复现**。
5. **兜底必须留痕**：`catch` 必须 `warnOnce`/可观测；静默兜底是「形同问题反复出现」的温床。
6. **文档体积口径**：`pnpm check:docs`（live 5000 字符）；超标先压缩已归档行，不要新增豁免。

---

## 4. 接手后第一条命令（查上一个平台有没有留半成品）

```bash
export PATH="/usr/bin:/bin:$PATH"; cd /f/yuedu_PC
git log --oneline -5        # ① 上次提交到哪
git status --short          # ② 有没有未提交的半成品（含 data/ 的运行时改动）
git stash list              # ③ 有没有被暂存的半成品
ls -t tmp/ 2>/dev/null | head -5   # ④ 最近的调试产物
```

★ **永远先查残留再开工** —— 历史上出现过「上一个账号被 429 打断，半成品躺在工作区，
下一个账号照着提交记录继续，把半成品当成已完成」。

---

## 5. 交接前必须做的事（你要离开时）

- [ ] 工作区干净（或把半成品写进 `docs/rounds/<日期>-*.md` 并说明）；
- [ ] `docs/live/backlog.md` 已更新（新任务挂账、完成的标记 ✅）；
- [ ] `docs/live/project-status.md` 的「已完成」表加了一行；
- [ ] `docs/rounds/` 追加了本轮记录；
- [ ] 若改了服务端：bundle 已重打 + **明确告知用户需要重启 3000**；
- [ ] 小步提交，commit message 带编号与判据。

---

## 6. 常见问题 30 秒版

| 症状 | 先查 |
|---|---|
| 重启后代码没生效 | bundle 没重打（见 §3.1） |
| 服务卡离线 / 全页冻结 | `data/stall-report.log`；L1 求值同步阻塞家族（见 direction-eval §1） |
| 目录 0 章 | `ruleBookInfo.tocUrl` 非空且 ≠ bookUrl（引擎会单独抓它当目录页） |
| 源改了不生效 | 走了 `PUT /api/sources/:id` 吗？（见 §3.3） |
| 「打开登录窗要试几次」 | profile 单例锁 ⇒ `acquireLocks` 按 key 串行化（已修，见 notes-desktop） |
