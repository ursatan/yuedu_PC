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

---

# 第十批：#367~#371 五项报障（服务端 2 + 前端 3）

## #367 蓝奏云「全部 HTTP 502」——WAF 按 UA 分流

变量分离矩阵（五组合）：`moshanging.lanzout.com/b01jab65i` 手机 UA 直连 → **302 → `www.lanzoum.com` 同路径 → 400**（带不带 Referer 都 400）；桌面 UA（curl 同理）→ lanzout **200 直接出页**。代理默认 UA 是安卓手机 ⇒ 整类蓝奏云链接 `UPSTREAM_400`（502 信封）。

**修**（`apps/server/src/index.ts`）：referer 阶梯跑完仍 400、且 UA 仍是代理默认手机 UA（源自自定义 UA 不补）⇒ 换桌面 UA 补一发（只一次、只对 400、带 lastRef）。冒烟：502 `UPSTREAM_400` → **200·7302B 真文件夹页**。

## #369 AGE 云播放器回落首页——RSS srcSite 恒空 + 陌生 explicit 权威单发

- `#326` 直连/proxy 差异锁定在 Referer 后，本轮 curl r 变体矩阵：`r=api.agedm.io/v2/detail/20260286`（引擎经 API 合成正文的取文地址=htmlBaseUrl）→ **200·53,282B 首页❌**；`r=https://m.agedm.io/` → **200·6,397B 云播放器✅**；无 r → 首页❌。jx「回首页」是 **200** ⇒ 不在 `REFERER_RETRY_STATUS={401,403,404}` ⇒ 旧阶梯永不走源站点环。
- 根因①：服务端 `srcSite = originOf(raw['bookSourceUrl'])` 只读 legado 字段 —— RSS 源站点在 `raw['sourceUrl']` ⇒ **全部 RSS 源 srcSite 恒空**，阶梯丢「源站点」环。
- 根因②：`proxy-referer.ts` 旧规则 explicit 的 r 权威单发（不试错）—— 陌生 origin 的 explicit（AGE 的 htmlBaseUrl 是 API 地址）单发即错。

**修**：① `srcSite` 补读 `sourceUrl`（`index.ts`，注释写明缘由）；② refererChain **降级**：explicit origin ≠ srcSite origin 且 ≠ assetOrigin origin（且 srcSite 非空）⇒ 非嵌页地址，链重排 `[headerRef, srcSite, explicit, assetOrigin]`（headerRef=源作者声明永不降级；同 origin explicit 保持权威单发）。`proxy-referer.test.ts` ② 改同 origin 权威单发 + 新增 4 条 #369 测试 → **13/13**。3413 冒烟：jx 陌生 r → **200·6397B 云播放器**。

探针过程留痕（`.tmp-r3/probe-369{b,c,d,e,f,g}.cjs`）：srcdoc 帧在 headless 的实例化时序怪象（369b/e/f 看不到内部 vs 369g 全链路正常）判定为调度性差异，用户症状已被 200-错-Referer 链条完整解释，不追。**srcdoc 内省可靠手段**：`DOM.getDocument{depth:-1,pierce:true}` 穿透 + 网络捕获；`Page.setDocumentContent` 非沙箱铺壳的 `frameId` 必须从 `Page.getFrameTree` 取。

## #368 嗅探工具条遮挡页脚（CSS）

`.rd-sniff-dock`（ReaderOverlay:3860）`bottom 14→52px`：页脚 `ReaderTipBar` 在 `.se-scroll` 文档流（`#251` 三段布局），典型高 ≈31px（tip 行 ~20 + padding 0/10 + 可选分隔线），padding 调 20/20 也才 ~51px；页脚自动隐藏只切 `visibility`（`.rd-tip-off`，高度不变）⇒ 固定 52px 显/隐两态稳定。`right 14→18px` 内收（与页脚 padding 13/17 对齐）。

## #370 详情/阅读两层独立（按钮/功能/布局不动）

现状：`.se-mask` 单浮层内 detail/chapter 互斥 `v-if` 切换；「返回详情」能力已有（`reader-toolbar.ts` `id:'back'` → `reset()`），但**关闭按钮/点背景/整关语义未分层**。

