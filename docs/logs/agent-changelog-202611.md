# Agent Changelog — 2026-11（轮换后的新文件）

> ⚠️ **为什么文件名是 2026-11，但内容里还有 2026-10 的条目**
> `docs/README.md` 的规则是「**单文件到 8000 字即新建下一个月度文件**，旧文件**保留不动**」。
> `agent-changelog-202610.md` 于 2026-10-01 达19KB（阈值 8000 字）⇒ 按规则开本文件。
> logs 的另一条铁律是「**只追加，绝不修改删除已有内容**」⇒ **不能把旧条目搬过来**，
> 所以本文件里**继续按实际发生日期记 2026-10 的事**，只是物理上换了一个文件。
> ⇒ **查历史先翻 `202610.md`，再翻本文件**；别以为「文件名叫 11 月 ⇒ 内容都是 11 月」。

---

## 指针

| 时段 | 去哪看 |
|---|---|
| 2026-10-01 及以前 | [`agent-changelog-202610.md`](agent-changelog-202610.md)（19KB） |
| 2026-09 及以前 | [`agent-changelog-202609.md`](agent-changelog-202609.md)（64KB，含第 1~27 批明细） |
| 第 1~23 批的完整过程快照 | `../archive/handover-changelog-20260928.md` |
| 逐条任务编号与提交号 | [`../live/backlog.md`](../live/backlog.md) §9 已归档 |

---

## 2026-10-01（`#184` 用户 Add：封面字距两处 + 发现页布局四点）

### a. 封面字距（两张放大截图指出的两处）

用户给了两张放大截图：① 竖排「下方文字会遮挡一点上方文字」② 横排「字间距太小，字挨着字，
字上端离装饰线太近」，并要求「下移到不遮挡上面花纹位置，大概是图中第二行字的位置」。

★★ **两个现象同一个根因：描边把字距吃掉了**（不是坐标算错）。
本仓为了让字在浅色宣纸底上可见，给每字描了**内外双圈** `text-shadow`（外扩约 `0.055em + 0.11em
≈ 0.165em`），而竖排每列是 `display:flex; flex-direction:column`，字间距 = 行高 − 字号：
· `line-height: 1` ⇒ 行高 = 字号 ⇒ **上下字净空 = 0** ⇒ 下方字的描边直接压到上方字；
· 列步进也是字号（`0.2*宽 + textSize*列序`）⇒ **列间净空 = 0** ⇒ 同样被描边吃掉。

改法（新增两个常量，`apps/web/src/styles/ui-theme.ts`）：

| 常量 | 值 | 作用 |
|---|---|---|
| `COVER_CHAR_GAP` | `0.16` | 渲染行高 = `textSize × (1.2 + 0.16)` |
| `COVER_COLUMN_GAP` | `1.18` | 列步进 = `textSize × 1.18` |

⚠️ **分列决策仍用上游的 `textSize × 1.2`**（`coverTitleColumns` 一个字没改）——
用渲染行高去分列会让**列数与 Legado 不一致**。这就是为什么 `coverTitleLayout` 要同时返回
`textHeight`（决策用）与 `renderLineHeight`（渲染用）两个值。
⚠️ **步进 1.18 的副作用收益**：作者列固定在 `0.8*宽`，步进从1.0 提到 1.18 后列数上限从 6 降到 5
⇒ **长书名的末列不再撞上作者列**（上游那个步进会相撞）。
作者列（`coverAuthorLayout`）同步接上 `renderLineHeight` —— 它原来也是零间距。

横排（`CoverImage.vue` 的 `.cv-text.h .t`）：

* `letter-spacing: 0.14em` + `text-indent: 0.14em`（同值补偿，否则末字被推出、视觉偏左）
  —— 同样是「Android 逐字 drawText 天然字距 0、CSS 必须自己补」；
* 首行 `margin-top: 9%` → **16%**。上游 0.1 是给 4:3 竖版封面设计的，本仓横屏卡片顶部有一圈装饰花纹，
  9% 正好压在花纹上；16% 落在用户参考图「第二行字的位置」；
* `line-height: 1.2` → `1.34`。

回归锁 `tests/cover-layout.test.ts` 15 → 18 条：

* 新增「渲染行高**必须 >** 分列行高」（防将来有人把两者混用）；
* 新增「`COVER_CHAR_GAP ≥ 0.16`」—— 0.16 是对着描边外扩 0.165em 算的，小了会复发；
* 新增「作者列行高与书名列同口径」；
* 新增「末列不撞作者列」—— 直接锁住步进不能改回 1.0；
* 改「列 x = `0.2*宽 + 字号*COVER_COLUMN_GAP*列序`」。

### b. 发现页内容卡片布局（四点）

