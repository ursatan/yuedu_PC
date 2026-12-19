# 入口 chunk 余量评估（R32，2026-12-19）

> base 快照 `0a20c65`（R31 合并后）。本轮**只读**：`apps/web/src` 一行未改，所有实验在 `/tmp/r32` 完成。
> 一句话结论：入口 chunk 不是「依赖太多」，是**首屏用不到的本仓代码太多** —— 单拆 `ReaderOverlay` 就能把入口从 814,935 B 压到 **412,765 B**（余量 1.8% → 50.3%）。

## 0. 现状（基线原值）

| 项 | 实测 | 门槛 | 占用 / 余量 |
|---|---|---|---|
| 入口 `assets/index-*.js` | **814,935 B** | 830,000 B | 98.2%，**余量 15,065 B（1.8%）** |
| `assets/vendor-element-*.js` | 195,428 B | 220,000 B | 88.8%，余量 24,572 B |
| 首屏 closure raw | 1,194,856 B（1,166.85 kB） | 2,621,440 B | 45.6% |
| 首屏 closure gzip | 415,708 B（405.96 kB） | 819,200 B | 50.7% |

门槛在 `apps/web/scripts/check-bundle-budget.mjs:26-27`（closure）与 `:40-43`（per-chunk：`vendor-element ≤ 220,000`、`index ≤ 830,000`）。本轮**不动门槛**。

## 1. 方法（零新依赖，可复现）

1. **带 map 构建**：`cd apps/web && npx vite build --sourcemap --outDir /tmp/r32dist`（`--outDir` 指到 `/tmp`，仓库里不产生 `dist/`，也不改 `vite.config.ts`）。
   实测产物 `assets/index-BA7Gdvn7.js` = **814,978 B** —— 比基线 814,935 B 只多 **43 B**，就是末尾那行 `//# sourceMappingURL=…` 注释 ⇒ 构建与基线**逐字节同源**。
2. **按 source 分摊字节**：读 `index-*.js.map` 的 `mappings`，逐行 VLQ 解码成「生成列 → `sources[i]`」的段；同一行内第 i 段拥有 `[col_i, col_{i+1})` 区间的字节，行末段连同行尾换行符计入；四字段段（无 source）记 `unmapped`。
3. **覆盖率**：mapped **811,242 B / 99.54%**，无归属 **3,693 B / 0.45%**（每行首个段之前的列 + 行尾换行 + 那行 43 B 的 `sourceMappingURL` 注释；map 里没有它们的来源），165 个 source 模块（与入口可达的本仓模块数 166 只差 1，说明归因没有漏模块）。**对账**：811,242 + 3,693 = **814,935 B** —— 正好等于不带 map 的基线入口字节。
4. 脚本：`/tmp/r32/attr.mjs`（归因）、`/tmp/r32/excl.mjs`（独占可达集）、`/tmp/r32/vite.exp.mjs`（实验构建配置）。**都只活在本机 `/tmp`，不进仓库。**

## 2. 入口 chunk 的组成：分桶 + top 15

| 桶 | 字节 | 占入口 |
|---|---:|---:|
| **本仓 `apps/web/src`** | **811,203** | **99.54%** |
| `node_modules` | 39 | 0.00% |
| 无归属（段间空白 + 注释行） | 3,693 | 0.45% |

`node_modules` 那 39 B 是 `hls.js/dist/hls.min.js?url` 的**资源包装模块**（`manualChunks` 对带 `?` 的 id 不归组，见 `apps/web/vite.config.ts:50`）。也就是说：**三方代码已经全在 `vendor-*` 块里，入口只剩本仓源码** —— 想靠「换更小的库」给这 15 kB 腾地方，没有空间。

top 15（按 R32 归因；`index-*.js` 814,978 B 分母）：

| # | 模块 | 字节 | 占入口 | 首次渲染需要吗 |
|---:|---|---:|---:|---|
| 1 | `src/components/ReaderOverlay.vue` | 93,176 | 11.43% | 否（打开书才需要） |
| 2 | `src/stores/reader.ts` | 42,316 | 5.19% | 是（`main.ts` 启动时 hydrate 书架） |
| 3 | `src/utils/html-shell.ts` | 34,384 | 4.22% | 否（正文壳，仅阅读/发现页） |
| 4 | `src/components/ReadStylePanel.vue` | 29,113 | 3.57% | 否（阅读设置面板） |
| 5 | `src/api.ts` | 28,611 | 3.51% | 是（全部请求都走它） |
| 6 | `src/components/InAppBrowser.vue` | 24,670 | 3.03% | 否（内嵌浏览器，阅读/工坊才开） |
| 7 | `src/components/TvboxSubscriptionsPanel.vue` | 19,642 | 2.41% | 否（源导入对话框里的分栏） |
| 8 | `src/utils/page-curl/engine.ts` | 19,105 | 2.34% | 否（卷曲翻页引擎） |
| 9 | `src/components/AudioPlayer.vue` | 17,148 | 2.10% | 否（有音频在播才显示） |
| 10 | `src/stores/audio.ts` | 16,901 | 2.07% | 否（但被 ReaderOverlay 静态引用） |
| 11 | `src/layouts/MainLayout.vue` | 16,028 | 1.97% | 是（布局） |
| 12 | `src/components/ImportSourcesDialog.vue` | 14,487 | 1.78% | 否（导入源时弹） |
| 13 | `src/components/ReaderMiniBar.vue` | 14,200 | 1.74% | 否（阅读迷你条） |
| 14 | `src/components/ReadAloudBar.vue` | 14,000 | 1.72% | 否（朗读条） |
| 15 | `src/components/reader-float-shared.ts` | 12,350 | 1.52% | 否（阅读浮层几何） |

