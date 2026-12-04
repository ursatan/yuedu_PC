# 2026-12-04-12 · `#946` 源管理界面八问：入口归位、校验三路对比、体检顺序与 qyyuapi

> 用户八问集中在「源管理 / 导入源 / 校验 / 体检 / 导出」。本轮**先查代码取证**再改：
> ①②③④⑤ 动手改；⑥⑦ 给评估与方案（不动行为）；⑧ 一处真修（资源类 URL 不再弹浏览器）+ 顺序解释。

## 1. 逐问结论

### ① 「本地包」「本地蜘蛛」是什么 → **已移入 TVBox tab**

- **本地蜘蛛**（`#891` B2）：导入 `.py` / `.js` 脚本文件，落盘即建源、**无预览**（脚本里没有可勾选的条目）。
- **本地包**（`#891` B3）：导入 TVBox 的 **zip 包** → 服务端解包 → 取主配置原文 → 交给导入对话框预览勾选 → 确认才入库。
  它**不是**「本地引用」：包内容会被展开成普通源，之后与包文件无关。
- 两者都只服务 TVBox 站点源（书源/RSS/CMS 用不到）⇒ 按用户要求从工具栏移进「＋导入源 → 📺 TVBox 站点源」tab。
- 实现要点：面板只负责冒泡（`import-package` / `import-spider`），解 zip/落盘仍在 `SourceManagerView`；
  本地包成功时**先卸载再重挂**对话框（`initialText` 只在 `onMounted` 应用一次），用户看到的是「导入框刷新成预览」。

### ② 底部「关闭」按钮 → **已删**

右上角 `✕` 已经覆盖同一语义，底部那个是重复入口。

### ③ 本地地址是否支持 `.txt` → **支持，实测四种都过**

判据是**内容**不是扩展名（`unwrapConfigShell` + JSON 解析）：

| 文件 | 内容形态 | 结果 |
|---|---|---|
| `lib/cms.txt` | JSON + BOM + `//` 注释 | **OK** `kind=single` |
| `lib/ok.txt` | 同族配置 | **OK** |
| `lib/99.json` | 标准 JSON | **OK** |
| `lib/A.txt` | 加密壳（十六进制载荷） | **OK**（壳被解开） |

⇒ 你那份 `F:\yuedu_PC\data\TVBox\lib` 下 18 个 `.txt` 与 13 个 `.json` 都能按
`file://TVBox/lib/xxx.txt` / `clan://localhost/TVBox/lib/xxx.txt` 导入。占位与说明已改成 `.txt` 示例。

### ④ 点遮罩关闭 → **已改为只能 Esc / ✕**

`@click.self` 去掉；Esc 走共享层级栈（`utils/esc-layer`），保证内层小对话框不会被一起关掉。

### ⑤ 「✓ 批量校验（规则）」是什么 → **有效，但不是体检**；已改名

- 实现：`POST /api/sources/validate-all` → `hub.validateAll()` → 逐源 `engine.validate(rule)`。
- 语义：**纯离线静态校验**，只查规则结构（必填字段、JSON 指针、正则合法性），**不发任何请求**。
- 判定：**保留**（它能在导入后 0 网络成本发现「规则写坏」，与站点死活无关）。
- 改名：`✓ 静态校验（规则）` + tooltip 写明「不联网、不测站点可用性」，避免与体检混淆。

### ⑥ 三路校验/体检的途径与重叠（评估）

| 入口 | 后端 | 联网 | 写库 | 反馈 | 用户可见性 |
|---|---|---|---|---|---|
| ✓ 静态校验（规则） | `/api/sources/validate-all` → `engine.validate` | ❌ | ❌ | 只弹「失败 N 条」 | 低 |
| ☰ 批量操作 → ✓ 批量在线校验（选中） | 前端 for 循环 `/api/sources/:id/verify`（最多 20 条，串行） | ✅ | ✅ 写 `//error` 标记 | `alert` 一句统计 | 低 |
| ⋯ → ✓ 检验（单条） | 同上（单条版，`markOnError` 默认 true） | ✅ | ✅ | `alert` 五段结果 | 中 |
| 🩺 体检（选中/前 20） | `/api/sources/health/jobs` → 并发 3 跑 `hub.verifySource` → `sourceHealthStore.apply` | ✅ | ✅ 写五态 + 质量分 | 逐条进度面板 + 评分 | 高 |

**结论：后三路底层是同一个 `hub.verifySource`**（同一条搜索/发现/详情/正文链路），差别只在
「并发与否、是否落评分、结果怎么展示」。⑥ 的重复是**真的**：

- 「批量在线校验（选中）」= 体检去掉评分与面板，**信息量最小、还写标记**；
- 「检验（单条）」= 批量的单条版，只是弹窗更详细；
- 只有「体检」把结果落成了**可排序/可搜索/可换源**的质量分。

