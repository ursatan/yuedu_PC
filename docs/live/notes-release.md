# 正式发版流程（`#970`，2026-12-06 定稿）

> 全流程入口是 [`notes-eod.md`](notes-eod.md)（口令「做日终总结」）；本文件只细化**发版/CI** 这一段。

> **唯一正式的对外发版路径**：本地只负责「升版本 + 推快照 + 打 tag」，出包与挂 Release 全在 CI 完成。
> 工作流：`.github/workflows/release.yml`（`windows-latest` · `permissions: contents: write` · **不需要任何 secret**）。

## 三步

| # | 动作 | 命令 / 判据 |
|---|---|---|
| 1 | 升版本 | `apps/desktop/package.json` → `1.0.<YYMMDD><NN>`（同日第二版 `NN=02`；三处一致见 `dev-plan.md` §版本号规则） |
| 2 | 推公开快照 | `TREE=$(node scripts/build-public-tree.mjs main)` → `git branch -f public $(git commit-tree "$TREE" -m "chore: 公开快照 <版本>")` → `git push --force origin public:main` |
| 3 | **打 tag 并推** | `git tag v1.0.2612xxxx && git push origin v1.0.2612xxxx` ⇒ 触发 CI |

## 版本号：前两位也有规则

`<MAJOR>.<MINOR>.<YYMMDD><NN>`，例 `1.0.26120502`：

| 位 | 何时变 | 说明 |
|---|---|---|
| `MAJOR`（现 `1`） | **仅不向后兼容时 +1** | 用户数据需迁移（DB schema 破坏性变更）、备份/源规则契约不兼容、产品形态根本改变。日常功能/修复**永不**动它 |
| `MINOR`（现 `0`） | **能力线级**新增才 +1 | 新增一整套引擎 / 新平台形态（如 Android 端）/ 新分发形态；单批功能不算 |
| `YYMMDD+NN` | **每次发版必变** | 每天 `01` 起，同日第二版 `02`；跨天换日期；前两位升级时它照常生成，不回零、不复用 |

- 前两位变更**必须用户拍板**并记入当轮 rounds（它会改变外部对版本的认知）；
- 示例：新增 Android 端能力线 ⇒ `1.1.26121001`；破坏性数据迁移 ⇒ `2.0.26121001`。

配套（发版当轮必做）：关于页 `CHANGELOG` 补一条；README / NOTICE 有变化才改；日终文档收口。

## Release 正文口径（用户 2026-12-08 定稿）

**唯一来源 = `CHANGELOG.public.md` 里对应版本的小节**；CI 用 `scripts/release-notes.mjs` 抽出来当正文
（`body_path: release-body.md`），并保留 `generate_release_notes` 以自动附 **Full Changelog** 链接。

模板（脚本产出，勿手写）：

```
## 本版要点（YYYY-MM-DD）

- 要点 1
- 要点 2
…

## 说明

- 版本号规则：`1.0.<YYMMDD><两位序号>`；本包 `<版本>`
- **不含任何源**：源须自行导入，首次启动自动创建空库
- Windows x64 绿色包（免安装）：解压运行 `YueDu.exe`；`YueDu.exe --server-only` 为纯服务端形态
- 产物由 CI 构建：`pnpm install` → `build-server.mjs` → `prepare-dist.mjs` → `electron-builder`
```

⇒ **发版前置条件**：`CHANGELOG.public.md` 必须已有 `## <版本>（<日期>）` 且有 `- ` 要点；
否则 `release-notes.mjs` 直接报错退出（CI 会在 `Verify version` 之后那一步失败，不会发出一个没有要点的 Release）。

## CI 做了什么

```
pnpm i --frozen-lockfile
→ Verify version        # tag 必须 == package.json version，否则直接失败
→ node apps/desktop/build-server.mjs
→ YUEDU_RELEASE=1 node apps/desktop/prepare-dist.mjs
→ node scripts/check-release-clean.mjs   # 产物必须无源，否则失败
→ npx electron-builder --win --config.directories.output=release-ci
→ upload-artifact（yuedu-<版本>-win，保留 7 天）
→ softprops/action-gh-release（tag v<版本>、标题 YueDu <版本>、自动 notes + 本版要点）
```

## 先 dry-run 验证

Actions → `release` → **Run workflow**（`dry_run` 默认 `true`）⇒ 只出 artifact、**不发 Release**。
确认 windows runner 上 electron-builder 正常后再打正式 tag。

## 已知坑

- **tag 与 `package.json` 不一致** ⇒ `Verify version` 失败（设计如此，防「三处不一致」）；
  手动触发时 tag 输入留空 = 跳过校验、直接按 `package.json` 打包（dry-run 用这个）；
- 公开树是**无历史单提交快照**，tag 必须打在快照提交上（先推快照再打 tag）；
- 本机 `git push` 走代理偶发 `CONNECT tunnel failed 502`：可改用 GitHub Contents API 单文件更新，
  或等网络恢复后 `git push --force origin public:main` 对齐（本地 `public` 落后不影响远端）。

## 回退（CI 不可用时）

按 `dev-plan.md` §「发版检查清单」本地出包：
`node apps/desktop/build-server.mjs` → `YUEDU_RELEASE=1 node apps/desktop/prepare-dist.mjs` → `pnpm check:release`
→ `pnpm --filter @yuedu/desktop exec electron-builder --win --config.directories.output=release-<版本>`，
再人工把 zip 挂到 GitHub Release（tag `v<版本>`）。
