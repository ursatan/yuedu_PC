# 2026-10-09 第九批：#364~#366 三项报障（沙箱存储垫片 · 新建 RSS 源 · RSS 卡片直达阅读）

## 输入（用户原话摘要）

> 1. RSS：阅读 · 全版本汇总：⚠️ 获取失败：Failed to read the 'localStorage' property from 'Window': The document is sandboxed and lacks the 'allow-same-origin' flag.
> 2. 源管理，规则工坊，顶部工具栏「+」新建源按钮：列表中没有 RSS 源选项；
> 3. RSS 发现页：内容卡片取消浮现详情按钮，只保留打开按钮，居中显示；卡片点击直达阅读页，不经过详情页；点击卡片/打开 -> 阅读页。

## #364 沙箱 localStorage 抛错（整类修复）

**定性**：报错文案「⚠️ 获取失败：」全仓 grep 无 ⇒ **不是本仓 UI**，是全版本汇总站点自己的报错；根因 = 站点脚本一启动就读 `localStorage`，在 opaque origin 沙箱里读属性本身即抛 `SecurityError` ⇒ 站点初始化中断。缺陷类别 = **任何**在沙箱 srcdoc 里跑的源站/源作者脚本碰存储 API（localStorage/sessionStorage/document.cookie）都会崩。

**实证先行**（`.tmp-r3/storage-probe.html` + `storage-probe-run.cjs`，真 Chromium 151 headless + CDP）：

| 断言 | 结果 |
|-|-|
| 沙箱 iframe 裸访问 `window.localStorage` | 抛用户同款 SecurityError（阳性对照复现）✓ |
| `Object.getOwnPropertyDescriptor(window,'localStorage').configurable` | **true**（Chromium 未按 spec 的 LegacyUnforgeable 实现）|
| `defineProperty` 内存 shim 后 localStorage/sessionStorage 读写回路 | OK/OK |
| `document.cookie` 同款抛错 + own 属性遮蔽 shim | OK |

**修法**（`apps/web/src/utils/html-shell.ts` 新增 `buildStorageShim()`）：head 注入件**第一个** script（解析器顺序先于站点脚本）；**运行时自门控**——先 try 真访问，抛错才 `Object.defineProperty` 覆盖；非沙箱环境不抛 ⇒ 一字不改 ⇒ 对未来非沙箱消费者零回归面。`document.cookie` 在 document 实例上定义 own 属性遮蔽 prototype 访问器（get/set 都要）。持久性：opaque origin 本就拿不到真持久存储，内存态是唯一可能语义；defineProperty 再失败 ⇒ 症状与修复前一致（不新增静默面）。注入**无条件**（脚本自门控），与 NET 桥「含 `<script` 才注」门控解耦。

## #365 新建源入口缺 RSS

工坊编辑器 RSS 四分区 tab（`#330`）早已就绪，缺的只是**入口管道**：

- `stores/sources.ts`：`NewSourceKind` 加 `'rss'`；`startDraft('rss')` 模板 `{ sourceName:'·rss 新建源', sourceUrl:'', ruleArticles:'' }`——`ruleArticles:''` **空串也算 detect 特征**（`detectRssSource` 判据 = sourceUrl 非空 + 特征字段之一），`saveAsNew` 走 `createSource(raw)` 不带 preferred 时不被自动识别拒收；`draftInfo` nameKey 映射 `rss→sourceName`
- `WorkshopEditor.vue` save()：rss 必填校验 = `sourceName`/`sourceUrl`（对齐上游 RssSource 字段名）
- `WorkshopView.vue`：`NEW_ENGINES` 加 📰 RSS 订阅源；`startNew` 类型放宽；`onMounted` 认 `?new=rss`
- `MainLayout.vue` 导航「+」下拉、`SourceManagerView.vue`「新建源 ▾」下拉：各加 RSS 项

服务端无需改：`registry.detect(raw,'rss')` preferred 直取 rss 引擎（`registry.ts:49-52`）；`compileRssSource` 对空模板全默认值容忍。