**修**（ReaderOverlay + reader store）：新增 `closeTopLayer()` —— 正文层开着⇒`reset()` 回详情层（detail/目录/滚动状态保住）；详情层⇒`close()` 整关回发现页。应用到**三处入口**：关闭按钮、`onMaskClick`、Esc（原 Esc 已是 reset/close 分层，纳入 webDoc 分支）。`openWeb`（网页即正文）的「详情」是合成空壳 ⇒ store 新增 **`webDoc`** 标志（openWeb 在 `reset()` 后置位、reset/close 复位），webDoc 时关闭=整关；「返回详情」工具同守门。换书路径（`openDetail`/`openShelfBook`）语义不动。

## #371 webViewOnly 源右侧重置 + 单卡片

用户口径：「该类型源目前是点击直达阅读页，修正——右侧生成 1 个内容卡片（跟之前一样），点击打开阅读页」⇒ 交互对齐普通源「点源行→出卡片→点卡片」节奏。

- store 新增 **`resetToWebOnlyCard(kind,item)`**：abort + `++seq` **作废在途响应**（上一个源还在路上的 explore 回来时 seq 不匹配整批丢弃 —— 不作废就会把残留**盖回来**，用户看到的「没重置空」有一半是这个竞态）+ 清 filters/active/err/hint/inputs/loading/refreshing/分页 + 注入单卡片（`title`=源名 + `payload.link`=源 url，形状与普通卡片一致）。
- `pickSource` 网页分支**不再 openWeb**（#362 的 sourceId 先写、登录刷新保留）；卡片点击由 `openDetail` `#356` 分支接住（webViewOnly + http link → `openWeb`）—— 打开逻辑零新增。
- 「↻ 刷新」守门 `onRefreshContent`：webViewOnly 直接忽略（防误触撞 UNSUPPORTED 把单卡片冲掉）。`syncTime()` 对 `loadedAt` 正常取值（=Date.now()）。

## 验证汇总（全部真跑）

| 项 | 结果 |
|-|-|
| `proxy-referer` 单测（`pnpm exec tsx --test`） | **13/13** |
| 全仓 typecheck（engine-legado/facade/web/server） | **0 错**（×3 轮：#368 后、#371 后、#370 后） |
| 3413 冒烟（服务端 bundle #367/#369） | 蓝奏云 502→**200·7302B**；jx 陌生 r→**200·6397B 云播放器**；首页 200·引用新 hash 资产·新 CSS 200·text/css·API 675 源 |
| UI 探针 `.tmp-r3/probe-370.cjs`（真 CDP，3413） | **A1** 点源行浮层不出现（对偶：不再直达）·**A2** 恰 1 卡片·**A3** 分类条空·**A4** store items=1 filters=0·**A5** link=源网址·**A7** webDoc 关闭=整关；**B1** 详情铺出·**B2** 目录进阅读·**B3** 嗅探条 CSS bottom=52px/right=18px·**B4** 关闭阅读→详情仍在·**B5** 关闭详情→整关 —— **全过** |
| 产物 grep（`index-BgLErY_T.css`/`index-CpSBprIV.js`） | `bottom:52px`/`打开网页` 命中 |

⚠️ **服务端已改 ⇒ 需重启 3000**（#367/#369 生效）；前端同批 dist 已重打。

## 改动文件（8）

- `apps/server/src/index.ts`（#367 UA 兜底 + #369 srcSite）
- `apps/server/src/proxy-referer.ts`（#369 降级重排）
- `apps/server/src/__tests__/proxy-referer.test.ts`（13/13）
- `apps/web/src/components/ReaderOverlay.vue`（#368 dock CSS + #370 closeTopLayer/webDoc 分层）
- `apps/web/src/stores/reader.ts`（#370 webDoc 标志）
- `apps/web/src/stores/discover.ts`（#371 resetToWebOnlyCard）
- `apps/web/src/views/DiscoverView.vue`（#371 pickSource 两段式 + onRefreshContent 守门）
- `apps/desktop/server-bundle.mjs`（重建，17.4MB）+ `apps/web/dist`（重打）

**回主线：`#212`。**

