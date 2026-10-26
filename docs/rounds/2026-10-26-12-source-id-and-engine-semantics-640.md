# `#640` 用户实测三连（源 id 折叠碰撞 / 八叉分类 / 刺猬报错）+ 两个引擎级语义漂移

日期：2026-10-26（第 12 轮）· 提交：见 `git log --grep=#640`
基线：`#639` 之后（`#639` 修完 15 条里的 4 个引擎缺陷、判站点 6 条）

用户报的三件事，逐条查下来**只有第 1 条是"源的问题"**，另两条都是引擎少能力/语义比上游严：

| # | 现象 | 真因 | 归属 |
|---|---|---|---|
| 1 | 两个「听小说APP」源导入时被识别成一个、导入一个覆盖另一个 | `safeSourceId` 把非 ASCII **逐字符折成 `_`** ⇒ `APP小说接口` 与 `APP短剧接口` 都变 `APP____` | facade 导入层 |
| 1b | （连带发现）`data/sources/book-482` 里 5 个真实源**从未被加载** | `loadDir` 用 `!f.startsWith('_')` 过滤"汇总文件"，而中文 url 派生的文件名天然是 `____.json` | facade 加载层 |
| 2 | 八叉书库「未加载分类」 | `exploreUrl` 是 JSON 数组字面量，其中一段 `{{ … }}` 带**裸换行** ⇒ `JSON.parse` 报 `Bad control character` ⇒ 降级成文本切分 ⇒ 每个 kind 都无 url ⇒ 引擎把**整段 JSON 当 URL** 请求（404） | engine exploreKinds |
| 3 | 刺猬书库 `RULE_PARSE@parse · Cannot read properties of undefined (reading 'Element')` | jsLib `mkCard()` 用 `new org.jsoup.nodes.Element('div')` 拼卡片；我们只补了 `org.jsoup.select.Elements`，`org.jsoup.nodes` 是 undefined | core jsoup 桩 |
| 3b | （连带的第二层）卡片造出来了但**列表 0 条** | `makeJsoupElement` 的 `outerHTML` 是**创建时快照** ⇒ 引擎 `descriptorToNode` 重新 parse 到空壳 `<div></div>` ⇒ 子规则（`h3 a@text`）全空 | core jsoup 桩 |
| 额外 | （查第 2 条时撞见）八叉列表标题是「整页 20 个标题用 `\n` 拼起来」 | 我们的 `document.evaluate(rule, root)` 按 DOM 规范把前导 `//` 当**绝对路径**；上游 `JXNode.sel` 是**相对**求值 | core XPath |

## 1. 源 id 折叠碰撞（用户直接报的）

`safeSourceId` 语义是「非 `[A-Za-z0-9_.-]` 逐个换 `_`」，是个**多对一**映射。
用户两个源 `bookSourceUrl` 分别是 `APP小说接口` / `APP短剧接口`（都不是合法 URL，就是
两个占位串），折叠后都是 `APP____` ⇒ 导入预览显示「更新」⇒ 覆盖。

修法（`packages/facade/src/importer.ts`）：

- 保留 `safeSourceId` 的折叠语义不变（`source-overlay` 的历史迁移还在用它，改了会孤儿化老条目）；
- `deriveId` 里判断候选串**是否全在「URL 安全字母表」**（`\w . : / ? # @ ! $ & ' ( ) * + , ; = % ~ [ ] -`）：
  - 全在 ⇒ 行为**完全不变**（482 个存量源的文件名即 id，一个字都不动）；
  - 含表外字符 ⇒ 安全化结果后追加 `-<10 位指纹>`（FNV-1a + djb2 两种子，纯函数、可重复）。
- 老 id 兼容：`SourceStore` 新增 `byIdentity` 索引（身份 = `bookSourceUrl`/`sourceUrl`/`apiUrl`），
  `previewImport` / `importRows` 先按 id 查，查不到再按**身份**查库里原 id ⇒
  `https://八叉书库.luoyacheng.ip-ddns.com` 这类含中文的老条目**不会因为指纹上线而变成两条**。

