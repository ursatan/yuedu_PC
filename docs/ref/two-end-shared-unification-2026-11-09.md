# PC / Web 两端浮窗与阅读能力 · 共用与分叉评估

- 日期：2026-11-09
- 范围：阅读器浮窗相关能力（小窗三态、条形档、歌词窗、浮现工具条、字号/字色/背景、点击穿透、滚动速度、目录与章节、前后句、位置记忆、空态提示等）。
- 约束：本文**只调研、出方案，不改任何代码**。当前有并行会话正在修改 `ReaderMiniBar.vue`、`ReaderOverlay.vue`、`ReadAloudBar.vue`、`apps/desktop/{main.js,lyrics.js,lyrics.html}`。
- 事实来源：全部来自本仓实际代码；无法从代码确认的写「待确认」，不做猜测。

---

## 0. 结论摘要

1. **阅读页主体已经天然共用**：Electron 加载同一份 Web 前端产物，`ReaderOverlay.vue`、`ReadAloudBar.vue`、`stores/reader.ts`、`stores/read-aloud.ts` 只有一份。桌面壳只是通过 `insertCSS`、主窗口变形、IPC 叠加系统能力，不存在「第二套阅读器 UI」。
2. **真正双份的是浮条壳**：Web 侧是 `apps/web/src/components/reader-float-shared.ts` + `ReaderMiniBar.vue`；桌面侧是 `apps/desktop/lyrics.html` + `lyrics.js` + `main.js`。外壳 CSS、按钮表、浮现热区、字号/字色、速度表、空态文案都在两边各写了一遍。
3. **纯重复应优先收敛成共享数据**（数值、颜色、文案、按钮清单），这类改动零行为变化、风险最低；**行为差异**（例如条形档 46 字切行 vs 按宽度切行）需要先补数据通道，不能只改常量。
4. **「显示前后句」不是平台限制，而是 Web 侧漏做**：Web 的公开朗读态已经暴露 `innerPos`，也具备给当前句做进度着色的数据条件；该能力应补齐并在两端共用同一套偏好语义。
5. **浮现热区 44px vs 48px 是漂移，不是平台差异**：应统一为 `DOCK_REVEAL_H=48`；只有「三行歌词窗整窗悬停即浮现」可作为有理由的显式例外（整窗就是内容本身，且窗高大于热区高度）。
6. **不建议现在做整壳统一**（把 `lyrics.html` 改造成加载 Web 共享运行时）：会引入跨端共享脚本、`file://` + CSP 加载验证、桌面三文件同时改造，收益虽明确但改动面不属于「可控」。先做「清单 + 常量 + 偏好语义」收敛。

---

## 1. 能力对照表

> 「能否共用」判定：**已共用**＝当前就是同一份；**可共用**＝可抽成一份而无需改平台机制；**部分**＝语义可共用、承载适配必须分开；**不能**＝受平台能力限制。

