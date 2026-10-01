# Project-Status 项目当前状态

> ★ **待办清单不在这里** —— 见 [`backlog.md`](backlog.md)（**编号唯一源**，任务 `#141` 起 / 待拍板 `D1` 起）。
> 本文件只放：当前目标、阻塞与风险、已完成、里程碑。
>
> 摘要：引擎主干可用（目录 100%、正文 87%、书源搜索 59%，其余失败绝大多数是站点侧）。
> **阶段 1.4（用户数据上服务端）已收尾**：3 个实体上线；剩 2 项用户决断「先不动」。
> **阶段 1.5（断网可用）已交付** ⇒ 用户 2026-09-29 指定的四项（`#147`/`#143`/`#153`/`#156`）**全部走完**；
> 其后 `#160`（L1 同步 HTTP 不再依赖 curl）· **`#161`（`detail` 的目录失败隔离）** ·
> **`#147` 收尾（UI 可见性，探针 19/19）** · **`#145`（阅读主题 4 档 + 排版 + 偏好上服务端，端到端 21/21）**
> 均已交付；**`#146` 三步全部交付**：简繁转换 ✅ · 划线高亮/笔记 ✅（43/43）· **书内全文搜索 ✅（22/22）**。
> ⚠️ **2026-09-30 用户纠错**：`#145` 只交付了「**主题模式** + 阅读样式」，**真正的「主题」（界面：封面/壁纸/色调）没做**
> ⇒ 拆分新立 **`#163`**（主题 + 封面）/ **`#164`**（阅读样式全面化 + 全局默认 + 每本覆盖）。
> **2026-09-30 晚间交付**：`#164` ✅ · `#165` ✅ · `#166` ✅ · `#162` ✅（探针 19/19）· `#148` ✅ · `#144` 之一（全局净化规则）✅。
> **2026-09-30 深夜用户 Add 三项 UI 修正**：`#168`（阅读界面顶部布局）· `#169`（阅读样式入口迁移到阅读界面）· `#170`（封面默认图换 legado 默认封面）**已交付**，端到端探针 **16/16**。
> **2026-09-30 深夜用户 Add 第二波 UI 修正**：`#171`（阅读界面顶部/底部布局再修正）· `#172`（有真实封面时卡片不重复书名/作者）· `#173`（阅读样式改独立浮层 + 目录侧滑只留 4 tab）**已交付**，端到端探针 **19/19**。
> **2026-10-01 用户纠错 + `#175`**：**`#172`/`#174` 已撤销**（用户口径：「**封面仅指封面图片，不含图片下方信息**」⇒ 下方三行**恒显示**；顺手补上首页原本缺的信息区）；
> **`#175` 已交付**（封面图片侧按上游 `CoverImageView.onDraw` 重做 + 发现页圆角 10px），
> 并修两个真缺陷：图片解密脚本缺 `InputStream` 语义（猕猴桃封面解密失败）· 列表项作者恒空（须读 `payload.author`）。
> 验收：typecheck 7 包全绿 · 测试 **824 全绿** · 端到端探针 **36/36**。
> ⚠️ 用户的 `data/yuedu.db` 里 `prefs.cover` 四个「显示书名/作者」开关**全为 `false`**（契约默认 `true`）
> ⇒ **需在「设置 → 封面」手动打开**，否则默认封面上不画字（我没擅自改用户数据库）。
> **2026-10-01 用户 Add 七项**全部处理完毕：
> **`#178`**（离线判定去抖，修「服务离线」闪现误报）· **`#179`**（新增 `start-web-dev.bat`，恢复前端热更新）·
> **`#180`**（切分类时旧封面残留闪现）· **`#181`**（生成封面竖排布局对标上游）**均已交付**。
> 验收：web 测试 **145/145** · typecheck 6 包全绿 · 端到端探针 `scripts/probe-176-177-cover.mjs` **30/30**。
> ★ **两条环境结论（不是代码问题，别再当缺陷查）**：
> ① **3000 端口没有热更新** —— 服务端发的是 `apps/web/dist` **构建产物**，改 `src` 必须 rebuild（改服务端则还要重打 bundle + 重启）；
> ② 当时看到的「两个后台 node」是 **WorkBuddy 自己的插件进程**（sheetagent / weixinpay 的 MCP），**唯一服务是用户自己起的 3000**，无可关对象。
> 蓝牙键盘/鼠标双击异常取证后**排除系统设置类原因**（`MouseThreshold`/`MouseSpeed` 为空＝默认；粘滞键/筛选键/鼠标键 `Flags` 低位都是 0＝关闭），
> 用户重连蓝牙即恢复 ⇒ 归因 **蓝牙 HID 连接掉线**。
> ⚠️ **封面改动需重启 3000 才可见**（dist 被服务端在启动时读入）；要热更新就用 `start-web-dev.bat` 的 5173。
> 下一项回到主线 **`#144` 之二 `read-records`** → `#150`。
> 2026-09-29 交付：**`#143`**（离线可见 + 服务端恢复自动重传，探针 16/16）·
> **`#158` 收尾**（L1 判定生效已端到端取证：`ajax:L1` 8→1；剩下的 L1 归为**另外两个原因**，
> 其一为「写实体的脚本刻意留 L1」的守卫）⇒ 派生 **`#160`**（L1 不再依赖外部 curl）·
> `#149`（URL 形状 + `<js>` 走规则链）· `#153`（发布前清源自检，**首跑抓到一个已打出的包带着 477 个源**）·
> `#156`（RSS 如实标注）· 两条用户实测 **Add**（源管理分组筛选补「未分组」+计数；规则工坊「登录」开真登录界面）·
> `#147` 改判（Linpx 引擎**对单篇通、对系列挂**；**我这边无法验证**，待一次取证）。
> 2026-09-28 另做了：待办核查一轮 · 引擎 **类BS + 类BT** 修复（`#111` 咪咕阅读 0 → 2069 章）·
> Legado **GPL-3.0** 合规 + 发布版不含源的打包开关 · `apps/web` **补上类型检查** ·
> 新类别 **类BU**（SQLite NUL 截断，已在读取层统一防护）· 源分组语义收成唯一实现 ·
> **服务端 CORS 从 `*` 收紧为白名单**（`#154`）· **建立 `backlog.md` 编号唯一源**。

---

## 当前核心目标

