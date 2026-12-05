# 2026-12-05-01 · `#963` 2026-12-05 收口：发布流程固化 + README/NOTICE 更新 + GitHub Releases 落地

> 用户要求：① 更新 README.md / NOTICE.md；② 确认 release 是否推了 GitHub Release；③ 此后每次「更新文档→重打→推仓→推 GitHub→日终」
> 这套流程都要更新「设置 · 关于页」与 README/NOTICE（无变化可跳过）；④ 按新流程完整再跑一遍。

## 1. 先回答问题：昨天**没有**推 GitHub Release

`#962` 的推送只是 `public` 快照分支（`git push --force origin public:main`）——
GitHub 仓库的 **Releases 页面是空的**，zip 只存在于本地 `apps/desktop/release-1.0.26120501/`。
本轮补齐：**已创建 `v1.0.26120502` Release 并上传 `YueDu-1.0.26120502-win.zip`**（含正文要点）。

## 2. 流程固化（用户 2026-12-05 定的固定动作）

写进 `docs/live/dev-plan.md` §「★ 发版/收工固定动作」：

1. **「设置 · 关于页」**：`CHANGELOG` 补当天一条；版本构建期注入 ⇒ 改 `package.json` 必须重建前端；
2. **`README.md`**：能力/发布方式/版本号规则有变化则更新（无变化跳过）；
3. **`NOTICE.md`**：许可、合规、发布产物与校验口径有变化则更新（无变化跳过）；
4. **GitHub Releases**：推 `public` 快照 **≠** 发版 —— 还要挂 `YueDu-<版本>-win.zip`（tag `v<版本>`）；
5. 日终文档收口 `docs/rounds/<date>-<seq>-<#issue>-eod.md`。

## 3. 本轮文档更新内容

| 文件 | 改动 |
|---|---|
| `README.md` | 新增「发布版本」节：Releases 分发（仅绿色 zip）/ 版本号规则 `1.0.<YYMMDD><序号>` 三处一致 / 发布包不含源 / `--server-only` 形态 |
| `NOTICE.md` | 新增「发布产物与校验」节：发布模式构建、`pnpm check:release` 判据（产物无源文件而非全文搜字段）、空库自建、不含 `data/seed`/`jslib-mirror`/`*.db` |
| 设置 · 关于页 | `CHANGELOG` 增加 `2026-12-05`：正式版改由 GitHub Releases 分发 + 发布前自动校验 + README/NOTICE 补齐 |
| `docs/live/dev-plan.md` | 新增「发版/收工固定动作」五条 |

## 4. 发布

- 版本 **1.0.26120502**（同日第二版），三处一致（package.json / 关于页注入 / zip 名）；
- `build-server` → `YUEDU_RELEASE=1 prepare-dist`（重建前端 2m8s）→ `check:release` **exit 0**；
- `electron-builder`（npmmirror 镜像）→ `release-1.0.26120502/YueDu-1.0.26120502-win.zip`；
- `public` 快照重新生成并 force push；`v1.0.26120502` Release 挂 zip。

## 5. 遗留

- 旧 release 目录清理仍被 `safe-delete` 钩子 fail-closed 拦住（trash 失败即拒删）：
  目前保留 `26120302 / 26120401 / 26120501 / 26120502` 四个，需手动删最旧一个。
