# 项目长期笔记（索引 + 铁律 + 硬约束）

> **详细版在仓库**：`docs/live/agent-notes.md`（**索引**）→ 7 个 `notes-*.md`（`#213` 拆）：
> collab 协作 · probe 排查 · env 环境与批量 · conventions-ui 界面约定 · conventions-data 数据约定 ·
> ops 服务端与源实测 · local-book 本地书。
> 另有 `backlog.md`（**编号唯一源**）· `project-status.md`（状态/阻塞/已完成）· `memory.md`（铁律/偏好/术语）·
> `docs/README.md`（live >5000 先外移再精简 · logs >8000 换月 · **待办只一份** · 每次改动追加 changelog）。

## 项目
插件式解析引擎（Legado 书源 / AppleCMS 影视）；Electron 与 Web 自托管**共用一个 Fastify 服务**。
TS / Node ≥22 · Vue 3 · Fastify · pnpm。仓库 `F:\yuedu_PC`（本地 git，**无远端**）；参考源码 `F:\legado`（**不入库**）。

## 三条铁律
1. **不猜测、不虚构**：字段名/数量/默认值读源码主构造器逐条提取；第三方能力查文档。
   **也别把文档里的旧结论当事实** —— 已多次发生「文档写的真因是错的」。
2. **不做「源报错才修」**：先归因到**缺陷类别**、修对**整类**生效的能力；判「站点侧」前必须引擎内复现。
3. **兜底必须留痕**：catch 兜底必须 `warnOnce`/可观测；静默兜底是「反复出现形同问题」的温床。

## ★ 交付服务端改动四步（详版 = `docs/live/memory.md` §交付纪律）
改代码 → `sh apps/desktop/build-server.sh` 重打 bundle → **冒烟（临时实例：换端口 + 独立 `YUEDU_DATA_DIR`）** →
**明确告知重启 3000**。**本仓无热更新**；热更新走 `start-web-dev.bat`（**不碰 3000**）。
★ **只改前端（`apps/web`）⇒ 重建 `apps/web/dist`（`CODEBUDDY_SAFE_DELETE_ENABLED=0`）即可，不用重启 3000**
—— `app.get('/*')` 是**每请求** `resolveWebDist()` + `readFileSync`（`apps/server/src/web-dist.ts:10-11`、
`index.ts:2572`；`docs/live/memory.md` §交付纪律）。**重启只为服务端改动**。
★ **`build-server.sh` 不碰 web dist**（它只打 `apps/server/src/index.ts`；注释里的「内联」指 **jsdom**）
⇒ 前端改动**不需要**重打 bundle。
⚠️ **两处旧文档曾写错（已于 2026-10-04 订正）**：「改前端也要重启 3000／服务端启动时才读 dist」是
`c991256` **之前**的事实，`c991256` 改成每请求探测后就不成立了 ⇒ **别再把旧结论当事实**。
唯一例外：**Electron 打包态** `YUEDU_WEB_DIST` 指向 `resources/web-dist` **副本** ⇒ 要重跑
`node apps/desktop/prepare-dist.mjs`（开发态直接指仓库 `apps/web/dist`，不受影响）。
⚠️ `vite.config.ts` 要 `host: true` · bash curl 本机端口要 `--noproxy '*'` · 改完 `.vue` **模板**必须 build 一次。

## ★ 协作要点（全文 `notes-collab.md`）
- **编号唯一源 = `docs/live/backlog.md`**（`#141` 起；`#66`~`#140` 冻结不复用；待拍板 `D1` 起）
  ⇒ 指定任务**报编号**，别维护第二份清单。
- **不新建分支**（全在 `main`）；用户 Add 的支线**完成即三步归档**（project-status 一行 → backlog §9 → logs），
  并**写明回到主线的哪条编号**。
- ★ **每轮小步提交**（防 429 截断后回不到进程）；提交前 `git diff --numstat` 自检行尾未翻转。
- ★ **收尾同步**：`backlog.md` · `agent-changelog-YYYYMM.md` · `project-status.md` ·
  `.workbuddy/memory/YYYY-MM-DD.md` · `MEMORY.md`。
