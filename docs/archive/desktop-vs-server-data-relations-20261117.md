# 桌面端 YueDu.exe 与独立 Web+server 的关系（只读核查）

> **归档说明（2026-11-25）**：2026-11-17 原文。其中「端口写死 / 桌面无端口设置 / 场景③ 做不到」等判断已被
> `#514`/`#515`/`bf7832b` 的落地取代；现行口径见 [`../live/notes-desktop.md`](../live/notes-desktop.md) §10 与
> [`../ref/server-tray-and-single-mode-2026-11-17.md`](../ref/server-tray-and-single-mode-2026-11-17.md) §五。
> 「导入/导出覆盖范围」一节仍按此文为准。文内 `main.js` / `start-server.bat` 行号为当时版本。

## 现状判断

桌面端**不是自带一份独立 server 代码**：它在 `127.0.0.1:3000` 上探测，有服务就**复用**，没有才用同一份 `server-bundle.mjs` 拉起一个。因此默认配置下两者是**同一份进程、同一份数据**，不是两套；唯一会分叉的是“谁先启动”——谁先起，谁决定数据目录落在哪。

## 四个事实

### 1. YueDu.exe 内置/拉起 server

- 会拉起：打包态 `resources/app.asar.unpacked/server-bundle.mjs`，用 Electron 自带 Node（`ELECTRON_RUN_AS_NODE=1`）spawn；崩溃 3 秒后自动重启。`apps/desktop/main.js:1633-1696`
- 端口：`const PORT = Number(process.env.PORT ?? 3000)`，`URL_BASE = http://127.0.0.1:${PORT}`。`main.js:55-56`
  → **只能靠环境变量改，界面里没有端口设置**（设置页全文无端口项）。
- 但**先探测再决定**：`ping()` 打 `/api/engines`，200 就 `return`，不拉自己的。`main.js:1613-1621`、`main.js:1698-1707`
- 数据目录（打包态且未显式覆盖时）：`userData/yuedu-data`，并设 `YUEDU_KV_FILE=该目录/kv.json`。`main.js:1656-1661`
  - SQLite：`userData/yuedu-data/yuedu.db`（服务端 `DATA_DIR/yuedu.db`，`apps/server/src/index.ts:1002`）
  - 音频缓存：`userData/yuedu-data/audio-cache/`（`index.ts:397`）
  - 崩溃日志：`userData/yuedu-data/logs/`（`index.ts:1437`）
  - 服务端日志：`userData/yuedu-data/server.log`（`index.ts:436`）
  - 另有一份主进程/子进程 stdio 日志：`userData/server.log`（`main.js:70-75` + `main.js:1666`）
- 开发态（非打包）：数据在仓库 `F:\yuedu_PC\data`（服务端默认 `REPO_ROOT/data`，`index.ts:376`）。

### 2. `start-server.bat` 那一套

- 端口写死 `set PORT=3000`，不设 `YUEDU_DATA_DIR`。`start-server.bat:99`
- 跑的是同一份 `apps\desktop\server-bundle.mjs`。`start-server.bat:169`（可选经 `scripts\run-node-cpu.ps1`，`:166`）
- 服务端默认数据目录 `REPO_ROOT/data` ⇒ **`F:\yuedu_PC\data`**：`yuedu.db`、`audio-cache/`、`logs/`、`server.log`、`kv.json` 全在这里。`index.ts:376`
- 结论：**同一份代码，两套默认数据目录**（桌面打包态 userData vs 脚本仓库 data）。运行时只可能有一个进程占着 3000，所以默认不会同时存在两份数据。

### 3. 能否同时运行

- **无服务端单实例锁**；只有桌面 App 的单实例锁：`YUEDU_ALLOW_MULTI_INSTANCE=1` 才跳过，否则第二个 YueDu.exe 转交文件/深链后退出。`main.js:1242`、`main.js:1256-1267`
- 端口**必然冲突**（两边都默认 3000）：
  - 外部先起 → 桌面端 `ping` 成功 ⇒ **复用外部服务**，不启动自己的，也不使用自己的 `userData/yuedu-data`；实际读写的是 `F:\yuedu_PC\data`。`main.js:1698-1707`
  - 桌面先起 → `start-server.bat` 检测 3000 被占，读 `data\server.pid` 判归属，属本项目就**询问是否 taskkill**；归属不明也提示后询问，否则中止。`start-server.bat:42`、`:49`、`:63`、`:71-84`
  - 若脚本杀掉桌面端拉起的 server，桌面端看门狗 3 秒后会**自动重启**，可能形成“杀掉—重启”拉锯；不会静默抢占。

### 4. 桌面端加载的界面

- `mainWindow.loadURL(URL_BASE)`，HTTP 而非 `file://`。`main.js:1748`、`main.js:1851`
- 自带 `web-dist`：打包态 `resources/web-dist`，通过 `YUEDU_WEB_DIST` 交给**自己拉起的** server。`main.js:1636-1662`
- 若复用外部服务，则用外部服务自己解析的目录（`YUEDU_WEB_DIST` 优先，否则探测 `apps/web/dist` 等）。`apps/server/src/web-dist.ts:39-56`

## 三个场景对照

| 场景 | 今天能否直接做到 | 缺什么 / 注意 |
|---|---|---|
| ① 只用 Web+server | **能** | 双击 `start-server.bat`，浏览器开 `127.0.0.1:3000`；数据在 `F:\yuedu_PC\data`。无需 PC 客户端。 |
| ② 只用 PC 客户端 | **能** | YueDu.exe 自己拉起 server 并加载 `web-dist`，数据在 `userData/yuedu-data`。唯一坑：机器上若已有 3000 服务，会被“复用”。 |
| ③ 并存但数据完全独立，仅靠导入/导出同步 | **不能** | 需改：端口可配置（桌面仅 env、脚本写死 3000）；桌面端**不复用**外部 3000 服务（或加身份握手）；两边各设独立 `YUEDU_DATA_DIR`；脚本不再 taskkill 对方的 server；启动器统一传 port+data env。 |

## 导入/导出覆盖范围

**能同步**
- 用户数据快照 `/api/user/snapshot`：书架（含进度）、书签、划线、净化规则、高亮规则、字典规则、分组、阅读记录、阅读偏好；`includeChapters=1` 才带目录，**正文永不带**。`apps/server/src/user-snapshot.ts:9-34`
- 导入 `/api/user/snapshot/import`：默认只补缺失、`overwrite=1` 覆盖同名，**永不删除**。`packages/core/src/user-store/import.ts:10-18`
- WebDAV 整库备份/恢复：书架与分组、标注、规则、阅读记录、阅读设置，可选目录、Cookie、源变量（后两项需口令加密）。`apps/server/src/backup-build.ts:83-104`
- 书源：`/api/sources/export` 导出原始 JSON，另有导入（书源明确**不在**整库备份里）。`index.ts:4876-4889`、`backup-build.ts:112-122`
- 单书导出 txt/epub；主题另有独立导入导出。

**没法通过导入/导出同步**
- 章节正文缓存、音频缓存、本地书文件（`local-books/`）、浏览器 profile/登录态、各类日志与 `server.pid`
- 桌面端偏好（窗口/浮窗几何、穿透、歌词设置等）
- Cookie / 源变量（除非走 WebDAV 备份且设置口令）
- 封面/背景图（本仓无此类文件）
