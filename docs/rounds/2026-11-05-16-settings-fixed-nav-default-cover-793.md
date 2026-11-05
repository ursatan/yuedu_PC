> 2026-11-05 · 轮次 **793**（`node scripts/rounds-index.mjs --next` 返回 793；当日第 16 篇）。
> 两件事：(一) 设置页布局改成「左栏固定 + 右栏独立滚动」；(二) 设置 → 外观 → 默认封面支持自定义图片（上游 `defaultCover` / `defaultCoverDark`）。
> **只改 `apps/web`（+ 单测）**，未动 `apps/server` / `apps/desktop` ⇒ **不需要重打 `server-bundle.mjs`**。**未 push、未 amend**。

## 1. 结论

| 验收项 | 结果 |
|-|-|
| 设置页左栏固定 | ✅ Web 与 Electron 同一份渲染代码；`1024×640` 实测左栏 `top=72`，右栏滚到底仍 `72`。 |
| 右栏独立滚动 | ✅ 右栏 `scrollHeight-clientHeight=1140px`，整页 `.omni-content` 超出 **0px**（无双滚动条）。 |
| 默认封面现状 | 内置 `apps/web/public/assets/default-cover.jpg`；偏好 `cover.defaultCoverPath` / `defaultCoverDarkPath` 默认即该路径（契约 `emptyUiCoverConfig()`），此前**没有设置入口**。 |
| 自定义图片 | ✅ 文件选择 → 校验（png/jpg/webp、≤2MB）→ 解码压缩 → IndexedDB → 偏好只写标记 `idb:default-cover`。 |
| 重启可恢复 | ✅ 浏览器启动时 `hydrateDefaultCoverImage()` 在 `mount` 之前还原 `blob:` 地址（首帧即是自定义图，不闪）。Electron 的 IndexedDB 落在 Chromium `userData` 目录，不写 `data/kv.json`。 |
| 优先级 | ✅ 真实封面 > 自定义默认 > 内置占位；`useDefaultCover=false` 时 11 张真封面仍是 `.cv-img`，未被自定义图覆盖。 |
| 应用面 | ✅ 统一命中所有 `CoverImage` 消费点：发现/搜索/仪表盘卡片、详情页、书架、影视库、源内搜索、阅读页封面。 |
| 损坏图回落 | ✅ 往 IndexedDB 写不可解码 blob 后刷新 ⇒ 背景回落 `assets/default-cover.jpg`，并删除坏记录。 |
| 恢复默认 / 清除 | ✅ 恢复默认写回 `/assets/default-cover.jpg`；清除写回 `null` + 删 IndexedDB 记录，两者观感都回到内置图。 |
| 单测 / 构建 | ✅ web `635 pass / 0 fail`（新增 5 条）；`pnpm --filter web build`、`pnpm typecheck` 全绿。 |

## 2. 设置页布局