## 2. `loadDir` 把真实源当汇总文件丢弃（连带发现，影响 5 个源）

`!f.startsWith('_')` 的本意是跳过 `_index.json` / `_regression_*.json`。
但中文 url 派生的文件名天然是 `____.json`（几个下划线取决于几个中文字），于是
`data/sources/book-482` 里这 5 个**真实源从未被加载**：

`________.json`（🏷七猫四合一本地版，608KB）· `_____VIP5.0.json`（🍅大灰狼聚合 VIP）·
`_____2.json`（💸📚光遇聚合）· 90 个下划线的（📚木里聚合 s.11.20）· `____.json`（明月书阁）

改成「**内容即判据**」：解析 + 编译都过才入库，`_index.json`（`{total,unique,categories}`）
没有源身份字段、编译必抛 ⇒ 自然跳过。实跑 `tmp/probe-loaddir.mts`：
**485 个文件 → 484 条**，只有 `_index.json` 被跳过，5 个源全部回来。

> 遗留（已知、低危）：这 5 个源的**文件名**不是指纹形态，而 `deriveId` 现在会给中文 url 加指纹
> ⇒ 用户**重新导入**同一份源时会被判「新增」而不是「更新」。要彻底对齐得把文件名迁移成
> `deriveId`（会动用户磁盘上的文件名，本轮不做，见 backlog）。

## 3. 八叉书库「未加载分类」

`exploreUrl` 长这样（节选）：

```json
{"title":"完本小说","url":"/completed/{{\n\tvar pjstr = 'index.html';\n\tif(page!=1)  pjstr='index_'+page+'.html';\n\tpjstr}}"}
```

裸 `\n` / `\t` 出现在 JSON 字符串里**不合法**：

1. `JSON.parse` → `Bad control character in string literal`；
2. 退化到 `env.jsEval('(' + text + ')')` → `Invalid or unexpected token`（同一处裸换行）；
3. 退化到「按行切分」⇒ 每行都没有 `::` ⇒ 每个 kind 都是**无 url 的标题**；
4. 引擎旧逻辑「无任何可点分类 ⇒ 把 `exploreUrl` 原文当模板」⇒
   `GET https://bcshuku.com/[{"title":"分类",…}]` → **404** ⇒ 前端「未加载分类」。

修法（`packages/engine-legado/src/engine.ts`）：

- 新增 `escapeRawControlCharsInJson()`：只转义**字符串字面量内部**的 `\n` `\r` `\t` 与其它 `<0x20`
  （字符串外的换行是合法空白，动了会改变文本切分的语义）；
- 数组分支改成**上游语义**（`BookSourceExtensions.exploreKinds`：`isJsonArray()` 为真就只走 GSON，
  失败产 `ERROR:` 分类，**不降级成文本切分**）：严格 JSON → 宽松层 → JS 字面量三层，全失败 ⇒
  `ERROR:exploreUrl 是 JSON 数组但解析失败…`。**「看起来是数组」就绝不再当 URL 请求**。

验收（`tmp/probe-explore.mts https___bcshuku.com_`）：
15 个分类全出（含两个分组标题），点「完本小说」→ `GET /completed/index.html` → 200 / 20 条。

> 为什么这是「对齐上游」而不是替源圆谎：上游 GSON 的 lenient `JsonReader` 接受字符串内裸控制字符
> （只在 `strictness=STRICT` 时拒），同一份源在 Legado 里能出分类。

## 4. 刺猬书库：`org.jsoup.nodes.Element` + `appendChild`（两层缺陷）

该源 jsLib 的 `mkCard()` 是标准 jsoup 拼卡片：

```js
var div = new org.jsoup.nodes.Element('div');
var h3  = new org.jsoup.nodes.Element('h3');
h3.appendChild(a); div.appendChild(h3); … return div;
```