1. **Phase 1 · 用户数据上服务端**（P0 关键路径）：把 `apps/web` 里的 localStorage 迁到 `/api/user/*`（24 端点已就绪）。
   - 前置 `#66`（契约类型来源 + 接线层）**已完成**（`aa934ba` / `6169cd0`）；接线层 `apps/web/src/user-data.ts`
     封好全部端点，类型 `import type` 自 `@yuedu/core/contract`。
   - **三个实体已迁完**（2026-09-28）：书架分组 · 书架 · 书签。策略见 `apps/web/src/utils/server-sync.ts`
     （**策略唯一实现**）：启动读服务端 → 服务端非空以服务端为准 → 空且本地有数据做一次性搬迁 →
     写入「本地缓存 + 推服务端」→ 离线留 `pendingSync`、下次启动重传。
   - **剩余的 localStorage 只剩设备项**（键名已逐个核实）：`yuedu-reader-font` · `yuedu-reader-theme` ·
     `yuedu.cm-theme` · `yuedu-bookshelf-sort` · `yuedu-precache-count` · `yuedu.ui.navMode` ·
     `yuedu-shelf-active-group` · `yuedu-audio-{volume,rate,pos,progress,ontop}` · `yuedu-dict-rules`
     —— 这些**不一致才是对的**（PC 想小字号、手机想大字号），**不要硬塞服务端**
     （硬塞＝造第二份真相源）。另有 `yuedu-watch-history` 属 `#141`、`yuedu-bookshelf` /
     `yuedu-bookmarks` / `yuedu-shelf-groups` 已降级为**服务端数据的本地缓存**。
   - 未完的两项（`#141` 观看记录 / `#142` 目录）见 [`backlog.md`](backlog.md) §2。
2. **Phase 0 · 长期共存线**（持续）：按缺陷类别修引擎 + 全量基线护栏，保证「按类别修，不按源修」。
3. 应用层体验按用户实测清单逐轮推进（阅读界面 / 书架 / 发现页 / 播放器 / 字典）。

---

## 待办任务清单 → 见 [`backlog.md`](backlog.md)（**编号唯一源**）

> 2026-09-28 起：**本文件不再维护待办清单**。所有未完成事项集中在 [`backlog.md`](backlog.md)，
> 带稳定编号（任务 `#141` 起 / 待拍板 `D1` 起）—— 要指定做哪一项，**直接报编号**即可。
> 两份清单并存必然漂移（本仓已因「文档里的真因是错的」返工过两次），故此处不复制。

**当前主线**：

- **阶段 1.4（用户数据上服务端）已收尾**：书架分组 · 书架 · 书签（2026-09-28）；
  剩 2 项 `D1`/`D2` 用户已决断「先不动」⇒ 移入 `backlog.md` §7。
- **阶段 1.5（断网可用）已交付**（`#143`，2026-09-29）⇒ 用户指定的四项**全部走完**。
- **下一项**：`backlog.md` §8 用户指定顺序：**`#144` 之二 `read-records`**（阅读时长上报）→ `#150`。

其余分布：引擎/归因 `#147`~`#152`（`backlog.md` §3）· 工程/交付 `#153`/`#155`/`#156`（§4）·
Phase 2/3 功能 `#145`/`#146`（§2）· **已定性「不做」的**（类BR / 本地字典 / 站点侧）见 §7
—— **别重复发起**，那里放了防重复劳动的证据。

**已完成**的近期批次仍在本文件下方（含每批的真因与实测数字）；完整工单历史在 `logs/` 与 `archive/`。

---

## 已完成（近期少量，全量见 archive 快照）

- [x] **2026-10-01 `#178` 离线判定去抖（修「服务离线 · 627 源 ⚠ 离线（本地可用）」反复闪现）**：
      · **先证伪「服务端真掉线」**：连续 20 次 `GET /api/engines` 全 200 ⇒ 真因在前端，不在服务端。
      · 根因两条：**① 单次失败即翻面**（任何一次超时都把状态推到离线）**② `PING_TIMEOUT_MS` 只 4s**
      （服务端是**单进程 Node**，忙时轻请求会排队，4s 足够误杀）。
      · 实现（策略**唯一真相源**在 `utils/server-sync.ts`）：`OFFLINE_AFTER_FAILURES = 3`，失败累加到 3 才置离线；
      **一次成功立刻翻回在线**。★ 关键判断：**去抖只挡失败、不挡恢复** —— 误报代价全在「显示离线」一侧
      （用户会以为改动没存上，甚至重做一遍操作）。
      · 手动探活 `reportServerReachableNow()` **跳过去抖**，且**无论成败都清零计数**
      （否则「手动失败 1 次 + 心跳失败 2 次」会凑够阈值误判）。删掉 `stores/sync.ts` 自己那套阈值，避免两层互相干扰。
      · 超时 4s → **15s**。
      · 验收：新增 `tests/sync-reachability.test.ts` **7/7**（锁住 7 条性质，含「只通知一次」）· web **145/145** · typecheck 绿。
      提交 `cd92e8b`。
      ⚠️ **踩坑（写进测试注释，别改回去）**：`node:test` 顶层 `test()` 默认并发，验模块级单例的状态机
      **必须显式 `{ concurrency: false }`**；且计数器要用 `const box = { n: 0 }` + `count: () => box.n` ——
      `let n=0; return { changes: n }` 返回的是**数值副本**，闭包自增的是另一个变量，断言恒读到 0。
- [x] **2026-10-01 `#179` 恢复前端热更新（用户为何「改完刷新页面看不到」）**：
      · 根因：**本仓从来没有热更新**。服务端（3000）把 `apps/web/dist`（**构建产物**）当静态文件发出，
      vite dev server 早已停止 ⇒ 改 `src` 不 rebuild 就永远看不到。目录里还留着 5 个 9-28 的
      `vite.config.ts.timestamp-*` 残留，是以前试过又停了。
      · 交付：新增 **`start-web-dev.bat`**（纯 ASCII，cmd.exe 按 ANSI/GBK 读，非 ASCII 会破解析）——
      **只起 vite 5173、`/api` 反代 3000**，完全不碰用户自己起的 3000；自动挑 node 解释器
      （WorkBuddy pointer → 版本目录 → PATH）；端口占用就**报错退出**（不静默换端口）；3000 未监听时给提示。
      `vite.config.ts` 补 `host: true / port: 5173 / strictPort: true`。
      · ⚠️ **踩坑：不写 `host: true` 时 vite 只绑 IPv6 `[::1]`**，浏览器把 `localhost` 解析成 127.0.0.1 就连不上
      （`netstat` 只看到 `[::1]:5173`）。⇒ bash 里 curl 本机端口还要 `--noproxy '*'`，否则被本机代理拦成 502。
      · 冒烟：`/` 200 · `/api/engines` 经代理 200 · `/src/main.ts` 实时编译 200 ⇒ HMR 通路完整；
      关后 5173 无 LISTENING、**3000 仍 200**。提交 `8f47281`。
