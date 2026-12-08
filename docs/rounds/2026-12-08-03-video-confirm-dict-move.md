# 2026-12-08 · 影视「清空历史」确认 + 字典入口迁入设置（#1007）

## 1. 清空历史需确认

`VideoLibView` 的「清空历史」原来直接 `reader.clearHistory()`（误触即全删）。
改为 `onClearHistory()`：`window.confirm('清空观看历史？\n\n将删除 N 条记录（收藏与继续观看进度不受影响）。')`，
文案里写明**影响范围**（只删历史，不动收藏/进度）——与仓内其它确认弹窗同一写法。

## 2. 字典入口迁入设置（阅读 与 净化 之间）

- `MainLayout` 侧栏移除 `{ path: '/dict' … }`（路由保留，深链仍可用）；
- `SettingsView` 的 `SECTIONS` 在 `reading` 与 `purify` 之间插入 `{ id:'dict', name:'字典' }`；
- 该分区内渲染 `<DictView />`，外层 `.settings-dict :deep(.page){padding:0}` 去掉它自带的页面留白；
- **按需加载**：`defineAsyncComponent(() => import('./DictView.vue'))`
  —— 同步 import 会在设置页初始化时拉起 dict store（发请求/建状态），既拖首屏也会干扰用例。

## 3. 用例

串行全量 `801/801`。

> ⚠️ 并行跑时 `desktop-lyrics` 的「换章重推」会偶发失败（单独跑 3/3 通过、串行全量通过）
> —— 属既有的**时序敏感**用例，与本轮改动无关（改动只碰 VideoLibView / SettingsView / MainLayout）。

## 4. #973~#976 推进情况

- `#973`：右键、下载回传、弱网降档 **已完成**；剩「远程播放音频」（需服务端采音，独立排期）。
- `#974`：已加静态取页兜底；根因待复现。
- `#975`：已提供「画质·流畅」档（帧 -42%）；WS 推帧未做。
- `#976`：**勘察结论**——`reviewIcon*` 四项在 `contract/user-data.ts:1690` 是**明确不移植**（本仓无段评功能），
  不是遗漏。要对齐需先定义 Web 端段评图标语义 ⇒ 需用户拍板，今日不动代码。
