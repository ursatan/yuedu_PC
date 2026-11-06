# 2026-11-06-08 便携歌词外部开关接线 + 统一重建 bundle/exe（`#799`）

> 轮次 **799**（`node scripts/rounds-index.mjs --next` 返回 799）。本轮把 `YUEDU_LYRICS`
> 真正接到便携端（旗标文件优先于设置页），并按用户拍板**不加 `--minify`**统一重打。
> 不 push、不 amend；**未重启 3000**（用户自己在用）。

## 0. 歌词开关优先级链（实际行为）

从高到低：**① 环境变量 → ② 便携 exe 同目录旗标 → ③ `desktop-prefs.json` → ④ 默认 false**。

| 档 | 触发 | 结果 |
|-|-|-|
| ① env | `YUEDU_LYRICS=0`（也认 `off/false/no/disabled`） | 强制关，压过 `lyrics-on.txt` 与偏好 |
| ① env | `YUEDU_LYRICS=1`（也认 `on/true/yes/enabled`） | 强制开，压过 `lyrics-off.txt` 与偏好 |
| ② flag | `<原始便携 exe 同目录>\lyrics-off.txt` 存在 | 强制关 |
| ② flag | `<原始便携 exe 同目录>\lyrics-on.txt` 存在 | 强制开 |
| ② flag | 两个都在 | **按关处理**（`conflict`），设置页提示删掉一个 |
| ③ prefs | 无 env / 无旗标 | 听设置页的 `lyricsEnabled` |
| ④ default | 以上都没有 | `false` |

关键实现：

- 便携版每次启动会解压到随机 `%TEMP%`，所以旗标目录用 electron-builder 注入的
  `PORTABLE_EXECUTABLE_FILE` 找**用户双击的原始 exe**；开发态回落到仓库根自测。
  仓库没有既有的 `portable.txt → 数据同目录` 约定，没有新造数据目录。
- 每次读取/改偏好都重算一次，并打一行可自查日志：
  `[lyrics] source=env|flag|prefs|default enabled=true|false (原因)`
- 外部配置生效时**设置页开关显示为生效值**（强制关就是关），并追加一条
  `prefsWarnings`：「桌面歌词已被外部配置强制关闭（…；目录 …）」；此时点开关不会真的
  改外部配置，但用户能看到原因（不会再出现「点了没反应」）。
- 持久化的 `lyricsEnabled` **不被外部配置覆盖**：删掉旗标/环境变量后，设置页原来的选择
  仍然有效。
- 强制开时点歌词窗「关闭」：只在本轮进程内不再弹（`lyricsDismissed`），重启恢复；
  非强制场景仍把偏好落盘为 false。
- `/tmp` 探针里旧逻辑已删：`LYRICS_ENV_OFF` 只认关，现改为统一的 `resolveLyricsEnabled()`。

## 1. 单测

- `pnpm --filter @yuedu/desktop test`：**61/61 通过**。
  - 纯函数 3 条：env 最高（0 压 on 旗标、1 压 off 旗标、拼错视为未设置）；
    旗标压偏好、双旗标冲突按关；无外部配置听偏好、都没有则默认 false。
  - 主进程冒烟 1 条：用临时目录 + `PORTABLE_EXECUTABLE_FILE` 真跑 `desktopStatus()`，
    依次验「偏好在开 → `lyrics-off.txt` 变关 → 双旗标冲突 → 只剩 on 变开 →
    `YUEDU_LYRICS=0` 压 on → `YUEDU_LYRICS=1` 压 off」，并断言告警文案。
- `pnpm typecheck`：全仓通过。

## 2. 统一重建（无 `--minify`）

顺序：`pnpm --filter @yuedu/web build` → `node apps/desktop/build-server.mjs`
→ `node apps/desktop/prepare-dist.mjs` → `electron-builder --win portable`
（`--config.directories.output=release-799`，**没有覆盖 `release-790`**）。

| 项 | 值 |
|-|-|
| 新 exe | `apps/desktop/release-799/YueDu-portable.exe` |
| 字节数 | **74,468,627 B（71.02 MB）** |
| SHA256 | `BBCF6ACC494C147DDA14E1B8984F8D2B1A1254E6EF550B55D0E84DF61EBD0001` |
| 旧 exe（release-790） | 81,263,022 B（77.50 MB） |
| 差值 | **-6,479,395 B（-6.48 MB / -8.4%）** |
| locales（新包） | **2 项**：`en-US.pak 493 KB`、`zh-CN.pak 498 KB`（合计 **0.97 MB**） |
| locales（旧包） | 55 项，41.58 MB（解压态） |

- 语言包裁剪生效：便携 exe 实际下降 **6.48MB**，与预期的 ~6.72MB 基本一致
  （差异来自 p7zip 对整体数据的压缩率，不是配置没生效）。
- 包内抽查（`app.asar` / `app.asar.unpacked`）：
  - `lyrics-preload.js` / `lyrics.html` / `lyrics.js` 均存在；
  - `main.js` 含 `lyrics-off.txt`、`lyrics-on.txt`、`YUEDU_LYRICS`、`source=`；
  - `server-bundle.mjs` 含 `recordImageDecodeProbeCost` 与 `[proxy-fail]`；
  - `web-dist` 设置页 chunk 含「桌面朗读歌词」与 `lyricsEnabled`（只有桌面端分区，Web 无入口）。

## 3. 生效提醒

- **3000 未重启**（按要求交由用户安排）。新 `server-bundle.mjs` 与便携 exe 已就绪，
  但 `#779` 的 content 20s、封面 10s + 熔断豁免等新档位**要重启后端才在线上生效**。
- 便携使用：把 `lyrics-off.txt`（或 `lyrics-on.txt`）放到**用户双击的 exe 同目录**，
  重启应用即可；也可设系统环境变量 `YUEDU_LYRICS=0|1`。日志 `[lyrics] source=…` 可自查。
- 仍待真机复核：置顶是否盖住全屏应用、拖动跟手、多显示器换屏。