- [x] **2026-10-01 `#180` 修「切换分类时旧封面残留闪现」**：
      · 根因两条**各堵一半**：**① 浏览器换 `<img src>` 不会立即卸载旧图**，要等新图 `decode()` 完成 ⇒ 旧图一直挂着；
      **② `:key="i"` 用数组下标**，两批数据 key 相同（0,1,2…）⇒ Vue 判定「同一批节点」⇒ 只更新属性、不重建 DOM ⇒ 组件实例被复用。
      · 实现：`LoadState = 'idle'|'loading'|'success'|'error'` 状态机；`watch(wantReal)` 里 url 变**立刻** `state='loading'` +
      `shown=''`（**不挂 src 才真正卸载旧图**，不是换 src）；`token` 防「后发先至」竞态；
      `showText = useDefault || state==='error'`（**loading 帧不画字**）；新增 `utils/list-item.ts` 的 `itemIdentity(it)` 做 key。
      · ⚠️ 探针踩坑值得记：**改 DOM 前先 grep 源码看选择器**（`.poster-name`/`.pc-line2` 全是猜的，实际是 `.pcard` + `.pc-title`）；
      **改组件/换控件前先 grep 探针里用到的选择器** —— 探针选错元素时**照样跑出结果**，断言的却是无关控件，比直接报错更危险。
      · 验收：纯函数 `tests/item-identity.test.ts` **7/7** · 真浏览器 `scripts/probe-176-177-cover.mjs` **30/30**。提交 `db5b691` `2816f46`。
- [x] **2026-10-01 `#181` 生成封面的竖排布局对标上游 `CoverImageView.kt`**：
      · 上游算法逐条移植为 TS 纯函数（`styles/ui-theme.ts`）：`coverTitleColumns`（`:80-92`，
      `(n-2)*行高 > H*0.7 || (n-3)*行高 > H*0.6` ⇒ `W/9` 否则 `W/7`）· `coverTitleColumnStartY`（`:94-98`，各列底部对齐）·
      `coverTitleColumnOffsets`（`:100-135`，逐字推进 Y 游标，`nextY > H*0.9` 且 `remaining==1` 压缩 `textHeight/5`、
      否则换列；`nextY > H*0.8 && remaining > 2` 也换列；换列后 `nextY = H*0.2 + textHeight*line`）·
      `generateCoverBitmap`（`:333-425`，首列 `startX = W*0.2f`、后续 `+ textSize*columnIndex`、`textAlign=CENTER`、每字先 STROKE 后 FILL 两遍）。
      · 作者（`:404-420`）：`textSize = W/10`、`startX = W*0.8f`、`startY = max(H*0.95 - 字数*字高, H*0.3f)`，越 `H*0.95` 截断。
      · **`ResizeObserver` 实测像素宽高**喂布局函数 —— **不能用固定比例**：发现页 2:3、影院 3:4，固定比例会算错列数
      （与上游 `renderWidth/renderHeight` 同构）。横排走 `drawHorizontalTextCover`（`:428-498`）不涉逐字决策 ⇒ 继续用 CSS。
      · 验收：纯函数 `tests/cover-layout.test.ts` **14/14**；真浏览器 3 列 `left` 递增 `[288,300,340]`、
      同列 `top` 逐字递增 `[783,795,807,819,831]`；**5× 放大截图肉眼比对**与用户参考图一致
      （宣纸底 + 装饰边框 + 竖排书名多列居左 + 作者单列在右）。提交 `dd156d6` `2816f46`。

- [x] **2026-09-30 `#146` 书内全文搜索（第三步，`#146` 就此全部完成）**：
      · 对齐上游 `ui/book/searchContent/`：逐章扫描 + 片段取**关键词左右各 20 字** + 增量出结果 + 可中止；
      做成侧栏第三个 tab（复用既有 `rd-side`）。
      · ★★ **探针抓到一件真事**：上游**阅读时即把正文写盘**，本仓**刻意不在阅读时攒缓存**
      （`openChapter` 的 `mode` 注释）⇒ 照抄「只搜已缓存」会让用户**搜任何书都 0 条**。
      本仓「已缓存」= 手动离线缓存 + **书架书的自动预缓存窗口**（`#5-5`，默认 20 章）
      ⇒ **空缓存时说明行必须告诉用户怎么办**（已实现并由探针钉住）。
      · **两个刻意不照抄**：不做「净化替换」开关（引擎没有应用点，会是死设置）；不联网抓未缓存章节。
      · 简繁**转正文不转查询词** ⇒ 命中位置落在显示层坐标系 ⇒ **点结果能精确跳转** + `.rd-hl-flash` 标出命中处。
      · 正则非法**返回 `null` 而界面明说**（上游静默返回空）；**零宽匹配手动推进 `lastIndex`**（否则死循环）。
      · 验收：单测 **11/11** · web **69/69** · typecheck 6 包全绿 · 端到端 `scripts/probe-146-book-search.mjs` **22/22**。
      提交 `7d9f29a` `0b0652b`。
- [x] **2026-09-30 `#146` 划线高亮/笔记（第二步）**：
      · **新增 `utils/chapter-text.ts` 统一正文坐标** —— 此前「正文第 N 个字」有**三种互不相同**的算法
      （`scrollToChapterPos` 逐段累加不补分隔符 / 选区菜单用**整块含标题**的 `textContent.indexOf` /
      高亮需段落寻址）；不一致的后果是「划歪、跳错段」这类**不报错**的问题。现统一为 `paragraphs.join('\n')`。
      · **与 Legado 的换算**：上游 `chapterPos` 是含标题的布局偏移、渲染时 `bodyStart()` 减掉；我们标题是独立元素
      ⇒ 正文偏移即 `chapterPos`，落库写 `layoutTitleLength = 0`（如实值；导入上游备份时能被正确换算）。
      · **同步照抄书签**（`time` 主键 + 重传登记 + mount 前 hydrate）；`bookUrl` 与 `ShelfBook.bookUrl` 同值。
      · **三个实测修掉的真 bug**：区间与文字不同源（`trim()` 过的文字 vs 未裁的区间 ⇒ `reanchor` 把高亮挪到别处）；
      点菜单按钮清空选区导致笔记面板被收掉；选区映射失败无留痕（已补 `domRangeToBodyEx` + `console.warn`）。
      · 验收：纯函数 **9/9** · web **58/58** · typecheck 6 包全绿 · 端到端 `scripts/probe-146-highlight.mjs` **43/43**
      （两处防空转：**先清 localStorage 再重载**才算「从服务端读回」；空选区**不弹**菜单）。提交 `b82dee0` `aef4c89`。
- [x] **2026-09-30 `#146` 简繁转换（第一步）**：`opencc-js`（MIT/Apache-2.0）；★ 配置是**实测对比**选的
      （只有 `from=twp` 做**词组**转换：「軟體→软件」而非「软体」）；体积大 ⇒ **按需 `import()`**
      （构建切出独立 chunk，主包 2588KB **比改动前还略小**）；只转**显示层**，离线缓存仍存原文。提交 `2f0a457`。
