# 2026-10-27-03 · 书源实测第一批：搬山人正文 1 段 · 超长 id 删源 414

> 用户 2026-10-27 实测 5 条（书院-发现页），本轮先攻 **①②**（有完整取证链，修完实测通过）；
> ③④⑤ 已定性，见 §4。

## 1. `#646` 搬山人：正文只有 1 段（实为三个坑叠在一起）

### 现象
cmd：`[sandbox-js] 搬山人正文检查：段落=63/105/106/664…`（源自己的 `java.log`，每章不同，正常）
阅读区：**只有 1 段**。同时大量 `[stall] slow`（`dom-select` 累计 92s）。

### 复现（隔离实例 3818，同一章）
```
content: ok 10810ms paragraphs= 2 chars= 51
  p0: 萧径亭进屋时，跋剑正打坐运功…
  p1: 0
```
源规则内部 135 段，引擎输出 **2 段 / 51 字**。

### 三层真因（逐层取证，每层都单独验证过）

| 层 | 真因 | 证据 |
|---|---|---|
| ① | `Elements.outerHtml()` 只返回 `list[0].outerHTML`（上游是遍历拼接） | 改前 2 段；改后 270 段 |
| ② | 列表 `outerHtml()` 读**描述符快照**，而 `remove()` 改的是宿主活节点 ⇒ 删除不反映 | 270 = 135 段 + 135 个 `"0"`（每段残留 `<span class="z count_N">0</span>`） |
| ③ | `java.getElements(...)`（**规则桥**）返回的描述符**无 nid** ⇒ 后续 `select` 退回「html 字符串重新解析」⇒ 每次一棵新树、元素没身份 ⇒ `remove` 删的是临时树 | worker 留痕：`list.select 输入元素=135 带nid=0` → `list.remove 可删nid=0` |

③ 是根因，①② 是同一链路上的两个下游症状。原始 HTML 确认每段都带
`<span class="z count_0" onclick="togglePostComment(0)">0</span>`，而源规则正是要 `remove()` 它。

### 修法（三处，均对齐上游语义）

1. **`worker-pool.ts` 列表 `outerHtml()/toString()`**：遍历拼接 + **批量实时序列化**
   （新增宿主 `op:'htmlAll'`，一次 RPC 取 N 个元素的 outerHTML；不逐个往返）。
2. **`analyze.ts`（L1）`outerHtml`**：`els()[0]?.outerHTML` → `els().map(…).join('')`。
3. **`js.ts` `op:'select'` 无 nid 分支**：按 **HTML 文本缓存一棵游离树**（`selectOnHtmlTree`，
   上限 16 棵），同一份 html 复用同一棵树 ⇒ 元素身份稳定 ⇒ `select → remove → htmlAll` 落在同一棵树上。

### 结果（同一章，背靠背）
| 指标 | 修前 | 修后 |
|---|---|---|
| 段落 | 2（51 字） | **135（6211 字）** |
| 残留 `"0"` | 135 段 | **0** |
| 耗时 | 10.8s → 8.4s | **5.97s** |

留痕自证：`输入元素=135 带nid=135 → 可删nid=135 → joinOuterHtml 首段含span=false`。

**回归锁**：`packages/core/src/__tests__/elements-outerhtml-646.test.ts`（1/1，
把「拼接全部 + 实时序列化 + 无 nid 也要有身份」三件事一起断言）。

## 2. `#647` 📚木里聚合：删除失败 414 / 保存失败 Bad Request

### 真因
源 id = `bookSourceUrl` 规范化，而这个源的 `bookSourceUrl` 是**120+ 字符的项目说明文本**
（`项目接口:公益密钥版…`，id 全是下划线）。前端把 id 放进**路径**：
`DELETE /api/sources/<id>`、`PUT /api/sources/<id>` ⇒ 撞 URL 长度上限 ⇒ **HTTP 414**。
同一列表里 id 短的源当然能删 —— 所以「另外一个正常的可以删除」。

实证：`DELETE /api/sources/<120×_>` ⇒ **414**。

### 修法
服务端把两个 handler 体抽成函数（`removeSourceById` / `replaceSourceById`），
新增 **body 版**路由，路径版保留兼容：

| 用途 | 旧（路径） | 新（body） |
|---|---|---|
| 删除 | `DELETE /api/sources/:id` | `POST /api/sources/delete { id }` |
| 保存 | `PUT /api/sources/:id` | `POST /api/sources/save { id, raw }` |

前端 `api.ts` 的 `deleteSource` / `updateSource` 改走 body 版（不再关心 id 多长）。

### 结果（隔离实例，真实源）
```
删除 → 200 {"removed":"______…"}
删后仍在列表? false
恢复 → 200 {"cleared":1,"total":485}
恢复后回到列表? true
```
同一个 120 字符 id：路径版 414 / body 版 404 `SOURCE_NOT_FOUND`（路由通了，只是没这个源）。

## 3. 顺带修
- `apps/server` 的 tsc 有一处**既存**报错（`#645` 测试里断言 `raw` 但类型没声明）⇒ 补 `raw?: unknown`，
  现在 `tsc -p apps/server` 干净。
- `get-body-and-css-root-644.test.ts` 两个未用 import（tsc 报 TS6133）⇒ 删。

## 4. 未修（已定性，下一轮）

| 编号 | 现象 | 已查到的定性 |
|---|---|---|
| `#648` | **uu书库目录只 100 章** | 源 `ruleToc.chapterList` **自己会翻页**（每页 100 条，`if(arr.length<100)break`）。只出 100 ⇒ 第 2 页没发/没吃到。AES 通路已验证可用（`java.aesEncodeToBase64String` 输出正常密文），所以瓶颈在「`maxPage` 解析」或「`java.ajax(url+',{opt}')` 第二页请求」。需要一份真实书页 HTML 判断 `chapter_page` 结构 |
| `#649` | **aff 分类无内容卡片** | 需先定位是哪个源（`aff` 可能是分组名）；本轮未取证 |
| `#650` | **®️爱丽丝书屋（大侠修）探索页失败** | 两个错：① `Malformed URL: undefined/all/order/hits+desc.html`（exploreUrl 里 baseUrl/变量为 undefined）；② 登录脚本 `Cannot set properties of undefined (setting 'length')`，报错片段是本仓 worker 的 hoist 代码（`globalThis["reg"]=reg`），说明是**脚本里某处 `xxx.length = N` 且 xxx 为 undefined**，需要该源 `loginUrl` 原文定位 |

## 5. 回退

| 开关 | 作用 |
|---|---|
| — | 本轮三处 DOM 修复无开关（都是「照抄上游语义」，有锁） |
| `POST /sources/delete` / `/sources/save` | 新路由；旧路径路由仍可用 |