| 能力项 | Web 现状（文件 + 实现方式） | PC 现状（文件 + 实现方式） | 能否共用 | 建议收敛方式 | 平台限制 |
|---|---|---|---|---|---|
| 小窗阅读入口与三档 | `ReaderOverlay.vue` 的 `webSmallOpen` / `webSmallTier`（5231-5266、5438-5452）；档位在 `ReaderMiniBar` 内部切换（`tier` 按钮 / `@tier`） | 入口同样是 `ReaderOverlay.vue`（同一产物）；`main.js` 的 `enterSmallMode` / `setSmallTier`（700-787）：常规/迷你为主窗变形，条形档转独立浮窗 | 入口已共用；三档语义可共用；窗口机制不能 | 保持入口共用；档位枚举、尺寸、默认值收进共享数据文件 | Web 用 Document PiP / 页内浮窗；PC 用系统级 BrowserWindow 变形 |
| 小窗正文呈现 | `ReaderMiniBar.vue` 的 `mode='read'` 自绘 `yf-body`（499-517） | 常规/迷你档仍是完整的 `ReaderOverlay` 阅读页正文 | 部分 | 不强行统一渲染器：PC 变形窗口需要完整阅读页交互，Web 浮窗是轻量正文；只统一「字号来源」语义（见字号行） | 可用面积与是否保留阅读页交互不同 |
| 条形档内容源 | 同一 `reader` store；`ReaderMiniBar` 的 `barLines` 按**容器宽度**切行（255-305），用字符 `start` 做锚点（306-345） | 同一 `reader` store；`ReaderOverlay.buildBarLines` 按**固定 46 字**切行（5303-5316），经 `publishBarReading` 推给主进程；起始进度按阅读页滚动比例（5317-5323） | 部分 | 抽一个共享的「段落 → 行 + 字符锚点」函数；PC 需先拿到浮窗真实宽度 | 浮窗宽度由 OS 窗（PC）或 PiP/页内盒（Web）决定 |
| 条形档三行渲染 | `FLOAT_CSS` 的 `.yf-lines`：3 行、允许换行、`yfLineUp` 固定 280ms（reader-float-shared.ts 172-189；ReaderMiniBar 519-531） | `lyrics.html` 的 `.bar-track`：4 行轨道、`translateY(-25%)`、动画时长 `speedMs*0.55`（186-250）；`lyrics.js` 重建 4 行 DOM（151-195） | 部分 | 视觉与推进规则应统一；渲染层仍是桌面独立文档，建议先统一「动画时长口径」，整壳抽离放后 | PC 浮窗是独立 renderer，Web 是 PiP 文档/页内 DOM |
| 歌词数据源与命令 | `ReaderMiniBar` `mode='lyrics'` 直接读 `read-aloud` store（252-253、539-540） | 渲染层推 `lyrics-state`（main.js 2207-2211）→ `lyricsState`；命令回传 `yuedu:lyrics-command`（2213-2217） | 语义可共用；数据通道不能 | 共用「上一句/播放暂停/下一句/当前句/进度」语义；IPC 只做适配层 | PC 浮窗没有 reader store；Web 浮窗在同一页面上下文 |
| 歌词显隐门槛 | `webLyricsOpen && al.active`（ReaderOverlay 7731-7737）；开关存 `yuedu.reader.lyrics.float`（5246-5250、5459-5465） | `main.js syncLyricsWindow`（539-590）+ `desktop-lib.lyricsShouldShow`（635-646）；开关存 desktop-prefs `lyricsEnabled` | 不能（门槛语义） | 只共用「开关/朗读态」字段语义；显隐门槛各留适配 | PC 可在主窗失焦、后台时显示；Web 依附页面/PiP 生命周期 |
| 浮条外壳 CSS / DOM | `reader-float-shared.ts` 的 `FLOAT_CSS`（153-220）；`buildShell()`（ReaderMiniBar 401-466）生成同一份 DOM，PiP 与页内共用 | `lyrics.html` 自写 `.ly-card/.bar-card/.ly-actions/.ly-settings/.bar-controls`（38-303）；`lyrics.js` 构建轨道（151-167） | 数据/类名/视觉 token 可共用；整壳 DOM 目前重复 | 先把尺寸、颜色、字号、动画时长、热区数值收进共享数据；整壳抽离列为不排期项 | PC 透明无边框；PiP 表面不透明、标题栏由浏览器绘制 |
| 浮现工具条与按钮集 | `FLOAT_TOOLS` 一张表（reader-float-shared.ts 84-103）+ `presentTool`（115-134）+ `toolsForSurface`（137-139） | 歌词：4 钮 + 设置（lyrics.html 321-337）；条形：4 钮（365-371）；事件处理 lyrics.js 254-263、347-369 | 浮条部分可共用；阅读页工具条**已共用**（同一 `ReaderOverlay`） | 抽 `float-tools` 清单（id/icon/title/modes/capability），主进程随 `float-update` 下发给 `lyrics.js` 动态建钮 | PC 浮窗没有 reader store，目录/章节类按钮需新增 IPC 命令 |
| 浮现热区判定 | `DOCK_REVEAL_H=48` + `shouldRevealDock`（64、141-144）；PiP 用 `e.clientY`（627-631），页内用距内容顶 `offsetY`（192-193） | 小窗：`clientY <= 44`（ReaderOverlay 5294-5298）；桌面壳注入 CSS 把标题栏 padding 收到 8px（main.js 265-291）；浮条：`body:hover`（lyrics.html 107-111、276-281） | 可共用 | 统一 48px 与同一个 `shouldRevealDock`；PC 小窗 44→48；歌词三行窗保留整窗悬停作为唯一例外 | 无 |
| 字号 | 5 档 `[13,15,17,19,21]`（reader-float-shared.ts 33-34），作用于 read/bar/lyrics（ReaderMiniBar 475） | 浮条用 desktop-prefs `lyricsFontSize`，14-40 连续（desktop-lib 229-232），影响歌词与条形（lyrics.js 70、242）；常规/迷你档正文字号走阅读页样式，不用这一档 | 语义可共用；取值口径不同 | 定一套共享字号口径（建议 14-40 连续或统一档位表），PC 设置页/浮条/Web dock 同一来源 | 无 |
| 字色与已读色 | `FONT_COLORS` 5 色 + 「跟随主题」（33-41），只写 `--yf-fg`；没有「已读色」 | `TEXT_COLORS` 6 色（lyrics.js 31）；`lyricsTextColor` + `lyricsReadColor`（desktop-lib 134-135）；当前句按 `innerPos` 分段上色（lyrics.js 132-133、CSS 85-86） | 部分 | 共用调色板与偏好键；把「已读色 / 当前句进度着色」补到 Web（数据已有 `al.innerPos`） | 无 |
| 背景色与透明度 | 无控件；卡片用主题 `--bg-1`（FLOAT_CSS 156），PiP 直接铺主题底色（ReaderMiniBar 619） | `lyricsBgColor` + `lyricsBgOpacity`；6 个背景色块 + 透明度滑杆（lyrics.js 48-54、101-117、298-306）；原生透明窗（main.js 472-493） | 部分 | 偏好语义共用；页内浮窗可生效并标注，PiP 明确「窗口本身不透明」；不强行统一 | PiP 无法做窗口级透明；PC 无边框透明窗可 |
| 点击穿透 | 仅条形档；默认开（228-230）；根 `pointer-events:none` + dock 恢复（FLOAT_CSS 157、197-198）；`lock` 按钮只给页内承载（93、102）；PiP 不可穿透 | 仅条形档；默认开（desktop-lib 176）；`setIgnoreMouseEvents(ignore, { forward: true })`（main.js 405-411）；鼠标进控制区临时取消（lyrics.js 371-375、main.js 2246-2252） | 语义/开关可共用；机制不能 | 共用偏好键与按钮语义；实现各留适配（CSS vs 原生） | 原生穿透、CSS 穿透、PiP 不可穿透是三种能力 |
| 拖动与锁定 | 页内浮窗手写指针拖动（160-217），抬手落盘；**没有拖动锁定**；PiP 由 UA 管理 | `lyricsDragLocked`（desktop-lib 145）；渲染层与主进程双重拦截（lyrics.js 315-318、main.js 2477-2479）；拖动用屏幕增量 IPC（311-345） | 增量算法可共用；锁定能力部分可共用 | 抽拖拽增量计算与锁定偏好；Web 页内可加锁定，PiP 隐藏锁按钮 | PiP 窗口拖动由浏览器接管，应用不能锁 |
| 滚动速度与推进节奏 | `SPEED_MS`/`SPEED_LABEL`（58-59）；每 `SPEED_MS` 推进一行，动画固定 280ms | `BAR_SPEED_MS`（desktop-lib 116，数值与 Web 完全重复）；推进间隔 `speedMs`，动画 `speedMs*0.55`（lyrics.js 184、193） | 数值已同、定义重复；动画规则不同 | 数值收进共享 JSON；动画时长抽成同一公式（例如 `clamp(260,900,speed*0.55)`） | 无 |
| 条形档起始位置 | 打开条形档时 `index` 重置为 0（ReaderMiniBar 746-750）；未接阅读页当前位置 | 按阅读页 `/ (scrollHeight-clientHeight)` 比例映射到行（ReaderOverlay 5317-5323） | 可共用 | 抽 `currentBarIndex(lines, scrollTop, scrollHeight, clientHeight)`，两端都用；Web 从 `.rd-content` 取滚动比 | 无 |
| 目录 / 上下一章 | 浮条三形态都有 `toc` / `chapterPrev` / `chapterNext`（FLOAT_TOOLS 85-87），直接调 `reader` store | 常规/迷你档：走共用 `ReaderOverlay` 标题栏的章节按钮；**浮条（歌词/条形）没有目录/章节**，`lyrics-command` 白名单只有 `prev/toggle/next`（main.js 2214） | 可共用（能力层） | 在 `float-tools` 清单里声明 `capability: reader-store`；PC 浮窗先隐藏这三项，后续补 IPC 命令再显示 | PC 浮窗无 store，需新增 IPC 与目录数据 |
| 显示前后句 | **没有设置项**；歌词始终渲染 `prevText/nextText`（252-253），窗高固定 `LYRICS_H=136`（62、120） | `lyricsShowNeighbors`（desktop-lib 140）；设置页（SettingsView 2508-2522）、朗读条设置（ReadAloudBar 661-664）；浮窗按开关隐藏前后行（lyrics.js 126-128）；窗高按字号 + 前后句联动（desktop-lib 672-679；main.js 435-450、2521-2533） | 可共用（Web 漏做） | 共用「showNeighbors」偏好语义与前后句显隐；高度计算属承载层，保留各自实现；两端目标高度公式应先对齐（待拍板） | PiP 创建后不能改尺寸（代码注释与 toast 均写明，待逐版本实测） |
| 阅读位置记忆（章/段） | `reader` store：书架 `lastIdx` / `lastChapter`（reader.ts 171-173、1974-1975）；书签用 `chapterPos`（1183、4385） | 同一份 store，无第二套 | 已共用 | 保持；条形档起始位置接入同一口径（见上一行） | 无 |
| 浮窗几何记忆与钳制 | 页内浮窗：`yuedu.reader.float.geom.v2`，按档位存 `{x,y,w,h,vw,vh}`，窗口尺寸变化按比例还原（67-155）；PiP 位置由 UA 记忆 | desktop-prefs：`lyricsX/Y`、`barX/Y/W/H`、`smallX/Y/W/H`、`miniX/Y/W/H`（desktop-lib 132-177；main.js 504-524、656-686）；按当前显示器 `workArea` 钳制（649-721） | 部分 | 共用几何 schema、尺寸默认值与最小尺寸；钳制函数因坐标系/多屏不同各留一份 | 多显示器/workArea/DPI 只有 PC；PiP 几何只有 UA |
| 浮窗尺寸能力 | 页内浮窗有右下角把手改尺寸；PiP 用户可拖边框，应用不能事后改尺寸 | 浮窗 `resizable: false`（main.js 480）⇒ 用户不能改浮条尺寸；`barW/H` 只由程序写入 | 不能 | 不收敛，作为承载差异记录 | 桌面浮条固定尺寸；Web 可改 |
| 空态与错误提示 | `正文加载中…`（508）、`（正文加载中…）`（538）、`（等待朗读…）`（540）、`目录加载中…`（563）；PiP 降级 toast + 左上角标识（648-693） | 条形空态 `（正文加载中…）`（lyrics.js 147）；歌词无空态占位（renderLyrics 122-139）；建窗失败只写日志（main.js 527-531）；无降级提示（原生窗不失败） | 文案可共用；降级提示不能 | 把固定文案收进共享数据；PC 歌词补「等待朗读」空态 | 降级路径只存在于 Web |
| 关闭语义与入口 | 浮窗关闭 = `webSmallOpen/webLyricsOpen=false`（localStorage）；入口在阅读页「更多」 | 歌词关闭 = `lyricsEnabled=false`（desktop-prefs）+ 隐藏浮窗（main.js 2219-2231）；条形关闭 = `exitSmallMode`（2257）；入口同一「更多」 | 入口已共用；语义相近、存储适配不同 | 保持存储适配；统一按钮文案与「只关窗、不退出应用」语义 | 无 |
| 锁屏/休眠 | 无 | `powerMonitor` 锁屏/休眠隐藏，解锁恢复（main.js 592-600） | 不能 | 不收敛 | 仅桌面有系统事件 |

