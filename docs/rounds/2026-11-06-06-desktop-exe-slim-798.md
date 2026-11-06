# 2026-11-06-06 · #798 桌面端 exe 瘦身：语言包裁剪（下次打包生效）+ 清理旧产物

> 编号 **`#798`**（`node scripts/rounds-index.mjs --next` 返回 798）。提交不 push、不 amend。
> 约束：未改 `apps/desktop/main.js`（另一会话在改）、未改 `apps/web/**`、未重启 3000、未执行完整打包。

## 0. 结论先行

- **① 语言包裁剪**：在 [package.json](file:///f:/yuedu_PC/apps/desktop/package.json#L20-L27) 的 `build` 段只增一个字段
  `electronLanguages: ["zh-CN", "en-US"]`，**未动其它任何字段**。
  **下次打包才生效**：Chromium 语言包由 `locales/*.pak` 决定，压缩后预期 **6.72MB → 0.23MB**（省 ≈6.49MB，占便携包 8.4%）。
- **② 清理旧产物**：删除 4 个旧 release 目录，实际释放 **1,634,641,287 B（≈1.52 GiB / 1.63 GB 十进制）**；
  `apps/desktop` 总体积 **2,154,739,070 B → 520,097,783 B**，release 目录 **5 → 1**（仅剩 `release-790`）。
- **③ 产物完好**：`release-790/YueDu-portable.exe` 仍在，**81,263,022 B**，sha256 **`19C5E4645D5A465A0C5181611685B700B6022D67870DD4776E1094D763B0BD24`** 完全一致。

## 1. 改动明细

| 项 | 位置 | 内容 |
|-|-|-|
| 语言包 | [apps/desktop/package.json](file:///f:/yuedu_PC/apps/desktop/package.json#L23-L26) | `"electronLanguages": ["zh-CN", "en-US"]`（`build` 段新增，与 `productName` 同级） |

语义：`electron-builder` 打包时按该白名单保留 `locales/` 下的 `.pak`，其余语言包（de/fr/ja/ko/ru… 共 50+ 个）
不再进包。窗口标题、菜单、右键菜单、文件对话框等原生 UI 都会落到这两个语言；`zh-CN` 为默认。

**未生效说明**：本次**没有**执行 `pnpm --filter @yuedu/desktop dist`（打包重、且另一会话正在改桌面端）。
`release-790` 仍是旧配置产物 ⇒ 6.72MB 的 `locales/` 依旧在里面；体积收益要等**下一次打包**才兑现。

## 2. 清理磁盘

删除前实测（`Get-ChildItem -Recurse -Force -File | Measure-Object Length -Sum`）：

| 目录 | 体积 | 文件数 | 处置 |
|-|-|-|-|
| `apps/desktop/release` | 361.43 MB | 77 | 删除（含中断残留 `win-unpacked.tmp` 与旧 `YueDu-portable.exe` 80,904,164 B） |
| `apps/desktop/release-764` | 419.53 MB | 105 | 删除 |
| `apps/desktop/release-b721` | 388.97 MB | 102 | 删除 |
| `apps/desktop/release-b729` | 388.99 MB | 102 | 删除 |
| `apps/desktop/release-790` | 419.57 MB | 105 | **保留**（当前最新可用产物） |
| **合计（apps/desktop）** | **2,154,739,070 B / 2054.92 MB** | 558 | — |

删除方式：逐个 `Remove-Item -Recurse -Force`，**全部成功、无 EBUSY/文件锁**（4/4 DELETED）。
除上述 4 个目录外**未删任何目录或文件**。

删除后：

| 项 | 值 |
|-|-|
| `apps/desktop` 总体积 | **520,097,783 B / 496 MB / 172 files** |
| 剩余 release 目录 | **1 个**：`release-790`（419.57 MB） |
| 实际释放 | **1,634,641,287 B** = 1.52 GiB = 1.63 GB（十进制） |

## 3. 产物校验（release-790）

```
Length : 81263022
SHA256 : 19C5E4645D5A465A0C5181611685B700B6022D67870DD4776E1094D763B0BD24
```

与任务给定值**逐字节一致**，`release-790/YueDu-portable.exe` 可直接分发。

## 4. JSON 语法

```
node -e "JSON.parse(...apps/desktop/package.json)" ⇒ JSON OK
build.electronLanguages = ["zh-CN","en-US"]
```

## 5. 待办 / 风险

- 语言包裁剪**尚未在真实打包里验证**（未打包）。下次 `dist` 后应复核：
  `release/win-unpacked/locales/*.pak` 只剩 `zh-CN.pak`/`en-US.pak`，且便携包体积下降 ≈6.5MB、启动/菜单中文正常。
- 其余可裁剪项（如 `resources/app.asar` 内未用依赖）本次**未动**（不在授权范围）。
- 旧目录已删，后续若需回看 b721/b729 构建产物只能重新打包。