**优化方案（建议下一轮做，本轮不动行为）**：
1. **删掉「批量在线校验（选中）」**，把它并进「🩺 体检」——选中即体检选中，没有选中就体检前 20；
2. 「⋯ → 检验」保留为**单条快速诊断**（要的是立即看五段回执），但结果应写进同一个健康表（现在也写）；
3. 「静态校验」保留但降级为**导入后自动跑**（导入预览页已有 lint），工具栏按钮可以去掉；
4. 体检面板补一列「失败原因分类」（NETWORK / RULE_PARSE / SELECTOR_MISS），现在错误文本混在一起。

### ⑦ 三个导出按钮（评估）

| 按钮 | 实现 | 实际导出 |
|---|---|---|
| ↧ 导出全部 | `/api/sources/export?filter=all&kind=legado` | **717 条 legado** |
| ↧ 导出可读 | `filter=ok`：`bookSourceComment` 不含 `//error` | legado 里未被标记失败的 |
| ↧ 导出失败 | `filter=failed`：注释含 `//error` | legado 里被标记的 |

**关键事实：三个按钮都硬编码 `kind=legado`。** 当前库 884 条 = legado 717 · rss 78 · maccms 55 · tvbox 33
⇒ 「导出全部」**漏掉 166 条**（RSS/CMS/TVBox），名不副实。

**评估与建议**：
- 三个按钮语义不重叠（全量 / 干净 / 脏），**都值得留**；
- 但「导出全部」要么改名「导出 Legado 源」，要么去掉 `kind` 参数导全量——**建议去掉 kind 参数**，
  导出成「按 kind 分组的对象数组」或保持扁平数组但带 `kind` 字段，让备份能还原全部源；
- 「导出可读/失败」的判据是 `//error` 注释，只对 legado 成立（其它引擎不写这个标记）⇒ 改名
  「导出未标记失败」「导出已标记失败」更准确。

### ⑧ qyyuapi 三源体检弹 Chromium 打开 `.js`（已修）+ 体检顺序

**为什么弹浏览器**：体检的请求撞 WAF 后走 `antibotReplay` → `antibotPassPage(openVerification: true)`
起有头浏览器。而 `jsLib` / `sortUrl` 的地址本身就是 `.js` 文件，于是浏览器打开的是脚本原文。

**修法（本轮）**：`antibotReplay` 增加**资源类 URL 白名单**（`.js/.mjs/.css/.json/图片/字体/媒体`）
⇒ 直接返回 null，**不起有头**。这类 URL 要的是文件字节，开浏览器既拿不到 cookie 也绕不过网络抖动。

**那 jsLib 该怎么取**：已有 `jslib-mirror`（`#732`），语义是「网络优先 → 失败读镜像 → 仍失败计数并提示」：
- 网络成功 ⇒ 用网络内容并**回写** `data/jslib-mirror/<host>/<path>`（旁挂 `.meta.json` 记 URL/时间/大小/sha256）；
- 网络失败 ⇒ 读镜像；命中即用（日志写「镜像兜底命中（原因）」）；
- 都失败 ⇒ 连续 3 次后记一条「请手动下载」提示，落 `data/jslib-mirror/.hints.json`，
  经 `/api/diag` 的 `jslibHints` 出现在**设置页「外链脚本」**。
⇒ 你手动放文件的位置就是 `F:\yuedu_PC\data\jslib-mirror\qyyuapi.com\dy\js\<源名>\sortUrl.js`（host + path 原样）。
本轮**没有**改镜像机制（它已经是对的），只切断了「开浏览器」这条错路。

**体检顺序**：不是 bug，但展示顺序已改。服务端拿到 ids 后**并发 3 个 worker**，
完成顺序天然乱序；而结果面板按 `push` 顺序渲染 ⇒ 看起来「不按列表」。
本轮在任务收尾按传入 `ids` 原序重排 `job.results` ⇒ **跑的仍是并发，看的顺序是列表序**。
另外「选中则查选中，否则取质量分升序前 20」——所以「前 20」也不是列表前 20，而是**最差的 20 个**。

## 2. 改动清单

| 文件 | 改动 |
|---|---|
| `apps/web/src/components/TvboxSubscriptionsPanel.vue` | 新增「本地包 / 本地蜘蛛」按钮行（props + emits）；地址占位与说明补 `.txt` |
| `apps/web/src/components/ImportSourcesDialog.vue` | 遮罩不再关闭；接 Esc 栈；删底部「关闭」；透传 package/spider 事件与忙碌态 |
| `apps/web/src/views/SourceManagerView.vue` | 工具栏两个按钮移走（隐藏 input 保留）；本地包成功改「重挂对话框」；静态校验改名 + tooltip |
| `apps/server/src/index.ts` | `antibotReplay` 跳过资源类 URL；体检结果按 ids 原序排序 |

## 3. 验证

- `pnpm --filter @yuedu/web typecheck` / `@yuedu/server typecheck`：均通过。
- `apps/web` 全量 **786/786**。
- 本地地址四种文件解析实测：`cms.txt` / `ok.txt` / `99.json` / `A.txt` 全部 OK（见 §1③）。
- **未验证**：新按钮在浏览器里的实际点击（3000 当时由用户持有，我没占用），以及资源类 URL 拦截后的
  体检表现（需要下一次体检实跑）。