---

## 2. 已收敛与未收敛

### 2.1 已经收敛的部分（不要再造第二份）

| 能力 | 唯一实现 | 说明 |
|---|---|---|
| 阅读页外壳 / 标题栏 / 工具按钮 | `apps/web/src/components/ReaderOverlay.vue` | PC 与 Web 同一份前端产物；桌面只注入 `SMALL_WINDOW_CSS` 并切换 `rd-small` / `rd-small-head-on` 类 |
| 朗读控制条与朗读设置 | `apps/web/src/components/ReadAloudBar.vue` | 两端共用；只有「歌词响应设置」块受 `lyricsDesktop` 门控 |
| 阅读数据 / 进度 / 书签 / 朗读状态 | `stores/reader.ts`、`stores/read-aloud.ts` | 两端同源；PC 小窗只是同一页面换窗口形状 |
| Web 浮条外壳 | `apps/web/src/components/reader-float-shared.ts` | 外壳 CSS、工具表、字号/字色、速度、浮现判定、空态结构只此一份；PiP 与页内两种承载共用 `buildShell()` |
| 桌面浮窗纯判定 | `apps/desktop/desktop-lib.js` | 偏好归一化、显隐门槛、尺寸/位置计算、IPC 白名单集中在这里，`main.js` 与测试共用 |

