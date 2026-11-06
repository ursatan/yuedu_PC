# 2026-11-06-14 便携 exe 启动耗时归因与优化（`#810`）

> 轮次 **810**（`node scripts/rounds-index.mjs --next` 返回 810）。
> 用户反馈 `release-809/YueDu-portable.exe` 每次启动约 20~30 秒。本轮**只读测量为主**，
> 未重启 3000、未动用户正在使用的 3000/数据、未覆盖 `release-809`。

## 0. 测量口径

为了**不影响用户可能正在运行的实例**，没有直接跑 `release-809`：

- 用同一份源码/产物打了一个**临时 probe portable**（仅换 `portable.unpackDirName=YUEDU_PROBE_STARTUP_809`，
  输出 `tmp/startup-probe-809`），保证解包目录与正式包隔离；测完删除。
- 数据目录用 `tmp/startup-data-809`，端口用 `31809`，`YUEDU_ALLOW_MULTI_INSTANCE=1`；
  不写用户的 `yuedu-data`，不与 3000 冲突。
- 分段点：便携包装进程启动（t0）→ 解包目录出现 → **app 子进程出现（NSIS `File /r` 完成）**
  → TCP 31809 可连接（server listening）→ splash 首帧（360×148）→ 主窗口首帧（1280×860）。
- 目录：`%TEMP%\YUEDU_PROBE_STARTUP_809` = **49 文件 / 316,145,360 B（301.5 MiB）**。

## 1. 改前：portable 冷/热各 3 次（毫秒）

| # | 解包目录出现 | app 起（解压完） | 解压段 | server ready | splash | 主窗口 | 复用 |
|-|-|-|-|-|-|-|-|
| 冷 1 | 909 | 26,804 | 25,895 | 30,416 | 27,146 | 32,700 | false |
| 冷 2 | 547 | 28,658 | 28,111 | 32,345 | 29,234 | 33,628 | false |
| 冷 3 | 567 | 38,278 | 37,712 | 43,279 | 38,904 | 45,427 | false |
| **冷中位** | **567** | **28,658** | **28,111** | **32,345** | **29,234** | **33,628** | — |
| 热 1 | 39 | 36,159 | 36,121 | 39,608 | 36,782 | 41,397 | false |
| 热 2 | 5 | 40,695 | 40,691 | 44,569 | 41,291 | 46,400 | false |
| 热 3 | 4 | 44,353 | 44,349 | 47,769 | 44,973 | 49,512 | false |
| **热中位** | **5** | **40,695** | **40,691** | **44,569** | **41,291** | **46,400** | — |

**结论：热启动不比冷启动快，反而更慢。** 直接看 `portable.nsi`：

- 第 33~36 行：`$INSTDIR` = `$TEMP\<UNPACK_DIR_NAME>`；默认 `UNPACK_DIR_NAME` 是**打包时生成的 KSUID**，
  对同一个 exe 恒定，但**不是跨版本/跨构建共享**。
- 第 38 行：每次启动先 `RMDir /r $INSTDIR`；第 90 行退出时再 `RMDir /r $INSTDIR`。
- 即：**每次运行都完整删掉再解压 316MB**，`unpackDirName` 只决定目录名，不会复用内容。
  实测解包目录 `CreationTime` 每次都变（`reused=false`）。

解压为 NSIS `File /r` **单线程顺序解压**（不是并行 7z）：

- 包装进程 CPU 仅 **11.2~12.8 s**，但解压墙钟 **26~44 s** ⇒ 其余时间在 I/O/安全扫描等待；
- 同机系统 CPU 采样 60%~100%，`MsMpEng` 出现 **9.2% / 28.4% / 53.6% / 32.2%** 的尖峰
  （`Get-Counter '\Process(MsMpEng)\% Processor Time'`；`TotalProcessorTime` 因受保护进程读不到，非管理员）。

Defender 只读状态：`RealTimeProtectionEnabled=True`、`AntivirusEnabled=True`、
`OnAccessProtectionEnabled=False`、`NISEnabled=False`。

## 2. 改后：解压即用目录版（zip）

**为什么选 B（而不是 A）**

- **A 不可行**：portable 模板本身每次 `RMDir /r` 再 `File /r`，固定 `unpackDirName` 不会复用；
  而且固定目录在“用户已开一个实例”时再双击，会先删掉正在运行实例的文件，风险高。
- **C 收益≈0**：包内只有 **49 个文件**；316MB 主要是 `YueDu.exe 201MB` + Chromium 资源，
  `app.asar` 仅 161KB，语言包已裁到 2 项（约 0.97MB）。
- **D 不需要**：splash 在 **0.6~0.7 s** 已出现；主窗口 7.9s 中 server ready 占 5.8s，
  现有 splash 已覆盖等待期，先显示主窗口会与“后端就绪才加载”的现有启动门冲突。
- **B（解压即用 zip）**：把“每次解压”变成“只解压一次”。

### 改前 / 改后数字（各 3 次）

| 场景 | 改前 portable | 改后 zip 目录版 | 差值 |
|-|-|-|-|
| 冷（含首次安装/解压 + 首启） | 中位 **33.6 s** | 解压 5.1~6.6 s + 首启中位 26.8 s ≈ **31.9 s** | **-1.7 s（-5%）** |
| 热（之后每次启动） | 中位 **46.4 s**（仍在重复解压） | 中位 **7.9 s** | **-38.5 s（-83%）** |

改后明细：

| 场景 | 3 次（主窗口 ms） | 中位 |
|-|-|-|
| 冷：每次全新解压后首启 | 38,951 / 26,844 / 23,659 | **26,844** |
| 热：同一目录后续 3 次 | 19,042 / 6,721 / 7,843 | **7,843** |

> 首启仍慢是 **Defender 首次扫描新落盘文件**（直接跑未打包的 `win-unpacked` 也是
> 首次 19.0s、之后 4.7/4.8s）；一旦扫描过一次，后续稳定 **7~8 s**（splash 约 0.7 s）。

## 3. 打包配置改动与分发影响

`apps/desktop/package.json`：

- `build.win.target`：`["portable"]` → `["portable", "zip"]`；
- `scripts.dist`：`electron-builder --win portable` → `electron-builder --win`。

影响：`pnpm dist` 现在**同时产出**单文件 portable exe 和 zip；用户可继续用原来的单 exe
（仍然每次解压、启动慢），或改用 zip 解压一次后启动约 7~8 秒。**不是强制换分发形态**。

## 4. 新产物（`release-810`，未覆盖 `release-809`）

| 产物 | 字节 | SHA256 |
|-|-|-|
| `apps/desktop/release-810/YueDu-portable.exe` | 74,473,027 | `65AE22DB4471A0D0360E3412FF6EEE96DF3E0C8A2FE63241A1E7E15C651C639A` |
| `apps/desktop/release-810/YueDu-0.1.0-win.zip` | 117,420,367 | `0D050DEF5BFD187C14C779C0F49F5A0614B3E37D2AD8FD1AD609C9BC5A073080` |
| 解压后 `win-unpacked` | 49 文件 / 316,145,360 B | — |

包内抽查：`main.js` 含 `yuedu:fullscreen` 1 处、`preload.js` 含 `toggleFullscreen` 1 处；
`server-bundle.mjs` 含 `parseImageDecodeSpec` 7 处、`import-job` 1 处；`locales` 仍为 2 项。
