# #694 全链试跑的三个口径：关键词、分段耗时、分类显示名

日期：2026-10-31 · 承接 `#693`（`#693` 末尾挂的两笔账在这里结清）

## 起因：真浏览器探针复核 `#692`/`#693`，24 项断言里揪出一个真 bug

`#692`/`#693` 交付时留着「等用户重启验证」的尾巴。这轮先写 `tmp/probe694-workshop.mjs`
（CDP，照 `yuedu-ui-probe` 骨架）把三栏界面当门禁跑一遍，24 项断言全绿，但顺带暴露出
一个**用眼睛看不出来**的问题：探针输入关键词「剑来」跑搜索全链，时间轴写的却是

```
1. 搜索 ✓ 541ms  10 条（关键词「我在末世变废为宝」）
```

「我在末世变废为宝」是这个源的 `checkKeyWord`。也就是说：**用户在输入框里打的词被静默丢掉了**。

## ① 关键词：调试页以输入为准，自动校验才用 checkKeyWord（`#694` 主修）

旧代码（`hub.ts` verifySource 第 2 段）：

```ts
const checkKeyword = rawCheck(合法) ? rawCheck : (opts.keyword ?? '我的');
```

无条件让源的 `checkKeyWord` 覆盖调用方传进来的关键词。

**上游是两个入口、两套口径**（`F:\legado`）：

| 入口 | 上游实现 | 关键词从哪来 |
|-|-|-|
| 自动校验 / 批量 | `BookSource.getCheckKeyword(default)`（`BookSource.kt:216-224`） | `checkKeyWord` 合法就用它，否则 default |
| 调试页 | `BookSourceDebugActivity.kt:103-107` | 只把 `checkKeyWord` 当「我的」按钮的**默认文案**，输入框始终自由 |

改：`typed || validCheck || '我的'` —— 显式传入的关键词优先；没传才走 `getCheckKeyword('我的')`。

同时**必须**把三处「自动校验」里的 `keyword: '我的'` 删掉（`stores/sources.ts` 两处、
`SourceManagerView.vue`、`WorkshopEditor.vue`），否则新语义下它们会被当成「用户显式输入」
而压掉 `checkKeyWord` —— 那正是上游校验要让 `checkKeyWord` 生效的地方。删掉后行为与改动前**完全一致**
（`'我的'` 本来就是 default）。

实测（七猫官方 v3.9.61，`checkKeyWord = 我在末世变废为宝`）：

```
1. 搜索 ✓  695ms  11 条（关键词「剑来」）     ← 改前是「我在末世变废为宝」
2. 详情 ✓ 1158ms  剑来
```

## ② 分段耗时：目录没有独立请求，不许照抄详情的数

旧实现 `pass('toc', …, since(tInfo))` —— 目录就在详情那一次响应里（`detail` 动作一次带回 `chapters`），
于是时间轴出现「详情 1360ms / 目录 1360ms」，而四段相加 3641ms 与汇总 2282ms **自相矛盾**。

改：目录段不传 `ms`，文案写「N 章（随详情返回）」，界面 `.tl-ms` 在「通过但无 ms」时显示**随详情**。

发现链还多一处：`exploreContent` 用的是 `since(tExploreInfo)`（从详情起点累计）⇒ 现在**每段自己起算**。

实测（荔枝短剧🔞）：

```
explore        ✓  638ms  24 条（分类「精选·最热」）
exploreInfo    ✓ 7116ms  交换游戏
exploreToc     ✓ 随详情  35 章（随详情返回）
exploreContent ✓ 3062ms  播放直链 m3u8/mp4
```

## ③ 分类显示名（`#693` 挂的账）

`pickFirstExploreUrl` 只回 `{key,value}` ⇒ 时间轴写「分类 https://liz04.com/api/v1/topic/lizhi-pic…」（还被截断）。
现在顺带带出 `FilterOption.name`（分类名的字段是 **`name` 不是 `title`**），返回值多一个可选 `name`；
`explorePick` 也允许带 `name`（前端点胶囊时把 `title` 送上去），后端路由透传。

没有 `name` 时不凭空造键（`deepStrictEqual` 断言守住了 `#199 ①` 的既有契约）。

## 验证

探针 `tmp/probe694-workshop.mjs`（隔离实例 3415，新 bundle）：

```
左栏底边 == 中栏底边 == 右栏底边 ([900,900]) · 源列表容器 573px（旧 340 上限已放开）
JSON 编辑区 622 / 中栏 828（≥75%）· body 走 we-body-fill
胶囊 ["我在末世变废为宝","我的"]（无「未配置」占位）
时间轴 4 段：695ms / 1158ms / 随详情 / 169ms · 各段之和 2022 ≤ 汇总 2022
结果：pass=24 fail=0   （截图 tmp/r694-workshop.png）
```

测试：`hub.test.ts` 新增 `#694 ①~⑦` 七条（关键词优先 / 自动校验回落 / checkKeyWord 非法四形态 /
目录无 ms / 发现分类名 / explorePick 带 name / pickFirstExploreUrl 不造键）。
`facade` 112 项 111 过，唯一红仍是 `#481`/`#518`（403+WAF 重放缓存，改动前就红）；
`web` 571 项全过；`tsc`(facade) / `tsc`(server) / `vue-tsc` 干净。

## 记账

- 探针第 ③ 项原来断言 `.we-json textarea` 高度，恒定失败 —— **CodeField 是 CodeMirror 宿主**
  （`.cf-wrap` / `.cf-compact`），压根没有 textarea。探针已改成量 `.cf-compact`。
  这不是产品 bug，是探针选错了对象（`④ 测量纪律：先证明测的就是那条路`）。
- 未做：`explore` 段点胶囊时若用户**手输任意 value**（命中不了任何胶囊）仍只显示「（指定）」——
  分类名要从 `home.filters` 再反查一次，收益太低，先挂账在本条内。