### 2.2 桌面与 Web 的重复清单

| 重复项 | 桌面位置 | Web 对应位置 | 判定 |
|---|---|---|---|
| 滚动速度毫秒表与文案 | `desktop-lib.js` 116（`BAR_SPEED_MS`）、`lyrics.js` 144（`SPEED_LABEL`） | `reader-float-shared.ts` 58-59（`SPEED_MS` / `SPEED_LABEL`） | **纯重复** |
| 小窗默认尺寸 / 最小尺寸 | `desktop-lib.js` 97-110（`SMALL_REGULAR_SIZE` 420×320、`SMALL_MINI_SIZE` 240×180、`SMALL_BAR_SIZE` 920×140）；`float-geometry.json` 2-4（180×120） | `ReaderMiniBar.vue` 59-62、118-124（`FLOAT_MIN_W/H`、`BAR_H`、420×320、240×180、920） | **纯重复**；且 `float-geometry.json` 实际没有被 Web 引用（见 2.3） |
| 字号范围 / 颜色候选 | `lyrics.js` 31-34（`TEXT_COLORS`、`BG_COLORS`、`FONT_MIN/MAX`） | `reader-float-shared.ts` 33-41（`FONT_SIZES`、`FONT_COLORS`） | **部分重复**：能力重叠，取值口径不同 |
| 歌词/条形空态文案 | `lyrics.js` 147 | `ReaderMiniBar.vue` 508、538、540、563 | **纯重复** |
| 浮现工具条按钮 | `lyrics.html` 321-337、365-371 | `reader-float-shared.ts` 84-103 | **纯重复**（图标/顺序/标题语义重复） |
| 浮现热区 | `lyrics.html` 107-111、276-281；`ReaderOverlay.vue` 5294-5298（44px） | `reader-float-shared.ts` 64、141-144（48px） | **漂移重复**：两套阈值，一套函数 |
| 三行视口与推进动画 | `lyrics.html` 206-250；`lyrics.js` 151-195 | `reader-float-shared.ts` 172-189；`ReaderMiniBar.vue` 519-531 | **部分重复**：概念相同、DOM/动画实现不同 |
| 条形档分行与起始进度 | `ReaderOverlay.vue` 5303-5323（46 字 + 滚动比例） | `ReaderMiniBar.vue` 255-345（按宽度 + 字符锚点） | **行为重复且结果不同** |
| 点击穿透开关 | `lyrics.js` 355-360 + `main.js` 405-411 | `ReaderMiniBar.vue` 237-241 + `FLOAT_CSS` 157、197-198 | **语义重复、机制不同** |
| 拖动增量计算 | `lyrics.js` 311-345（`screenX/Y` + IPC） | `ReaderMiniBar.vue` 160-217（`clientX/Y` + 本地盒） | **算法重复、坐标系不同** |
| 条形默认宽度来源 | `main.js` 386-393（进入小窗前正常窗宽，≤920） | `ReaderMiniBar.vue` 112-117（`.se-body .rd-content` 实际宽度，fallback 920） | **口径不同**：PC 近似主窗宽，Web 精确正文栏宽 |

### 2.3 桌面必须有、不能收敛的差异

| 差异 | 代码位置 | 为什么不能收敛 |
|---|---|---|
| 无边框 / 透明 / 系统级置顶 / 不抢焦点 / 不进任务栏 | `main.js` 472-493（`frame:false`、`transparent`、`alwaysOnTop`、`skipTaskbar`、`focusable:false`、`hasShadow:false`） | Web 没有创建 OS 窗口的能力；PiP 不能透明、不能去标题栏、不能系统级置顶 |
| 原生点击穿透 | `main.js` 405-411（`setIgnoreMouseEvents(..., { forward: true })`）+ `2246-2252` hover 临时取消 | CSS `pointer-events:none` 只作用于页面内；PiP 完全不支持 |
| 多显示器 / 工作区钳制 / DPI | `main.js` 374-384、`desktop-lib.js` 649-721 | 浏览器拿不到多显示器 `workArea` |
| WCO 标题栏收成 0 高 + 渲染层补丁注入 | `main.js` 242-248、265-321 + `SMALL_WINDOW_CSS`（`-webkit-app-region: drag/no-drag`） | Windows 原生标题栏与拖动区只有 Electron 有 |
| 独立 renderer + preload + IPC | `main.js` 2207-2277、`2477-2534`；`lyrics-preload.js` | Web 浮窗与阅读页同上下文，不需要桥；PC 浮窗必须跨进程 |
| 偏好文件 | desktop-prefs JSON（`desktop-lib.js` 118-177） | Web 无本地文件写权限；只能 localStorage |
| 显隐门槛与系统状态 | `desktop-lib.js` 635-646、`main.js` 592-600 | PC 可后台/失焦显示、锁屏隐藏；Web 依附页面与 PiP 生命周期 |
| 浮窗尺寸固定 | `main.js` 480（`resizable:false`） | Web 页内可拖把手、PiP 用户可改；PC 浮条当前不可改，属产品选择 |
| PiP 降级与提示 | `ReaderMiniBar.vue` 648-693、762 | 只有 Web 会请求 PiP、会失败降级；PC 原生窗不失败 |

