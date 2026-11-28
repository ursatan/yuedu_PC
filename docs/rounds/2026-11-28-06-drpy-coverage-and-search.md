# 2026-11-28-06 · #891 C2：修正误判 + 包内规则注入 + drpy 搜索

> 承接 `-05`（C1 drpy 运行时）。本轮不追新方言，而是把 C1 的能力**覆盖到真实语料的主体**：
> 修掉 433 个站点的误判，让本地包里的规则也能取到，并补上搜索。

---

## 1. 修正分诊误判：433 个 drpy 站点

C1 之后发现一个口径错误：之前统计「js 唯一站点 55」是错的，真实是 **468**。
原因：大量 drpy 站点写的是 `clan://TVBox/JS/lib/drpy2.min.js` + `ext: ./js/xxx.js`，
旧分诊顺序先撞 `LOCAL_SCHEME`（`clan:`）判成 `local/blocked`，**433 个站点全被误伤**。

修法：把 `.js` / `.py` 的形态判据**提到 `LOCAL_SCHEME` 之前**。

> 依据：B3 已经支持本地包的候选根解析，本地包里的 `.js` 规则是能跑的；
> 只有 `clan://…jar` 才仍受 JVM 运行时限制，继续 blocked。

用例锁住两侧：drpy 的 `clan://…js` → `js` + flavor `drpy`；`clan://…jar` → `local/blocked`。

---

## 2. 包内规则注入 `_ruleText`

本地包解包后（B3 已拿到包根），服务端在返回主配置原文前做一件事：

```
遍历 sites → ext 是 .js？→ 用包的候选根 resolveClan() → 读文件 → site._ruleText = 原文
                              （ext 没有时退回 api）
```

这样本地包导入的 drpy 源和本地 `.js` 导入的源走**同一条取数路径**，不需要两套运行时。

### 实测（真规则 + 真包）

```
zip: TVBox/config.json（1 个 drpy 站点）+ TVBox/js/007影视.js（真规则）
POST /api/tvbox/package → 200
site._ruleText = 8222 字符，含 muban.首图2
preview → format=tvbox, triage={js:1}   ← 不再是 local/blocked
```

---

## 3. drpy 搜索

- `capabilities` 增加 `search`（现在 `home/category/search`，`detail/content/play` 仍未声明）；
- `searchUrl` 的关键词占位按 drpy 生态约定处理：`**`、`{wd}`、`{key}`、`{keyword}`；
- 搜索结果复用「二级」模板解析（`categoryList`）。

### 顺带修了一个会影响真实源的问题

真实规则用的是**裸占位**：007影视 的
`/search/**----------fypage---.html`、`/show/fyclass--------fypage---.html` —— 没有花括号。
`expandTemplate` 原来只认 `{fypage}`，导致这类源换页永远请求第 1 页。
现在花括号与裸占位都展开（`\b(fyclass|fypage)\b`，词边界避免误伤普通文本）。

---

## 4. 检查

| 包 | 数量 |
|---|---|
| `engine-tvbox` | **82**（+3：分诊误判 1 · search 2） |
| `facade` | 154 |
| `apps/server` | 319 |

`pnpm -r typecheck` 全过。

---

## 5. 仍未做（C3）

1. **catvod JS spider 装载**（35 个站点）：`__jsEvalReturn` / `export default` → 方法映射；
2. **lazy js**：`lazy:'js:…'` 任意 JS 要进 worker 池，与 hiker 桩共用一份 API 表防漂移；
3. **detail / play**：现在只到列表，点进详情还没有内容；
4. 在线配置里 drpy 规则的**远程解析**（本地包与本地 `.js` 已覆盖）。

> 提醒：本机 JDK-25 已装（`D:\Program Files\Java\jdk-25.0.5.1`），D 阶段（JVM 侧车）不再被工具链卡住。