- [SettingsView.vue](file:///f:/yuedu_PC/apps/web/src/views/SettingsView.vue)：`.settings-layout` 锁成 `height: calc(100vh - 92px)`（顶栏 52 + 主区上下 padding 40，全局 `box-sizing: border-box`），`grid-template-columns: 200px minmax(0, 1fr)`。
- 左栏 `.settings-nav`：`align-self: start` + `max-height: 100%` + 自身 `overflow-y: auto`；右栏 `.settings-content`：`min-height: 0` + `overflow-y: auto` + `scrollbar-gutter: stable`。
- `@media (max-width: 900px)`：左栏改横排分区条（仍固定），右栏拿剩余高度继续独立滚。`1024×640` 属两列区间，不触发该分支，实测不塌。
- 折叠/搜索/键盘 Tab 未改：焦点在内层滚动容器时由浏览器原生的「焦点滚动」处理，无需额外监听。

## 3. 默认封面自定义

### 3.1 存储

- 新增 [default-cover.ts](file:///f:/yuedu_PC/apps/web/src/utils/default-cover.ts)：IndexedDB（库 `yuedu-default-cover` / 表 `images` / 键 `default-cover`）存**压缩后的 Blob**；偏好只存标记串。
- 压缩：`createImageBitmap` 解码（损坏即抛）→ 最长边 ≤ 900×1350、不放大 → `canvas.toBlob('image/webp', 0.82)`；写盘前先 `Image` 预加载，成功才写偏好 ⇒ 切换无白块。
- 启动：`main.ts` 在 `mount` 前 `await hydrateDefaultCoverImage()`；读不到/解码失败 ⇒ 删记录 + 空地址 ⇒ 全局回落内置图。
- Electron：未改主进程/preload。渲染进程 IndexedDB 本身持久化在 `userData` 下，满足「落用户数据目录、不塞 JSON」。

### 3.2 展示与优先级

- 纯逻辑收口到 [default-cover-core.ts](file:///f:/yuedu_PC/apps/web/src/utils/default-cover-core.ts)：
  - `coverLayerOf()` = 真实封面 / 默认层（`useDefaultCover` 或封面为空或加载失败）；
  - `resolveDefaultCoverBg()` = 标记 + 就绪 URL → 自定义图；否则路径本身；再否则内置图。
- [ui-theme.ts](file:///f:/yuedu_PC/apps/web/src/styles/ui-theme.ts) 的 `useDefaultCover()` 改为调用 `coverLayerOf()`；[CoverImage.vue](file:///f:/yuedu_PC/apps/web/src/components/CoverImage.vue) 的 `bgStyle` 走 `defaultCoverBg()`。**所有封面位置共用这一个组件**，无需逐页改。
- 未设置时 `defaultCoverPath` 仍为内置路径，`bgStyle` 解析结果与改动前完全一致。

### 3.3 设置 UI

- 外观 → 封面新增「默认封面图片」行：96×144 预览（复用 `CoverImage`，含书名/作者样式）、`选择图片…` / `恢复默认` / `清除`。
- 未设置自定义图时预览即内置默认封面；「恢复默认」「清除」在没有自定义图时置灰（没有可清除的东西）。
- 日/夜两槽写同一个标记 ⇒ 一张图日夜共用；不改变未设置时的既有观感。

## 4. 上游 Legado 对照

| 上游设置 | 实际行为 | Web/PC 适用性 | 本轮 |
|-|-|-|-|
| `useDefaultCover` | 无视源封面，全部用生成封面 | 适用 | 已有（`#163`） |
| `defaultCover` / `defaultCoverDark` | 日/夜默认封面图（图片选择器） | 适用 | **本轮移植**（单图两槽 + 预览 + 恢复/清除） |
| `coverShowName` / `coverShowNameN` | 生成封面显示书名 | 适用 | 已有 |
| `coverShowAuthor` / `coverShowAuthorN` | 生成封面显示作者 | 适用 | 已有 |
| `coverHorizontal` | 生成封面文字横排 | 适用 | 已有 |
| `coverKeepPunctuation` | 保留书名标点 | 适用 | 已有 |
| `coverTitleAdaptive` | 长书名自适应缩小 | 适用但价值低 | 不加：本仓 `coverTitleDivisor` 始终自适应，关闭只是「首行放大」 |
| `coverRule` | 用规则从书名/作者取封面 | 适用但非必需 | 不加：三引擎已能直出 `cover`，单开关无实际收益 |
| `loadCoverOnlyWifi` | 仅 WiFi 下加载封面 | **不适用** | 原因：Web/PC 无运营商网络类型 API；封面预算/熔断已在代理层治理 |
| `coverFontConfig` / `coverFont` | 选择封面字体文件 | **不适用** | 原因：依赖 Android 字体文件选择器与本地字体注册；Web 用主题字体栈 |
| `coverCustomFontSize` + 四个字号项 | 固定 px 字号 | **不适用** | 原因：PC 卡片尺寸随窗口缩放，固定 px 会破版；现有字号按容器比例算 |
| `readRecordCover` / `readRecordCoverDark` | 阅读记录分享长图背景 | **不适用** | 原因：本仓没有「阅读记录分享长图」绘制模块 |
| `coverPreview` | 封面设置页实时预览 | 适用 | 已由本轮设置页预览框覆盖 |

## 5. 验证

- 单测：[default-cover.test.ts](file:///f:/yuedu_PC/apps/web/tests/default-cover.test.ts) 锁「优先级、损坏图回落、清除后回默认、文件校验」；web 全量 `635 pass / 0 fail`。
- `pnpm --filter web build` ✅；`pnpm typecheck`（8 个包）✅。
- 真浏览器探针（临时服务 3492 + 临时数据目录，24/24）：
  1. 设置页预览从内置图 → 选图后立即变 `blob:`；偏好只写 `idb:default-cover`；IndexedDB 1 条记录；
  2. 强制默认层时 12 张卡片全部用自定义图；关掉强制后 11 张真封面仍是 `.cv-img`；
  3. 详情页 `.det-cover`、书架无封面书 `.poster-img.cv-gen` 均用自定义图；
  4. 写入坏 blob 后刷新 → 回落 `default-cover.jpg`；
  5. 恢复默认 → `/assets/default-cover.jpg`；清除 → `null` 且 IndexedDB 记录为 0；
  6. `1024×640`：`.omni-content` 超出 0px、右栏超出 1140px、左栏滚动前后 `top` 不变。
- 截图：`tmp/e2e-792-1024x640.png`（窄窗口滚动到底，左栏仍固定）；`tmp/e2e-792-settings.png`（设置页尾态）。

## 6. 改动文件

- `apps/web/src/views/SettingsView.vue`（布局 + 默认封面设置行）
- `apps/web/src/utils/default-cover.ts`（新增，IndexedDB/压缩/预加载）
- `apps/web/src/utils/default-cover-core.ts`（新增，纯逻辑）
- `apps/web/src/components/CoverImage.vue`、`apps/web/src/styles/ui-theme.ts`、`apps/web/src/main.ts`
- `apps/web/tests/default-cover.test.ts`（新增 5 条）

## 7. 已知边界

- 跨设备：偏好只同步标记串，另一台设备没有本地图片 ⇒ 回落内置图（不会白块）。若将来要跨设备同步图，需要服务端文件托管，另立编号。
- 「清除」与「恢复默认」观感一致，差别只在写入值（`null` vs 契约默认路径）；两者共用删除 IndexedDB 的动作。
