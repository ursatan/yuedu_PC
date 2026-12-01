# 2026-12-01 · 12 — `#912` 网盘转存临时文件清理：两盘不一致的根因与 PC 侧补齐

> 用户：「网盘类源会存文件到 tv，是否还有一个清理动作？百度网盘有记录存入了一个文件，然后又删除了；
> 但是夸克网盘却存了好几个文件，未删除」。
> 约束：夸克只剩 ~9G，**不做真实删除实验**；只用代码路径、日志、单测/mock 验证。
> 收尾：`pnpm -r typecheck`、相关测试、`node scripts/docs-size.mjs`；不 push / 不 amend / 不用 `git add -A`。

---

## 1. 结论

| 问题 | 结论 |
|---|---|
| 两盘是否走同一套转存/清理逻辑？ | **同一入口、不同 driver**：同一 spider jar（`tan2.php`）、同一 `csp_PanCms.playerContent`（玩偶 `csp_WoggSite` 也继承它），但夸克 = `merge.a.H`、UC = `merge.a.L`、百度 = `merge.a.E`，清理代码是各写各的 |
| 夸克为什么没删？ | **不是路径/命名对不上，而是播放分支根本没有清理动作**：`H.r(int,String)` 只做 `share/token → save → task → file/download(v2/play)`；jar 里确实有「清空 TV 目录」`H.d()`、`file/delete`，但只在 `H.L(String,boolean)`（转存并分享）里调用 |
| 百度为什么「存一个又没了」？ | 这个 jar 版本的百度播放分支 `E.z` 调 `E.e()`「清理上次播放目录」，但 `E.e()` 在目标路径等于 `/TV` 或以 `/TV/` 开头时**直接 return**；而 `E.z` 转存成功后把该字段设为 `/TV` ⇒ 本版本实际也不会删 `/TV`。看到的「消失」更可能是同名转存覆盖/客户端列表刷新，不是删除 API |
| 我们自己的代码有没有清理？ | **没有**：转存全在 jar 内，PC 侧只注入 cookie + 调 `playerContent`，没有任何网盘删除调用 |

⇒ 缺清理是真实的，且两盘不一致；已在 PC 侧补一套平台无关的清理，统一两盘行为。

---

## 2. 代码依据（反编译实际在用的 jar）

对象：`data/tvbox-assets/jars/fba25c79f31b73d933f3.jar`（`index.json` 指向来源 `http://118.89.172.248:8025/jar/tan2.php`；用户当前 虎斑/至臻/多多/快映/玩偶 都用它）。

用 `dex2jar` + `javap` 还原（只读，产物在 `tmp/tan2/`）：

| 类 | 平台 | 播放入口 | 清理动作 |
|---|---|---|---|
| `merge.a.H` | 夸克 | `r(int,String)` | 无。`d()`（清空 TV 目录）/`c(String)`（删广告文件）/`file/delete` 仅在 `L(String,boolean)` 内被调用（字节码 894 / 1241） |
| `merge.a.L` | UC | `t(String,int,boolean)` | 有 `file/delete` +「TV目录已清空」日志，但同样是分享分支，不在播放路径 |
| `merge.a.E` | 百度 | `z(int,String)` | 调 `e()`「清理上次播放目录」，但 `e()` 对 `/TV`、`/TV/...` 直接跳过（字节码 26~55 跳 155），而 `z()` 转存成功把 `p` 设为 `/TV`（offset 563） |

转存目标两盘一致：百度 `path=/TV`；夸克按名字找/建 `TV` 目录（根目录 `pdir_fid=0` 列目录 → 命中 `file_name === 'TV'`）。所以问题不在「TV 目录名」或「文件命名」。

本仓侧证据：`packages/engine-tvbox` / `apps/server` 只有 `tvbox-cookies` 与 `tvbox-pan-login`（扫码登录、注入 cookie），全仓没有对网盘 `file/delete`、`filemanager` 的调用。

---

## 3. 只读现状确认（未删除任何数据）

`tmp/pan-tv-list.mjs` 用已保存 cookie 只读列两盘 `/TV`（不写、不删）：

| 盘 | `/TV` 现状 |
|---|---|
| 夸克 | 1 个视频（约 5.1G） |
| 百度 | 1 个视频（约 1.4G） |

与用户「已清理 TV」后的状态一致；也说明此前的「夸克攒多个」是播放路径不清理导致的累积，而非永远不删的 UI 假象。

---

## 4. 修复（PC 侧补齐，两盘一致）

### 4.1 服务端 `apps/server/src/tvbox-pan-cleanup.ts`

- 平台实现：夸克 `drive-pc.quark.cn/1/clouddrive`（列目录 `file/sort`、删 `file/delete`，`action_type=2`）；UC 同形态换 `pc-api.uc.cn`；百度 `pan.baidu.com`（取 `bdstoken` → `api/list?dir=/TV` → `api/filemanager?opera=delete&async=2`，`filelist=["/TV/xxx"]`）。
- 安全边界（写死在模块里）：
  1. 只碰网盘根下 `/TV` 顶层，不动其它目录；
  2. 只删**视频扩展名**（与 jar 判据对齐：mp4/mkv/flv/ts/rmvb/avi/mov/wmv/mpg/mpeg/m2ts/3gp/webm/m4v）；
  3. 只删修改时间早于 `minAgeMs`（默认 **30 分钟**，失败重试 / 换集续播窗口）；
  4. **保留最新一个文件**，哪怕已超窗；
  5. 删除失败只回报 `ok=false + error`，不抛异常、不影响播放；
  6. 没有 cookie 的平台直接 `noCookie` 跳过。

### 4.2 接口 `POST /api/tvbox/pan-cleanup`

Body：`{ platform?: 'quark'|'uc'|'baidu'|'all', minAgeMinutes?: number, dryRun?: boolean }`。
`minAgeMinutes` 限制 5~10080；`dryRun` 只报告不删（排查用）。返回各平台 `scanned/deleted/skipped/error`。

### 4.3 前端 `PlayerOverlay.vue`

- `ended`（本集播完）、播放器 `error`、关闭浮层（按钮 / Esc）三处触发；
- 从媒体直链域名反推平台：`*.quark.cn` → 夸克、`*.uc.cn` → UC、`*.baidu.com`/`*.bcebos.com` → 百度；代理形态 `/api/proxy?url=` 取内层 URL 再判；
- 10 分钟节流，避免自动连播每集都打接口；
- fire-and-forget，清理失败不影响播放。

---

## 5. 验证

- `apps/server/src/tvbox-pan-cleanup.test.ts`：7 个用例（quark 只删超窗且非最新、全部超窗仍留最新、dryRun、百度 bdstoken+路径删除、无 cookie 跳过、删除报错不抛、`all` 只清有 cookie 的平台），全部 mock fetch，**不触真实网盘**。
- `pnpm --filter @yuedu/server test`：**366/366 通过**。
- `pnpm -r typecheck`：10 个 workspace 全部通过。
- 真实删除验证未做（遵守用户「不要真的删数据」），需要时再单独确认后跑一次 `dryRun=false` 的单文件场景。

---

## 6. 未改动 / 风险

- 未修改第三方 spider jar（不可控），差异仍存在；PC 侧清理是兜底。
- 清理依赖用户已登录网盘（`tvbox-cookies.json`）；未登录 = 无转存 = 无需清理。
- 若用户在 `/TV` 里手动放了文件，只要超过 30 分钟且不是最新一个，也会被当作转存临时文件删掉——与 jar 自身「清空 TV 目录」的口径一致；如需更严格，可后续只删本次会话已知文件名（需 jar 回传 fid，当前拿不到）。