- ★★ **3000 归用户实际使用**：基线/护栏/批量/冒烟**一律临时实例**（换端口 + 独立 `YUEDU_DATA_DIR` +
  `YUEDU_KV_FILE` 副本）；**禁 `taskkill /F /IM node.exe`**，只关**自己记下的 PID**。
  例外：明确要验「用户那台服务」时才打 3000，且先征得同意。

## ★★ 高频坑速查（详版见 `notes-*`）
- 改服务端（`core`/`engine-*`/`apps/server`）⇒ 跑全仓 `pnpm -r typecheck`。
- **保留原行尾**（本仓 CRLF/LF **混用**）：能用 Edit 就别用脚本；脚本读写传 `newline=''`；
  改完 `git diff --stat` 核规模（爆表＝行尾翻转）。模板字符串源码（`WORKER_SRC`/`URL_PREP_SOURCE`/
  `sqlite.ts` DDL）**注释禁反引号**。
- 前端要用的类型放**契约层** `@yuedu/core/contract`（★ **运行时值也走 contract 入口**：
  组件里 `from '@yuedu/core'` 根入口会带进 node 模块 ⇒ vite build 失败，`#266`）；**源唯一键 =
  `id` = `bookSourceUrl` 规范化**；`ShelfBook` **没有** `lastRead`（是 `durChapterTime`）；
  **累加型 API 不能用于「恢复备份」** ⇒ 详见 `notes-conventions-data.md` 末节。
- ★ **「typecheck 0 错」要写明跑了哪几包**（`#264` 漏跑 core typecheck ⇒
  `noUncheckedIndexedAccess` 错漏网，`#265` 才暴露）；测试文件也在 `pnpm -r typecheck` 覆盖内。
- 列表项作者在 **`payload.author`**（顶层 `author` 恒空）⇒ 统一读 `utils/list-item.ts`。
- ★ **浮层（选区菜单 / 标题栏「更多」）的朝向与位置必须「量」，不能用估计值推断**（`#255`）：
  「菜单在上/在下」是常量估计判据 ⇒ 会出现「菜单在上、上方却放不下子下拉」这条带 ⇒
  写死朝向会被视口裁、只翻子下拉又会压住选区。正解＝渲染后量实际矩形，放不下就把**整组**挪到另一侧。
  一级按钮必须是浮层容器的**直接 button 子级**（别为定位包 `<span>`）。详见 `notes-conventions-ui.md`。
- ★★ **浮层一律用真实鼠标验（`Input.dispatchMouseEvent`）**（`#256`）：`el.click()` **只派发 click**，
  绕过 mousedown/mouseup ⇒ 会漏掉「被下一次事件收掉」「点击前元素被移除 ⇒ 浏览器不再派发 click」
  这类**真缺陷**（`#146`~`#255` 的「点高亮动作栏闪一下就没」就是这样一直绿的）。
  ★ 另：**两套浮层必须各自一套收起函数**（`hideSelMenu()` / `hideHlMenu()`）—— 一个函数顺手收全部，
  必然出现「收 A 把 B 也收了」。
- **高亮样式 ≠ 全局下划线**（`#256`）：高亮样式存 `BookHighlight.style`（**自由 JSON 串**，改字段**零加列零迁移**）；
  全局下划线是 `GlobalReaderPrefs.underlineMode/*`（`#164`，作用整行）。两者**互不读写**，
  单测用「只有底色时不许产出任何 `text-decoration*`」钉死。旧的**字符串线型**（`underline:'solid'`）
  必须兼容解析，否则老数据**静默消失**。
- ★★ **`@js:` 净化脚本的沙箱：`with(Proxy)` 必须再套一层 IIFE**（`#257`）：`with` 的对象环境在
  **最内层**，而脚本的 `var`/`function` 声明进的是**更靠外**的变量环境 ⇒ `has` 恒真的 Proxy 会把
  **脚本自己声明的名字**全 shadow 成 `undefined`（库内**启用中**的 `'#04 星号修复#JS'` 自带
  `function M()` ⇒ 报 `M is not a function`、整条被跳过）。修法 = `with (s) { return (function(){ return eval(src) })() }`。
  ⚠️ **别**改成「`has` 只认自有属性」—— 那样「不声明就赋值」会漏到 `globalThis`（per-match 隔离就没了）。
  详见 `notes-replace.md` §9.3。