### 2.4 一个需要先纠正的事实

`desktop-lib.js` 第 33-34 行注释写着：

> `apps/web/src/components/ReaderMiniBar.vue` 相对导入同一份（`float-geometry.json`）——两边读的是同一个文件，不存在漂移。

实际代码是：

- `desktop-lib.js` 36 行 `require('./float-geometry.json')`；
- `ReaderMiniBar.vue` 59-62 行硬编码 `FLOAT_MIN_W=180`、`FLOAT_MIN_H=120`；
- 全仓 `apps/web` 没有任何对 `float-geometry.json` 的引用。

结论：**这句「同一份文件」目前不成立，Web 侧是硬编码值**。这是本次评估里最重要的一处「名义共用、实际未共用」，应作为 P0 项直接修掉（要么让 Web 真导入，要么改掉注释）。

---

## 3. 具体分叉案例

### 3.1 案例一：PC 歌词有「显示前后句」，Web 没有

**现状（来自代码）**

- PC：
  - 偏好 `lyricsShowNeighbors` 默认 `true`（`desktop-lib.js` 140）。
  - 三处入口：设置页（`SettingsView.vue` 2508-2522）、朗读控制条设置面板（`ReadAloudBar.vue` 661-664）、浮窗设置面板本身没有这一项（`lyrics.html` 340-363 只有字号/文字色/背景色/透明度/锁定）。
  - 渲染：`renderLyrics` 按开关隐藏前后行（`lyrics.js` 126-128）。
  - 尺寸联动：`lyricsWindowHeight(fontSize, showNeighbors)`（`desktop-lib.js` 672-679），字号/开关变化时底边不动、向上伸缩（`main.js` 435-450）。
- Web：
  - `ReaderMiniBar` 始终渲染 `prevText/nextText`（252-253），没有开关。
  - 歌词窗高固定 `LYRICS_H=136`（`reader-float-shared.ts` 62；`ReaderMiniBar` 120），不随字号或前后句变化。
  - `ReadAloudBar` 的「歌词响应设置」整块被 `lyricsOn && lyricsDesktop` 门控（630），Web 不显示。
  - 但 Web 已有 `al.innerPos`（`read-aloud.ts` 244、780），具备做「当前句已读/未读」分段着色的数据条件。

**判断**

这不是平台限制，而是 Web 漏做。两端都能实现「只显示当前句」。

**应收敛成什么形态**

1. 偏好语义只定义一次：`showNeighbors`（布尔）+ 字号 + 文字色 + 已读色 + 背景色/透明度，作为「歌词视图偏好」的共享语义层。
2. 存储适配分开：PC 写 desktop-prefs；Web 写 localStorage。UI 不各自维护状态，统一由 `ReadAloudBar` 的「歌词响应设置」展示和修改，去掉 `lyricsDesktop` 门控，改用注入的读写适配器。
3. 渲染一致：`ReaderMiniBar` 在 `mode='lyrics'` 时按 `showNeighbors` 隐藏前后行；补 `innerPos` 分段着色。
4. 高度是承载差异：
   - PC 原生窗：继续 `lyricsWindowHeight` + `setBounds`（底边固定）。
   - Web 页内浮窗：可以随时改盒高，跟随开关。
   - Web PiP：创建后不能改尺寸（`ReaderMiniBar` 762 的 toast 与注释均写明）⇒ 建议保留三行固定高度、只隐藏文字，或重新创建 PiP；**不要**为了改高度反复关闭/重开窗口。
5. 两端默认高度目前并不一致：22px 字号下 `lyricsWindowHeight` 算出 88px，而 Web `LYRICS_H=136`。哪个是目标观感**待拍板**；收敛前不要把这个差异当成「已经共用」。

### 3.2 案例二：浮现工具条，两端各一套热区判定

**现状（来自代码）**

- Web 浮条：`shouldRevealDock(offsetY)`，阈值 `DOCK_REVEAL_H=48`（`reader-float-shared.ts` 64、141-144）；PiP 用 `e.clientY`（`ReaderMiniBar` 627-631），页内用「距根节点顶部」`offsetY`（192-193）。
- PC 小窗：`onSmallMouseMove` 用 `e.clientY <= 44`（`ReaderOverlay.vue` 5294-5298）；桌面壳注入 CSS 把标题栏上下 padding 收到 8px，让 40px 高的工具条整条落进热区（`main.js` 265-291）。
- PC 浮条：`body:hover .ly-actions` / `body:hover .bar-controls`（`lyrics.html` 107-111、276-281）——鼠标进窗任意位置都浮现。

**判断**

- 44 与 48 是纯漂移：同一个交互在两个端用两个数字，且 `SettingsView.vue` 2425 的用户说明还写着 44px。
- PC 浮条用 `body:hover` 不是平台限制，而是另一种实现；对三行歌词窗（高约 88-136px）来说，整窗悬停是合理的，因为整窗就是内容本身；对条形窗（高 140px）则接近「整窗都算热区」，与 Web 的「顶部 48px」不一致。

**应收敛成什么形态**