- **第一层（用户看到的报错）**：桩里只有 `org.jsoup.select.Elements`，`org.jsoup.nodes` 是 undefined
  ⇒ 读 `.Element` 抛 `Cannot read properties of undefined (reading 'Element')`。
- **第二层（修完第一层才暴露）**：卡片元素造出来了，但 `makeJsoupElement` 的
  `outerHTML`/`innerHTML` 是**创建时快照**（空壳）⇒ 引擎 `asNodes` → `isElementDescriptor`
  判定为描述符 → `descriptorToNode` 重新 parse 的是 `<div></div>` ⇒ 子规则全空 ⇒ **列表 0 条**。

修法：

| 位置 | 改动 |
|---|---|
| `selector/jsoup-dom.ts` | 新增 `createElement(tag)`（借 jsdom 解析空壳再取元素，天然带完整 DOM API）与 `append(parent, child)`（**移动**语义） |
| `selector/js.ts` L1 | `org.jsoup.nodes.Element` 构造器；元素上补 `appendChild`；`outerHTML`/`innerHTML` 改成**实时 getter**（`dom.html(nid,…)`） |
| `sandbox/worker-pool.ts` | `__yueduJsoup().element(tag)` 工厂 + `jsoupNs.nodes.Element` + 元素 `appendChild`；宿主 `dom` 通道新增 `create` / `append` 两个 op |

验收：`tmp/p-ciwei3.mts`（离线、mock 页面走完整 `engine.category`）→
**2 条卡片，title/author/cover/bookUrl 全对**（此前是抛错 / 0 条）。

## 5. XPath 前导 `//` 必须相对（查第 2 条时撞见，影响 12 源 / 62 条子规则）

八叉列表修好后标题仍是「20 个标题拼成一串」——真因不在源：

- 我们用 `document.evaluate(rule, root, …)`，按 DOM XPath 1.0 规范**前导 `//` 是绝对路径**
  （从文档根开始，context node 不参与）⇒ 每个条目的 `name` 都拿到全文档的 caption 并 `join('\n')`；
- 上游 `AnalyzeByXPath.getResult` 是 `jxNode.sel(xPath)`（JsoupXpath），**从该节点出发**求值。

修法（`selector/xpath.ts`）：`evalSnapshot` 里对每段规则做 `//x → .//x`。
为什么可以无条件加：首层规则的 root 是文档/根元素，`.//x` 与 `//x` 在文档节点上**结果完全相同**
（有用例锁住「加 `.` 前后首层结果一致」）。

覆盖统计（757 条源语料）：**12 个源 / 62 条子规则**以 `//` 开头且有列表规则 ——
这些源此前都在「每个条目显示整页数据」，只是没人注意。

## 6. 测试与验证

| 包 | 结果 | 新增 |
|---|---|---|
| core | **1094/1094**（原 1089） | `xpath-relative-640`（3）· `jsoup-create-element-640`（2） |
| engine-legado | **283/283**（原 281） | `explore.test.ts` 追加 2 条（裸换行数组 / 解析失败产 ERROR） |
| facade | **98/98**（原 92） | `importer.test.ts` 追加 6 条（id 不碰撞 / 存量 id 不变 / 同批导 2 条 / 老 id 兼容 / `loadDir` 不丢源） |

`tsc --noEmit`：core / facade / engine-legado **三包干净**；bundle 重打 18.8MB（22:26），
新判据均在包内（`escapeRawControlCharsInJson` ×2 · `jsoupNs.nodes` · `relativeXPath` · `byIdentity` ×7）。

## 7. 下一步

1. 用户侧**实机重启**后复核：两个「听小说APP」源能同时存在；八叉书库有分类；刺猬书库列表出卡片；
2. `#1`/`#15` 实机（浮层死循环 + `verify/.../stream@8028s` 常挂，代码已改待验）；
3. `#11` 顶点小说：CF 挑战页 → `needVerification`（引擎侧唯一缺口，服务端验证流已具备）；
4. `#10` 七猫聚合 1897 章 36.81s（性能，按 `MEMORY` ④b 用分段计时，别用 wall time 下结论）。