- ★★ **替换串里的 `$N` 是 Java（`Matcher.appendReplacement`）语义，不是 JS 语义**（`#257`）：
  `$0` = 整个匹配（**JS 的 `String.replace` 不认 `$0`** ⇒ 会把字面量 `$0` 写进正文，库内启用中的
  `'#26 拆分🔻段落'` 就这样中招）· 分组**存在但未参与** ⇒ Android 拼 `null`（JDK 是空串）· `\` 是字面量。
  ⇒ 凡「替换串来自用户/上游」的地方一律走 `utils/js-replace.ts` 的 `expandJavaReplacement`。
- ★★ **功能面交付必须有一跑「真数据 × 真语料」**（`#257`）：单测 **24/24** + 全量 **281/281** +
  typecheck 全绿**都没抓到**上面那个 shadow 缺陷；拿**用户库真实的 21 条 `@js:` 规则** ×
  真实章节语料（已抓页面、不构造）一跑才暴露。⇒ 脚本要**逐条打印**命中/未命中/报错
  （「0 条报错」这句话逐条打印过才可信）。同轮另有两条探针纪律见 `notes-probe.md` 18~20 条
  （真值要**轮询等落盘**；「什么都没发生」的断言必须配**同时刻的阳性对照**）。
- ★ **docs 阈值已严重超**（`#257` 收尾实测**非空白字符**）：`project-status.md` **19762**（「已完成」表
  31 行就占 15928）· `backlog.md` **39177** · logs **54504**（阈值 8000）⇒ 已登记 **`#263`**。
  **logs 命名规则 = `agent-changelog-<日期>.md`**（用户 2026-10-04 拍板，例 `agent-changelog-2026-10-04.md`；
  **不是**月序号 `YYYYMM`）；旧文件 `202609`~`202612` 是历史序号、**一律保留不动**，同日第二次轮换加 `-2`。
- **本地书（`#202`）**：`bookUrl` 由前端算（`encodeItemKey(itemKey(LOCAL_TAG,{fileName}))`）；
  **正文不落库**，章表只存定位（txt 字符偏移 / epub href+fragment）。
- **临时数据目录不带源变量** ⇒ 依赖源变量的源要 `YUEDU_KV_FILE` **副本**做种。
- **环境**（详版 `notes-env.md`）：本机**起不了子进程** ⇒ L1 `java.ajax` 恒空（判据 `[ajax:L1] ← 0 len=0`）·
  沙箱拦 `reg.exe`/`Add-Type`/bash 调 PS · PS 输出要 `Out-File` 落盘再 Read · 长驻走 `run_in_background`。
- ★★ 服务端「假死/拒绝新连接」先看 `/api/diag` 的 `blocks`（真因＝**事件循环被同步阻塞**，`#194`）⇒ 分段 + 低并发。
- ★ GBK/GB2312 源「搜索恒 0 条」= 引擎缺陷（`#197` 已修，症状静默；语料 44 源）。
- ★★ **`\b`/`\B` 与 `\w` 是同一类坑，`#259` 已修**：**Android 的 `\b` 也是 Unicode 词边界**
  （OpenJDK Javadoc 明写 `\b` 的定义**基于 `\w`**，而 ICU 的 `\w` 含中文）。
  ⚠️ **别按「Java SE 默认 `\w` 是 ASCII」的印象改回去** —— Legado 跑在 Android 上。
  用户库 **46 条**规则含 `\b`，偏差是**行为相反**（`，\b` 在中文语料上「一处都不命中」）。
  **类内 `\b` 是退格字符、不折算**；`\b{...}` 不折算 + 留痕。
  ⇒ 见 `utils/regex-android.ts` 文件头（三条证据）与 `notes-replace.md` §11。
- ★★ **「改引擎对整类生效」的两个必做动作**：① **真数据 A/B**（同一条规则 × 真实语料，
  「折算版 vs 对照版」两条都跑，判据要含**方向**——如「命中只增不减」）；
  ② 断言的**对偶**（同一上下文里让两条规则给出**相反**结论，且两条**不能落在同一位置**：
  规则按顺序执行，前一条会把后一条要用的位置改掉 ⇒ 后一条的「不命中」就有了替代解释）。