1. 只保留一个阈值和一个函数：`DOCK_REVEAL_H = 48`、`shouldRevealDock(offsetY)`。
2. `ReaderOverlay` 的小窗热区改成引用 `DOCK_REVEAL_H`，删除硬编码 44；同步更新设置页文案。
3. PC 浮条改成 `pointermove` + `shouldRevealDock`，输入为「距窗口内容顶部」；工具条位置统一到右上角（当前 Web `FLOAT_CSS` 的 `.yf-dock` 位置）。
4. **唯一例外**：三行歌词窗保留「整窗悬停即浮现」。理由写进代码注释：窗口高度小于内容区可视高度且整窗就是歌词卡片，若只认顶部 48px，底部文字区的用户动作无法唤出；这是内容形态差异，不是平台差异。
5. 设置面板（PC 的 `.ly-settings`）保留底部弹出，因为它是桌面独有能力（背景/透明度/拖动锁定）；字号/字色可以改由共享 dock 的 `A− / A+ / 色` 按钮承担，避免再维护第二套入口。

### 3.3 案例三：条形档「46 字切行」与「按宽度切行」

**现状（来自代码）**

- PC：`buildBarLines` 固定每 46 字切一段（`ReaderOverlay.vue` 5303-5316），起始进度按滚动比例映射（5317-5323）；`lyrics.html` 行样式 `white-space: nowrap; text-overflow: ellipsis`（232-244）。
- Web：`takeByWidth` 用 canvas 测量字体宽度切行（`ReaderMiniBar.vue` 255-305），行允许换行、不裁字（`FLOAT_CSS` 176-181），起始进度用字符 `start` 锚点（306-345）。

**判断**

- 这是**行为差异**，不是常量重复：同样的正文在 PC 条形档会被截断省略，Web 会换行；字号变化时 PC 行宽不跟随，Web 会重切并靠字符锚点保持进度。
- 不能只把 `46` 搬到共享文件就算收敛。

**应收敛成什么形态**

1. 抽 `splitBarLines(paragraphs, maxWidthPx, fontPx)` → `{ text, start }[]`，Web 用它，PC 也用它。
2. PC 侧需要先拿到浮条真实宽度：当前 `yuedu:float-reading` 的白名单（`desktop-lib.js` 784-804）没有宽度字段，`ReaderOverlay` 也不知道浮窗宽度（`smallStatePayload` 的 `barWidth` 是默认 920，不是实时值）。需要主进程在窗宽变化时把宽度回推给渲染层，渲染层再重切。
3. 在这条数据通道补齐之前，**不要**把 PC 改成「按宽度切」；否则会按主窗宽度算，结果仍然错。

---

## 4. 收敛方案（按优先级）

> 排期按「阶段」而非时间；每个阶段都必须等当前正在改同一文件的会话提交后再动，避免覆盖未提交改动。

### P0：零风险纯重复消除（不改行为）

| 编号 | 改动面 | 改法 | 风险 | 需要谁先让路 | 阶段 |
|---|---|---|---|---|---|
| P0-1 | `apps/desktop/float-geometry.json`、`apps/desktop/desktop-lib.js`、`apps/web/src/components/reader-float-shared.ts`、`apps/web/src/components/ReaderMiniBar.vue` | 把纯数值/文案扩进现有 `float-geometry.json`：最小尺寸、三档默认尺寸、条形最小尺寸、速度毫秒表与文案、浮现热区、字号范围、调色板、空态文案。`desktop-lib` 改为 `require` 这些字段（现在只用了 `minWidth/minHeight`），Web 从同一 JSON 导入并派生导出 | 低。唯一待验证的是 Vite 对 `apps/desktop` 下 JSON 的跨目录导入（`resolveJsonModule:true` 已开，开发/构建需各跑一次） | `ReaderMiniBar.vue` 会话；`desktop-lib.js` 当前不在冲突名单 | 阶段 0 |
| P0-2 | `apps/web/src/components/ReaderOverlay.vue`（5294-5298）、`reader-float-shared.ts`、`apps/web/src/views/SettingsView.vue`（2425 文案） | 小窗热区 44 → `DOCK_REVEAL_H`（48）；设置页文案同步；不改注入 CSS 的 8px padding（40px 条仍在 48px 内） | 低。只影响小窗顶部 4px | `ReaderOverlay.vue` 会话 | 阶段 0 |
| P0-3 | `apps/desktop/desktop-lib.js`（33-34 注释）、`apps/desktop/lyrics.js`（147）、`ReaderMiniBar.vue`（508/538/540/563） | 修正「Web 已导入 float-geometry.json」的失实注释（P0-1 落地后即可改为事实）；空态文案统一从共享数据取；PC 歌词补「等待朗读」占位 | 低 | `lyrics.js` 会话；`ReaderMiniBar.vue` 会话 | 阶段 0 |
| P0-4 | `apps/desktop/lyrics.js`（144、184、193） | `SPEED_LABEL` 与动画时长公式改为从共享数据/同一公式派生；数值先保持不变 | 低 | `lyrics.js` 会话 | 阶段 0 |

### P1：低/中风险语义收敛（需要改少量结构）

