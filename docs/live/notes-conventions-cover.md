# 项目约定（界面·封面）：口径四条 / 竖排排版 / 字距魔数

> 主题分册（`#263` 2026-10-06）：从 `notes-conventions-ui.md` 拆出。通用界面约定见
> [`notes-conventions-ui.md`](notes-conventions-ui.md)；全文快照 → `../archive/notes-conventions-ui-full-20261006.md`。
> 索引见 [`agent-notes.md`](agent-notes.md)。

## 「封面」的口径（用户 2026-10-01 亲口定义，务必记牢）

**「封面」仅指封面图片那块画布本身，不包含图片下方那几行字**（书名 / 作者 / 最新章节 / 时间）。这两件事
**互不干涉**，各页面自己渲染下方信息。封面图片的四条规则（对齐上游 `CoverImageView.kt:199-227` 的 `onDraw`）：
① 源站给了封面**且加载成功** ⇒ 画真图、**封面上不画字**；② 源站**没给**地址 ⇒ 默认封面占位、**画书名 + 作者**；
③ 给了地址但**加载失败** ⇒ 回落默认封面、**画书名 + 作者**；④ 用户开「强制使用默认封面」⇒ 默认封面占位、**画字**。
⚠️ **反面教训（`#172` 已撤销）**：我曾按「有没有真封面」去联动隐藏下方信息 ⇒ 用户看到「有封面的书，下面的书名
作者全没了」。**下方信息恒显示，不许再引入这类联动。** 同理**不要给 `CoverImage` 加 `plain` 之类的「禁止画字」
开关** —— 那正是当初为绕开重复而加的。统一入口 `apps/web/src/components/CoverImage.vue`（头部注释有规则表 +
上游逐条出处），**规则只此一份**，各页面不许自己写 `<img v-if=cover>` / `.poster.ph`。

## 生成封面的文字排版＝竖排，逐字数值已对标上游

纯函数在 `apps/web/src/styles/ui-theme.ts`：`coverTitleColumns`（`:80-92`）· `coverTitleColumnStartY`（`:94-98`）
· `coverTitleColumnOffsets`（`:100-135`，逐字推进 Y 游标 + 换列判据）· `coverTitleLayout` · `coverAuthorLayout`；
作者规则 `:404-420`（`textSize=W/10`、`startX=W*0.8f`、`startY=max(H*0.95-字数*字高, H*0.3f)`）。
★★ **必须用 `ResizeObserver` 实测像素宽高喂进去 —— 不许用固定比例**：发现页 2:3、影院 3:4，固定比例会算错列数
（与上游 `renderWidth/renderHeight` 同构）。横排不涉逐字决策 ⇒ 摆位走 CSS，但**字号 / 顶距自 `#186` 起由
`coverHorizontalLayout`（TS）算好后内联 CSS 变量**（16:10 需按高度约束缩字号）。
验收看 `tests/cover-layout.test.ts`（纯函数 18/18）+ `scripts/probe-176-177-cover.mjs`（真浏览器 30/30）。
⚠️ `CoverImage` 里 `.cv-col-t`（书名列）/ `.cv-col-a`（作者列）**不能合并** —— 探针读「封面书名」时会把作者字
算进去导致比对永远不相等。

## 四条 `#186` 硬规则（2026-10-01，用户附三张截图实测）

① **封面元素的占位底色只准写 `background-color` 长写** —— `background:` 简写会重置 `background-size/position`，
而它与 scoped `.cv-gen[data-v-x]`（底图缩放靠它）**同为 (0,2,0) 特异性、谁在样式表里靠后谁赢** ⇒ 简写一写就是
「默认封面只露左上角」。已有**源码级护栏测试**（`cover-layout.test.ts` 末条，5 处封面元素；取规则体要**花括号
计数**，注释嵌 `{}` 会让 `indexOf('}')` 截断）。
② **封面容器比例必须 = 底图 2:3**（600×900）：不符 ⇒ `cover` 居中裁切 ⇒ 装饰横线相对位置漂移（「有的高有的
低」）。底图装饰线实测：上 0.034~0.091、下 0.930/0.938/0.955。列表封面 `84×126`。
③ **作者底线 = `COVER_AUTHOR_BOTTOM 0.92`**（上游 0.95 是给 4:3 容器定的，本仓 2:3 零裁切线在 0.930H ⇒
0.95 必越线）。且**占位 / 截断必须用渲染行高口径**；凡「决策按 A、渲染按 B」的布局，列顶要减 `字数×(B-A)`。
④ **横屏容器（实测 `w/h>1.2`）强制横排**（用户拍板），字号走 `coverHorizontalLayout`（宽 / 档位与高度约束取
min —— 16:10 按宽取字号 4 行必溢出）；竖版容器下与旧 CSS 口径逐值一致。

## 字距是 CSS 独有的问题，上游没有、也不该照抄

（`#184`，用户 2026-10-01 亲口指出的「竖排下方字压上方字」+「横排字挨着字、字上端离装饰线太近」）：
上游 `Canvas.drawText` **逐字**绘制、**没有行高 / 字距概念**（两字间距就等于 `textSize`），本仓竖排用 CSS 就
必须自己补 ⇒ `ui-theme.ts` 两个常量：**`COVER_CHAR_GAP = 0.16`**（字与字的净空 em；取值＝浅色宣纸底那圈
`text-shadow` 的外扩 ≈0.165em，再大会提前触发换列阈值导致列数变多）· **`COVER_COLUMN_GAP = 1.18`**（列步进；
列间净空 ≈0.18em；副作用＝作者列固定 `0.8W`，步进 1.0→1.18 使列数上限 6→5 ⇒ **长书名末列不再撞作者列**）。
★ **分列决策必须仍用 `textSize×1.2`（`textHeight`）** —— 用带净空的 `renderLineHeight` 会让列数与 Legado 不一致。
两个值都由 `coverTitleLayout` 返回，模板内联 `line-height`（`.cv-col` 里**别再写 `line-height: 1`**）。横排同理：
`letter-spacing: 0.14em` + **同值 `text-indent` 补偿**（否则末字被推出边界）；首行 `margin-top` 用 **16%**
（上游 0.1 是给 4:3 竖版封面设计的，横屏卡片顶部有装饰花纹，9% 正好压在上面）。
⚠️ **调效果只改这四个魔数**（两个常量 + `letter-spacing` + 16%），**别动 `coverTitleColumns`**。
