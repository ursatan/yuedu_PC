# 2026-12-01 · 25 — #916 移除源管理 TVBox「浏览」入口

> 用户要求：「移除源管理 → TVBox 源 → 操作列『浏览』按钮及相关功能；
> TVBox 源的浏览不是已经并入影院-发现页，并实现浏览播放了？」
>
> 口径：先核实发现页确实覆盖浏览与播放，再查引用面，只删**只服务它**的部分；
> 不重建 dist、不重启 3000；临时 dev 端口自查；不 push、不 amend、不用 `git add -A`。

---

## 1. 核实：发现页已覆盖 TVBox 浏览 + 播放

| 环节 | 证据 |
|---|---|
| 路由 | `apps/web/src/router/index.ts:33-37`：影院 `meta.kinds: ['maccms', 'tvbox']`，注释「TVBox 也是影视源：融进影院，不另开对话框」 |
| 取源 | `apps/web/src/views/DiscoverView.vue:52-54`：`kinds` 读 `route.meta.kinds`，`kind` 取首个，`disc.bucket(kind)` 分桶 |
| 分类/列表 | `apps/web/src/stores/discover.ts:295`：`runAction(b.sourceId, act, …)`（`home` / `category`） |
| TVBox 特例 | `stores/discover.ts:315-337`：`payload.kind === 'category'` 的卡片转成分类条并自动选第一个 |
| 详情 | `apps/web/src/components/VDetailOverlay.vue:97`：`runAction(s.sourceId, 'detail', { id })`；`:13` 另有 `runDetailStream` |
| 播放 | `VDetailOverlay.vue:200-233`：`player.openSession({ mode: 'play', resolve: 'play', … })` → `PlayerOverlay` / `MediaPlayer` |

实机（临时 dev 5199）打开 `#/discovery/video`：源类型显示「影视 · TVBox 36」，
默认源「非凡资源」返回 28 个分类、20 条片子 —— 浏览链路与播放入口都在发现页。

---

## 2. 引用面排查（只删只服务它的部分）

| 搜索 | 结果 |
|---|---|
| `TvBoxBrowseDialog`（全仓，排除 `node_modules`） | 代码里**只有** `SourceManagerView.vue` import/使用；另两处是 11-29 历史 rounds 文本 |
| `browsing` | 仅 `SourceManagerView.vue` 的局部状态，无其它模块引用 |
| `data-browse` / `浏览/测试这个 TVBox` / `浏览入口` | 无测试、e2e、i18n 或其它代码引用 |
| 专用路由 | **没有**；浏览一直是弹窗，由局部 `browsing` 打开 |
| `runAction` | 13 个模块在用（discover / reader / player / search / audio / downloads / workshop / VDetailOverlay / App 等）⇒ **保留** |
| `MediaPlayer` | 播放浮层等共用 ⇒ **保留** |

结论：没有「只服务浏览弹窗」的接口或状态需要删；后端与 `runAction` 一行未动。

---

## 3. 改动

| 位置 | 改动 |
|---|---|
| `apps/web/src/components/TvBoxBrowseDialog.vue` | **整文件删除**（分类 → 列表 → 选集 → 播放弹窗，214 行） |
| `apps/web/src/views/SourceManagerView.vue` | 删 import；删 `browsing` 状态与 `#891` 注释；删模板里的 `<TvBoxBrowseDialog>`；删操作列 `v-if="s.kind === 'tvbox'"` 的「浏览」按钮 |
| 操作列剩余 | `编辑` / 置顶（`SourcePinButton`）/ `⋯`，与用户要求一致 |

文案随入口一起消失：`title="浏览/测试这个 TVBox 源"` 与「浏览」按钮文字均不再存在。

---

## 4. 检查

| 项 | 结果 |
|---|---|
| `pnpm -r typecheck` | ✅ 11 个包全过（含 web vue-tsc） |
| `pnpm --filter @yuedu/web test` | ✅ 745 tests / 745 pass / 0 fail |
| `pnpm check:docs` | ✅ 通过（live 均在限额内） |
| 临时 dev `127.0.0.1:5199` | ✅ 源管理 888 源，操作列只有「编辑 / ⋯」，全页无「浏览」；控制台无红色 JS 错误 |
| `#/discovery/video` | ✅ 「影视 · TVBox 36」、28 分类 / 20 条内容正常渲染 |

约束遵守：未重建 `apps/web/dist`、未重启 3000；临时 dev 用完即停。
⚠️ `dist` 仍是旧产物，需下次正常构建后线上才看不到旧按钮（本轮按用户要求不动 dist）。