- [x] **2026-09-30 `#145` Phase 3 主题系统（含 `#130`）—— 阅读主题 4 档 + 排版 + 偏好上服务端**：
      · **档位来源逐行核实**：`arrays.xml:71-76` 的 `theme_mode`（跟随系统/亮色/暗色/墨水屏，存字符串 `"0"`~`"3"`）；
        **颜色只有 3 套**，因为「跟随系统」不独立成一套 —— `ThemeConfig.getTheme()`（`ThemeConfig.kt:60-64`）
        与 `Config.curTextColor()`（`ReadBookConfig.kt:1008-1017`）**是同一个三分支**。
        颜色值照抄 `Config()` 的 Kotlin 默认值（`ReadBookConfig.kt:870-885`）。
      · 契约新增 9 个排版字段（`ReadBookConfig.kt:868-917` 逐条）；Web 用 CSS 变量 `--rd-*` 下发，
        正文区只绑一个 `:style="readerStyleVars"`（换主题不必维护 4 套 CSS class）；字号区间 12~26 → 8~80。
      · **`#144` 的 prefs 完成**：新增**单对象**同步通道 `pullObject`/`pushObject`（语义与数组版 `pull` 一一对应）。
        ★ 关键差异：`GET /api/user/prefs` **总会补默认值返回** ⇒ 必须有**显式** `isDefault` 判据，
        否则「从没设置过」与「恰好是默认值」不可区分 ⇒ 「服务端为准」会把刚搬迁上去的本地值立刻抹掉。
        旧设备项 `yuedu-reader-font/theme` 作**一次性迁移来源**，迁完移除。
      · ★ **顺带纠正一处我们自己的错误结论**：契约里 `readBodyToLh` 原注「正文行距联动」是**按名字猜的**，
        实为「**适配刘海**」（`strings.xml` 的 `read_body_to_lh` = 「扩展到刘海」，
        消费点 `BaseReadBookActivity.upLayoutInDisplayCutoutMode()`）。已在契约里写清真相与「Web 不适用」。
      · 验收：契约单测 **18/18** · 主题纯函数 **10/10** · web **42/42** · core **26/26** · typecheck 6 包全绿 ·
        **真浏览器端到端 `scripts/probe-145-reader-prefs.mjs` 21/21**。
      · 提交 `84582b6` `2279e69` `cfaa2b9`。⚠️ 改了 core 契约 + web ⇒ 已重打 bundle 与 dist ⇒ **需重启 3000**。
- [x] **2026-09-30 `#147` 收尾完成（Linpx 系列路径 · UI 可见性）**：
      · 引擎侧由 `#161` 的 A/B 直接覆盖（系列书从 `RULE_PARSE@parse` + 字段全空 → **字段保住 + `tocError` 有值**）。
      · ★ 本轮补上**界面**这一段：新增 `scripts/probe-147-ui-toc-error.mjs`（真浏览器 + CDP，**19/19 通过**）——
        系列书 ⇒ 目录区显示「**目录解析失败：…**」且带 `err-text`；单篇（`游戏`，1 章）⇒ 渲染 1 行章节、**无空态**（防空转）；
        目录头部「目录（N 章）」的 N **逐本**与引擎 `chapters.length` 一致；卡片标题与引擎搜索结果**逐本对上**。
      · 探针踩坑两条（已写进 `yuedu-ui-probe` 技能）：① `openDetail` 会**乐观填充** `detail.value={title,cover}`
        ⇒ 「等标题/等 `.rd-chapter` 出现」都是**假信号**，必须用 CDP `Fetch` 域在**响应阶段**截获真实响应做锚点；
        ② 换书时浮层里仍是**上一本的 DOM**，不等新响应会读到中间态（「未取到目录」）而误判。
      · 结论：`#147` 到此**三层齐全**（详情对 / 失败归源侧 / 我方改进项 `#161` 已交付且 UI 可见）。
- [x] **2026-09-30 `#161` `detail` 的目录失败隔离（换账号后收尾）**：
      · 上游依据：Legado `BookInfo.kt`（书籍信息）与 `BookChapterList.kt`（目录）是**两次独立调用** ⇒
        目录挂了只影响目录。此前两者共用一个 try ⇒ 目录规则一抛错，整条 `detail` 变 `RULE_PARSE@parse`、
        `title`/`封面`/`简介`/`字数` **一个都不下发**（用户看到的「详情空 + 目录 0」）。
      · 实现：契约加 `tocError`；`engine.detail` 把**整个目录段**包成可失败单元（失败 ⇒ `chapters: []`
        + 保留书籍信息 + `warnOnce('toc:detail')`）；前端目录空态**三分**。刻意分叉：**「0 章」不算失败**。
      · ★ **端到端 A/B**（真 Linpx 源 + 真站点；同一组 6 本、同一份 KV 种子，只换 bundle）：
        **改动前** 5 本系列 = `RULE_PARSE@parse` + 书名/字数全空；**改动后** 5 本 = 字段**保住** +
        `tocError` 有值、`error` 消失；**单篇《游戏》两轮都通**（防空转）；留痕 after **1 次** / before **0 次**。
      · 验收：回归锁 **4/4** · engine-legado 全量 **214/214** · `pnpm -r typecheck` 6 包全绿。
      · 提交 `d0247e6`（代码）· `75b1833`（同批 11 个用户源改动，**单独一个提交**便于回滚）。
      · ⚠️ 上一个账号在此处被 429 打断 ⇒ 本账号补齐了**端到端复核 / 提交 / 归档**，并重建了
        原本落后的 `apps/web/dist`（其前端改动未进产物）。
- [x] **2026-09-29 第三轮（`#143` + `#158` 收尾 + 两条用户实测 Add）**：
      · **`#143` 阶段 1.5 断网可用**（提交 `d1fe2c3`）—— 之前降级路径早就有，但**用户看不见也等不到**
        （重传只在下次启动）。现在：`utils/server-sync.ts` 增「可达性唯一真相源 + 重传登记表」，
        新增 `stores/sync.ts`（15s 心跳 / 切回前台立刻探 / 手动重试），`MainLayout` 底部加指示器。
        ★ 顺带**合并掉侧栏自己那套 `ping`**（同一语义只留一份，否则会出现「侧栏写在线、同步写离线」）。
        验收：单测 5/5 · 真浏览器 **16/16**（含**防空转断言**「服务端真的收到了离线期间那次改动」）。
      · **`#158` 收尾**：判定生效**已端到端取证**（`YUEDU_DEBUG_HYBRID=1` 下出现 `[hybrid] worker`，
        `ajax:L1` **8 → 1**）；剩下的 L1 归为**另外两个原因**——(a) `ruleBookInfo.init` 写 `book.bookUrl`
        命中 `js.ts:2361` 的**刻意写实体守卫**（**不是缺陷**）；(b) `result` 是元素包装 ⇒ `isCloneable` 否。
        ⇒ 「让 6 个源彻底不依赖 curl」须走新增 **`#160`**。
      · **用户实测 Add①**：源管理分组筛选补「未分组」+ 每项计数（改用与其它三页**同一个组件**）。
        ★ 既有探针按 `.toolbar select[0]` 取控件 ⇒ 改造后**会静默测错对象**，已按 `.src-group-filter` 收窄并扩到 27 条。
      · **用户实测 Add②**：规则工坊「登录」按钮改开**与书院发现页同一个**登录界面（删掉工坊自己那套
        「只写一句提示」的简易流程）⇒ 新探针 18/18。