| 编号 | 改动面 | 改法 | 风险 | 需要谁先让路 | 阶段 |
|---|---|---|---|---|---|
| P1-1 Web 补「显示前后句」 | `ReadAloudBar.vue`（630-666）、`reader-float-shared.ts`、`ReaderMiniBar.vue`、`ReaderOverlay.vue` | 去掉 `lyricsDesktop` 门控，改成「共享 UI + 平台适配器」；Web 偏好写 localStorage，PC 写 desktop-prefs；歌词按开关隐藏前后行；补 `innerPos` 分段着色；PiP 高度按 3.1 的结论处理 | 中。PiP 不可改尺寸；Web 字号档位与 PC 14-40 不一致 | `ReaderMiniBar.vue`、`ReaderOverlay.vue`、`ReadAloudBar.vue` 三个会话全部让路 | 阶段 1 |
| P1-2 条形档起始进度统一 | `reader-float-shared.ts` 新增 `currentBarIndex`；`ReaderOverlay.vue` 5303-5323 改用它；`ReaderMiniBar.vue` 746-750 打开条形档时按 `.rd-content` 滚动比定位 | Web 打开条形档不再从第 0 行开始，而是和 PC 一样从当前阅读位置附近开始 | 低-中。仅条形档；需验证首次打开、换章、字号变化后的定位 | `ReaderMiniBar.vue`、`ReaderOverlay.vue` 会话 | 阶段 1 |
| P1-3 Web 页内浮条补拖动锁定 | `reader-float-shared.ts`（新增偏好键与工具项）、`ReaderMiniBar.vue`（`startDrag` 入口拦截） | 新增 `dragLock` 语义；页内承载显示锁按钮，PiP 隐藏（UA 拖动不可锁）；不改 PC 已有 `lyricsDragLocked` 语义 | 低。仅页内浮条；注意与现有 `lock`（点击穿透）命名区分 | `ReaderMiniBar.vue` 会话 | 阶段 1 |
| P1-4 浮条按钮清单合一 | 新增 `float-tools` 数据（可并入 P0-1 的 JSON）；`reader-float-shared.ts` 由数据生成 `FLOAT_TOOLS`；`main.js` 在 `float-update` 里下发清单；`lyrics.js` 按清单动态建钮 | 按钮 id/图标/标题/形态归属只写一次；PC 浮窗按 `capability` 过滤（目录/章节暂不显示） | 中。桌面三文件同时改；顺序/图标错位会直接可见 | `main.js`、`lyrics.js`、`lyrics.html` 会话让路 | 阶段 2 |
| P1-5 PC 浮窗补目录/章节（可选） | `main.js` 新增 `yuedu:lyrics-command` 允许值、`lyrics-preload.js` 暴露命令、`lyrics.js` 处理；主窗回推目录/章节标题 | 让浮条拥有与 Web 相同的 3 个阅读控制钮 | 中-高。需要新增数据回推与 IPC 白名单；会扩大桌面对 Web 状态的依赖 | 桌面会话让路 | 阶段 2（产品确认后） |

### P2：需要改结构、收益明确但改动面更大的项

| 编号 | 改动面 | 改法 | 风险 | 需要谁先让路 | 阶段 |
|---|---|---|---|---|---|
| P2-1 条形档按宽度切行 | `main.js`（窗宽变化回推 + `float-reading` 增加 `width`）、`desktop-lib.js` 白名单、`ReaderOverlay.vue`、`reader-float-shared.ts`、`ReaderMiniBar.vue` | 共享 `splitBarLines`；PC 收到真实窗宽后重切；行渲染保持各自文档 | 中-高。条形档视觉会变（从截断省略变为换行）；需回归换章/字号/窗宽变化 | `ReaderOverlay.vue` + 桌面三文件 | 阶段 2 |
| P2-2 Web 页内浮条背景色/透明度 | `reader-float-shared.ts`、`ReaderMiniBar.vue` | 复用 PC 的背景色/透明度语义；页内浮窗生效；PiP 明确标注「窗口不透明」，仅卡片底色 | 低-中。需产品确认 Web 是否要暴露这组设置 | `ReaderMiniBar.vue` 会话 | 阶段 2 |
| P2-3 整壳 DOM/CSS 统一 | `lyrics.html`、`lyrics.js`、`reader-float-shared.ts` + 新增共享脚本/样式 | 让桌面浮窗加载同一份 `FLOAT_CSS` 与外壳 DOM，`lyrics.js` 只做 IPC 适配 | 高。`file://` + CSP 下共享脚本加载方式未验证；桌面三文件同时重写；视觉回归面大 | 桌面三文件会话全部让路 | **不排期**（见 4.2） |

### 4.1 明确不该收敛的项

1. **原生窗口选项**（`frame:false`、`transparent`、`alwaysOnTop:screen-saver`、`skipTaskbar`、`focusable:false`、`hasShadow:false`）——Web 没有对应能力，PiP 也做不到。
2. **`setIgnoreMouseEvents + forward`** 与 CSS `pointer-events:none`——两种机制语义相近但能力不同，强行统一会让其中一端失去功能。
3. **多显示器 `workArea` / DPI 钳制**——浏览器拿不到多屏工作区；Web 用视口比例还原是正确的适配，不应改成绝对坐标。
4. **WCO 标题栏 + `insertCSS` + `-webkit-app-region` 拖动区**——Windows 专属，且代码已有「drag 区吞鼠标事件」的实测教训。
5. **独立 renderer / preload / IPC / desktop-prefs 文件**——跨进程是桌面浮窗成立的前提。
6. **`lyricsShouldShow` 的显隐门槛与 `powerMonitor`**——PC 的「后台/失焦显示、锁屏隐藏」是平台能力；Web 的 `al.active` 门槛是页面生命周期。
7. **PiP 生命周期、UA 记忆几何、窗口不透明、标题栏不可去**——Web 平台限制，代码注释已如实写明。
8. **小窗正文渲染器**——PC 常规/迷你档必须保留完整阅读页（同一 `ReaderOverlay`），Web 浮窗是轻量正文；这是窗口形态决定的差异，不是实现偷懒。
9. **浮窗尺寸能力**——PC 浮条 `resizable:false`，Web 页内/PiP 可改；不要为了「一致」给桌面浮条强行加改尺寸（会与固定 3 行/条形高度假设冲突）。
10. **歌词窗高度计算**——属于承载层几何（原生 `setBounds` vs PiP 固定尺寸）。可共享「前后句显隐」语义，但高度公式与落点不应强行一套；目标观感需先对齐（见 4.3）。

### 4.2 为什么不建议现在做「整壳统一」

一句话收益：浮条外壳从「Web 一份 + 桌面一份」变成「一份」。

代价：