## #366 卡片直达阅读（第三轮报障的真根因）

**前两轮只修了一半**：`#344`/`#356` 让路由确实走 `readFirstDirect`（payload 兜底合成章也在），但过渡抑制标志 `directRead` 每次都被**吃掉**：

```
readFirstDirect: ① directRead=true → ② openDetail(...) 内部 reset()（2430 行）→ directRead=false
⇒ 详情就绪时 `r.detail && !r.directRead` 成立 ⇒ 浮层铺详情页（ReaderOverlay 3185 行）
```

**修**：先 `openDetail(src,it)`（同步段跑完：reset 清旧态、`loadDetail` 已同步置 `detailLoading=true`，2109 行）**再** `directRead=true`——Vue 批处理保证首帧渲染前标志已就位，过渡期走「加载中…」分支。

**UI 按用户口径**：grid/wide 浮现钮去「ⓘ 详情」（`v-if="!isRss"`）、只留「▶ 打开」居中（`.cover-actions.solo`：`justify-content:center` + 按钮不拉伸）；列表视图 foot 的「详情」同删（`#335` 订阅源没有详情页语义，点了也直达）。

## 附带发现：web 全量套件自 #345b 起挂死

`buildResourceBridge` 的 `setInterval(scan,1200)` 在 node 测试宿主**挂住进程永不退出** ⇒ `pnpm --filter @yuedu/web test` 两轮 SIGTERM（本轮实证），逐文件循环卡在 `html-res-bridge.test.ts` 13 分钟。**修**：`var __t=setInterval(...);if(__t&&__t.unref)__t.unref();`——浏览器 setInterval 返回 number 无 unref ⇒ 判过再调零影响。修后全量首跑完 **367/367**。

## 验证汇总（全部真跑）

| 项 | 结果 |
|-|-|
| web 全量（37 文件） | **367/367/0**（挂起修复后首次完整跑通） |
| web typecheck | **0** |
| 新回归 `tests/html-storage-shim.test.ts` | **6/6** |
| 真浏览器 ServerSMOKE（`.tmp-r3/probe-364-366.cjs`，3412 副本实例，真 CDP 鼠标，三阶段） | **全通**：①工坊 `?new=rss`：草稿名 ✓ kind 标签 ✓ JSON 含 sourceName ✓；②发现页（麻豆传媒，88 卡）：`solo` **88/88**、详情钮 **0**、打开钮「▶ 打开」、点卡片后 **80 拍采样 `.rd-head` 出现 0 次**、浮层已开；③点「全版本汇总」源行 ⇒ openWeb ⇒ iframe srcdoc 含 `__yuedu_probe__` 且**垫片为第一脚本**（先于 NAV 桥）✓ |
| 产物 grep（`index-CGfupTAb.js`/`index-B_ftFz6E.css`） | `__yuedu_probe__`/`unref`/`RSS 订阅源`(4)/`rss 新建源`/`cover-actions.solo` 全命中 |
| 独立 Chromium 存储探针 | 6 断言全过（上表） |

⚠️ 待真机确认：麻豆传媒正文 12s 未渲染（`.rd-content` 未现）——网络/站点侧可能性大，与本批路由无关；`#364` 站点端到端「获取失败」文案消失与否需用户刷新 3000 后复核（本机只能断到「垫片就位 + 语义正确」）。

## 改动文件（9）

- `apps/web/src/utils/html-shell.ts`（#364 shim + interval unref）
- `apps/web/tests/html-storage-shim.test.ts`（新）
- `apps/web/src/stores/reader.ts`（#366 readFirstDirect 顺序）
- `apps/web/src/views/DiscoverView.vue`（#366 卡片 UI 三视图）
- `apps/web/src/stores/sources.ts` / `apps/web/src/WorkshopEditor.vue` / `apps/web/src/views/WorkshopView.vue` / `apps/web/src/layouts/MainLayout.vue` / `apps/web/src/views/SourceManagerView.vue`（#365 五处）

**回主线：`#212`。**