- [x] **2026-09-29 第二轮（一次交付四件）**：
      · **`#149` 类BS 遗留缺口「URL 形状 + `<js>`/`@js:`」已修** —— 旧结论「走规则链会返回空串」是
        **拿 `<js>""</js>` 人造样例测出来的**（JS 返回空 ⇒ 空 URL，属**正确**行为），不适用于真实形态。
        用语料三条**真实规则**复测全部解对：⚡📂魔丸小说 · 🎨拷贝漫画 · ⚡📂若夏。
        改法＝守卫条件加 `@js:`/`<js>`；回归锁 `tocurl-rule-chain.test.ts` **5/5（skip 1 → 0）**，
        「纯 URL 不得被清空」的反向断言保留。
        ⇒ 新源里满足该形态的候选筛出来了：**⚡📂魔丸小说**（用户 D4 导入）
      · **`#153` 发布前清源自检** —— `scripts/check-release-clean.mjs` + `pnpm check:release` +
        `dev-plan.md` §7 发版清单。★ **首跑就抓到真事**：`apps/desktop/release/win-unpacked/resources/
        book-482` 里有 **477 个源**（一个**已打出的包带着源**）。判据纠正过一次：
        **不能全文 grep `bookSourceName`**（前端 bundle 里就有这个界面标签）⇒ 改为「解析 JSON 再查字段」
        + 提示档；对照：干净目录 → exit 0。
      · **`#156` RSS 入口如实标注** —— 导航徽标 `Beta` → `未实现`，`discovery/rss` 页顶部加说明。
        选「标注」而非「隐藏」：藏起来会让人找不到入口、Phase 5 做完还得放回来。
      · **`#158` 部分交付**：新增 `needsJavaBridgeL1()`，**逐成员比对**后只放行语义与 L1 一致的
        `Packages.java.lang.{Thread,System}`（`Integer`/`String`/`Arrays`/`Base64`/`UUID` 都不放）。
        回归锁 `java-bridge-routing.test.ts` **7/7**。⚠️ **但端到端效果未证明**：服务端跑 Linpx
        **仍是 `[ajax:L1]`**（worker 池本身是活的，`/api/diag` 显示 `worker-spawn n=4`）⇒ 还有一条判定在起作用。
      · 回归：core 364（359/5）· legado **210（206/4，skip 归零）** · server 26/26 —— **零新增失败**；
        `pnpm -r typecheck` 6 包全绿（**这一项当场抓到我自己的一个错**：在 TS 数组里写了 HTML 注释）。

- [x] **2026-09-29 `#159` `curlSyncFetch` 的失败不再静默 + `#147` Linpx 定性完成**（提交见 `backlog.md` §9）：
      · **`#159`**：按 Node 官方示例的判据把 L1 同步 HTTP 的失败分成 `'spawn'`（`err.code` 有值 ⇒
        进程**根本没跑起来**，环境级）与 `'exit'`（跑了但非零退出 ⇒ 预期网络失败）。前者**每进程
        warnOnce 留痕**并给出自查方向；后者保持静默。回归锁 `sync-fetch-failure.test.ts` **5/5**
        （含「两类必须分得开」的防空转断言）；端到端实测留痕**恰好出现 1 次**。
        ★ 病因：两类共用静默 `body=''` ⇒ **「本机起不了 curl」伪装成「站点返回空」**，
        我据此把 Linpx 的失败误判成引擎缺陷。这正是铁律 4（兜底必须留痕）要防的事。
      · **`#147` 三层结论**：**源侧** `getNovelRes` 对空/`{error:true}` 不兜底（`res` 保持 `[]`
        ⇒ `oneShotHandler` 在 `resp.content.length` 抛 TypeError，源码逐字可查）；**站点侧**
        `api.linpx.ink/pixiv/novel/<id>/cache` 对多数 id 回 `{"error":true}`，实测 7 个 id 只有
        **1 个拿到 9154 字正文**（该 /cache 端点只认已缓存的小说）；**我方在本环境无法判定**
        （Linpx 的 `jsLib` 含 `Packages.java.lang.Thread.sleep` ⇒ 整源被推回 L1 ⇒ 见下方阻塞表）。
      · ⇒ 新挂账 **`#158`**（`Packages.` 过度强制 L1；485 源中仅因它被推回 L1 的 21 源，
        其中 **8 源**用法全在 worker 已实现的命名空间内）。

- [x] **2026-09-28 建立「编号唯一源」挂账清单 + 服务端 CORS 收紧（`#154`）**（提交 `77043ff`）：
      · **新建 [`backlog.md`](backlog.md)** = 待办与编号唯一源（任务 `#141` 起 / 待拍板 `D1` 起），
        含 §0.3 工作流约定：**不新建分支** · 用户 Add 的支线**完成即三步归档**并**写明回到主线的哪一条编号**
      · **本文件的待办段整段移出**（33KB → 14KB）：两份清单必然漂移。此后本文件只管
        目标 / 阻塞 / 已完成 / 里程碑；`dev-plan.md` 管顺序；`agent-handover.md` §5 只留指针
      · **`#154` 真缺陷**：原 `Access-Control-Allow-Origin: *` + `/api` 无鉴权 ⇒
        **本机任意网页**可读走 `/api/user/snapshot` 与 `/api/sources/<id>/login-info`（**无掩码**）。
        收紧前先取证「不影响合法路径」（前端 `BASE='/api'` 是相对路径 / 开发走 vite proxy /
        Electron 同源 ⇒ **同源请求不带 `Origin`**）；白名单
        `['null','http://127.0.0.1:5173','http://localhost:5173']`，**必须留 `null`**（桌面离线页是
        `data:` URL，不透明 origin）。判定抽成 `apps/server/src/cors.ts` **纯函数**
        （`index.ts` 有 `app.listen` 副作用、**不可被单测 import**）
      · 验收：单测 **7/7** · 端到端 `scripts/probe-cors-origin.mjs` **25/25** · server 套件 **26/26** ·
        `pnpm -r typecheck` 6 包全绿。★ **端到端探针含防空转断言**（只测「外站拿不到 ACAO」是假通过）

