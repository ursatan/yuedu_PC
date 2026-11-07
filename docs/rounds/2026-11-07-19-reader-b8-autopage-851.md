# #851 阅读体验包 B8：屏幕常亮 + 自动翻页（与朗读互斥 / 不计时长）

入口：阅读页 `⋯ 更多 → 样式 → 动画`（与「自动滚动」同 Tab）。改动只涉及：
`apps/web/src/utils/keep-awake.ts`（新）、`apps/web/src/utils/auto-page.ts`（新）、
`apps/web/src/components/ReaderOverlay.vue`。未动 `apps/desktop/**`，未动 `packages/core` 的 `maxPerHost`。

## 0. 用户拍板（2026-11-07）

| 项 | 决定 | 落地 |
|---|---|---|
| ① 屏幕常亮默认 | **关** | `keepAwakePref` 默认 `false`（localStorage 持久化，只写本地） |
| ② 自动翻页档位 | **4 / 8 / 12 / 20 / 30 秒** | `AUTO_PAGE_SECONDS`，默认 8 秒；坏值取最接近档 |
| ③ 自动阅读计入时长 | **不计入** | `statsCountable` 增加 `!autoPageOn`（切态时先按旧态结算） |
| ④ 与 TTS | **强制互斥** | 开自动翻页 ⇒ `al.stop()` + 收朗读浮条；朗读进入 playing ⇒ 自动翻页停 |

## 1. 上游 Legado 口径（`F:\legado`，GPL-3.0：只参考机制，独立实现）

| 上游位置 | 机制 | 本仓对齐 / 偏离 |
|---|---|---|
| `AutoPager.kt:155-165` | `fillPage(NEXT)` 返回 `false` ⇒ `stop()` | **对齐**：到最后一章末页自动停 |
| `TextPageFactory.kt:46-64` | 章末 `moveToNextChapter` | **对齐**：章末自动接下一章，不停在章末 |
| `ReadBookActivity.kt:2063-2073` | 开自动翻页先 `ReadAloud.stop(this)` | **对齐**：开自动翻页即停朗读 |
| `ReadBookActivity.kt:745` | `onPause → autoPageStop()` | **对齐**：浮层关闭 / 标签页隐藏 / 离开正文即停 |
| `AutoPager.kt:11,54` | 1~60 秒滑块 | **偏离**：离散 5 档（用户拍板 4/8/12/20/30） |
| `ReadBookActivity.kt:2071` | 开自动翻页顺带 `screenTimeOut=-1L` | **偏离**：常亮是独立开关、默认关，不被自动翻页偷偷打开（用户拍板） |
| 无 | 「自动阅读不计时长」 | **本仓口径**（`read-stats` 有效日 `sec>60`，自动段不累计） |
| — | 上游未读到底时的「读完自动停止」 | 上游 `fillPage` 到末章返回 false 即停；本仓额外给 toast 提示，不静默 |

补充：上游 `ReadView.kt:1176-1184` 手指按下会 `autoPager.pause()`、抬起后 `resume()`；
本仓**有意不做**手势暂停（阅读页分页手势与面板点击路径多，暂停/恢复更易误触），
只保留用户可显式关开关 —— 差异记在这里，便于后续按实机反馈再补。

## 2. 实现要点

- **自动翻页**：`setTimeout` 链（不是 `setInterval`），到点后：
  - 非分页（滚动/漫画/PDF/HTML）⇒ 自动停；
  - `paged.measuring` / `!paged.ready` ⇒ **顺延一档**（防止连翻丢页；翻页动画最长 0.33s，
    小于最小档 4s，不需要为动画单独加闩锁，也不依赖并行分支的 `curlOn`）；
  - 本章末页 ⇒ `nextChapterPastEnd()`（续章）；全书最后一章末页 ⇒ `stopAutoPage('已到全书末尾，自动翻页停止')`；
  - 标签页隐藏 ⇒ 停（对齐上游 `onPause`）；
  - 关闭浮层 / 退出正文 / 切滚动模式 ⇒ 停；开「自动滚动」与开「自动翻页」互斥兜底。