- ★★ **「发现页」是两步**：多数源 `home` 只回分类清单 ⇒ 还要打 `category{filters:{explore:…}}`。
- ★ 基线关键词只用 `我的`（`CheckSource.kt:17`）；判「源真坏了」只看硬证据（DNS/拒连/重置/证书/404·410）。
- ★ 批量纪律：带宽 ≤ 线路 45% · 静默后台 · 跑前 `/api/diag?reset=1` · 期间禁并发 · 每段新实例 + 就绪门 +
  心跳 30s + 停滞看门狗 300s · **换端口复核**（技能 `yuedu-batch-baseline`）。
- ★★ **写状态前先问「这份数据落在哪、会被谁覆盖」**：`hub.storage`（KV）是 **300ms 防抖**写
  （`core/src/store.ts:62-68`）⇒ **进程被杀就丢**。凡是「顺序/原值这类**已同步写到别处**、
  而这份只是配套标记」的数据，**绝不能挂 KV**（丢了 = 状态不一致且不可逆，`#238` 实测）。
- ★★ **判「源真坏了/功能没生效」前先量「跑的是哪一份」**：改完没重启 ⇒ 旧 bundle 里
  **新字段压根不存在**，前端 `?? 默认值` 会把**全部**数据伪装成同一个值
  （`#239` 的「类型全落文本」就是这样查出来的：接口响应里连字段都没有）。判据：`curl` 看真实响应。
- ★★ **「改前端要重打 `server-bundle.mjs`」是错的**（2026-10-04 第二次订正，`#257` 实测）：
  `build-server.sh` 只把 **`apps/server/src/index.ts`** 打成单文件（第 3 行注释说的是「**jsdom** 完全内联」，
  与 web dist 无关）⇒ **它一行都没碰 `apps/web/dist`**；运行期 `app.get('/*')` 是**每请求**
  `resolveWebDist()` + `readFileSync`（`web-dist.ts:39-56` 只返回目录路径、不内联内容）。
  ⇒ 判据：`ls -la apps/desktop/server-bundle.mjs` 的时间戳**不说明任何前端的事**。
  ★ 本节曾被写成「只 build dist 页面跑的还是旧代码」——那是**凭空推的**（同源错结论第二处，另两处已于
  `dc5e03b` 订正）。**实证**：`#257` 的端到端探针用的 `server-bundle.mjs` 早于本次 `pnpm --filter web build`，
  而页面里 `@js:` 求值**真的生效** ⇒ 服务的就是新 dist。
- ★ **`.bat` 里 `if (...)` 括号块内 `%VAR%` 是解析期展开** ⇒ 块内设的值读出来是空；
  这类逻辑写成**平铺 `label` + `goto`**。同理 **CSS `border-style` 是四边简写**，
  只声明了一条边的 `*-width` 时用它会让其余三边（`medium` 约 3px）一起显形。
  ★★ **`column-width` / `column-gap` 用百分比 = 静默失效**（前者只接受 `<length>`，被丢弃后
  回落 `auto`；后者相对列宽解析）⇒ 分页类布局的数值**只由 JS 量一次写 inline style**，
  多个消费点共用同一份；且**切模式必须 `removeProperty`**（inline 优先级高于样式表）。
- ★★ **flex 容器里要让「某个组件」靠右，`margin` 要写在它的根元素上**，不是它内部的子元素
  （`#245` 实测：`el-dropdown` 渲染成 `<div class="el-dropdown">`，按钮上的 `margin-left:auto`
  **完全不参与布局**）。动手前先 `grep dist` 或看 DOM 确认组件根元素是什么。
- ★★★ **用户说「只有 X 不生效 / 其他都正常」⇒ 先查 X 的个体数据，别怀疑共用代码路径** ——
  `#248` 实测：共用逻辑坏了必然**全体**坏；个体数据才是这类现象的答案。
  当时直接 `curl /api/user/books` 看 `readStyle` 覆盖字段，10 秒定位到「那本书被点过一次预设
  ⇒ 写成了本书覆盖」。（配套：**共用/局部的判据被「写侧」和「读侧」各写一遍时，必然漂移** ——
  `#247` 修了写侧漏了读侧，症状正是「改全局对那本书毫无影响」。抽成契约里的纯函数
  `effectiveReadStyleOverride` 让两侧共用同一条规则。）