- [x] **2026-09-28 第三增量：SQLite NUL 统一防护 + 三处前端筛选问题（用户实测）**：
      · **SQLite 读取层统一防护**（类BU 收口）：`all()`/`one()` 现在把 TEXT 列 `CAST(... AS BLOB)` 读回再还原
        ⇒ 任何含 `\u0000` 的字段都能完整往返。回归锁 `packages/core/src/__tests__/user-store-nul.test.ts`
        （**SQLite 与 JSON 两个实现都跑**，含「重开库仍完整」「INTEGER 列仍是 number」「样本确实含两个 NUL」）。
        **端到端**：新 bundle 上写 54 字符含 NUL 主键 → 读回 54 字符完整、`name` 里的 NUL 也在
      · **规则工坊筛选框切走再回来被清空**（用户实测）：`listQuery` 是组件 `ref`，路由页面重建即丢
        ⇒ 移入 store（`wsQuery`），并**按用户要求加了分组筛选**（照书院发现页左栏）
      · **源管理「点源分类后右侧分组清单不跟着换」**（用户截图）：`groupOptions` 原遍历全部源 ⇒
        选了 maccms 仍列 legado 的分组。改为**按 `srcKind` 过滤后统计**，并在分类切换时清掉已失效的分组
        （否则列表空着而界面看不出原因）
      · **源分组语义收成唯一实现**：`stores/sources.ts` 与 `DiscoverView.vue` 此前各写了一份
        （`split(/[,，&]/)` + 未分组哨兵 + 计数）⇒ 提取 `apps/web/src/source-groups.ts` + 共用组件
        `apps/web/src/components/SourceGroupFilter.vue`（**class 名原样保留**，故既有探针继续有效：
        `probe-ui-foundation` **32/32** 通过）
      · 验收：新增 `scripts/probe-workshop-src-filter.mjs` **真浏览器 20/20**（含用 `/api/sources`
        **独立算期望值**、以及「中间步骤确实换了页」的防空转断言）· `apps/web/tests/source-groups.test.ts` **5/5**

- [x] **2026-09-28 阶段 1.4 第二增量：书架 + 书签上服务端；`apps/web` 补上类型检查；新类别「类BU」**：
      · **`apps/web` 此前根本没有类型检查** —— 没有 `typecheck` 脚本，而 vite/esbuild **只擦类型不检查**。
        已加 `vue-tsc`（devDependency）+ `"typecheck": "vue-tsc --noEmit -p tsconfig.json"`，
        `pnpm -r typecheck` 现在会覆盖它。首跑 **20 条错误**，全部修完（**其中 5 条是真 bug**，见下）
      · **装配踩坑**：`pnpm add -D vue-tsc` 之后报 `Cannot find module '@volar/typescript/lib/quickstart/runTsc'`
        —— `.pnpm/vue-tsc@…/node_modules/@volar/` 是**空目录占位**（链接没建出来），
        而 pnpm 认为「已最新」拒绝重建。修法见技能库 `pnpm-symlink-doctor` 的「实战补充」
      · ★ **类BU（新）**：`itemKey()` 的分隔符是 `\u0000`，而 **`node:sqlite` 读回时在第一个 NUL 处截断**
        （实测：写 52 字符读回 22；按原值 `WHERE k = ?` 仍能命中 ⇒ **写入完整、只有读回被切**）。
        后果：书架主键存进服务端后读回来只剩 `sourceId` ⇒ 界面表现是「书架的书互相串」。
        修法＝契约 `bookUrl` 前过 `encodeItemKey()` 可逆转义（`%`→`%25` 先做、`\u0000`→`%00`）
      · 修掉的 5 条**真 bug**（前 4 条是类型检查一开就现形的）：
        ① `SourceLoginDialog.vue` 的 `submit()` 引用了不存在的 `action`/`f`（**一点就抛 ReferenceError**）；
           按 Legado 的 `menu_ok.isVisible = !isLoginUiV2` 改：**v2 没有全局提交按钮**，该分支整段删除
        ② `DictView.vue` 用了 `playDictGif` 却**没 import** ⇒ 点「笔顺动画」抛 ReferenceError
        ③ `VideoLibView.vue` 的 `'lastEpisode' in r ? … : r.lastChapter` —— 两个字段都是可选，
           `in` 排除不掉 `WatchEntry`，且运行期真可能是「没有 lastChapter」⇒ 两次判定
        ④ `ShelfView.vue` 的 `onCreateGroup` 声明了 `show` 但 `GroupEditDialog` **不 emit 它**
           ⇒ `p.show` 恒为 `undefined`（新建分组会「不在左栏显示」）
        ⑤ ★ **`SourceLoginDialog.vue` 的 `runField()` 对 v2 少发两个参数**（顺着 ① 查上传源码时发现，
           类型检查查不出来）：Legado `SourceLoginV2Delegate.dispatch` 调的是
           `evalLoginActionV2(action, stateJson, formJson)`，而这里只发 `{action, info}`
           ⇒ 引擎拿到 `stateIn='{}'` / `formIn='{}'`
           （`engine.ts:3181-3182` 的缺省）⇒ **v2 多步登录在第二步断掉、脚本读不到用户刚填的值**。
           已按 v1/v2 分通道修，并把行的 `countdown` 接回 `startCountdown`（修前它已成死代码）
      · 另有 3 条**类型漏声明**（运行期本来是好的）：`LoginField` 缺 `key`/`value`/`countdown`
        （Legado `RowUi.kt` 里有这三个）· `reader.ts` 的 `chapter.media` 缺 `alternatives`/`format`
        （`MediaPlayer.vue` 一直在消费）

- [x] **2026-09-28 阶段 1.4「书架分组」落地（`#66` 开工第一增量）+ 协议/源策略修正**：
      · 同步策略落地（`apps/web/src/utils/server-sync.ts` = 策略唯一实现）；
        `reader.ts` 分组改为「本地缓存 + 服务端」；`main.ts` 启动时 `hydrateGroups()`
      · 先修接线层真缺陷：7 个 list 端点漏剥 `{total, <key>}` 信封（`listGroups().length` 恒 undefined）
      · 验收：单测 **8/8** · 真浏览器探针 `tmp/probe-groups-sync.mjs` **8/8**
      · **上游源码不再随包分发**：`docs/ref/legado-src/`（6 个 `.kt` 摘录）已移除，对照直接读 `F:\legado`；
        NOTICE 的 GPL 理由同步改为「语义移植/逐条对齐」（仍按 GPL-3.0 发布，取保守一侧）
      · **「发布版不含源」落地**：`prepare-dist.mjs` 加 `YUEDU_RELEASE=1` 发布模式
        （**不拷源 + 主动清掉上次开发构建残留** + 醒目提示）。⚠️ 此前开发构建会把 **482 个源**拷进
        `apps/desktop/book-482/` ⇒ 直接打包就带源发布。缺源目录是受支持状态（`hub.ts:310` 返回 `[]`）
      · **事实修正**：`bookSourceComment` / `bookSourceGroup` 有**两个来源** —— 作者自标（可空）**且**
        源校验时追加；两者都只说明「某次校验没过」，仍必须引擎内复现
