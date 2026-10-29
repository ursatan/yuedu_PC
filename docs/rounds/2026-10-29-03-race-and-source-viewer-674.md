# `#674` 正文串书（前端竞态）+ 物料源码查看器 + `java.webView` 的返回值缺口

> 2026-10-29 傍晚 · 用户报三件：① 切书后正文串了；② 爱看吧「动态取页能拿到正文」；
> ③ 规则工坊物料框只能看几行、不能往下拖，希望能有「只读源码 + 行号 + 高亮 + 查找 + 规则定位」。

---

## 1. 正文串书 —— 前端**没有丢弃过期响应**

复现路径（用户描述）：开 63书阁一本（站点慢，content 挂 9~60s）→ 关阅读、关详情 →
切到媚色MM 点卡片 ⇒ **书名是新的、章节标题与正文是旧的**（截图里书名 XiuRen、正文是「第二章赛丽亚…」）。

真因：两次 `openChapter()` 并发，旧请求晚到后照样 `chapter.value = …` 覆盖新的。
服务端那边还在继续重试旧源（日志 `src:m.63sg.com content 已 9s` 一串），所以「旧响应不会来」不能当前提。

修（`apps/web/src/stores/reader.ts`）：给读章加**代次**（`chapterSeq`）：

| 位置 | 守卫 |
|-|-|
| `openChapter` 入口 | `const seq = ++chapterSeq`，`stale() = seq !== chapterSeq` |
| 缓存命中（`await getCachedChapter` 后） | `if (stale()) return` |
| 网络重试循环（每次 `await` 后） | `if (stale()) return`（也避免给源站白打一次请求） |
| 写入 `chapter.value` 前 | `if (stale()) return` |
| `catch` | 过期请求的失败**不**写 `detailErr`（否则新正文正常、却挂着旧书的报错） |
| `finally` | `if (!stale()) contentLoading = false`（旧请求不许把新章的转圈关掉） |
| `loadDetail`（换书） | `chapterSeq++` ⇒ 在途读章全部作废 |

---

## 2. 物料源码查看器（新组件 `MaterialSourceViewer.vue`）

用户要的是**只读源码查看**，不是编辑器：

- 左 **2/3**：页面源码，**行号 + 语法高亮**（标签名/属性名/属性值/注释四色，中等明度，深浅底都可读），
  顶部「查找」按行命中、`k/N` 计数、↑↓ 跳转并整行高亮；超过 6000 行截断并明确提示；
- 右 **1/3**：上方**定位规则**输入（jsoup `.card` / `class.card@tag.a@href`、XPath `//div[@id]`、
  CSS `@css:div > a@text`、JSON `$.data[*].name`、正则），下方**匹配结果**（命中数 + 耗时 + 前 N 条，
  点一条就在左侧滚到它所在行，找不到时明确说「这条在源码里没有连续出现」）。

规则求值**不在前端做**：透传 `/api/doctor/selector-probe`（`#551` 那条），内部用**引擎同一份
`AnalyzeRule`** ⇒「这里命中几个」与「引擎实际取到几个」同口径（探针另写一套求值正是
`#551`~`#559` 反复踩的坑）。

入口两处：物料 textarea **双击**、以及下方「🔍 源码查看器」按钮。

### 同时修「往下拖不动」

`.we-probe-area` 本来就有 `resize: vertical`，但高度被 `rows=5` 压住 + 父级裁切。
现改为 `rows=8`、`min-height: 120px`、`max-height: 72vh`、`overflow: auto`
（部分浏览器只在 `overflow != visible` 时才显示拖拽手柄）。

---

## 3. 爱看吧正文：`java.webView` 拿不回脚本返回值（缺口已定位）

用户反馈「规则工坊 → 试跑物料 → **动态取页**能拿到正文」。对，因为那条路是 `webRenderer`
（真浏览器 + 取渲染后 DOM）；而**正文段**走的是另一条：源里的

```js
res = String(java.webView(html, baseUrl, script));   // script 里是同步 XHR POST /conapi.php
```

实测日志：

```
[sandbox-js] webView res len=41 head=<html><head></head><body></body></html>
```

41 字节空壳 —— 注入脚本的**返回值没有被取回来**（本仓 `java.webView` 的实现是
「把 html 交给渲染层、拿渲染后的 DOM」，`--dump-dom` 这一路只能给 DOM，给不了 `script` 的返回值；
且相对地址 `/conapi.php` 需要以站点为 origin，临时文档没有这个 origin）。

要支持得让渲染层提供「以指定 baseUrl 为 origin 设置文档内容 → `Runtime.evaluate(script)` 取返回值」，
即 `Page.navigate(baseUrl)` + `Page.setDocumentContent` + `evaluate(returnByValue)` 三段。
这条**不在本轮范围**（要改渲染层契约），已记入下面的「下一步」。

---

## 4. 本批改动

| 文件 | 改动 |
|-|-|
| `apps/web/src/stores/reader.ts` | 读章代次守卫（7 处），换书时作废在途请求 |
| `apps/web/src/components/MaterialSourceViewer.vue` | 新组件（只读源码 + 行号 + 高亮 + 查找 + 规则定位 + 匹配数） |
| `apps/web/src/WorkshopEditor.vue` | 接入查看器（双击/按钮）、物料框可拖高 |

验证：`vue-tsc` 干净；`npm run build` ✓（dist **16:46**）。

## 5. 下一步（按优先级）

1. **`java.webView` 返回值**：渲染层加 `setDocumentContent + evaluate` 通道 ⇒ 爱看吧这类
   「注入脚本 + 同步 XHR」的源正文可通（预计影响不止一条源）。
2. 查看器可再补「正则模式高亮 + 匹配片段逐条定位到列」（现在是行级定位）。
3. 63书阁这类慢站：`content` 单请求 60s 超时前，前端已能切走（代次守卫），但服务端仍在跑 ——
   可考虑「同一源被切走后取消在途请求」。