- ★★ **静态资源要断言 `Content-Type`，不能只断言 200** —— `#249` 实测：14 张 jpg 全部 `200`
  但服务端 MIME 表缺 jpg ⇒ 发成 `application/octet-stream` ⇒ **浏览器拒绝渲染**
  （`naturalWidth=0`，控制台只有一句警告）。任何静态资源表都要补全格式。
- ★★ **上游「同槽按类型复用」的字段，搬到 Web 前端通常要拆开** —— 上游让 `bgStr` 装色值**或**
  文件路径（`bgType` 决定）；本仓 `bgStr` 已进取色器等**类型敏感**的消费点，塞路径会让
  `<input type=color>` 拿非法值，且合并层无法判断它是色还是路径 ⇒ 另开 `bgImgPath` 三件套。
- ★★ **照抄上游数据格式前，先核对本仓的校验/解析正则认不认那个格式** —— `#249`：
  上游颜色是 **8 位 ARGB**（`#ffc0edc6`），而预设白名单只认 3/6 位
  ⇒ 从上游抄来的颜色**一进「另存为」就被静默丢弃**（用户看到「存了但颜色没变」）。
- ★★ **看到「字段数对不上」的测试失败，先当它是真信号** —— `#249` 加 3 个契约字段，
  core 的「防空转：恰好 N 项」断言红了 3 次（84→87、70→73）：那正是它**故意**拦住未登记的字段。
- ★★ **上游 CSS/布局要抄「整条链」，不只抄一层** —— `#249`：背景挂在 `vwRoot`（页眉+正文+页脚），
  而 `ll_header`/`ll_footer` **自身无 background** 才让图透上来。
  只改「把背景挂上去」不改「子节点透明」，图照样被盖住（探针实测 `headBg=rgb(17,20,27)`）。
  ⚠️ 让子节点透明时**别用 `inherit`** —— 会拿到父元素的 background **简写**（含 image），
  等于再铺一遍，滚动时两层错位。
- ★★ **把某个 UI 元素用 `v-if` 藏起来之前，先问「出问题时它是不是唯一的出路」** ——
  `#247` 实测：`shareLayout` 的复选框带 `v-if="!blocked && …"`，
  而 `blocked` 在「书不在书架」时为真 ⇒ **复选框整个消失**；
  可那恰恰是唯一需要「勾回共用」的时刻（勾=全局/不勾=本书）。
  异常态往往正是需要它的时刻，藏起来等于把出路堵死。
- ★★★ **「绝对定位治重叠」只做完一半就会变成新 bug** —— `#250`：
  `#231` 把页眉/页脚改 `position:absolute`（脱离滚动流治闪烁）是对的，
  但**必须同时给正文预留等于它高度的 padding**，否则被盖住的正文会透上来；
  而当时 padding **只写在分页模式**、滚动模式从没有 ⇒ `#249` 把栏位改 `transparent` 后立刻暴露。
  ⇒ **absolute 覆盖式 + padding 预留必须成对**；且**两种视图模式要共用同一份预留逻辑**，
  「只给其中一种模式写」就是下一次回归的种子。
- ★★★ **CSS 的 `background-image` 没有独立 alpha 通道** —— 想「只淡背景图、不淡底色与文字」，
  **必须让图片独占一层**（伪元素/子元素）+ 那层的 `opacity`。
  `#250` 旧实现把 `bgAlpha` 混进**底色**（`bgColorOf` 内部）⇒ 拖滑块时「底色在淡、图纹丝不动」。
  ⚠️ 给元素加 `opacity` 会**连同层文字一起淡** —— 页眉页脚/标题栏里都有字，只能用**预混色**。
  ★ 推论：**取色函数不要偷偷混 alpha**（分不清「这个色本身淡」还是「背景层淡」）；要混就在调用点显式混。
