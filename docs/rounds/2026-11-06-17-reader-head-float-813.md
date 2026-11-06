# `#813` P1：页眉/标题栏「自动隐藏后仍占位」→ 阅读态改绝对定位浮层

> 用户 2026-11-06 原话：「标题栏隐藏后，上方加上页眉，有较大的空白；页眉 → 自动隐藏，只是不显示，占位还在」
> 要求：改成**绝对定位浮层**或「收起高度 + 内容区顶部窄带热区」，并写清为何不形成反馈环，
> 以及与 `toolPins`、`headerVisible` 的关系。

---

## 1. 两块空白，两个独立原因

| 空白来源 | 原因 | 本轮处理 |
|---|---|---|
| **标题栏**（`.se-head`，D8 收起态） | 只切 `opacity:0` + `pointer-events:none` + `inert`，**高度原样保留 47px** ⇒ 页眉被顶到 47px 下方 | 阅读态改 `position:absolute` 浮层（不占文档流） |
| **页眉**（`ReaderTipBar`，`.rd-tip-off`） | 自动隐藏用的是 `visibility:hidden`，**照样占高度** | 改 `display:none`（隐藏即让位） |

★ 为什么必须先修 P0 再动这里：`.rd-tip-off` 从「占位」变「不占位」会**改变 `.se-body` 的高度**，
在分页模式下等于改列高 ⇒ 整篇多列重排 ⇒ `scrollLeft` 被冲掉。所以 `#811` 先给
`headerVisible` 加了「分页模式常显」的分支（见该轮 §4.3），本轮才敢动 CSS。

---

## 2. 做法：阅读态标题栏 = 绝对定位浮层

```css
.se-mask.rd-view > .se-panel > .rd-head-dock { position:absolute; top:0; left:0; right:0; z-index:2; height:12px; }
.se-mask.rd-view > .se-panel > .rd-head-dock.rd-head-open { height:auto; }
```

- **收起态**：盒子只有 `12px` 高 = 「内容区顶部窄带热区」。`.se-head` 自身仍是 47px、
  `opacity:0`、`pointer-events:none` ⇒ 不会挡住正文点击与分页左右热区。
  `.rd-head-open`（`!headCollapsed`）时 `height:auto` ⇒ 盒子跟着标题栏长高，标题栏浮在内容之上。
- **只挂在 `.se-mask.rd-view` 下**（阅读态）：详情页（`r.chapter` 为空）标题栏常显，
  下面就是封面/信息区，浮层化只会平白遮住封面 ⇒ 详情页保持原文档流布局。
- **不透明**：`--rd-bar-head-bg` 默认 `transparent`（`toolbarTransparent=true`），
  浮起时若还透明，底下页眉/正文会透出来叠字 ⇒ 阅读态改用 `--rd-bar-bg`（面板底色，恒不透明）。

---

## 3. 为什么这**不会**形成反馈环（旧方案怕的那条环已没有入口）

旧方案（`#806` D8）之所以坚持「只切 opacity、不动高度」，是为了躲这条环：

```
显隐 → 改高度 → .se-body 高度变 → 分页列高变 / 滚动 scrollTop 变 → 判据翻转 → 又显隐 → …
```

绝对定位后：

1. 标题栏**从不占任何文档流高度** ⇒ `.se-scroll` 的盒子、`.se-body` 的 `clientHeight` /
   `scrollHeight` 在「收起 / 展开」两态下**逐像素相同** ⇒ 没有任何能被高度带翻的判据；
2. 热区判据固定在**面板顶部 12px**，不跟着内容走 ⇒「鼠标移出 → 收起 → 内容上移 → 鼠标又落进热区」
   这条环**没有入口**（内容根本不上移）；
3. 页眉 `.rd-tip-off` 虽然改了 `display:none`，但它的判据 `scrolledDown` 读的是
   `.se-body` 自身的 `scrollTop`，而页眉是 `.se-body` 的**兄弟**（`#251` 之后滚动容器已换成 `.se-body`）
   ⇒ 页眉高度变化**不改变** `scrollTop` / `scrollHeight` ⇒ 环的前提不存在。
   分页模式下 `headerVisible` 恒 `true`（列高稳定），`.rd-tip-off` 根本不会切换。

---

## 4. 与 `toolPins` / `headerVisible` 的关系

- **`toolPins`**（`utils/reader-toolbar.ts`）：只决定「哪几枚按钮常显在标题栏、哪些收进『更多』」。
  浮层化**不改变任何按钮的可点性**，唯一变化是「常显的按钮也随整条标题栏一起浮起/淡出」——
  这正是 D8 的既定口径（没常显的按钮照样在「更多」里能点到）。
- **`headerVisible`**（页眉 `ReaderTipBar` 的显隐）：**另一条独立判据**
  （`headerMode === 2` 不渲染；`=== 1` 常显；`=== 0` 按 `scrolledDown`；
  `#811` 起分页模式恒显）。本浮层**不碰它**，两者只在视觉上相邻：
  标题栏展开时盖住页眉的前 47px（浮层语义，鼠标移出 3 秒即恢复），收起后页眉露在面板顶部。
- **D8 的收起定时器**（`onHeadZoneLeave` 3s）语义不变：只是「收起」的结果从「留一条 47px 空带」
  变成「只留 12px 热区」。

---

## 5. 验收

1. 阅读态标题栏移出 3 秒后：**只剩 12px 窄带**，页眉紧贴面板顶部，**没有 47px 空白**；
2. 鼠标移入顶部 12px：标题栏立即展开，可点「更多/目录/关闭」；
3. 页眉设「自动隐藏」：隐藏后**不再占位**（正文上移）；滚回顶部又出现，不闪烁；
4. 详情页（未进入正文）：标题栏仍是原来的文档流布局，不遮封面。
