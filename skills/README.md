# `skills/` — 项目级公共技能（多 Agent 平台共享）

> 2026-10-18 从 `.workbuddy/skills/` 迁到这里（用户要求：作为**公共文件夹**）。
> 这些技能是 `yuedu_PC` 项目**自己沉淀的工作流**，不依赖任何单一 Agent 平台。

## 技能清单

| 技能 | 用途 | 何时用 |
|---|---|---|
| `legado-source-triage` ★ | Legado 书源实测报错的**固定诊断流程** | 源报错、解析失败、要修某个源时 |
| `yuedu-batch-baseline` | 跑全量书源基线的套路与纪律 | 跑基线、实测一批源、做回归护栏 |
| `yuedu-ui-probe` | 真浏览器端到端探针的套路与踩过的坑 | 验 UI、验内嵌浏览器、写探针 |
| `legado-entity-contract` | 把上游 Kotlin 实体逐条提取为 TS 契约 | 加字段、对契约、防猜测 |
| `numbered-backlog-workflow` | 把散落的待办收敛成带编号的清单 | 挂账、清理支线、报编号 |
| `tool-echo-integrity` | 工具回显出现「命令与输出拼贴/矛盾」时的处置 | 怀疑工具输出不真实时 |
| `pnpm-symlink-doctor` | pnpm 报 "Cannot find module" 时的修复 | 依赖链接坏了的症状 |
| `site-recon` | 站点结构勘察（分页/字段/CDN） | 接手一个新站点时 |
| `image-decode-rule-gen` | 图片解码规则生成 | 图片类书源 |
| `impeccable` / `grill-me` / `agent-browser` / `agent-team-orchestration` / `self-improving-agent` | 通用能力（上游/公共） | 按各自说明 |

> 2026-11-25 移除：`frontend-design`（与 Trae 官方插件重复）、`dev-expert`（已由用户级新版取代）、
> `html-prototype-screenshots`（空目录）。`frontend-design` 的来源说明仍保留在 `impeccable` 的 NOTICE 内。

★ = 本项目最常用、踩坑最多的四个。

## 怎么用

每个技能是一个目录，入口是 `SKILL.md`（里面有触发条件、步骤、判据、坑）。
**读法**：`cat skills/<name>/SKILL.md`，按里面的步骤做，不要凭记忆跳步。

## ⚠️ 平台路径差异（重要）

- **WorkBuddy**：项目级技能默认发现路径是 `{workspace}/.workbuddy/skills/`。现已迁到仓库根 `skills/`
  ⇒ 若要在 WorkBuddy 里继续自动加载，请在「设置 → Agent → Skills」里把项目技能目录指向 `F:\yuedu_PC\skills`，
  或建一个符号链接 `mklink /D .workbuddy\skills F:\yuedu_PC\skills`。
- **其它平台**（Trae / Cursor / 自建 agent）：直接读 `skills/<name>/SKILL.md` 即可，无路径依赖。

## 新增技能

1. `mkdir skills/<name>` + 写 `SKILL.md`（必须含：触发条件 / 步骤 / 判据 / 坑）；
2. 在上表登记一行；
3. 提交（git 跟踪，多平台立即可见）。