top 15 合计 **396,131 B = 48.6%** 的入口；其中标「否」的 12 个模块合计 **338,934 B**。

**结论性观察**：入口 chunk 的真实身份是「`MainLayout` + 首页 + 阅读器全家桶」。`MainLayout.vue:11` **静态**引入 `ReaderOverlay`，`MainLayout.vue:592` 又是**无条件**渲染 `<ReaderOverlay />`（门控在组件自己的根节点 `v-if="r.open"` 上），于是 `ReaderOverlay` 的**独占可达集**（79 个模块）全部落在入口里：

```
$ node /tmp/r32/excl.mjs /tmp/r32/attr-index.json components/ReaderOverlay.vue
## components/ReaderOverlay.vue：独占 79 模块 / 入口字节 390,008 B（47.86%）
     93176  src/components/ReaderOverlay.vue
     29113  src/components/ReadStylePanel.vue
     24670  src/components/InAppBrowser.vue
     19105  src/utils/page-curl/engine.ts
     14200  src/components/ReaderMiniBar.vue
     14000  src/components/ReadAloudBar.vue
     11454  src/composables/useReaderCurl.ts
     11449  src/utils/read-session.ts
     10474  src/components/SiteCustomizeDialog.vue
      9230  src/components/HighlightStyleDialog.vue
      7365  src/components/ExportBookDialog.vue
      6604  src/utils/download-manager.ts
      5772  src/utils/book-export.ts
      5686  src/composables/useReaderComicHandoff.ts
```
（独占 = 它的**所有**入口内入边都在该集合里；`apps/web/src/components/ReaderOverlay.vue` 的静态引入方只有 `MainLayout.vue` 一处。）

## 3. 三个拆分候选（都是实测，不是估算）

做法：把候选的静态 `import` 改写成 `defineAsyncComponent(() => import(...))`，**用临时 vite 配置**（`/tmp/r32/vite.exp.mjs`，`transform` 钩子只改内存里的模块文本）重建到 `/tmp/r32exp-<组>`，再跑 `check-bundle-budget.mjs --json --dist` 取数。`apps/web/src` 与 `vite.config.ts` 全程未改。

### 候选 A：`ReaderOverlay.vue` 异步化 —— **推荐先做**

- **怎么拆**：`MainLayout.vue:11` 的 `import ReaderOverlay from '../components/ReaderOverlay.vue'` 换成 `defineAsyncComponent`，并照搬同文件 `PlayerOverlay` 已验过的形态（`MainLayout.vue:59` 的 `defineAsyncComponent({ loader, onError, timeout })`、`:606` 的 `v-if="player.open || everOpened"`、首帧后 `requestIdleCallback` 预取）。
  ⚠️ **必须同时改模板门控**：现在是 `MainLayout.vue:592` 的无条件 `<ReaderOverlay />`；异步组件若无条件渲染，Vue 会在首帧就去拉 chunk —— 字节出了 closure，**首屏请求反而多一次**。要改成 `v-if="r.open || readerEverOpened"`（打开过就不再卸载）+ 空闲预取，这与 `PlayerOverlay` 是同一份形态，**不是**「把组件从模板摘掉」（`apps/web/tests/firstscreen-async.test.ts:35-46` 拦的就是后者）。
- **实测缩量**：入口 **814,978 → 412,765 B（−402,213，−49.4%）**；换算到无 sourcemap 口径即 **814,935 → ≈412,722 B**（占 830,000 的 **49.7%**）。
- **对 closure**：raw **1,194,856 → 792,686 B（−402,170）**、gzip **415,708 → 277,999 B**，占门槛 **30.2% / 33.9%**（现在是 45.6% / 50.7%）。`index.html` 的 `modulepreload` 只剩 `vendor-vue` / `vendor-element` / `vendor-core` 三行 —— 阅读器**真的不在首屏**里。
- **代价（要老实写）**：新异步块 `assets/ReaderOverlay-*.js` = **337,999 B / gzip 116,468**，打开书时多一次 chunk 加载；`index-*.css` 由 175,002 B 降到 75,424 B，同时分出 `ReaderOverlay-*.css` 85,395 B（CSS 总量不变，只是移出首屏）。
- **风险**：
  1. 冷启动第一次点开书多一次磁盘/网络往返（桌面端本地文件，gzip 116 kB；用 `requestIdleCallback` 空闲预取可基本抹平）；
  2. `firstscreen-async.test.ts` 的源码契约要同步加断言（现在它只锁 `PlayerOverlay` 与 `SiteCustomizeDialog`），否则下轮有人会把它改回去；
  3. 独占集里 `InAppBrowser` / `html-shell` 被别的异步视图（`DiscoverView` 等）共用，rollup 会分出共享异步块 —— 实测 `dist/assets` 总量 6.5 MB → 7.07 MB（多的是**跨异步块的共享份**，不重复进首屏，也不进 closure）。

