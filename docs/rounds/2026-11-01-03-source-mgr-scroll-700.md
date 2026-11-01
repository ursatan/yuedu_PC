# `#700` 源管理：只有源列表滚动，工具区与表头钉住

**日期**：2026-11-01 13:4x
**诉求**（用户原话）：「源管理界面：『顶部工具区域』和『源列表标题区域』，应保持不动，只有源列表滚动。」

---

## 1. 原来为什么整页滚

外壳是 `MainLayout` 的 `<el-main class="omni-content">`：

```css
.omni-content { padding: 20px 24px; overflow: auto; height: calc(100vh - 52px); }
```

**整页只有一个滚动盒**。源列表 764 行全在文档流里 ⇒ 往下翻时工具区、筛选行、表头一起被卷走，
每次改筛选条件都得先滚回顶部（764 行 ≈ 28689px 高）。

## 2. 改法：三段式钉高 flex

```css
.sm-root { height: 100%; min-height: 0; display: flex; flex-direction: column; }
.sm-root > :not(.sm-list) { flex: none; }        /* 工具区 / 提示条 / 校验结果：钉住 */
.sm-list { flex: 1 1 auto; min-height: 260px; overflow: auto; overscroll-behavior: contain; }
.sm-list .tbl thead th { position: sticky; top: 0; z-index: 2; background: var(--bg-1); box-shadow: inset 0 -1px 0 var(--border); }
```

四个细节，每个都是「不做就难看」：

| 细节 | 为什么 |
|-|-|
| `min-height: 0` | flex 子项默认 `min-height: auto`，会被内容顶开 ⇒ **滚动条根本不出现**（这是 flex 滚动最经典的坑） |
| 表头底色用 `var(--bg-1)` | 那是 `.card` 的底色（`theme.css:91`）。抄成 `--bg-2` 会有色差；不写则行从表头字缝里透出来 |
| 用 `inset box-shadow` 画表头下边线 | `.tbl` 是 `border-collapse: collapse`，吸顶后 `th` 自己的 `border-bottom` 会跟着滚走 |
| `overscroll-behavior: contain` | 滚到底不再把滚动链传给外层，避免「列表到底了整页突然弹一下」 |

`.sm-list` 留 `min-height: 260px`：窄屏工具区会换成三行，宁可让外层重新出现滚动，
也不要把列表压成一条缝（`omni-content` 本来就 `overflow: auto`，兜得住）。

## 3. 验证（`tmp/probe700-source-mgr.mjs`，17/17）

真浏览器（1440×1000）量几何，滚 `scrollTop = 900` 前后对比：

| 断言 | 数字 |
|-|-|
| 列表是滚动盒 | `overflow:auto`，`flex-grow:1`，`scrollHeight 28689 / clientHeight 790` |
| 列表内部真的滚了 | `scrollTop 900` |
| 外层整页没跟着滚 | `.omni-content.scrollTop = 0` |
| 顶部工具区原位不动 | `top: 72 → 72` |
| 表头吸顶不动 | `top: 193 → 193` |
| 数据行确实上移 | 首行 `top: 229 → -671` |
| 行从表头**底下**穿过且不盖住表头 | 表头带中间 `elementFromPoint` ⇒ `TH`（命中表头本身） |
| 列表吃掉剩余高度 | 下沿 `980`（视口 1000），非「只剩半屏」 |
| 滚回顶部复原 | 首行 `top: 229` |

> 中间踩了一次自己的坑：最初断言写成「首行 top ≥ 表头 bottom」——那等于要求**行不能从表头下穿过**，
> 而 sticky 表头的正确形态恰恰是「行从底下穿过、被表头盖住」。改成命中测试才是真判据。

web 575/575 通过，`vue-tsc` 干净。