1. **移除瀑布**：删掉工具条里`seg-disabled` 的「▤ 瀑布」占位（**从没实现过**），连带删掉只服务于它的样式。
2. **列表自适应一/二/三列**：`.result-list` 从 `flex-direction:column` 改成
   `grid-template-columns: repeat(auto-fill, minmax(300px, 1fr))`。
   ⚠️ **不用 CSS `columns`**：那是「先竖填满一整列再流到下一列」，各列底部参差
   ⇒ 视觉上就是**不均匀的瀑布**，而用户要的是「每列按列表样式」（按行铺满的规整网格）。
   卡片内部的横向 flex 完全不变，只补 `min-width: 0`（grid item 默认 `min-width:auto`，
   长标题会把列撑变形）。
3. **横屏卡片**：`viewMode` 扩为 `'grid'|'list'|'wide'`；`.wide-grid` **唯一差别是封面
   `aspect-ratio: 16/10`**（默认 `2/3` 在 `theme.css:154`）。下方信息区 / 悬浮操作条 /
   `:key=itemIdentity` 全部复用，**不复制第二份卡片结构**（`#172` 的教训：同一规则写多遍就会漏）。
4. **持久化**：新增 `utils/discover-view-mode.ts` 收口读写 + 白名单校验；store 加 `setViewMode()`，
   组件的 setter 指向它（组件里直接 `b.viewMode = v` 会漏掉落盘 ⇒ 刷新就还原）。
   ⚠️ **键名不含 kind**：布局是用户偏好、全局一份；按 kind 分存会导致「书院选了列表、
   切到影院又变多列」，等于要设两遍。
   ⚠️ 落 localStorage **不落服务端**：契约里没有对应实体（同`navMode`/ 字典规则 / 音量倍速），
   硬塞进 24 个user 端点= 造第二份真相源。

新增回归锁 `tests/discover-view-mode.test.ts` 7 条。★★其中最该锁的是**「非法值必须回落默认」**：
localStorage 是**外部输入**（控制台手改 / 旧版本残留 / 别的项目写脏），而一个非法值会让
`DiscoverView` 里 `viewMode === 'grid'/'list'/'wide'` **三个分支全落空**
⇒ **内容区整块空白，而且不报错、不崩、控制台干净** —— 正是本项目最怕的那类「看起来坏了」。
⚠️ 这组测试用 `globalThis.localStorage` 替身 + `{ concurrency: false }`
（`node:test` 顶层 `test()` 默认并发，而这几条共享同一个 globalThis）。

### 验收

web 测试 **148 → 155 全绿** · `pnpm -r typecheck` **6 包全绿**。
提交：`f843daf`（a）· `8581aeb`（b）。

⚠️ **未做真浏览器复验**：本轮只跑了纯函数与单测，**没有起真浏览器截图对比字距效果**。
用户下一次在页面上看到效果后，若「字还是挨着」或「下移位置不对」，改的是
`COVER_CHAR_GAP` / `COVER_COLUMN_GAP` / `.cv-text.h .t` 的 `margin-top` / `letter-spacing`
这**四个魔数**，不要去动 `coverTitleColumns`（那会让列数偏离 Legado）。

---

## 2026-10-01（`#157` / `#182` 文档瘦身）

按 `docs/README.md` 的阈值规则清理两个长期超标的 live/logs 文件：

* **`#157` `project-status.md`**：48.6KB → **4502 字符**（阈值 4500，压掉 83%）。
  做法：① 「已完成」段从 23 条逐批细节改成**一张结论表**（编号 / 一句话结论 / 验收 / 提交号）；
  ② 前言块去掉与「阻塞点」段重复的条目；③ 「阻塞点」删掉 3 条**已关闭**的历史阻塞
  （`D1`/`D2`/`#66`/旧CORS）→ 压成表格下方一行指针；④ 「关键里程碑」里Phase 3 从
  「⏳ 未开工」纠正为**已交付主体**（`#145`+`#163`+`#164`），并记下「主题是三层」的口径。
  ⚠️ 全程**没删任何信息**，只是把「逐批过程」指回 `logs/` 与 `archive/project-status-snapshot-20261001.md`。
* **`#182` changelog轮换**：本文件即轮换产物（见头部说明）。

自检脚本（写文档后必跑，比肉眼看可靠）：

```python
import io, re
s = io.open(path, encoding='utf-8', newline='').read()   # ★ newline='' 保住原行尾
print(len(re.sub(r'\s','', s)))# 阈值按「非空白字符」口径
# 表格列数一致性：把连续 | 开头行按空行分块，比较每块的列数集合
```

⚠️ 顺手修掉 `docs/live/agent-handover.md` §2.4 的**过时说明**：它写着「工作区记忆在 WorkBuddy 的
会话时间戳目录下、换账号要手工复制」，而 2026-09-30 起已固定到 `F:\yuedu_PC\.workbuddy\memory`
（**随 git 走**）⇒ 那段会让接手的人白忙一场。旧做法保留并标注为「旧做法」。