- ★★ **背景/主题类改动要顺着「兄弟关系」找挂载点** —— `#250`：
  背景原挂 `.se-scroll`，而标题栏 `.se-head` 是它的**兄弟**（在它之外）⇒ 永远铺不到。
  正确挂载点是二者的**共同父级** `.se-panel`。
- ★★ **探针里判「inline style 有没有残留」必须读 `el.style.x`，不能读 `getComputedStyle`** ——
  样式表里本来就有那个值时（如 `.se-body { overflow: auto }`），computed 恒等于它 ⇒ **必然假失败**。
  另：`getComputedStyle().columnWidth` 返回**带单位字符串**（`'871px'`），`Number()` 得 NaN，要 `parseFloat`。
  ★ 探针模板字符串**内部（含注释）不能出现反引号**；改完先 `node --check` 再跑（冷启动要 30s+）。
- ★★ **pinia 的 `_s` 是 Map**：没被任何组件引用过的 setup store **不会被实例化**
  ⇒ `_s.get(id)` 返回 `undefined`；而 `Object.keys(_s)` 只回**空数组**，极易误判成「应用没挂载」。
  列举用 `[...pinia._s.keys()]`。
- ★★ **要打开一本书才能验的探针，一律走内置 demo 源**（`search`/`detail`/`content`
  全在 `apps/server/src/demo-engine.ts` 本地实现，零网络、不依赖 sources store）；
  走真 legado 源会栽在 store 未实例化 + 网络不稳上。
  ⚠️ **详情页的标题栏没有「样式」「更多」按钮**（只有正文页有）⇒ 必须真的有 `chapter`。
- ★★ **验「能不能点」必须用真实 CDP 鼠标事件**（`Input.dispatchMouseEvent` mouseMoved/Pressed/Released）
  —— `el.click()` **绕过命中测试**：元素被别的层盖住时照样「点得动」，遮挡类 bug 全是假通过（`#251`）。
- ★★ **验滚动/溢出行为必须把视口压小**（`Emulation.setDeviceMetricsOverride`，如 900x560）——
  demo 章节不长，1440x1000 下一屏装下（scrollRatio≈1）⇒ 「文字透上来」根本没机会发生，断言全假通过（`#251`）。
- ★★ **净化（替换）规则绝不能 `new RegExp(pattern,'g')` 直接跑** —— 社区规则是按 **Android/ICU** 语义写的：
  ICU 的 `\w` = `[\p{Alphabetic}\p{M}\p{Nd}\p{Pc}\u200c\u200d]`（**中文算词字符**），而 **JS 的 `\w` 恒 ASCII**
  ⇒ `[^\w…]+`、「行尾垃圾清理」类规则**反向命中**、整章吞字（`#252`：《病宠成瘾》第 9 章 1089→120 字）。
  必须走 `utils/regex-android.ts` 的 `compileRuleRegex()`（Unicode 化 + 内联标志 `(?i)/(?m)/(?s)` 折算）。
- ★★ **上游（Android）能「超时中断并自动禁用规则」，JS 单线程做不到** ⇒ 本仓改用**后果兜底**：
  单条净化规则删掉 >50% 且 >200 字 ⇒ 本次不采用 + `warnOnce` 点名（留痕、不改用户设置）。
- ★★ **查「净化后内容不对」要先取证再改**：临时实例 + 用户 DB/kv/源**副本**（不碰 3000）
  抓真章原文，再**直接 import 本仓真内核**逐条量吃字 —— 自己照抄一遍口径会测出假结论。
- ★★ **padding 永远造不出「固定不动的屏幕区域」，只有布局本身可以** ——
  给滚动容器写 padding 预留固定栏位高度，**padding 会随内容滚走**（`#250`→`#251` 教训）；
  要「某区域固定、只有内容滚」就用文档流块级布局 + 内容格自己 `overflow:auto` 裁剪。
- ★★ **同一父级下两个元素同 `z-index` 时，DOM 靠后的画在上层** ——
  给两个兄弟同时补定位/层级时（`#250` 给 `.se-head`/`.se-scroll` 都设 z-index:1），
  悬垂出 A 的子菜单会被 B 盖住 ⇒ 命中测试落到 B ⇒ A 的 mouseleave 误触发（`#251`）。
