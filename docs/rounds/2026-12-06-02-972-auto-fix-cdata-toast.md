# 2026-12-06-02 · `#972` 自动布局失效根因 + CDATA 残留 + 播放页挤压 + 失败 toast 四修

> 用户实测反馈一批问题，本文件记录**已修的四类**与**仍未定位的两类**（RSS 交互/脚本作用域）。

## 1. 「自动」不生效：查的是原始地址、记的是代理地址（已修）

`CoverImage` 记录比例用的是 `imgSrc()` 之后的地址（`/api/proxy?u=…`），
而 `DiscoverView.looksLandscape()` 查的是 `it.cover`（源站原始 URL）⇒ **永远查不到** ⇒ 恒判竖版。
这正是「国产黑料（优）明明横图，自动还是竖屏」的根因。

修法：加载成功时**两个键都记**（原始 + 代理），并保留 `reactive(Map)` 让判定随图片到齐更新。

同时补齐两处「仍是竖屏」的封面（用户点名）：
- **详情页** `.vd-poster`：横版（比例 ≥1.15）时按真实比例放宽（高不起过 255、宽上限 320），不再裁成竖海报；
- **播放页头部** `.pl-cover`：横版时**高度仍 42px**、宽度按比例（上限 84px）。

## 2. 播放页长标题挤压按钮（已修）

- `.pl-titlewrap` 加 `flex: 1 1 auto; overflow: hidden`（原来只有 `min-width:0`，旁边的 `flex:1` 空 span 在抢空间）；
- `.pl-head .btn { flex: none; white-space: nowrap }` ⇒ 按钮不再被标题挤到换行；
- `.pl-title` 补 `:data-tip` ⇒ 截断后悬浮看全名（走全局 HoverTip，与目录/选集同一套）。

## 3. `大地资源`：`<![CDATA[…]]>` 残留（已修，实测复现→修复）

站点把接口从 JSON 换成了 **XML（rss 5.1）**，值长这样：

```xml
<name><![CDATA[义姐不良]]></name><note><![CDATA[HD]]></note><year>0</year><director></director>
```

- `xml.ts` 新增 `stripCdata()`，`tagText()` 与 `<dd>` 播放串都过一遍（原来只 trim + decodeEntities）；
- `normalize.ts` 新增 `stripCdataDeep()`，对 detail 与 list 的所有字符串字段兜底（防 JSON 路径也带标记）；
- 详情页 `metaLine()` 过滤空值与 `0` ⇒ 「年份：0 · 导演：<![CDATA[]]>」不再出现。

实测（真实响应 `dadiapi.com/feifei2/?ac=detail&ids=250796`）：

| 字段 | 修前 | 修后 |
|---|---|---|
| 名称 | `<![CDATA[水果派…]]>` | `水果派…` |
| 备注 | `<![CDATA[HD]]>` | `HD` |
| 播放串 | `"<![CDATA[在线播放$…]]>"` | `在线播放$https://…` |
| 整个 detail 含 `CDATA` | 是 | **否** |

## 4. 源脚本校验提示只在 cmd（已修）

`showRunToasts(j)` 原来只在 `r.ok` 之后调用；而「请于登录ui输入源作者名」「密钥格式错误」这类提示
是源脚本**抛错前**弹的 toast（请求 500）⇒ 被错误分支吞掉。
改为**先弹 toast 再抛错**，前端能直接看到原话。

## 5. 仍未定位（下一轮）

| 现象 | 已知线索 | 下一步 |
|---|---|---|
| RSS 卡片**首次**点击经过详情页（目录仅 1 项）再进正文 | `readFirstDirect` 内部就是 `openDetail()` + 武装 `directRead`；详情慢时首帧仍可能铺详情页 | 需要看该源 detail 请求耗时（首次 10s 那个）；考虑「RSS 直接用 payload 合成单章、**不调 detail**」 |
| 「打开」按钮进入后正文标题 `(无标题)` | 合成章的 `title` 取 `it.title`，若为空则空 | 需要在浏览器里复现该源，确认 `it.title` 是否被其它分支清空 |
| 「˃̶͈ ꇴ ˂̶͈」`imd is not defined` | 源脚本把变量写在别的片段（登录脚本/全局）里，我们的作用域粒度更细 | 需要该源的规则原文（payload）复现，判断是 `__yueduScope` 共享面缺变量还是脚本自身 bug |

## 6. 门禁

| 项 | 结果 |
|---|---|
| `pnpm -r typecheck` | 0 |
| `engine-maccms` | 58/58（新增 CDATA 回归 1 条） |
| `apps/web` | 797/797 |
| 构建 | web ✓ 30.89s · bundle 17.8MB（`batch-child` 补丁 6 处）· `web-dist` 已同步 |
| 3000 | 新 `index-BM-YNIjl.js` |
