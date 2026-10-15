# 项目约定（界面）：主题 / 发现页 / 列表项 / 浮层菜单

> 本文件由 `docs/live/agent-notes.md` 于 2026-10-02 按主题拆出（`#213`），2026-10-06（`#263`）再按主题三分册：
> 本文 = **界面通用约定**；**封面** → [`notes-conventions-cover.md`](notes-conventions-cover.md)；
> **阅读界面的高亮样式** → [`notes-conventions-highlight.md`](notes-conventions-highlight.md)。
> 全文快照 → `../archive/notes-conventions-ui-full-20261006.md`。索引见 [`agent-notes.md`](agent-notes.md)；
> 纪律总纲见 [`memory.md`](memory.md)。

## 主题是三层，不是一件事

★ 「**主题**是三层」（用户 2026-09-30 纠错，我此前混成一件）：
① **主题模式** `AppConfig.themeMode`（0 跟随系统 / 1 亮色 / 2 暗色 / 3 墨水屏）·
② **主题**（**界面**用）`ThemeConfig.Config`（**9 字段**：themeName / isNightTheme / primaryColor / accentColor /
backgroundColor / bottomBackground / transparentNavBar / backgroundImgPath / backgroundImgBlur）+
`assets/defaultData/themeConfig.json`（**默认 4 套**）+ 封面配置 `CoverConfigFragment.kt`·
③ **阅读样式**（**阅读界面**用）`ReadBookConfig.Config`（`ReadBookConfig.kt:868`，**脚本实数 80 字段**）。
⚠️ `assets/defaultData/readConfig.json` 只有 **46 键**，是**旧快照**，**不能当字段表**。
Android 专属**不照抄**：`launcherIcon` / `welcomeStyle` / `transparentStatusBar` / `immNavigationBar` /
`barElevation` / `fontScale` / `bottomBarSkin` / `wallpaperColorFollow`。
归属：主题与阅读样式全字段 = **Phase 3**（`#163` / `#164`）；`#145` 只交付了「主题模式 + 9 项阅读样式」。

## 浏览边界（用户 2026-10-15 口径）：**能在 Web 内就近留 Web，只有 cookie / 验证码才起登录窗口**

★ 判据（用户原话）：「**Web 端的所有浏览应尽量限制在 Web 内，仅当需要登录 cookie、验证码时才起登录窗口**」。
⇒ 分工：① 源作者的「更新 / 发布页 / 仓库」这类**看**的页面 → `InAppBrowser`（应用内，`browserKind='show'`）；
② 需要**浏览器 Cookie** 的登录（`startBrowserAwait` / 登录页型）→ 本机真浏览器（`browserKind='cookie'`，
跨域 cookie 取不回服务端，是浏览器安全模型不是实现取舍）；③ 桌面端有 `WebContentsView` 时优先真 view（原生历史）。
★ 由此两条硬约束：**内嵌 iframe 的 `sandbox` 不许给 `allow-popups` / `allow-popups-to-escape-sandbox`**
（跨域 iframe 的 DOM 读不到，站点 `<a target="_blank">` / `window.open` 只能由浏览器开 ⇒ 把用户甩出应用；
代价是这类链接点了没反应，需要在提示里写明 + 保留「本机 ↗」出口）；**能自播的页面也要并行下发 `media`**
（`#430`：嗅探与源规则展示是并行关系，不拿「页面能自播」当不嗅探的理由）。

## toast 是**两条通道**（用户 2026-10-15 追问「为什么有时在底部居中、有时在右上角」）

★ 判据：**谁说的话，用谁的通道**，混着用会让同一个源脚本的话在两个位置出现。
 · `android-toast.ts` → `<AndroidToastHost>`（**页面底部居中、深色半透明、向下渐隐**）承载
   **源脚本的 `java.toast` / `java.longToast`**（`runAction` / SSE 聚合搜索 / **登录对话框**都归这里；
   用户当初点名的就是 Android 形态）；
 · `toast.ts` → `<ToastHost>`（右上角卡片）承载**应用自己的反馈**（保存成功、Cookie 已回传、切换线路…）。
