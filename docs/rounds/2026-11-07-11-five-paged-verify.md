# 2026-11-07-11 · #841 五项分页行为实机自动化验收（朗读跟页 / 书签 / 替换简繁 / 章末 / 漫画PDF）

> 本轮只做**验证**，不改业务实现。缺陷只记录（含最小复现 / 期望与实际 / 证据），修复交给对应实现那一路。

## 测的是哪份代码（重要）

| 项 | 值 |
| --- | -- |
| HEAD | `448e082`（2026-11-07 14:16:41，`#840` 无限滚动那轮） |
| 工作区未提交 | 5 个文件（另一会话的 TTS / 分页改动）：`apps/web/src/components/ReaderOverlay.vue`(14:28:07)、`stores/read-aloud.ts`、`utils/http-tts-engine.ts`、`components/TtsEnginePanel.vue`、`utils/read-aloud-core.ts`（14:18–14:28） |
| 测试产物 | **工作区 14:37:35 现场 `vite build`** → `tmp/verify835/dist-current`（入口 `index-DwXa9g5E.js`），已包含 14:28:07 的 `ReaderOverlay.vue` 改动 |
| 隔离实例 | `PORT=3399` + `YUEDU_DATA_DIR=tmp/verify835/data` + `YUEDU_WEB_DIST=tmp/verify835/dist-current`；**未碰用户 3000** |
| 浏览器 | `chrome-headless-shell`（CDP 9295，`--autoplay-policy=no-user-gesture-required`），手写 CDP client |
| 合成书 | IndexedDB `yuedu-offline` v3：3 章 × 90 段；第 55 段为 1173 字长段；每 6 段含「這裡有一個秘密。」（简繁/替换要用） |
| 探针 / 证据 | `tmp/probe835-five.mjs` → `tmp/verify835/results.json` + `tmp/verify835/item*.png` |

⚠️ 会话期间 HEAD 从 `a245f3f` 前进到 `448e082`，且 `ReaderOverlay.vue` 在 14:28 又被改了一次。**本节结论只对应上面这份 14:37:35 的构建产物**，不是 HEAD 的结论。

## 结论速览

| # | 项 | 结论 |
| -- | -- | -- |
| 1 | 朗读自动跟页（跨页 / 自动推进 / 暂停继续 / 跨章 / 换引擎） | **通过**（逻辑层；真实引擎出声未验，见限制） |
| 2 | 书签定位（分页 / 滚动 / 退出重进 / 改字号） | **不通过**：长段中点只落段头页（P2）；改字号后首次点击落第 1 页（P2 竞态） |
| 3 | 替换规则 + 简繁转换（分页切片） | **通过** |
| 4 | 章末接下一章 / 首章往前翻 | **通过**（含书架进度同步） |
| 5 | 漫画 / PDF 排除分页 | 漫画**通过**；PDF「不进分页轨道 / 不溢出」**通过**，实际页渲染**无法验证**（见限制与 P1） |

## 1. 朗读自动跟页 —— 通过（逻辑层）

**判据**：分页模式下 `al.currentParagraph` 变化时，当前页应自动切到该句所在页，且该句有 `.rd-speaking` 高亮；跨页、自动推进、暂停/继续、跨章、换引擎各一次。

**操作**：`r.setViewMode('paged')` → 打开第 0 章 → `al.play()`；把 `al.index` 分别设到跨页句 / `al.sentences.length-1`，用注入引擎的 `emitEnd()` 触发自动推进；`al.pause()/resume()`；`al.refreshTtsBackend()` 从注入引擎切到 `http://127.0.0.1:3398/tts.wav` 的本地 WAV 替身引擎。

**结果**：
- 跨页：page 1 → 8，`speaking=70`，目标句所在段在本页（`curFrag` 命中）✅
- 自动推进：`emitEnd` 后 idx 192 → 193，页保持 8 ✅
- 暂停/继续：暂停后 idx/页不动；继续后跟到 page 9、`speaking=82` ✅
- 跨章：末句后 idx 归 0、`chapterIdx 0 → 1`、page 1 / 9、`state=playing` ✅
- 换引擎：`usingHttp=true`（标签「本地WAV替身」），idx/pos 保留，跟页 page 1 → 3、`speaking=35`；`<audio>` 真实播放推进 idx 6 → 7（1362ms）✅

**证据**：`results.json#item1`（`crossPage/afterEnd/pauseResume/crossChapter/engineSwitch`）；截图 `tmp/verify835/item1-*.png`。替身 WAV 经 `POST /api/tts/speak` 返回 `200 audio/wav 14444B`。

## 2. 书签定位（分页） —— 不通过

**判据**：分页下加书签（段内某处）→ 点书签应落到「含该字符」的段与页；退出重进 / 切滚动再切回分页 / 改字号后同样成立。

