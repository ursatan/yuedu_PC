# 「日终总结」固定流程（用户 2026-12-06 命名 · 一次说这四个字就跑全套）

> 口令：**做日终总结**。
> 本文件是**唯一入口清单**；细则分别落在 `notes-release.md`（发版/CI）与 `dev-plan.md`（发版检查清单、版本号规则）。
> 这两份不再各自维护"今天该做什么"——有冲突以本文件顺序为准。

## 0. 前提

- 只有在**代码已改完、能构建、用户已验收（或明确说可以发）**时才执行；
- 全程在 `F:\yuedu_PC`；`data/`、`TVBox/`、`tvbox-assets/`、`yuedu.db`、`browser-profiles` **一律不清理**；
- 步骤失败**就地停下**并报告，不跳过、不"下次再说"。

## 1. 版本号（第三步才动）

`apps/desktop/package.json` 的 `version` → `<MAJOR>.<MINOR>.<YYMMDD><NN>`：

| 位 | 何时变 |
|---|---|
| `MAJOR` | **仅不向后兼容**（数据迁移 / 契约破坏 / 形态根本改变）⇒ 必须用户拍板 |
| `MINOR` | **仅能力线级新增**（新引擎 / 新平台 / 新分发）⇒ 必须用户拍板 |
| `YYMMDD+NN` | 每次发版**必变**；当天第 1 版 `01`，同日第 2 版 `02`，跨天换日期、不回零 |

## 2. 文档收口（发版前）

| # | 文件 | 判据 |
|---|---|---|
| 1 | **关于页 `CHANGELOG`**（`apps/web/src/views/SettingsView.vue`） | 补当天一条；**没有例外**（没内容也要确认看过） |
| 2 | `README.md` | 公开能力 / 发布方式 / 版本规则有变化才改，无变化跳过 |
| 3 | `NOTICE.md` | 许可、合规、产物与校验口径有变化才改，无变化跳过 |
| 4 | `CHANGELOG.public.md` | 顶部补 `## <版本>（<日期>）` + `- ` 要点（**Release 正文的唯一来源**，缺了 CI 会失败） |
| 5 | `docs/rounds/<date>-<seq>-<#issue>-eod.md` | **日终文档**：当日各轮要点 + 门禁数字 + 遗留项 |
| 6 | `docs/live/*`（按需） | `backlog.md` 勾掉已完成、`project-status.md` 更新进度指标 |

> 版本号构建期注入（`vite.config.ts` 读 `package.json`），**改了版本必须重建前端**——`prepare-dist` 每次都会重建，正是防旧 dist 被原样拷走。

## 3. 门禁（必须全绿再往下）

```bash
pnpm -r typecheck            # 0 错误
pnpm --filter @yuedu/web test   # 前端用例（当前 800）
pnpm -r test                 # 已知 9 条环境失败（禁 spawn curl）除外
node scripts/docs-size.mjs   # 文档体积（当前 639 / 超标 0）
```

## 4. 产物（本地构建三件套）

```bash
node apps/desktop/build-server.mjs                      # 后端 bundle（17.8MB；batch-child 补丁 6 处）
YUEDU_RELEASE=1 node apps/desktop/prepare-dist.mjs      # 发布模式产物（重建前端 + 不拷源）
pnpm check:release                                      # 必须 exit 0（产物里不许有任何源）
```

`pnpm check:release` 失败 = **停**（历史上它抓到过带 477 个源的包）。

## 5. 推仓库（公开快照）

```bash
TREE=$(node scripts/build-public-tree.mjs main)
git branch -f public $(git commit-tree "$TREE" -m "chore: 公开快照 <版本>")
git push --force origin public:main
```

- 公开树是**无历史单提交快照**，不带 `data/`、不带源、不带私货；
- 本机 `git push` 偶发 `CONNECT tunnel failed 502`（代理）：可用 GitHub Contents API 改单文件，
  或等网络恢复后重推；**本地 `public` 落后不影响远端**。

## 5.5 本地打包出 zip（**12-08 修正：必须有**）

用户 2026-12-08：「最近两次发版只在 GitHub 生成了 zip，本地没有」⇒ 流程补回**本地打包**，
产物同时留档（不依赖 CI 是否成功，也方便离线分发）：

```bash
ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/ \
ELECTRON_BUILDER_BINARIES_MIRROR=https://npmmirror.com/mirrors/electron-builder-binaries/ \
pnpm --filter @yuedu/desktop exec electron-builder --win --config.directories.output=release-<版本>
```

- 镜像前缀是**必须**的（直连会在辅助资源上 `HTTP 502`）；
- 产物：`apps/desktop/release-<版本>/YueDu-<版本>-win.zip`（≈112MB）+ win-unpacked；
- 打包后立刻 `pnpm check:release` 复核一次产物目录（CI 里跑的是同一脚本，但本地这一步是「我手里这份」）；
- 收尾：`release-*` **只留最近三个**（删之前确认没有正在运行的旧版占用 `app.asar`，否则 EBUSY）。

## 6. 出包 + 挂 Release：**CI 全自动**（`#970` 定稿）

```bash
git tag v<版本> && git push origin v<版本>
```

- CI（`.github/workflows/release.yml`，`windows-latest`，**不需要 secret**）自动：
  `Verify version`（tag 必须 == `package.json`）→ `build-server` → `prepare-dist` → `check-release` →
  `electron-builder` → artifact（7 天）→ **GitHub Release**（tag / 标题 / 自动 notes）；
- **先推快照、再打 tag**（tag 必须落在快照提交上）；
- 验证用 **dry-run**：Actions → `release` → Run workflow（`dry_run` 默认 true）⇒ 只出 artifact、不发 Release。

> ⚠️ 与 §5.5 的关系：**本地打包 ≠ 替代 CI**。本地留档 + CI 出 Release 两件事都要做；
> 只有 CI 不可用时，才把本地 zip 手动挂到 Release（见 §8）。

> 回答用户常问：**"release 还是我们自己生成推 GitHub 吗？"**
> 不是。从 `#970` 起，**本地只升版本 + 推快照 + 打 tag**，出包与挂 Release 全在 GitHub Actions。
> 只有 CI 不可用时才走 `notes-release.md` 的「回退（本地出包）」并人工挂 zip。

## 7. 收尾

- 确认 Release 里 `YueDu-<版本>-win.zip` 存在、文件名用展示版本（不补位）；
- 本地 `release-*` **只留最近三个**，多余的删掉；
- 把本轮结果写进 `docs/rounds/...-eod.md`（含 Release 链接与产物大小）；
- 若前两位版本号变过，在此文档与 rounds 里各记一句"经用户拍板"。

## 8. 回退预案（CI 挂 / 网络不通）

```bash
node apps/desktop/build-server.mjs
YUEDU_RELEASE=1 node apps/desktop/prepare-dist.mjs
pnpm check:release
ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/ \
ELECTRON_BUILDER_BINARIES_MIRROR=https://npmmirror.com/mirrors/electron-builder-binaries/ \
pnpm --filter @yuedu/desktop exec electron-builder --win --config.directories.output=release-<版本>
```

再把 zip 人工挂到 GitHub Release（tag `v<版本>`）。镜像前缀是必须的（直连会在辅助资源上 502）。
