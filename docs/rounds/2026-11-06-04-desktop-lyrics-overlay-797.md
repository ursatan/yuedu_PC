# 2026-11-06 · 轮次 #797：Electron 桌面朗读歌词悬浮窗（P0 四项）

> 只改 `apps/desktop` 与 `apps/web` 的**隐藏状态桥 + Electron-only 设置区**；未动 `F:\legado-lyrics-overlay`。
> 未重打便携 exe；提交不 push、不 amend。Web 端（浏览器跑 3000）**没有任何歌词入口/控件**。

## 0. 做了什么

| # | 内容 | 落点 |
|-|-|-|
| 1 | `backgroundThrottling: false`（前置） | `apps/desktop/main.js` 主窗口 `webPreferences` |
| 2 | 独立歌词窗：`transparent` / `frame:false` / `alwaysOnTop` / `skipTaskbar` / `focusable:false` / `showInactive` | `main.js` `createLyricsWindow()`；页面 `lyrics.html` + `lyrics.js` + `lyrics-preload.js` |
| 3 | 显隐策略：暂停即隐藏、仅主窗失焦显示、锁屏/休眠隐藏；单一出口 | `desktop-lib.lyricsShouldShow()` + `main.js` `syncLyricsWindow()`；`powerMonitor` 监听 |
| 4 | 位置记忆 + 外观：字号/文字色/已读色/背景透明度/显示上下句 | `desktop-lib.DEFAULT_PREFS`/`normalizePrefs`/`lyricsBoundsFromPrefs`；`main.js` 防抖落盘 |
| 5 | 数据源接现有朗读状态（不另造播放器） | `apps/web/src/desktop.ts` `initLyricsPublisher()`（40ms 节流 + 命令回灌 store） |
| 6 | 设置页（仅 Electron 分区可见） | `apps/web/src/views/SettingsView.vue` 桌面端分区 |
| 7 | 合规署名 | `NOTICE.md` 上游致谢表 + `main.js`/`desktop-lib.js`/`preload.js`/`lyrics*.js` 文件头 SPDX |

- 默认**关**（`lyricsEnabled: false`）：系统级置顶窗首次弹出比「找不到入口」更打扰；参照项目
  `getPrefBoolean(PreferKey.readAloudLyrics)` 默认也是关。
- 关闭方式：设置页开关、歌词窗「关闭」按钮（只关窗并把开关落盘为关）、`YUEDU_LYRICS=0`
  环境变量（`start-server.bat` 里设即可强制关闭，设置页会显示告警）。
- 位置存储：写现有**桌面偏好** `data/desktop-prefs.json`（`desktop-lib` 的 `DEFAULT_PREFS`），
  不写 `data/kv.json` —— 后者是**源变量存储**，项目约定不污染。
- 文字恒不透明：`lyrics.html` 的 `.ly-card` 用 `rgba(12,14,18, var(--ly-bg-opacity))`，
  文字/图标颜色固定 alpha=1；透明度只作用于背景。

## 1. 显隐门槛（单一出口）

```
enabled && active && playing && hasContent && !focused && !screenLocked
```

暂停（`playing=false`）→ 隐藏；主窗回焦（`focused=true`）→ 隐藏；`lock-screen`/`suspend` → 隐藏，
`unlock-screen`/`resume` 后按原条件回来。点歌词窗「关闭」只 `hide()` + 开关落盘 false，不退出应用。

## 2. 验证

- `pnpm --filter @yuedu/desktop test`：**57/57 通过**。新增 4 条主进程桩用例与 5 条纯函数用例：
  失焦建窗/显示、回焦隐藏、暂停隐藏、锁屏/休眠隐藏、按钮命令白名单、关闭不退出、
  拖动位置落盘、重置位置不被程序性 `setBounds` 回写。
- `pnpm typecheck`：全仓通过。
- `pnpm --filter @yuedu/web build`：通过（仅既有 chunk 体积告警）。
- **真机探针**（`tmp/lyrics-focus-probe.cjs`，不进仓）：用真实 Electron 建同样的
  `transparent / frame:false / alwaysOnTop / skipTaskbar / focusable:false` 歌词窗，
  再用另一个真窗口抢焦点模拟「切到别的应用」。结果 PASS：
  `after-blur` 主窗失焦 ⇒ 歌词窗 `isVisible()=true` 且 `isFocused()=false`（`showInactive` 不抢焦点）；
  `after-focus` 主窗回焦 ⇒ 歌词窗隐藏。锁屏/休眠事件无法在探针里伪造，由桩用例覆盖。

## 3. 怎么手工验（桌面端需重启 Electron）

1. 设置 → 桌面端 → 打开「桌面朗读歌词」。
2. 主窗口里开始朗读 → 切到别的应用（主窗失焦）→ 歌词窗出现；切回主窗 → 消失。
3. 在歌词窗点暂停 → 歌词窗消失；恢复播放且仍失焦 → 回来。
4. 锁屏/合盖 → 不应看到歌词窗；解锁并保持失焦 → 回来。
5. 拖动歌词窗到别处后重启 Electron → 位置仍在；设置页点「重置位置」→ 回到底部居中。
6. 点歌词窗「关闭」→ 只关窗，应用与朗读继续；设置页开关同步变关。

网页侧可独立验的部分：设置页「桌面端」分区在浏览器里**完全不渲染**（`isDesktop()` 为 false），
因此无需验歌词项；`pnpm --filter @yuedu/web build` 已覆盖编译面。

## 4. 未做 / 待拍板

- 未重打便携 exe（按要求等统一打包）。
- 真机探针只覆盖「失焦显示 / 回焦隐藏 / 不抢焦点」；**置顶层级是否盖住全屏应用、拖动跟手、
  多显示器换屏后的位置**仍需用户按 §3 在实机点一遍。
- Web 端按最新约束**不做** Document PiP 降级小窗与任何入口；如需改变请另行拍板。