- [x] **2026-09-28 引擎缺陷类别两条：类BS + 类BT ⇒ `#111` 咪咕阅读目录恢复（0 → 2069 章）**
      —— ⚠️ **这两条是「同一症状的两个独立缺陷」，只修一条都没用**，这是本轮最重要的发现：
      · **类BS（`engine.ts` 的 `tocUrlIsRuleText` 守卫）**：守卫用「是否以 `http`/`/`/`{{` 开头」
        判定要不要走规则链 ⇒ `https://…?bid=@get:{bid}&order=0` 被当「纯 URL」直接下发，
        而兜底的 `interpUrl` **只认 `{{}}`**（`engine.ts:899`）⇒ `@get:{…}` **原样发出**。
        上游 `BookInfo.kt:157` 是**无条件** `analyzeRule.getString(tocUrl, isUrl = true)`。
        修法（**窄**）：加 `tocUrlNeedsRuleChain = /^(https?:\/\/|\/)/.test(rule) && /@get:\{|@put:\{/.test(rule)`。
        ★★ **两个「刻意不含」都是踩出来的**：不含 `{{` 起头的（交给 `interpUrl`）、
        **不含 `<js>`/`@js:`**（实测纳入后返回空串、更糟）——后者作为缺口挂在待办段
      · **类BT（`@get:{k}` 不回落源变量袋）**：Legado 里 `@get:{k}` 与 `java.get(k)` **是同一条链**
        （`AnalyzeRule.kt:810-812` 的 `getRuleType -> get(param)`，链末环是 `source?.get(key)`），
        而我们的 `@get:{…}`（**8 处**）只读顶层 `variables`，「顶层未命中翻 `sourceVariable` 袋」只在
        `java.get` 那侧做了 ⇒ **同进程探针能过、服务端跨请求必空**。
        修法：取值链上收为 `rule-analyzer.getVarValue` **唯一实现**（`analyze.ts` 8 处 + `js.ts` 的
        `javaVarGet` 全部改调它）
      · **实测（服务端两次 `/api/run`）**：修复前 `out=…&bid=&order=0…`；
        修复后 `out=…&bid=576873029&order=0…`、`error=null`、**chapters=2069**
      · **回归锁**：`tocurl-rule-chain.test.ts`（3 通过 + 1 skip；含**纯 URL 不得被清空**的反向断言，
        与 `{{}}` 模板行为不变的回归断言）· `get-variable-chain.test.ts`（6/6，含
        **「`@get:{k}` 与 `java.get(k)` 结果必须一致」**这条最强断言）
      · **量级口径提醒**：类BS 影响面**只有 2 源**（咪咕阅读 / 17k小说）——
        同形状的 `searchUrl ?q={{key}}`（**399 源**）走的是另一条路径、本来就会求值；
        第一遍没收窄，把影响面算成 **684 处 / 426 源**（35 倍高估）
- [x] **`#131` 单本书「改分组」入口 —— 已关闭（2026-09-28，用户指认 + 截图证据）**：
      入口＝**书架 → 书卡标题栏右侧「✕ 管理」→ 管理模式 → 封面中间浮现「▣ 分组」**。
      代码：`ShelfView.vue:408-411`（`v-if="manageMode"` 的 `.pc-manage` 里「🗑 删除」+「▣ 分组」→
      `openGroupSwitch([r.book])`），数据层 `reader.setBookGroup` / `AddToShelfDialog` 早已就绪。
      ⚠️ **我此前判「用户答复与代码不符」是误读**：用户说的「管理」＝书架的**管理模式**按钮，
      我把它当成了 `/source-mgr` 那条**源管理**路由（那里的「分组」列是**书源**分组，是另一回事）。
      ⇒ **无需新做**。教训：指认入口时先把同名词的路由/模式分清，再下「代码不符」的结论。
- [x] **2026-09-28 待办核查一轮 → 3 项其实是「已完成/已落地」**（本节就是这次核查的产出）：
      · `#95` **Java 桥搬进 worker** —— **已完成**：`worker-pool.ts:612-640` 已有
        `setContent / getStringList / getElements / getElement` 规则桥；`js.ts:2247` 明写
        「✅ 已撤（2026-09-25，挂账 `#108` 完成）…`JAVA_RULE_API_RE` 强制留 L1」⇒ L1 回落已消除（`667da1b`）
      · `#69` **封面缺失** —— **拆分定性**（探针 `scripts/probe-69-covers.mjs`）：
        🏷🎨**腾讯漫画已修**：列表阶段与详情阶段**都产出 cover**，且走前端实际那条路
        （`/api/proxy?u=…&sid=…&cover=1`）**HTTP 200 / image/jpeg / 95160 字节 / 205ms**；
        📂网阅小说 + 🔞蛋文库 归**源侧**（见「站点侧」段，各有硬证据）
      · `#140` **响应体 8MB 上限** —— **机制已落地**（配置 + 截断 + 留痕 + 契约字段 + 回归锁），
        剩余只是「用户可见层面的区分」，已降级为低优先（见待办段）
      · `#66` **契约类型来源拍板 + 接线层** —— **已完成**（`aa934ba` / `6169cd0`），标签已从「迁移」上剥离
      ★ 同时**改判了两条待办的真因**（`#111` 不是我方原推断；`#112` 症状已变）——详见待办段
- [x] **2026-09-28 引擎缺陷类别两条**（`#129` 及同批发现）：
      · **类BP** —— 属性选择器的值**未加引号**（jsoup 允许 / CSS 拒绝）⇒ 含冒号即
        `Invalid selector`；修法＝在 `selectJsoup`/`selectJsoupFrom`/`matchesAny` 统一点补引号
        （`quoteAttrValues` 迁入 jsoup-select 作单一实现）。📘哔哩轻小说搜索报错消失。提交 `63d1c9a`
      · **类BQ** —— jsoup `~=` 是**正则 find**（`AttributeWithValueMatching`），被我们当 CSS 空白分词
        ⇒ **静默空**；语料实测 **100 处 / 59 源**（89 处含正则元字符）。提交 `2713748`
      📂永久小说同一本书 A/B：`cover`/`summary`/`tags` 从无到有，`meta` 由 `{}` 变「最新章节」
- [x] **2026-09-28（第 22~27 批）**：书架三处调整（未读完整数字 / 修「复选框点击无反应」真因 `<label>` 双触发 /
      Add 反选 / 未开始画空槽）· 阅读界面选中菜单改为「松开鼠标才弹且贴选区上方」+ 修浮层被拖选误关 ·
      **字典窗**（尺寸减半 + 多 tab「点一个查一个」+ 排序撞号修复 + **结果渲染增强**：图片补全走代理 /
      链接新标签 / 发音按钮接管 / **笔顺 GIF 可播放** / 短文本不再冒充正文）·
      **阅读浮层「最大化」**（铺满界面，但正文与底部浮动条宽度逐像素不变；关闭时自动复原）
- [x] **docs 四区重构**（live/logs/archive/ref + 总索引 + 维护规范；6 份存量文档快照归档）
- [x] 类BM（URL 选项的**对象 `body` 被丢弃** ⇒ POST 无体 ⇒ 正文恒空，语料 6 源）、类BK（`ruleContent.content`
      为空不发请求）、类BL（Referer 两段阶梯）、类BN（`getSourceHeaders` 未绑 `source`）
- [x] 书架 5-1~5-5（进度条/未读角标、详情目录本地化、更新与管理模式、预缓存窗口）+ 分组全套
- [x] 阅读界面 4-1~4-5（图片加载态、浮动进度条、目录侧滑浮层、书签、字典）
- [x] `#115` 服务端 OOM（超大目录 6.19MB / 16124 元素 ⇒ `AnalyzeRule` 加实例级 DOM 缓存，峰值 4135MB→1288MB）
- [x] `#108` `java.setContent/getElements/...` RPC 化 · `#105` worker 4MB 上限（SAB 分片）· `#93` DOM 解析共享槽（−39%）

