# 2026-10-18（`#512` 详情/目录分阶段 + `#513` 源名称显示）

## `#512` 详情页「info 先出、目录后到」

### 用户的判断（原话）

> 目前详情页是等目录加载完一次性渲染还是上方的详情内容、和下方的目录列表分开渲染？一般目录比较耗时，
> 详情拿到了就渲染，目录等拿完再渲染，会不会更快一些？异步？

### 结论：原来是**等目录完**一次性渲染

`engine.detail` 把「书籍信息 + 章节目录」合在同一个 `UnifiedDetail` 返回值里（目录解析在内部串行），
前端 `loadDetail` 必须等整个响应 ⇒ 详情页头部（简介/作者）跟着目录一起等。

### 做法：服务端分阶段推送（SSE）

| 层 | 改动 |
|---|---|
| `contract/engine.ts` | `EngineContext.onPartial?: (d: UnifiedDetail) => void` |
| `engine-legado/engine.ts` | info 字段（title/author/intro/cover/tags/meta）求值完后组装 `baseDetail` 并回调；目录阶段继续跑，最后 `{ ...baseDetail, chapters }` |
| `facade/hub.ts` | `hub.run(..., { onPartial })` 透传进 ctx |
| `server` | 新增 `POST /api/run/stream`（SSE）：`info` 帧先发、`done` 帧带完整结果 |
| `web/api.ts` | `runDetailStream()`：fetch + 逐帧解析 |
| `web/reader.ts` | `fetchDetail(..., onInfo)`：流式优先，**失败自动回退**普通 `runAction`（保留验证重试/toast/截断提示语义） |

### 实测（隔离实例 4016，七猫 712 章）

```
client  info 0.29s   →  done 1.61s
server  +276ms info  →  +1585ms done
```

⇒ 详情头部 **首屏 1.61s → 0.29s（-82%）**，目录到了再补列表。

### ★ 踩坑（4 轮，值得单独记）

| 写法 | 现象 |
|---|---|
| 只 `res.write(frame)` | info 被攒到下一次写才发（客户端 1.84s 才收到 350ms 就产生的 info） |
| 加 `flushHeaders()` | info 立刻到，**但客户端随后 EOF**：chunked 下它先写一个 **0 长度块**，`0\r\n\r\n` 正是「响应结束」信号 ⇒ done 永远收不到（curl 与 undici 一致） |
| 单调 `uncork()` | 同样补空块 ⇒ 同上 EOF |
| ✅ **配对 `cork() → write() → uncork()`** | 只冲当前帧、不补空块 ⇒ info 0.29s 到达，done 正常 |

另：末帧用 `res.end(frame)` 而不是「write 后立刻 end」，避免最后一帧随连接关闭丢失。

## `#513` 源名称显示（4 处）

| 位置 | 内容 |
|---|---|
| **书籍/影视详情页** | 标题栏「⇄ 换源」**前**加源名 chip（`data-tool-detail="sourceName"`），点击跳 `/workshop?id=<sourceId>` |
| **正文页标题栏** | 目录按钮前常显源名 chip（不参与「按钮显示设置」的显隐——它是信息不是动作） |
| **更多 → 按钮显示设置** | 列表**下方**加「📚 当前源」一行（源名太长自动截断，悬浮显示全名，点击跳工坊） |
| **播放页** | 「‹ 上一集」**前**加视频源 chip，点击跳工坊 |

实现要点：
- 源名取 `sources` store（`st.sources.find(x => x.id === r.sourceId)?.name`），拿不到回退 `sourceId`（不显示空白）；
- 截断用 `max-width + overflow:hidden + text-overflow:ellipsis + white-space:nowrap`（内联，与既有 `<span style="flex:1">` 同风格），`title` 给完整名；
- 跳转前先 `r.close()` / `p.close()` 关浮层（overlay 不关会盖住工坊页）。

## 验证

- `engine-legado` 全量 **229/229**；`core / engine-legado / facade / server` tsc 通过；`vue-tsc` 通过；
- SSE 时序实测见上（客户端 0.29s / 1.61s）；
- web dist 已重建。
- ⚠️ 需要重启 3000（core + server 改动）。
- ⚠️ 详情页「首屏变快」的体感需要重启后实测；若某源 `detail` 的目录占比较小（如小目录/慢网络），
  收益会相应变小 —— 这是分阶段的固有特性，不是缺陷。

## `#513b` 位置修正（用户 10-18 23:21 带截图反馈）

用户原话：「阅读界面，目录前的源名称调整到点击更多弹出的工具栏『按钮显示设置』的下方；
**不是**点击『按钮显示设置』后的最下面。」

⇒ 三处调整：
1. **移除**正文页标题栏（目录按钮前）的源名 chip —— 那里太挤，用户明确不要；
2. **移除**「按钮显示设置」面板内的那一行 —— 用户明确说不是那里；
3. **新增**在「更多」菜单里「按钮显示设置」这一项**正下方**（菜单最后一项），点击同样跳规则工坊。

详情页（「⇄ 换源」前）与播放页（「‹ 上一集」前）**保持不变**——用户没提，按原样保留。
