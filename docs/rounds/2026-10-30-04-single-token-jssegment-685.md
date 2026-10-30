# #685 章节名 `a` vs `a@text` 的口径 + 查看器「单 token / 含 JS 段」两类误判

日期：2026-10-30 · 上一轮：`2026-10-30-03-vod-split-player-684.md`

## ① `chapterName: "a"` 与 `"a@text"` —— 在我们引擎里**一样**，在上游**不一样**

实测（内容 = `<li><a href="/142/1.html">第1章 开始</a></li>`）：

| 规则 | 本仓 `getString` | 上游 `AnalyzeByJSoup` |
|-|-|-|
| `a` | `第1章 开始` | **空**（`attr("a")`） |
| `a@text` | `第1章 开始` | `第1章 开始` |

上游口径（`AnalyzeByJSoup.kt`）：
- `getResultList`（`:196-220`）按 `@` 切，`rules.size == 1` ⇒ `last = 0`、`for (i in 0 until 0)` **一次都不选**，
  `elements` 仍是「当前根元素」，交给 `getResultLast(elements, "a")`；
- `getResultLast`（`:236-295`）只认五个关键字（`text/textNodes/ownText/html/all`），
  其余一律 `element.attr(末段)` ⇒ `attr("a")` = **空**。

本仓差异点（`selector/css.ts`）：`cssGetStringList` 里
①`rs.length > 1 ? 末段 : 'text'`（`:482`）—— 无 `@` 默认取文本；
②单 token 且非关键字时先 `attr()`，取不到再**回落成「当选择器取文本」**（`:457-463`，注释写明「避免回归」）。

**为什么不改**：这是存量源的兼容兜底，收紧会让「`chapterName: "a"` 这种写法」的源直接变 0 章（上游也 0 章）。
语料量化（482 源）：取值位置「单 token」**1305 处 / 146 种**，其中 HTML 标签名类 **76 处**（几乎全是 `title`，
`attr("title")` 通常直接命中 ⇒ 走不到兜底）。真要严格对齐，得先跑全量基线对比取值变化，再单独一轮做。

**改为可解释**：查看器现在会把两种口径都写出来（见 ②-Y①）。

## ② 查看器四类误判（用户报「`script[id="__NUXT_DATA__"]` + `<js>` 0 命中」）

### a. 含 JS 段的规则被当整条选择器

规则 `script[id="__NUXT_DATA__"]` + 换行 + `<js>…</js>`：查看器显示「0 命中 · 选择器没匹配到元素」，
而同一条规则喂引擎 `getString` 能正常解出 m3u8 地址。

上游 `AnalyzeRule.splitSourceRule`（`:593-636`）是拿 `JS_PATTERN` **在整串里扫** `<js>`/`@js:`：
前面的文本成为 Default 段、后面成为 Js 段，`result` 传的是前一段输出 —— 所以「选择器 + 换行 + `<js>`」是合法写法。

修：`HAS_JS_SEGMENT_RE = /<js>[\s\S]*?<\/js>|@js:/i`，命中就整条交 `getStringList`，并给 note
（JS 段的结果是脚本算出来的，**不能**再当二次匹配的物料）。

### b. 单 token 关键字（`text`/`html`/`all`…）走了元素路径

`getElements("text")` 在本仓命中「含自有文本的元素」⇒ 一串元素 HTML；引擎里 `text` 是关键字 ⇒ 当前内容文本。
修：单 token 且是关键字 ⇒ 取值。

### c. 单 token 属性规则（`href`/`title`）被当选择器 ⇒ 0 命中

`chapterUrl: "href"`（语料 241 处）、`chapterName: "title"`（69 处）是最常见的取值写法，
引擎走 `attr("href")` 有值，查看器找 `<href>` 元素必然 0。
修：单 token 且非关键字 ⇒ 先按属性取值，取到就回值 + 说明。

### d. 单 token 元素规则（`a`）要说明双义

`a` 用在列表位置是元素（回卡片 HTML），用在取值位置是属性名。查看器保留元素（列表规则需要物料），
但 note 里附「按取值口径会得到什么」，并指向 `a@text` / 不带 `@` 的区别。

### e. 顺带：末段是「选择器简写」时不算取值段

`class.chapter@tag.li` 是**列表规则**的标准写法，但末段 `tag.li` 会被当属性名 ⇒ 显示「命中 N 项（空值）」。
上游 `ElementsSingle.getElementsSingle`（`:305-316`）里 `tag./class./id./children/text.` 本来就是选择简写 ⇒
`splitValueTail` 遇到这五个前缀返回 `null`，交给元素路径。

## ③ 用户那条规则的两个坑（写给下一次）

1. **`\u002F` 与 `\\u002F` 不是一回事**：页面 JSON 里是字面量 `\u002F`（6 个字符），
   正则里 `/\u002F/` 等价于 `/\//`（匹配 `/`）⇒ 匹配不到；要匹配字面量必须写 `/\\u002F/`。
   用户规则里写的是 `\\u002F`，是对的；改成单反斜杠就会静默返回空串（实测两种写法差一个 `\`）。
2. `script[id="__NUXT_DATA__"]` 段没有 `@text` 时，交给 JS 的 `result` 是**元素文本**（本仓与上游一致）。

## 验证

- 新增 `probe-singletoken-685` **6 条**（元素/属性/关键字/含 JS 段/用户那条 m3u8/纯选择器不受影响）；
- 探针相关既有用例 **67/67**（`selector-probe-677`、`probe-xpath-684`、`probe-551/555/559/565`、`diagnose-550`）；
- core 全量回归见提交说明；bundle 重打（含新标识符 `HAS_JS_SEGMENT_RE`/`SINGLE_TOKEN_RULE_RE`）。
