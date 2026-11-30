# 2026-11-30 · 02 — TVBox 分类/筛选协议对齐上游（#892）

## 用户报的三类现象与根因

影视仓.com 导入的 34 站表现为三类，全部指向**协议实现缺口**（不是源坏了）：

| 现象 | 根因 |
|---|---|
| 有内容卡片、没分类（12 站） | homeContent 同时返回 `class` 与 `list`，我们把 class **直接丢掉** |
| 有分类、分类下没内容（9 站） | `categoryContent` 是 **4 参数** `(tid, pg, filter, extend)`，我们只传 3 个；且 tid 读取顺序 extra 优先，影院页点分类拿到空 tid |
| 无分类无内容（10 站） | spider 自身返回空（上游失效/需登录态），hint 如实——与协议实现无关 |

## 上游协议事实（查证 FongMi/TV `catvod/.../Spider.java` + SPIDER.md）

- TVBox 分类是**一级平铺**（`class` 数组），**不是多级树**。
  App 端「点源→分类→内容卡片」的分类，本质就是筛选条（key=tid）。
- **二级筛选**（年份/地区/排序）走 `homeContent` 返回体里的 `filters` 字段：
  `{type_id: [{key, name, value: [{n, v}]}]}`；用户选中的值打包成
  `categoryContent` 第 4 参数 `extend`（HashMap）回传给 spider。
- `filters` 里的 `v` 为空是合法选项（「全部」）。

## 修复（提交 `b35dc78`）

1. `response.ts` 解析 `filters`（保留空 v）。
2. `jarList` home：`class` → 筛选条（key=tid）+ spider filters 追加；**分类与内容同时返回**。
   影院页已有 `autoPickFirst`（自动选第一个分类并立即拉取）——对齐 TV 端体验，无需改前端。
3. `jarList` category：tid 优先 `filters['tid']`；extend = filters 里除 tid/class/$ 前缀外的键值；
   4 参调用（`filter` = 有无筛选值）。侧车 JSON object → LinkedHashMap，`HashMap` 形参直接匹配。

## 实测（影视仓真 jar 抽 30 站）

home 带筛选 19、分类取到内容 16、分类空 3、home 全空 9。
此前「没分类」全部出现分类条；「分类下没内容」拉到真实条目（至臻/木偶/多多 cat=72）。
金牌┃秒播：spider 自身 homeContent 不给 class（只有 list）——TV 端同样如此，非缺陷。

## 用例

engine-tvbox **152**（+5 新协议用例、+2 旧断言对齐）；facade 158 / server 344 / sidecar 16 / core 1392，全 0 失败。

## 遗留

- 9 个 home 全空站：B 站类需要 cookie（ext 里配），其余为上游失效——如需可做「登录态透传」另立一项。
- 影院页对 TVBox 的**分页**（page+1 已由契约支持）与搜索门控（searchUsable 认 tvbox）仍待收尾。