---

## 阻塞点 & 风险

| 类型 | 内容 | 影响 / 应对 |
|---|---|---|
| ~~待用户决断~~ **已决断** | `#141` 观看记录（`D1`）· `#142` 目录（`D2`）—— **用户 2026-09-28 均选 A「先不动」** | 阶段 1.4 **收尾结束**；两条移入 `backlog.md` §7（含「日后重启的前提」）。用户指定的四项 `#147`→`#143`→`#153`→`#156` **已全部走完**（2026-09-29） |
| **仍待用户答复（2 项，不挡开发）** | `D3` 工作区记忆陈旧副本是否清理 · `D4` 类BS `<js>` 缺口是否投入 | 见 `backlog.md` §6；都不阻塞当前顺序 |
| ~~需用户拍板~~ **已解除** | `#66` 契约类型来源：**已定＝加 `@yuedu/core` 依赖**，且早已落地（`aa934ba`） | **该项已关闭** |
| ~~安全暴露~~ **已修（`#154`）** | 服务端 CORS 曾是 `Access-Control-Allow-Origin: *` 且 `/api` 无鉴权 ⇒ **本机任意网页可读走用户数据与源登录信息**（服务端只绑 `127.0.0.1`，外网进不来） | 已收紧为白名单。前端全部走相对路径 `/api`（开发走 vite proxy、生产同源）⇒ **合法路径不受影响**。残余：为桌面离线页（`data:` URL）保留了 `Origin: null`，彻底去掉见 `#155` |
| **环境限制** | **本机 Node 起不了任何子进程**（`execFileSync('curl')` / `spawnSync` / 甚至 `cmd.exe` 都 `EBUSY`；而 bash 里 `curl` 是好的）⇒ **L1 的 `java.ajax` 恒返回空**，症状＝`[ajax:L1] ← 0 len=0` | 这不是站点问题、也不是引擎缺陷。判据：① bash 里 curl 能通 ② `[ajax:L1] ← 0 len=0`。**已被 `#159` 变成一条醒目的 warnOnce 留痕**（2026-09-29）；绕开办法＝让该源走 **worker 池**（worker 的 `java.ajax` 经 RPC 回宿主异步 fetch，不依赖 curl）⇒ `#158` |
| **代理陷阱** | 本机 `http_proxy` 指向沙箱代理：**curl 走代理、Node fetch 直连** | 「curl 能通」不能证明引擎能通；`/api/diag` 的 `env.proxyMismatch` 标此状态 |
| **站点侧不可控** | 域名失效 / 限频 / 验签变更 / DNS 污染（解析到 Facebook 等 IP） | 属「真不可达」，**不要记成回归**；归因必须走三步流程 |
| **后台进程回收** | 工具调用结束时后台进程常被回收（日志停在 listening，无崩溃栈） | 启动 + 探活/探针必须放在**同一次调用**里 |
| **数据层** | Phase 1.4 的**主体已完成**（书架/书签/分组已上服务端）；未迁的只剩设备项 | 跨设备同步对**设备项以外**的数据已可用；界面上的「离线 / 待同步」提示见 `#143` |

---

## 关键里程碑

| 里程碑 | 状态 |
|---|---|
| 引擎主干可用（search→detail→toc→content 全链路） | ✅ 目录 100% / 正文 87% |
| **Phase 0 回归门禁通过** | ✅ 2026-09-21（`--diff post7` 转好 56 / 回归 12，**零代码回归**） |
| 阅读界面 4-1~4-5 + 书架 5-1~5-5 落地 | ✅ 2026-09-26 ~ 09-28 |
| Phase 1 · 用户数据上服务端 | ✅ **收尾（2026-09-28）**：3 个实体已上服务端 + 同步策略统一；剩 2 项用户决断「先不动」⇒ 移入 `backlog.md` §7 |
| 交付合规（GPL-3.0 + 发布版不含源） | ✅ **已做并已有自检**：`LICENSE`/`NOTICE.md` + `YUEDU_RELEASE=1` 打包开关 + **`pnpm check:release`**（`#153`，首跑抓到旧包里 477 个源） |
| Phase 3 · 主题与个性化（含 `#130`） | ⏳ 未开工（`#145`，用户已拍板「等 Phase 3」） |

> 完整历史快照查看 `../archive/` 目录；变更记录看 `../logs/agent-changelog-YYYYMM.md`；
> 批次明细（第 1~23 批）见 `../archive/handover-changelog-20260928.md`；
> **待办与编号见 [`backlog.md`](backlog.md)**。
- 2026-09-30：**`#163` 界面主题 + 封面配置交付**（契约 `UiThemeConfig`/`UiCoverConfig` · 日/夜双槽 · 命名主题增删另存 · 壁纸 · 封面组件收口 12 处渲染点）。端到端 **36/36** · web 单测 **84/84**。**下一项＝`#164`**（阅读样式全面化 + 每本覆盖）。
- 2026-09-30：**`#163` 实测修正交付**（侧栏漏码根因=注释写进开标签内部 / 主页 hero 写死深色改主题派生 / 界面主题改下拉 / 阅读工具栏去重复入口）⇒ `bb9ab3d`。**登记 `#165`（书架直删按钮）/ `#166`（源置顶置底）**。**下一项＝`#164`**。
- 2026-09-30：**`#164` 阅读样式全面化 + 每本覆盖**（25 项契约 + `READ_STYLE_KEYS` 34 + `SCHEMA_VERSION` 3 + 共用组件 `ReadStylePanel.vue`）⇒ `4a86c74`；端到端 **24/24**。
- 2026-09-30：**`#165` 书架移除无确认的 ✕ 直删按钮** ⇒ `dfeb8be`；**`#166` 源置顶 / 置底**（改上游 `customOrder`，未新增字段）⇒ `e39aa13`，探针 17/17。
- 2026-09-30：**`#144` 之一 —— 用户全局净化（替换）规则接上**（契约与端点本就有，缺的是**界面 + 引擎应用点**：`useReplaceRule` 此前全仓无人读）。内核 `utils/replace-rules.ts`（单测 **10/10**）+ 设置页「净化」分区 + 阅读正文/标题应用（`reader.ts` 的 `purify()` 唯一入口，**缓存存的仍是原文**）。端到端 `scripts/probe-144-replace-rules.mjs` **16/16**（防空转三连：停用=原文 → 启用=替换 → 关全局开关=回到原文）。⏸ **`#144` 剩 `read-records`（阅读时长上报）**。
- 2026-09-30：★ 补记 —— 上一轮登记的 **`#167`**（登录窗口测试全量跑失败）本轮复跑 **26/26 全绿** ⇒ 确认是 **flaky**（单跑通过是假通过）；**登记保留**，修法方向见 `backlog.md` §4。