★ `java.toast` 的批到达**逐条弹**（用户 2026-10-15 口径：「按原正常 toast 通路走」——「只弹最后一条」
会吞掉错误信息，已回滚）；`android-toast` 自带连续重复去重 + 同屏最多 3 条，足够防刷屏。

## 发现页内容区布局三态：`grid` / `list` / `wide`

持久化在 `utils/discover-view-mode.ts`（`#184`）：`list` 用
`grid-template-columns: repeat(auto-fill, minmax(300px,1fr))` —— ★ **刻意不用 CSS `columns`**（它先填满一整列
再流向下一列、各列底部参差＝「不均匀的瀑布」，而用户要的是「每列按列表样式」＝按行铺满的规整网格）；
grid item 默认 `min-width:auto`，**必须显式 `.item-card { min-width: 0 }`** 否则长标题把列撑变形；`wide` 只把
封面改 `aspect-ratio: 16/10`、**复用同一份卡片结构**（`#172` 教训：不许复制第二套）。
★ 持久化键**不含 `kind`** —— `viewMode` 是浏览偏好不是该源状态，按 kind 分存会「书院选了列表、切影院又变多列」。
★ **必须白名单校验** —— localStorage 是外部输入（控制台手改 / 旧版本残留），一个非法值会让三个 `v-if` 全落空
⇒ **内容区整块空白且不报错、控制台干净**（铁律 3 的静默兜底典型）。

## 列表项的作者在 `payload.author`，不在顶层 `author`

（用户 2026-10-01 第三次踩）：`UnifiedItem`（`packages/core/src/contract/types.ts:92-110`）**没有 author 字段**，
引擎把作者写在 `payload` ⇒ 传 `it.author` **不报错但恒为空串**，表现为「默认封面永远画不出作者」。统一读法
`utils/list-item.ts` 的 `itemAuthor(it)` / `itemLastChapter(it)`；源没给作者就**留空，不许拿 `subtitle` 顶替**
（`DiscoverView.vue:399-403` 记着「作者位串位」的教训）。

★ **引擎侧同类坑**：图片解密脚本要的是 `result.readAllBytes()`（**InputStream 语义**），只给裸 `Uint8Array`
会抛 TypeError（猕猴桃漫画 / 漫蛙的 AES 封脚本全中招）。修法 `core/src/selector/image-bytes.ts` 的
`asImageStreamResult`。

## 浮层菜单的「一级 / 二级」约定 + 朝向必须量

★ **一级只放最常点的几枚，其余收进「更多」**；但★ **收进去 ≠ 没有** —— 功能一个不少，只是不再平铺（横排 9 枚
会把菜单撑到比正文还宽，且越靠右越难瞄）。上游同样的分界是 `res/menu/content_select_action.xml` 里的
`app:showAsAction="never"`（Android 溢出菜单）。
① **一级的判据 = 浮层容器的「直接 button 子级」** ⇒ 一级按钮**不许**为了做定位基准被包进额外元素（`#255` 第一
版把「更多」包进 `<span>` 做 `position:relative`，探针当场抓到「一级 5 项 vs 6 项」）。定位基准用**容器自身**
（`.rd-selmenu` 带 `transform` ⇒ 天然是定位容器；子下拉 `right:4px` = 容器 padding 内侧 = 末枚按钮右缘）。
② ★★ **子下拉的朝向 / 位置要「量」，不能用估计值推断**：菜单本体「在选区上方 / 下方」的判据是
`rect.top < SELMENU_H + 12`（**常量估计值** 34 ⇒ 46px），于是 `selTop ∈ [46, ~160]` 这条带里「菜单在上、可上方
只够放菜单、放不下子下拉」⇒ 写死「子下拉跟着朝上」会被视口裁掉（实测 -15px），「放不下就往下翻」又会**压住
刚选中的字**。正解：先按背离选区渲染 → `nextTick` 量**实际矩形** → 放不下就把**整组**挪到选区另一侧；两侧都
放不下才保持不动 + `console.warn` 留痕（铁律 3）。匹配的探针断言：四边都在视口内 + 背离选区 +（没背离时）
**翻转有据**。同类浮层：标题栏「更多」(`#221`/`#229`) 的定位基准同样是**按钮自己**（`rd-more-wrap`）—— 规律
一致：**基准选「元素自身」比选「整个容器」稳**。