### 候选 B：`AudioPlayer.vue` 异步化

- **怎么拆**：`MainLayout.vue:12` 的静态引入改 `defineAsyncComponent`，并把 `MainLayout.vue:610` 的无条件 `<AudioPlayer />` 收成 `v-if="audio.current || audioEverOpened"`（同样「打开过不卸载」）；组件只在有音频在播时显示。
- **实测缩量**：入口 **814,978 → 789,273 B（−25,662）**。
- **对 closure**：raw **1,194,856 → 1,169,194 B**、gzip **415,708 → 407,725 B**。
- **风险**：低。音频状态由 `stores/audio.ts` 持有（仍在入口，因为 `ReaderOverlay` 也用），组件异步化不影响播放状态；唯一要注意的是「刷新页面后音频条晚一帧出现」，用 `everOpened` 之外的 `audio.current` 判定即可。

### 候选 C：`ImportSourcesDialog.vue` 异步化（连带 `TvboxSubscriptionsPanel`）

- **怎么拆**：`SchemeImportHost.vue:25` 的静态引入改 `defineAsyncComponent`。调用点 `SchemeImportHost.vue:160` 已经是 `v-if="srcImportOpen"`，所以异步化后**天然按需**（不像 A/B 还要补门控）。
- **实测缩量**：入口 **814,978 → 786,582 B（−28,353）**。
- **对 closure**：raw **1,194,856 → 1,166,503 B**、gzip **415,708 → 407,393 B**。
- **风险**：低—中。`ImportSourcesDialog` 同时被 `SourceManagerView.vue`（本身就是异步视图）引用，所以它会落到**共享异步块**，不会重复；`SchemeImportHost` 在冷启动收到 `yuedu://import?…` 深链时需等一次 chunk（几十毫秒级）。

### 组合实测

| 组合 | 入口 `index-*.js` | closure raw | closure gzip |
|---|---:|---:|---:|
| 基线 | 814,978 | 1,194,856 | 415,708 |
| B + C | 760,904（−54,074） | 1,140,825 | 399,226 |
| **A + B + C** | **384,414（−430,564）** | **764,335** | **269,564** |

## 4. 结论

1. **先做候选 A（`ReaderOverlay` 异步化）**。它是唯一一个「一次就把线甩开」的动作：入口 814,935 → **≈412,722 B**（余量 1.8% → **50.3%**），closure 1,166.85 / 405.96 kB → **≈774 / 271 kB**。B、C 各只有 2.5~2.8 万字节，单独做只够撑一两轮。
2. **B、C 留作下一轮的小步**（合计 −54,031 B，把入口再压到 ~760 kB），它们风险低、可独立回退，适合和别的主题一起提交。
3. **不做的事**：不放宽 `2,621,440 / 819,200 / 220,000 / 830,000` 四条线；不为凑 closure 把组件塞进异步 chunk（`check-bundle-budget.mjs:9-11` 的口径就是防这个）；不给 `ReaderOverlay` 加 `v-if` 式「假延迟」——异步化必须带 `everOpened` + 空闲预取 + `onError` 重试，与 `PlayerOverlay` 同一份形态。

## 5. 复现 & 无残留证明

```bash
# 1) 归因（多出 43 B 的 sourceMappingURL 注释）
cd apps/web && npx vite build --sourcemap --outDir /tmp/r32dist
node /tmp/r32/attr.mjs /tmp/r32dist index          # → top15 + 分桶
# 2) 候选实验（EXP=reader|audio|import|both2|all）
EXP=reader npx vite build --config /tmp/r32/vite.exp.mjs
node apps/web/scripts/check-bundle-budget.mjs --json --dist /tmp/r32exp-reader
```

`git status`（仓库内无实验残留，唯一未跟踪项是用户上传的 handoff 附件目录）：

```
$ git status --short
?? .attachments/
```

`apps/web/dist/` 由门禁构建生成且被 `.gitignore` 忽略；`/tmp/r32dist`、`/tmp/r32exp-*` 与归因脚本都在仓库之外。本轮回执目录 `delivery-r32/` 走 `.git/info/exclude`（本地排除，不入库）。
