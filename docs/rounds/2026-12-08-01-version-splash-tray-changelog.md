# 2026-12-08 · 版本号可见性 + CHANGELOG 改名 + 本地打包（#1004）

## 1. 启动界面显示版本号

`splash`（`data:` 内联页）原来只有标题与进度条。改成 `splashHtml(version)` 函数，
`createSplash()` 里取 `app.getVersion()` 注入 ⇒ 标题下方一行 `v1.0.26120701`（11.5px、灰蓝）。
与「设置 · 关于」「托盘菜单」**同一来源**，不会三处不一致。

## 2. 托盘菜单：版本号移到顶部

`desktop-lib.js` 的 `versionItem()` 由「末尾 + 分隔线在前」改为「**最前 + 分隔线在后**」；
两种形态（客户端 / `--server-only`）都置顶。用例同步改成断言 `m[0].id === 'version'` 且 `m[1]` 是分隔线，
`desktop-lib` **56/56**。

## 3. `CHANGELOG.public.md` → 公开树里叫 `CHANGELOG.md`

- `scripts/build-public-tree.mjs`：`EXCLUDE` 增加 `CHANGELOG.public.md`（本地源文件不出仓），
  `KEEP` 增加 `['CHANGELOG.public.md', 'CHANGELOG.md']`（与 `docs/README.public.md → docs/README.md` 同一套路）；
- 关于页「更早的记录」链接改指 `…/blob/main/CHANGELOG.md`。

**校验**（public 快照 `62a2136` 之后的推送，第 3 次才成功——代理 502 老问题）：

```
raw.githubusercontent.com/ursatan/yuedu_PC/main/CHANGELOG.md        → HTTP 200（含 1.0.26120701）
raw.githubusercontent.com/ursatan/yuedu_PC/main/CHANGELOG.public.md → HTTP 404（旧名已消失）
```

## 4. 日终流程修正：本地也要出 zip

`docs/live/notes-eod.md` 新增 **§5.5 本地打包出 zip**：

```
ELECTRON_MIRROR=… ELECTRON_BUILDER_BINARIES_MIRROR=… \
pnpm --filter @yuedu/desktop exec electron-builder --win --config.directories.output=release-<版本>
→ release-<版本>/YueDu-<版本>-win.zip（≈112MB）
→ pnpm check:release 复核
→ release-* 只留最近三个
```

并写明「本地打包 ≠ 替代 CI」：本地留档 + CI 出 Release 两件事都要做。

**本轮补跑**（补 12-07 缺的本地包）：`release-1.0.26120701/YueDu-1.0.26120701-win.zip` **113M** ✅；
`pnpm check:release` ✅ 干净。

## 5. 未完成

旧 `release-*` 目录仍删不掉：`app.asar` 报「正由另一进程使用」，重命名也「访问被拒绝」，
但 `Get-Process` / `Get-CimInstance Win32_Process` 都查不到对应进程（疑似索引器或安全软件持有句柄）。
待应用/索引器释放后再删，当前 `release-*` 共 7 个（目标留 3 个）。

## 6. 门禁

web typecheck 0 · web 用例 **801/801** · desktop-lib **56/56** · 构建 46s · `web-dist` 已同步。