- 桌面 `lyrics.html` 是 `file://` 文档，CSP 为 `default-src 'self'`；共享 ESM 脚本在 `file://` 下能否加载**待确认**，改成 classic script + 全局对象又会污染 Web 侧；
- 需要同时改 `lyrics.html`、`lyrics.js`、`main.js`，而这三个文件正在被并行会话修改；
- `yf-*` DOM 假设 PiP/页面承载，桌面需要额外适配 IPC、透明窗、原生穿透，视觉回归面大。

结论：**不排期**；先做 P1-4 的「按钮清单」与 P0-1 的「数值/文案」收敛。等桌面浮窗 IPC 稳定、且确认 `file://` 共享脚本可行后，再单独评估。

### 4.3 需要产品拍板的决策点

1. 共享字号口径：继续 PC 的 14-40 连续，还是采用 Web 的 5 档（13/15/17/19/21）？两端当前不一致。
2. 歌词窗目标高度：22px 字号下 PC 公式为 88px，Web 固定 136px；哪个是目标观感？
3. Web 歌词 PiP 在「关闭前后句」时：保留三行固定高度只隐藏文字，还是重建 PiP 以缩短窗口？（推荐前者）
4. Web 页内浮条是否暴露「背景色 / 透明度」？PiP 只能改卡片底色，不能窗口透明，是否仍展示并标注？
5. PC 浮条是否要补目录/上下一章？这会把桌面浮窗从「展示器」变成「阅读控制器」，IPC 面扩大。

---

## 5. 待确认清单

1. `apps/web` 从 `apps/desktop/float-geometry.json` 跨目录导入，在 Vite 开发与生产构建下是否都能通过（`resolveJsonModule` 已开，但未实跑）。
2. Document PiP 窗口创建后能否改尺寸：代码注释与 toast 均写「不能」，但未在本仓目标浏览器版本逐项实测。
3. PC 歌词窗高度 88px 与 Web `LYRICS_H=136` 的差异是否为有意设计。
4. 桌面 `file://` + CSP 下加载共享脚本的可行方式（ESM / classic script / `<link>` CSS）。
5. `desktop-lib.js` 758 行注释称「用户拖拽/缩放过宽高后以落盘值为准」，但 `main.js` 480 行浮窗 `resizable:false`，用户实际不能改尺寸；这是注释过期还是另有窗口属性切换逻辑，待确认。
6. PC 浮条是否计划支持目录/章节（决定 P1-4 的 `capability` 字段和 P1-5 是否做）。

---

## 6. 本次评估未做的事

- 未修改任何代码或构建产物。
- 未运行构建、未重启服务、未启动 Electron。
- 未对两端浮窗做实机视觉回归；本文所有结论均来自静态代码阅读。

---

## 7. 落地状态回填（2026-11-19）

| 编号 | 状态 | 依据（当前代码） |
|---|---|---|
| P0-1 数值/文案共享 | **已落地** | `reader-float-shared.ts:11` 直接 `import floatGeometry from '../../desktop/float-geometry.json'`；`desktop-lib.js` `require` 同一文件；最小尺寸、热区、调色板只此一份 |
| P0-2 热区统一 48 | **已落地** | `DOCK_REVEAL_H = floatGeometry.headZoneHeight`；`ReaderOverlay.vue:5764` 用它判定小窗顶部热区，硬编码 44 已删除 |
| P0-3 失实注释 / 空态文案 | **部分落地** | §2.4 的「Web 未导入」注释已随 P0-1 改掉；两端空态文案仍各写一份（`lyrics.js:477` 与 `ReaderMiniBar`） |
| P0-4 速度表 / 动画公式 | **部分落地** | 数值仍两处定义：`reader-float-shared.ts:63` 的 `SPEED_MS` 与 `desktop-lib.js` 的 `BAR_SPEED_MS`，两者取值相同；动画公式未抽成同一函数 |
| P1-1 Web「显示前后句」 | **已落地** | 偏好键 `yuedu.reader.lyrics.showNeighbors` 与桌面 `lyricsShowNeighbors` 同语义；`ReaderMiniBar` 按开关隐藏前后行 |
| P1-2 条形档起始进度 | **未落地** | `currentBarIndex` 仍是 `ReaderOverlay.vue:5784` 的局部函数，未抽进共享模块 |
| P1-3 Web 页内浮条拖动锁定 | **未落地** | 页内浮条仍无 dragLock（PiP 本来也不可锁） |
| P1-4 浮条按钮清单合一 | **已落地** | PC 浮窗工具条统一为一张表，三态共用（目录 / 上下一章 / 字号 / 色盘 / 前后句 / 速度 / 锁定 / 关闭） |
| P1-5 PC 浮窗目录与章节 | **已落地** | `lyrics.html` 的 `toc` / `chapterPrev` / `chapterNext` 三态可用，数据由主窗回推 |
| P2-1 条形按宽度切行 | **未落地** | PC 仍固定 46 字切行；共享 `splitBarLines` 未抽。重开前提是先有「浮窗真实宽度回推」通道，否则会按主窗宽切错 |
| P2-2 Web 背景色/透明度 | **已落地** | Web 小窗字色/背景浮层已补（`f2eee35`） |
| P2-3 整壳 DOM/CSS 统一 | **维持不排期** | 结论不变（`file://` + CSP 共享脚本未验证，且桌面三文件改动面大） |

**补充结论**：§4.3 的五个产品决策点中，「共享字号口径」「歌词窗目标高度」「PiP 关前后句是否缩窗」
已在 11-09 ~ 11-15 的三态统一里按实际观感定稿（PC 与 Web 各按承载能力实现，不再强行对齐数值）；
剩下 P1-2 / P2-1 属「先补数据通道再收敛」，不设时间点。