- **屏幕常亮**：`navigator.wakeLock.request('screen')`（`keep-awake.ts`），
  - 只在阅读浮层打开且开关为开时持有；关浮层立即 `release()`；
  - 标签页隐藏由浏览器自动回收，回到前台且仍开则重新申请；
  - 环境不支持时界面如实写「需要 Screen Wake Lock + https/localhost」，不伪造（不用隐藏视频等 trick）。
- **时长豁免**：沿用既有「15s 心跳 + 切态立即结算」；开/关自动翻页的瞬间按旧态结算，
  自动段不进入 `read-stats`。
- 未触碰 `ReaderOverlay.vue` 里 `pageAnim === 2` 的仿真翻页分支（并行会话），只复用了
  既有的 `turnPage(1)` / `nextChapterPastEnd()`。

## 3. 实测（真构建 3399 临时实例 + headless Chromium，`tmp/probe-b8.mjs`）

```
ui = { opts: [4,8,12,20,30], autoPage:{present:true,on:false}, keepAwake:{present:true,on:false},
       wake:{pref:null,requests:0,released:0,active:0} }        ← 常亮默认关、档位恰好五档

autoTurn = { start:{cur:1,total:7},
             first:{ms:4012,page:{cur:2,total:7}},
             second:{ms:4008,page:{cur:3,total:7}} }             ← 4 秒档连续两页均 ~4.0s

mutexSpeechStopsAuto   = { speech:"playing", switchAfter:{on:false} }
mutexAutoStopsSpeech   = { speechBefore:"playing", speechAfter:"idle", switchAfter:{on:true} }
                                                            ← 两个方向互斥都生效

stats = { manual:{before:1,after:18,delta:17},
          autoPage:{before:18,after:18,delta:0} }             ← 手动 17s 计入；自动翻页 17s 计入 0

chapterContinue = { from:{idx:0}, atLastPage:{cur:7,total:7},
                    switched:{ok:true,ms:4040}, now:{idx:1},
                    switchStillOn:{on:true}, label:{cur:1,total:4} }
                                                            ← 章末自动接下一章后继续翻

lastChapter = { stopped:{ok:true,ms:4027}, switchAfter:{on:false},
                toast:"已到全书末尾，自动翻页停止" }         ← 读完全书自动停 + 提示

keepAwakeSteps = [ default {pref:null, requests:0, active:0, sw:off},
                   on      {pref:"1", requests:1, active:1, sw:on},
                   closed  {released:1, active:0},
                   reopen  {requests:2, active:1, sw:on},
                   off     {pref:"0", released:2, active:0, sw:off} ]

scrollMode = { sw:{present:true,on:false,disabled:true},
               hint:"当前是滚动模式 —— 自动翻页只在分页模式生效（切上面「视图模式 → 分页」即可）。",
               clickResult:"disabled" }
```

探针内 `==== CONSOLE ERRORS ====` 为空。截图/序列见上文 JSON（`tmp/probe-b8-result.json`）。

## 4. 门禁与清理

- `pnpm --filter @yuedu/web build` ✅；`pnpm check:docs` 0 超标。
- `pnpm --filter @yuedu/web typecheck` 当前**唯一报错在 `ShelfView.vue:222`**（并行会话未提交的改动，
  `encodeItemKey(b.key)` 处 `b.key` 仍为 `string | undefined`），不在本轮文件内；本轮新增/修改文件本身无报错。
- 临时 3399 实例 + 临时数据目录 `tmp/probe-b8` 已停用并清理；未重启用户的 3000。

## 5. 提交拆分说明（重要）

`git commit <pathspec>` 等价于 `--only`，按**工作区内容**提交该文件 —— 而 `ReaderOverlay.vue`
此刻同时带着并行会话未提交的 `#849` 仿真翻页接线，所以 `#851` 的提交里混入了那部分接线。
为不让该提交单独构建失败，紧接着用 `fd8de72` **只补入** `apps/web/src/utils/page-curl/`
（并行会话的模块文件，一字未改）。本轮的 B8 代码与 `#849` 分支互不重叠：
B8 没有改 `pageAnim === 2` 分支，也没有依赖 `curlOn`（已把该闩锁从 `tickAutoPage` 移除）。
并行会话后续继续在其工作区维护该分支即可，不会被本轮回退。