**操作**：清理旧书签后加 2 条 —— 短段 `para20 +12`（10 字）、长段 `para55 +900`（10 字）；逐场景点侧栏「跳转」，用 `p[data-p][data-p-start]` 校验目标字符是否在本页。

**结果**：
| 子场景 | 结果 |
| -- | -- |
| 分页点短段书签 | ✅ page 2，frag 含书签文字 |
| 退出重进（关浮层再 `open 0`） | ✅ 落正确页 |
| 切滚动再切回分页 | ✅ page 3，frag 命中 |
| 滚动模式点书签 | ✅ `scrollTop 954`，目标段 `rect 453–517` 在视口内，`.rd-flash` 命中 |
| 改字号 20 → 32（9 → 15 页） | ✅ page 3，frag 命中 |
| **长段中点（para55 +900）** | ❌ 落 page 5（段头页），字符实际在 **page 6**；`frag.start=0` |

**证据**：`results.json#item2`（`jumpShort/afterReopen/inScroll/backToPaged/afterFont/jumpLong`）；截图 `item2-*.png`（`item2-bookmark-long.png` 是落在段头页的现场）。

## 3. 替换规则 + 简繁转换（分页） —— 通过

**判据**：开 `rr.rules`（`秘密`→`机密`，非正则）与 `chineseConverterType=1`（繁→简）后，分页切片重组出的文本应与 `displayParagraphs` **逐字一致**；页边界连续（相邻页不重复同一段的同起点）；不出现「一页多出/重复一段」；与滚动模式一致。

**操作**：写合成书 → 开规则+简繁 → 逐页收集 `p[data-p][data-p-start]` 片段 → 按页序重组 → 与 `r.displayParagraphs` 全等比较；再切滚动取全文对照。

**结果**：
- 预处理：90 段、`hasMi(机密)=16`、`hasOld(秘密)=0`、`hasZheli(这里)=16`、`hasTraditional(這裡/秘密)=0`
- 分页 9 页；`coverageError=false`、`mismatch=null`、`nonContiguous=null`、`dupAcross=null`
- 滚动 `scrollCount=90`，`scrollMismatch=null`

**证据**：`results.json#item3`。

## 4. 章末接下一章 / 首章往前 —— 通过

**判据**：分页末页再翻 → 下一章第 1 页，且章索引/书架进度正确；第 1 章首页再往前翻 → 上一章末页；全书首章首页往前翻 → 原地并提示。

**操作**：`open(1)` → `gotoLastPage` → 点 `[data-page-next]`；`open(1)` → 点 `[data-page-prev]`；`open(0)` → 点 prev。

**结果**：
- 前翻：`chapterIdx 1 → 2`、`第3章 验证丙`、page 1/15、首段 `para 0`；书架 `lastIdx=2`、`lastChapter.title=第3章 验证丙` ✅
- 反翻：`chapterIdx 1 → 0`、`第1章 验证甲`、page **15/15**、`para 89`（末段） ✅
- 全书首页 prev：仍 `page 1`，toast「已是第一页」 ✅

**证据**：`results.json#item4`；截图 `item4-*.png`。

## 5. 漫画 / PDF 排除分页 —— 漫画通过；PDF 排除通过、渲染未验

**判据**：`kind=image` 的漫画章与 PDF 章在「视图模式=分页」下不应进入 `se-paged-view` 轨道、不应有页码标签、不应横向溢出；漫画整宽、PDF 原样。

**操作**：`r.detail.kind='image'`，漫画章用 `/reader-bg/宁静夜色.jpg` 三张图；PDF 章用 `/api/local-books/pdf-page?…` 标记；`viewMode` 保持 `paged`。

**结果**：
- 漫画：`pagedView=false`、无 `[data-page-label]`、3 图全加载、`img 839 == .rd-imgwrap 839`（整宽）、横向 `903 == 903`（不溢出） ✅
- PDF：`pagedView=false`、无页码、`.rd-pdf` 宽 886、横向 `918 == 918` ✅；但 **canvas 数 0**，正文报「打不开 PDF：Setting up fake worker failed: Failed to fetch dynamically imported module …/pdf.worker.min-wgc6bjNh.mjs」 ❌（原因见 P1）

**证据**：`results.json#item5`；截图 `item5-comic.png` / `item5-pdf.png`。

## 发现的问题（按严重度）

### P1 · PDF 章在 Web 形态下必然打不开：`.mjs` 被服务端按 `application/octet-stream` 返回
- **复现**：任意带 PDF 章的本地书（本探针用 `bookUrl=pdf-835` 的 `/api/local-books/pdf-page` 章）→ 阅读页显示「打不开 PDF：Setting up fake worker failed / Failed to fetch dynamically imported module …/assets/pdf.worker.min-wgc6bjNh.mjs」。
- **期望**：PDF 章按页渲染（canvas ≥ 1）。
- **实际**：`canvas=0`；该文件 HTTP 200 但 `content-type: application/octet-stream`，浏览器对 module 脚本做 MIME 严格校验 → 动态 `import()` 被拒。
- **证据**：`apps/server/src/index.ts` 的静态 MIME 表无 `.mjs`（同文件已有 `.jpg` 类似教训的注释）；`fetch(/assets/pdf.worker.min-wgc6bjNh.mjs)` → `200 application/octet-stream`。
- **说明**：与「分页排除」无关（排除本身通过）；这是 PDF 正文整体不可用。

