# 2026-11-02-15 · #729 重打桌面服务 bundle + 重打 portable exe

**日期**：2026-11-02
**编号**：`#729`（`node scripts/rounds-index.mjs --next` 取号）
**改动面**：仅产物重建（`apps/desktop/server-bundle.mjs` / `apps/desktop/web-dist/**` / `apps/desktop/release-b729/**`）+ 新增本 rounds 文件
**未动**：`docs/live/backlog.md` · `data/**` · 用户 3000 端口进程 · 他人临时诊断进程 · 源码

## 0. 结论

| 事项 | 结果 |
|---|---|
| 重打原因 | 旧 bundle（2026-11-02 17:43:22）早于 `192e221`(#721~#723)、`f9423a6`(#725)、`ce83ea4`(#726)、`a6629b8`(#727)；旧 exe（20:20:08）早于 `a6629b8` |
| 新 bundle | `20,255,782 B` / `2026-11-02 20:42:47` / SHA256 `0037BCFB…8E32`（旧 `20,234,367 B` / 17:43:22） |
| 新 exe | `F:\yuedu_PC\apps\desktop\release-b729\YueDu-portable.exe` · `81,144,444 B` · `2026-11-02 20:52:51` |
| 符号校验 | 全部命中，无 0 项（见 §3） |
| 冒烟 | 临时端口 `3590`，源库装载 `763` 条，`/api/sources` 返回 `764` 条，随即结束该进程 |
| 前端产物 | `pnpm --filter @yuedu/web build` 重建（吃掉 #726 的 web 改动），`apps/web/dist` = `apps/desktop/web-dist` = exe 内 `web-dist`（`index.html` SHA256 一致） |
| exe 内 bundle | `app.asar.unpacked/server-bundle.mjs` 与第 2 步产物**字节数 + SHA256 完全一致** |
| 需要用户重启 | **是**。3000 端口进程未被触碰；用户自行重启后才会加载新 bundle |
| 提交 | 本 rounds 文件按路径显式 `git add`，不 amend、不 push；产物被 `.gitignore` 忽略，未 `git add` |

## 1. 基线确认

```
HEAD a6629b8 feat(#727): java.getVerificationCode 改为真浏览器人工输入 + Cookie 回收
     20a3407 docs(#728) · ce83ea4 feat(#726) · f9423a6 feat(#725) · 192e221 feat(#721,#722,#723)
```

`git status` 只有 `data/kv.json.bak718` 与 `tmp/probe*.mjs` 等未跟踪文件，**无在途源码改动**，不存在把别人改动带进产物的风险（未提交任何他人改动）。

## 2. 重打 bundle

```powershell
# apps/desktop/package.json: "build:server": "node build-server.mjs"
pnpm --filter @yuedu/desktop build:server
```

- esbuild → `apps/desktop/server-bundle.mjs` → `patch-bundle.mjs` 补丁 `3/3 处`
- 产物：`20,255,782 B`（`19.3MB`）/ `2026-11-02 20:42:47`

## 3. 符号校验（新 bundle，`Select-String` 计数）

| 提交 | 符号 | 命中 |
|---|---|---|
| #727 | `verify-code` | 9 |
| #727 | `requestVerificationCode` | 2 |
| #727 | `openAuxTab` | 2 |
| #727 | `getVerificationCode` | 24 |
| #725 | `isLoginHeaderSite` | 7 |
| #725 | `siteDomainOf` | 5 |
| #725 | `regexGetElements` | 7 |
| #725 | `allInOne`（`: allInOne` 列表全匹配） | 5 |
| #721 | `groupRefValue` | 5 |
| #722 | `[@webjs degraded]` | 1 |

> 首次用 `Select-String -SimpleMatch -AllMatches` 统计全为 0（该组合不生效，`-AllMatches` 只对正则管用），改用 `[regex]::Matches(Raw, Escaped)` 复核如上，属工具误报而非产物缺代码。

## 4. 冒烟启动（临时端口 3590）

```powershell
$env:PORT='3590'; node apps/desktop/server-bundle.mjs
```

关键日志：

```
[yuedu] 源库：F:\yuedu_PC\data\yuedu.db（763 条 · 回收站 0 条）；本次装载 763 条；引擎：legado, maccms, rss, demo
[yuedu] 已恢复 24 个源的登录 Cookie
[yuedu] server listening on http://127.0.0.1:3590
```

`GET /api/sources` → `764` 条（763 库内源 + demo 引擎演示源）。结束后该进程已退出、3590 已释放；**未触碰 3000 端口进程与任何他人临时进程**。

## 5. 前端产物 + 打包 exe

```powershell
pnpm --filter @yuedu/web build          # apps/web/dist 重建（#726）
pnpm --filter @yuedu/desktop run prep-dist   # 拷 dist → apps/desktop/web-dist
pnpm --filter @yuedu/desktop exec electron-builder --win portable --config.directories.output=release-b729
```

- 用**新输出目录** `release-b729`，未复用 `release` / `release-b721`，未出现 `EBUSY: app.asar`
- exe：`apps/desktop/release-b729/YueDu-portable.exe` · `81,144,444 B` · `2026-11-02 20:52:51`
- 前后对比：旧 `release-b721/YueDu-portable.exe` `81,140,239 B` / 20:20:08 → 新包大 `4,205 B`

## 6. exe 内容校验

| 项 | 结果 |
|---|---|
| `app.asar.unpacked/server-bundle.mjs` 字节数 | `20,255,782`（与 §2 一致） |
| 上述文件 SHA256 | `0037BCFB9F927BCD286212BD7FB2D024B058B8412299666C3920402C5CAD8E32`（与仓库产物一致） |
| 包内符号抽样 | `requestVerificationCode`=2 · `isLoginHeaderSite`=7 · `groupRefValue`=5 · `[@webjs degraded]`=1 |
| 包内 `web-dist/index.html` | SHA256 `EA2D8EE3…D6A2`，与 `apps/web/dist`、`apps/desktop/web-dist` 三处一致 |

## 7. 风险与未验证点

- **未实测**：新 exe 未启动跑真机（便携包会解压到 `%TEMP%`，且不应在本机与用户 3000 进程并行抢占数据目录）。建议用户重启后重点回归 #727（验证码窗口）与 #725（登录头同域门槛）。
- 3000 端口进程仍是旧代码，**必须由用户自行重启**才生效；重启后 `data/server.log` 会新增装载行。
- bundle 体积从 `19.3MB` 微增至 `19.3MB`（+21,415 B），属新增 `verification-code.ts` 等代码的正常增量。
- 旧目录 `release-b721` / `release` 保留未删（未做清理，避免误删用户手头产物）。
