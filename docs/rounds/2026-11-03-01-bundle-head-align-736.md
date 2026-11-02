# 2026-11-03-01 · #736 bundle 与 HEAD 对齐（吃进 edaac9a 镜像兜底）

**日期**：2026-11-03
**编号**：`#736`（`node scripts/rounds-index.mjs --next` 取号）
**改动面**：`apps/desktop/server-bundle.mjs`、`apps/desktop/web-dist/**`（gitignore 产物）+ 本 rounds 文件
**未动**：3000 进程 · 任何他人进程 · 源码 · exe

## 0. 结论

| 事项 | 结果 |
|---|---|
| 工作树 | **无未提交源码改动**；仅未跟踪 `tmp/**`、根目录 `tmp-db.mjs`/`tmp-db2.mjs`、`data/kv.json.bak718` |
| HEAD | `edaac9a`（`feat(#732): 外链脚本改为网络优先+镜像兜底，连续失败提示手动下载`） |
| 旧 bundle | `20,282,522 B` / `2026-11-02 23:48:40`（Movieffm 镜像在途改动的**中途快照**） |
| 新 bundle | `20,282,538 B` / `2026-11-03 00:18:59` / SHA256 `5F0430F4…8E48`（+16 B） |
| 前端 | `edaac9a` 的 web 改动（`ops-api.ts` / `SettingsView.vue`）已在 23:48 那次构建中；本次未再改源码，`apps/web/dist` 与 `apps/desktop/web-dist` 哈希一致（`17B8B2A3…CB96`），已重新同步 |
| 冒烟 | 端口 `3596`：装载 `763` 源；`/api/sources` → `total=764`；`/api/diag` 含 `jslibHints`（空数组）；跑完即停、端口已释放 |
| 用户需做什么 | 重启一次 `start-server.bat`（关窗再开） |

## 1. 重打

```powershell
pnpm --filter @yuedu/desktop build:server   # → build-server.mjs → esbuild → patch-bundle 3/3
pnpm --filter @yuedu/desktop run prep-dist  # web-dist 同步（内容未变）
```

## 2. 符号校验（`[regex]::Matches`）

| 符号 | 命中 |
|---|---|
| `normalizeNavUrl` | 4 |
| `openVerification` | 9 |
| `detectWafHit` | 2 |
| `requestVerificationCode` | 2 |
| `jslibHints` | 1 |
| `readJsMirror` | 13 |
| `YUEDU_JSLIB_MIRROR` | 3 |

## 3. 冒烟（端口 3596）

```
[yuedu] 源库：F:\yuedu_PC\data\yuedu.db（763 条 · 回收站 0 条）；本次装载 763 条；引擎：legado, maccms, rss, demo
[yuedu] server listening on http://127.0.0.1:3596
```

- `/api/sources` → `total=764`、`sources=764`（763 库内源 + demo）
- `/api/diag` → 存在 `jslibHints` 字段，当前 `length=0`（本机暂无连续失败的外链脚本）
- 结束后 `Stop-Process` 并确认 3596 已释放；未触碰 3000 进程

## 4. 风险

- 未在 3000 实跑（按边界不重启用户服务）；#732 的「网络优先 → 镜像兜底 → 阈值提示」需重启后实站回归。
- `release-b729/YueDu-portable.exe` 未更新（仅 Web 使用，无影响）。