### P2 · 长段内中点的书签只按「段头」定位，落不到字符所在页
- **复现**：分页 + 正文字号 20（9 页）→ 在第 55 段（1173 字）内偏移 900 处加书签 → 点该书名「跳转」。
- **期望**：page 6（含偏移 900 的页）。
- **实际**：page 5（段头页），本页 `frag.start=0`，目标字符不在此页（无 `.rd-flash`）。
- **根因指向**：`scrollToChapterPos()` 在分页分支只做 `jumpToParaPaged(bodyPosToPara(...).para)`，即按**段头**取页；同一文件的朗读跟页用的是 `pageOfChunk(para, char)`（按段内字符）——两处口径不一致。
- **证据**：`results.json#item2.jumpLong`（`page 5 / expectPage 6 / char 900 / para 55`）。

### P2 · 改字号后**第一次**点书签落回第 1 页（竞态，第二次才正确）
- **复现**：分页、字号 32（15 页）→ 改到 44（25 页）→ 等页码变成 `n / 25` → 点书签跳转。
- **期望**：落到目标段所在页。
- **实际**：第一次落 `page 1`（`count=25` 已在、`timeline` 全程 `displayParagraphs=90` / `contentLoading=false` / 无 toast），**再点一次**才到 page 5。旧构建（13:31 快照）上连点 3 次 3/3 都停在 page 1；最新构建 1/3 失败、随后自愈。
- **根因指向**：`jumpToParaPaged()` 在「布局不可用 / 重建被取消」时仍继续 `gotoPage(paged.pageOfPara(idx))`；空页表下 `pageOfPara` 返回 `1`，`gotoPage` 被 `min(…, pageCount=1)` 夹成 1，而且**不重试**。
- **证据**：`results.json#item2.fontRace`（`tries=[[1,25,false],[5,25,true],[5,25,true]]`，字段为 `[页, 总页, 6s 内是否到达]`）。

## 未能验证的部分 / 「换什么条件能验」

| 项 | 限制 | 换条件 |
| -- | -- | -- |
| 真实 TTS 引擎出声 | 有道 `dictvoice` 本轮被限流：直连与经 `/api/tts/speak` 均 `500 returned null audio` | 配置一个可用的 TTS 引擎（或等限流恢复），探针改回 `al.__setEngine(真实引擎)`，以 `<audio>` 的 `timeupdate` 断言推进 |
| PDF 实际页渲染 | ① 探针没挂真实 PDF 文件；② 上条 P1 让 pdf.js worker 起不来 | 往临时数据目录放一份真实 PDF + 服务端 MIME 表补 `.mjs: text/javascript`，再用同一探针看 `canvas` 与页数 |
| 首帧耗时 | 不在本轮五项口径内（原七项里的「真机首帧」） | 非 headless 真机用 `performance.mark/measure` 采样，而不是 CDP + headless |

## 复跑方式

```powershell
# 1) 构建到临时目录（不覆盖 apps/web/dist）
pnpm --filter @yuedu/web exec vite build --outDir F:/yuedu_PC/tmp/verify835/dist-current --emptyOutDir
# 2) 起隔离实例（临时端口 + 临时数据目录 + 指向上面的产物）
$env:PORT='3399'; $env:YUEDU_DATA_DIR='F:\yuedu_PC\tmp\verify835\data'; $env:YUEDU_WEB_DIST='F:\yuedu_PC\tmp\verify835\dist-current'; pnpm --filter @yuedu/server start
# 3) 跑探针（自带 3398 WAV 替身 + 9295 CDP 浏览器，跑完自行关闭）
node tmp/probe835-five.mjs
```

## 过程记录（探针自身的坑，供下一轮复用）

- HARNESS 里的正则经 Node 模板字面量会被吞反斜杠（`\d` → `d`），曾让 `cur()/count()` 恒假；改成 `[data-page-label]` + `Number()` 解析。
- 侧栏「书签」在滚动模式下打不开时，要用**全量 button** 按 `title.startsWith('目录 / 书签')` 找，不能限定 `.rd-toolbar`。
- 等分页就绪不能只看「有页码」，要等 `总页 > 1`，否则会在首帧 `1/1` 就往下走、把「翻页」误判成「进下一章」。
- 书架进度键是 `sourceId + '\u0000' + bookUrl`（`itemKey` 优先取 `bookUrl`），不是整个 payload 的 JSON。