- ★★ **判「这是不是我家的文件」要把所有实际存在的形态列全** —— `#206` 单测抓到
  「只判了『无 kind』那一半」：本仓备份 `getSnapshot()` 返回 `{books,prefs,…}` **没有 kind**，
  另一形态却带 `kind` ⇒ 两种都得能认出是备份，否则用户看到「导入成功但什么也没变」。
- ★ **「文档承诺」与「实际行为」相反时，先信文档去查为什么** —— `#246`：
  bat 顶部写着「关窗口即停服务」，而在 detached 重启路径下**一直是假的**
  （关窗口杀的是 bat，无窗口的 server 照样跑）。这类不一致会一路误导下一次排障。
- ★★ **要「确定高度」的容器，先查祖先是不是也只有 `max-height`** ——
  `max-height` 撑不住时**内容会顶高**、挤压兄弟节点，布局全乱（`#244` 实测：分页给列容器
  写 `height`（值恰是内容撑开后的几千 px）⇒ 面板顶到 92vh ⇒ **标题栏被 flex 挤没**、
  **用户无法退出该模式**）。正确关系是**容器定高、内容填满**（foliate-js paginator 的做法）。
- ★ **inline 样式的清理不能放在调用方的分支里**：写成
  `if (!isPaged) { 清理; return; }` 会让「另一条路径」永远走不到清理（`#244` 实测：
  `measurePages` 提前 return ⇒ 切回滚动后 `column-width`/`overflow-x` 残留 ⇒ 底部多条横向滚动条）。
  ⇒ **让写与清都发生在同一个函数里**（`applyPagedMetrics`），它内部判断。
- ★ **需要「布局完成后再量」的量**（列数、页数、offsetTop…）⇒ `nextTick` + **双 rAF**；
  单 rAF 可能仍在首帧布局，`setTimeout(…,50)` 在慢机器上仍不够。
- ★ **探针会改真数据**：任何会 `persistSource` 的操作（置顶/取消/**校验标记**）都要**先拷源目录副本**
  —— ⚠️ `openDetail` 失败会触发 `markVerifyFailure` 往源 JSON 写 `//error:` 与「校验失败」分组，
  **走真源的探针也躲不掉**（不只是「写 customOrder」那条路径）。
  收尾加 `git status --porcelain -- data/sources` 零改动自检。
- ★★ **别拿「我拼进去的字符串」当 `expected`**（`#258`）：`getComputedStyle` 会**规范化**
  —— `linear-gradient(to bottom, …)` 被展开成显式停靠点、`82% 96%` 拆成两个、
  `transparent` → `rgba(0, 0, 0, 0)`、`1.5px` 边框在 DPR=1 下 computed 变 `1px`。
  断言写**语义**（「第一个停靠点透明 + N% 处出现不透明色」），宽度类断言用 **inline** 值兜底。
  ★ **探针不要并行跑**（各自起「临时实例 + headless Chromium」，端口不同也互抢 ⇒ 另一个输出为空）。
- ★ **高亮样式（`#258`）三条实现铁律**：① **删除线走 `background-image`、不走 `text-decoration`**
  （CSS 的 `text-decoration-color/style/thickness` 整条线共用 ⇒ 灰删除线 + 红波浪下划线会被串成一样；
  上游各画各的）⇒ 多层 image 的**层序 + size/position/repeat 必须一一对应**；
  ② 带子类形状（`half`/`baseline`）只能用 `linear-gradient`、**必须把 `background-color` 留空**；
  ③ `emphasis` 与下划线**互斥**，判据照抄上游 `underline == null`（不是「会不会真画出来」）；
  另 `box` 必须 `box-decoration-break: clone`、`shadow` 缺字段回落默认值 3/2/2 而非 0。

## 索引
`docs/live/agent-notes.md` → 8 个 `notes-*.md`（`#213` 拆 · `#260` 新增 `notes-replace.md`）·
`.workbuddy/memory/topics/` = 主题长文
（`00` 铁律 / `10` 架构 / `20` RULE_PARSE / `30` 沙箱 / `40` 反爬 / `50` DOM / `60` 存储 / `80` 基线 / `90` 环境）。
技能：`legado-source-triage` · `yuedu-ui-probe` · `yuedu-batch-baseline` · `legado-entity-contract`。
