# 外部项目能力汇总（7 项目 · 14 份报告）

> 2026-11-06 · 汇总 `tmp/` 下 7 个外部项目的「概览 + 深挖」共 14 份报告。
> 本文**按「同一件事」合并**，不按项目并列；每条只出现一次，来源列注明由哪几个项目提出。
> 原始报告只读不改，路径见 §7。本文件放 `docs/ref/`：它是跨项目参考结论，不是待办清单，
> 不进 `docs/live/backlog.md`（避免占 7500 字限额），也不占用 rounds 轮次号。

---

## 0. 口径与读法

- **「解决我们的缺口」必须是本仓可指认的文件/行为**，已逐条对照源码；报告里说「我们缺」但实际已有的，已在 §4 标为「已有对等」。
- **许可三态**：`可移植`（许可兼容，可拷代码）· `参考设计`（可读思路、独立实现，不拷代码）· `禁止`（许可缺失/未核实，只能重思想，任何源码都不得粘贴）。
- **改动面**：S（≤1 天、单层）· M（跨 1~2 层、需回归）· L（跨端 + 迁移/新契约）。
- **拍板**：产品/默认值/合规取舍，需用户回答；纯技术修复不列。
- 条目数：**可直接做 9 条 · 需拍板 29 条 · 不做 17 条**。

---

## 1. 三档总览

| 档 | 条数 | 一句话 |
|---|---|---|
| **可直接做** | 9 | 都是「修一个明确缺陷 / 补一个无争议小能力」，不改默认行为、不需要产品决策 |
| **需拍板** | 29 | 涉及新表/新页面、默认开关、跨源请求、第三方正文外发、架构改动 |
| **不做** | 17 | 已有对等、许可风险、或平台/架构冲突；每条写明理由与我们的对等实现 |

跨项目重复最集中的三件事（已各合并为一条）：

1. **阅读统计**：AbyssReader（评估 L114-126、深挖 L24-120）、EdgeNovel（评估 L114-124、深挖 L444）、reader（评估 L164-173、深挖 L152-167）、轻页（评估 L181-197、深挖 L173-214）、MoRead（评估 L130-135、深挖 L173-212）——**五个项目都提**，合并为 §3-B1。
2. **图片缓存/缓存治理**：AbyssReader 评估 L113-139 与深挖 L313-339 **两次提到**，合并为 §3-B5。
3. **HTTP TTS / 在线朗读**：reader（深挖 L36-118）、轻页（评估 L167-179）、EdgeNovel（评估 L158-170）、歌词项目（深挖 L310-320）——**四个项目都提**，合并为 §3-B2。

---

## 2. 可直接做（9 条，不需拍板）

| # | 能力 | 解决我们的哪个缺口（本仓证据） | 来源（项目·报告·行号） | 许可 | 面 | 收益 | 风险 |
|---|---|---|---|---|---|---|---|
| D1 | 章节错误文案不入缓存 | `apps/web/src/utils/chapter-cache.ts:93` 写入前无判据；只有事后手动刷新 `ReaderOverlay.vue:1100` | AbyssReader·深挖 L264-286、L374 | 可移植（GPL-3.0） | S | 空章/错误页不再被缓存反复命中 | 极低（精确文案集合，不做长度启发式） |
| D2 | 图片解密标准参数 `decode{}`（`ivPrefixBytes`/`keyEncoding`） | `packages/engine-legado/src/engine.ts:5166-5189`（`:5171` 只取字符串脚本）；`packages/core/src/selector/image-bytes.ts` 只有 JS 绑定 | 轻页·评估 L225-231、深挖 L273-319 | 可移植（GPL-3.0） | S-M | 长尾加密图不再静默乱码 | 必须在服务端 `node:crypto` 执行，key 不下发；CPU 开销随图片数上升 |
| D3 | 阅读页右键菜单 | `apps/web/src/components/ReaderOverlay.vue` 无 `contextmenu` 绑定，全仓无 ContextMenu 组件 | reader·评估 L182-187、深挖 L169-177 | 可移植（MIT） | S | 复制/搜索/加书签就地完成 | webDoc iframe 需 postMessage 桥；与浏览器默认菜单冲突，需 `preventDefault` |
| D4 | F11 全屏 IPC | `apps/desktop` 无 `setFullScreen`/菜单 role（grep 0）；Web 侧只有 Fullscreen API | MoRead·评估 L159-163、深挖 L297-301 | 可移植（MIT） | S | 桌面端 F11 符合习惯 | 与 `autoHideMenuBar` 组合需实机验证 |
| D5 | 书源导入字节级进度 + 失败重试 | `apps/server/src/index.ts:3097` import-preview / `:3125` import 已有预览与去重，缺进度事件与重试 | Legado-WP·评估 L187-191、深挖 L172-197 | 参考设计（无 LICENSE） | S | 大合集导入不再「假死」 | 新增流式端点须保持既有协议不变；重试需幂等 |
| D6 | 自适应限速 Pacer（429 识别 + 退避 + `concurrentRate` 下限） | `apps/web/src/utils/download-manager.ts` 全文无 429/退避/信号量 | EdgeNovel·深挖 L209-225、L442 | 禁止（仅思路，独立实现） | S | 批量下载少封站、成功率上升 | 退避过久会拖慢整本；只对下载器生效 |
| D7 | 歌词「同下标换文本」重绘 | `apps/web/src/desktop.ts:312-316` watch 只含 `sentences.length`，换章句数相同则沿用旧章文本 | 歌词·深挖 L348、L479 | 可移植（GPL-3.0） | S | 修陈旧歌词（换章后仍显示旧句） | 无（改为同时看文本指纹） |
| D8 | 悬停/点击呼出工具栏 | 只有 `HoverTip.vue` 文字提示，无「移入才出/移出隐藏」工具栏 | reader·评估 L233-239、深挖 L236（**深挖误列为我们已有，实为缺口**） | 参考设计（MIT） | S | 正文不被工具栏占位 | 触摸态与迷你态需另定；与现有折叠入口合并 |
| D9 | 自动滚动阅读 | `ReaderOverlay.vue` 无 `autoScroll`；仅 `ReadAloudBar.vue:283` 的朗读跟随 | reader·评估 L175-180、深挖 L236（同上误判） | 参考设计（MIT） | S | 解放双手，默认关 | 与分页/朗读互斥；用户滚动即停 |

> D8/D9 依据：reader 深挖 L236 把这两项列进「我们已有」，但 reader 评估 L16/L233-239 与 grep 结果相反——按真实缺口处理。

---

## 3. 需拍板（29 条）

> 「拍板问题」即为要拿去问用户的原文；建议值写在括号里。

### B1. 阅读统计日表与看板（5 个项目都提）

| 项 | 内容 |
|---|---|
| 缺口 | 只有按书累计：`apps/server/src/index.ts:2399` read-records、`:2412` read-time；`packages/core/src/user-store/sqlite.ts:273-280` 仅累计；`apps/web/src/utils/read-time.ts:31-45` pending 只存毫秒；无日桶、无统计页 |
| 来源 | AbyssReader·评估 L114-126、深挖 L24-120；EdgeNovel·评估 L114-124、深挖 L444；reader·评估 L164-173、深挖 L152-167；轻页·评估 L181-197、深挖 L173-214；MoRead·评估 L130-135、深挖 L173-212 |
| 许可 | 可移植（reader MIT / 轻页 GPL / MoRead MIT）；EdgeNovel 的 30s 窗口算法仅思路（禁止） |
| 面 | M（日表/本地日桶 + 看板页 + 埋点） |
| 收益 | 已有数据第一次可见；正反馈与留存 |
| 风险 | 历史不可回填；时区/跨午夜；阅读与朗读双计时；本地日桶会被清缓存 |
| 拍板 | ①走**服务端日表迁移**（`SCHEMA_VERSION=6→7`）还是**前端本地日桶**（不改表）？②连续天数门槛 `sec>60` 是否采用？③自动阅读/听书是否计入？④旧累计值是否保留为「历史总额」？ |

### B2. 在线朗读：HttpTTS 引擎 + 缓冲流 + 双音色（4 个项目都提）

| 项 | 内容 |
|---|---|
| 缺口 | `apps/web/src/stores/read-aloud.ts:42-63` 只有 Web Speech；`ReadAloudBar.vue:87-105` 直接读 `speechSynthesis.getVoices()`；无第三方引擎、无缓冲、无双音色 |
| 来源 | reader·评估 L148-162、深挖 L36-136；轻页·评估 L167-179、深挖 L323-339；EdgeNovel·评估 L158-170、深挖 L300-348；歌词·深挖 L310-320 |
| 许可 | 可移植（reader MIT、轻页 GPL-3.0）；EdgeNovel 的 OpenAI 兼容 TTS 仅思路；Edge/微软演示 TTS 属第三方 ToS，**不做** |
| 面 | L（服务端 600-800 行 + core 契约/迁移 + Web 400 行） |
| 收益 | 系统机械音升级为第三方音色/双音色；接入 Legado `HttpTTS` JSON 生态 |
| 风险 | 必须服务端代理（CORS/Cookie/字符集）；正文外发隐私；`@js:` 在服务端执行的安全边界；引擎 Key 不得进备份 ZIP |
| 拍板 | ①做不做（建议做）？②默认是否关（建议关，用户自选引擎）？③是否允许 `@js:` 形态（建议允许但默认折叠）？④双音色是否 A1 稳定后再上、默认关？ |
| 落地 | `#820`/`#822` 单音色内核 + UI；`#821` 双音色（一引擎主/副两槽 + 全局主/副切换）：**已实现 · 默认关 · 观察中**（A1 连续 4 天无错后默认启用）；字段映射与实测见 `rounds/2026-11-07-10` |

### B3. 有声书离线下载（直链续传 / HLS / AES-128）

| 项 | 内容 |
|---|---|
| 缺口 | `apps/web/src/stores/downloads.ts` 只缓存章节正文；`AudioPlayer.vue` 纯流播；`apps/server/src/hls.ts:53` 只重写播放列表；无 `audio_offline_files` 表 |
| 来源 | 轻页·评估 L149-165、深挖 L61-170 |
| 许可 | 可移植（GPL-3.0） |
| 面 | L（约 900-1200 行 + 迁移） |
| 收益 | 断网可听；服务端实现两端共享 |
| 风险 | 版权/磁盘膨胀/密钥外泄；DRM（SAMPLE-AES）必须显式拒绝 |
| 拍板 | ①是否做？②是否自动「边听边下」？③容量上限（建议 2GB）？④是否允许蜂窝网络下载？ |

### B4. 跨源缺章补齐

| 项 | 内容 |
|---|---|
| 缺口 | `apps/web/src/utils/download-manager.ts:16-18` 单源（CH_CONCURRENCY=3/MAX_RETRY=3）；`DownloadsView.vue:3` 单源整本；`SourceSwitchDialog` 只整本换源 |
| 来源 | EdgeNovel·评估 L125-136、L254-258；深挖 L171-257 |
| 许可 | 禁止（仅思路，独立实现） |
| 面 | L（章节匹配 + 下载器改造 + UI） |
| 收益 | 直击 Legado 用户最痛的「缺章/断章」 |
| 风险 | 错章；跨源请求量与站点合规；探测放大请求 |
| 拍板 | ①是否允许为补章访问其他源？②补章失败时是否保留占位并标注来源？③是否需要用户逐章确认？ |

### B5. 图片磁盘缓存 + 分类缓存治理（AbyssReader 两次提到，合并）

| 项 | 内容 |
|---|---|
| 缺口 | 图片只走一次性 `/api/proxy`（`apps/server/src/index.ts:6054`），无跨请求落盘/预取；设置页只有「预缓存章数」`SettingsView.vue:1583-1602` 与「清空全部」`:1685-1692`；无配额/LRU |
| 来源 | AbyssReader·评估 L113-139、L188-225；深挖 L313-339（同一事项两处） |
| 许可 | 可移植（GPL-3.0） |
| 面 | M（服务端缓存模块 + 驱逐 + 设置页） |
| 收益 | 翻页不回源、防盗链图稳定；缓存可解释、可按类清理 |
| 风险 | 磁盘增长、3 并发压源站、误删/竞态 |
| 拍板 | ①六类缓存（封面/目录/正文/漫画/图片/本地书）的**条数与字节配额**是否照 300/50MB、200/20MB、200/50MB、1000/150MB、500/100MB、50/30MB？②总上限 200MB？③先只做「统计 + 手动清理」再上自动驱逐？ |

### B6. 书源体检升级：可中止 + 五态 + 质量分（3 个项目合并）

| 项 | 内容 |
|---|---|
| 缺口 | `SourceManagerView.vue:292` 前端串行 20 条、`:302` alert、无取消；`apps/server/src/index.ts:4368/4383` 有 job 无 cancel；源状态只有布尔；`packages/core/src/contract/types.ts:105-124` 无 quality 字段 |
| 来源 | reader·评估 L189-198、深挖 L189-197；轻页·评估 L233-243、深挖 L218-269；MoRead·评估 L139-144、深挖 L216-259 |
| 许可 | 可移植（reader MIT、轻页 GPL、MoRead MIT） |
| 面 | M（批量 job + 中止 + 五态 + 质量列） |
| 收益 | 敢全库校验、少误删好源；源多时换源更准 |
| 风险 | 五态判定靠中文提示启发式；取消后落库一致性；质量分误判会放大坏源 |
| 拍板 | ①「可中止 + 五态 + 质量分」一次改造还是分两次？②质量分是否影响搜索/换源排序（建议先只展示一轮）？③`dead` 源 3 天跳过？ |

### B7. 备份体系：原子写+自愈 / 升级前快照 / 手机 Legado zip / WebDAV 轮转

| 项 | 内容 |
|---|---|
| 缺口 | `apps/server/src/index.ts:3259-3261` 只有 tmp+rename；书架/源/书签无统一 `atomicWriteJson` 与 `.bak` 自愈；`backup-build.ts:370-377` 明确拒绝手机端 zip；`webdav-backup.ts:154/174/183/192` 只列不删 |
| 来源 | Legado-WP·评估 L181-185、深挖 L142-168；EdgeNovel·评估 L150-156、深挖 L123-168；MoRead·评估 L114-121、L146-150、深挖 L20-101、L263-289 |
| 许可 | 参考设计（Legado-WP 无 LICENSE；EdgeNovel 禁止）；MoRead 可移植（MIT） |
| 面 | S-M（每项独立） |
| 收益 | 断电不丢书架；迁移手机备份；网盘不无限增长 |
| 风险 | 并发写需串行；手机 zip 的 `overwrite` 是置值语义，误用删数据；轮转误删 |
| 拍板 | ①是否保留 `.bak` 代？②升级前自动快照保留 3 份、是否加密？③手机 zip 导入默认「合并」还是「覆盖」？④WebDAV 保留份数（建议 10）？ |

### B8. 常亮与自动阅读

| 项 | 内容 |
|---|---|
| 缺口 | 全仓无 `wakeLock`/`powerSaveBlocker`（grep 0）；`ReaderOverlay.vue:460 turnPage`、`:470 nextChapterPastEnd` 齐全但无 autoRead；TTS 在 `read-aloud.ts:264/445` |
| 来源 | Legado-WP·评估 L137-154、深挖 L22-77；reader·评估 L175-180；歌词·深挖 L303-308、L436-443 |
| 许可 | 参考设计（Legado-WP 无 LICENSE、歌词 GPL） |
| 面 | S（常亮）+ M（自动翻页） |
| 收益 | 长章不被休眠打断；躺读刚需 |
| 风险 | Web 局域网 http 静默失效；自动翻页与 TTS 双翻；跨章 `busy` 停顿；耗电 |
| 拍板 | ①常亮默认开/关（建议关）？②自动翻页档位 4/8/12 秒？③自动阅读是否计入阅读时长？④与 TTS 是否强制互斥？ |

### B9. 同名书「探活择优」

| 项 | 内容 |
|---|---|
| 缺口 | 同名归并**已有**（`apps/web/src/utils/search-merge.ts:8-9,51-53` + `stores/search.ts:103-108`）；缺「候选探活后一键择优」 |
| 来源 | Legado-WP·评估 L158-163、深挖 L81-111 |
| 许可 | 参考设计（无 LICENSE） |
| 面 | M-L（服务端探活 + SSE `merged` 事件） |
| 收益 | 省去逐源试错 |
| 风险 | 只按耗时选会选中残缺/带广告源；探活放大请求 |
| 拍板 | ①归一化强度（是否繁简折叠、去空格标点）？②是否默认合并？③排序按「质量+门槛」还是「耗时」？ |

### B10. 歌词：从可见处起播 + 跟随解耦

| 项 | 内容 |
|---|---|
| 缺口 | `read-aloud.ts:365-385` 恒从首句；`locateSentence` 仅 import 未调用（`read-aloud.ts:33`、`read-aloud-core.ts:152`）；`read-aloud.ts:463-466` 只有布尔 `followPosition`；`ReaderOverlay.vue:3220-3247` 每句强制回滚；翻页 watch `rebuild()+index=0`（`read-aloud.ts:494-506`） |
| 来源 | 歌词·深挖 L89-123、L345-358、L409-434 |
| 许可 | 可移植（GPL-3.0） |
| 面 | S-M（起播）+ M（解耦） |
| 收益 | 滚到第 30 段即从该段读；滚走看注释不被拽回 |
| 风险 | 取错段/空段标题；程序滚动与用户滚动难区分 |
| 拍板 | ①默认起点「当前可见句」还是「章首」（建议可见句）？②自动脱离是滚动停止立即，还是 500ms 防抖？③翻页时是否默认停止跟随？ |

### B11. 歌词：3 行省略 + 窗高 + 浮条自动隐藏

| 项 | 内容 |
|---|---|
| 缺口 | `lyrics.html:49` nowrap+ellipsis 恒 1 行；窗 720×180（`desktop-lib.js:429`）；`ReadAloudBar.vue` 无自动隐藏/左右停靠 |
| 来源 | 歌词·深挖 L236-253、L349、L362、L418-425 |
| 许可 | 可移植（布局参数） |
| 面 | S（3 行/窗高）+ M（浮条） |
| 收益 | 长句可读；少挡正文 |
| 风险 | 高度改动导致 y 偏移、按钮压字；与现有折叠做两套入口 |
| 拍板 | ①窗高固定 220 还是两档？②是否加自动隐藏/停靠，并与现有「折叠」合并成一个入口？ |

### B12. 歌词：语音章节与可见章节解耦

| 项 | 内容 |
|---|---|
| 缺口 | 自动续章恒 `openChapter`，语音读 `reader.displayParagraphs`（`read-aloud.ts:422-446`、`:494-506`） |
| 来源 | 歌词·深挖 L356、L456、L471 |
| 许可 | 参考设计（架构） |
| 面 | L（独立「语音章节文本」缓存 + 重接续章/章节停） |
| 收益 | 边听边翻别章 |
| 风险 | 与分页/高亮漂移 |
| 拍板 | 「边听边翻别的章节」是否核心场景？若否，先只做 B10。 |

### B13. 歌词：系统媒体会话/托盘控朗读

| 项 | 内容 |
|---|---|
| 缺口 | `mediaSession` 未接朗读（`apps/web/src/stores/audio.ts:590/627/708` 只用于听书）；托盘菜单无朗读命令（`apps/desktop/main.js:369+`） |
| 来源 | 歌词·深挖 L322-327、L361 |
| 许可 | 参考设计（GPL） |
| 面 | M |
| 收益 | 媒体键暂停/上下句 |
| 风险 | Web Speech 能否触发 Chromium 媒体会话需实测 |
| 拍板 | 媒体键语义：只控播放/暂停，还是也控上下句？ |

### B14. 歌词：音频输出设备变化即暂停

| 项 | 内容 |
|---|---|
| 缺口 | 全仓无 `devicechange` 监听 |
| 来源 | 歌词·评估 L172、深挖 L329-333、L445-452 |
| 许可 | 参考设计 |
| 面 | S |
| 收益 | 拔耳机不突然外放 |
| 风险 | 启发式误判（切换设备即停） |
| 拍板 | 默认开还是关（建议开，300ms 防抖）？ |

### B15. 歌词：OLED 纯黑模式

| 项 | 内容 |
|---|---|
| 缺口 | 正文夜间 `#000` 已有，壳层非纯黑、无 OLED 模式（`apps/web/src/utils/ui-theme.ts`） |
| 来源 | 歌词·评估 L307-322、深挖 L268-279 |
| 许可 | 参考设计（不可拷 `--el-*`） |
| 面 | M（`--ui-*`/`--bg-*` 体系重写） |
| 收益 | OLED 省电、夜间观感 |
| 风险 | 边框/分割线消失 |
| 拍板 | 是否作为第 5 套主题模式？ |

### B16. 歌词窗 PC 交互：点击穿透 + 暂停变暗

| 项 | 内容 |
|---|---|
| 缺口 | 无 `setIgnoreMouseEvents`；整窗 `-webkit-app-region: drag`（`lyrics.html:44`）；暂停即隐藏（`desktop-lib.js:523-532`） |
| 来源 | 歌词·评估 L237-242、深挖 L157-169、L226-229 |
| 许可 | 参考设计 |
| 面 | S-M |
| 收益 | 不挡下层；暂停后仍能恢复 |
| 风险 | Windows 悬停需实机验证；变暗会打扰 |
| 拍板 | 暂停时「变暗」还是「隐藏」（二选一）？点击穿透是否默认开？ |

### B17. 歌词 Web 端 Document PiP 降级

| 项 | 内容 |
|---|---|
| 缺口 | Web 无歌词入口 |
| 来源 | 歌词·评估 L269-285 |
| 许可 | 参考设计 |
| 面 | M |
| 收益 | 浏览器也能置顶小窗 |
| 风险 | 仅 Chromium；位置不可持久化 |
| 拍板 | 是否做 Web 端（还是只保桌面端）？ |

### B18. 迷你置顶小窗（Electron）

| 项 | 内容 |
|---|---|
| 缺口 | `apps/desktop/main.js:207-325` 只有歌词置顶窗；Web 无 `mini` 布局分支 |
| 来源 | reader·评估 L138-146、深挖 L138-150 |
| 许可 | 可移植（MIT） |
| 面 | M（desktop 200+ / web 150+） |
| 收益 | 边看资料边读书 |
| 风险 | 最小尺寸/setBounds 顺序、双窗实例 |
| 拍板 | 「单窗口变形」还是「独立小窗」？ |

### B19. 隐私书架

| 项 | 内容 |
|---|---|
| 缺口 | `sqlite.ts` 的 `BOOK_COLUMNS:300-305` 无 `isPrivate`；无 `/private` 路由 |
| 来源 | 轻页·评估 L199-208、深挖 L343-372 |
| 许可 | 可移植（GPL-3.0） |
| 面 | M |
| 收益 | 共享电脑防随手翻 |
| 风险 | **只是隐藏不是加密**；搜索/历史/统计需服务端过滤，否则漏书名 |
| 拍板 | 是否接受「本地口令门 + 仅隐藏」而非加密？ |

### B20. OPDS / WebDAV 书库浏览

| 项 | 内容 |
|---|---|
| 缺口 | `apps/server/src/webdav-sync.ts`、`webdav-backup.ts` 仅备份同步；无 PROPFIND/OPDS |
| 来源 | 轻页·评估 L210-216、深挖 L376-405 |
| 许可 | 可移植（GPL-3.0） |
| 面 | M-L |
| 收益 | NAS/Calibre 用户直连入库 |
| 风险 | Digest 自实现、207 XML、凭据保管 |
| 拍板 | 是否做？先 OPDS 还是先 WebDAV 浏览？ |

### B21. 远程书源订阅

| 项 | 内容 |
|---|---|
| 缺口 | 仅 `AddByUrlDialog.vue` 一次性导入；`ImportSourcesDialog.vue:6-8` 已有差异预览但无订阅/更新 |
| 来源 | reader·评估 L200-206、深挖 L179-187 |
| 许可 | 可移植（MIT） |
| 面 | M（约 250 行） |
| 收益 | 源更新一键复更 |
| 风险 | 投毒/`@js` 自动启用；盲覆盖 |
| 拍板 | 是否强制预览、只更新不新增？ |

### B22. 跨源封面候选搜索

| 项 | 内容 |
|---|---|
| 缺口 | `apps/web/src/components/CoverEditorDialog.vue:5-8` 仅上传/填 URL/清除 |
| 来源 | AbyssReader·深挖 L289-309 |
| 许可 | 可移植（GPL-3.0） |
| 面 | M |
| 收益 | 解决封面糊/缺图 |
| 风险 | 同名不同书选错 |
| 拍板 | 是否愿意为封面多打几个源？ |

### B23. `reSegment` + `removeSameTitle` 段落重排

| 项 | 内容 |
|---|---|
| 缺口 | 契约字段沉睡：`packages/core/src/contract/user-data.ts:175`（默认 `:365` false），全仓 grep 仅 contract+test 命中，开关无效果 |
| 来源 | AbyssReader·深挖 L230-261、L375 |
| 许可 | 可移植（GPL-3.0） |
| 面 | M |
| 收益 | 拆「一段到底」；去重复标题 |
| 风险 | 段落边界变化使高亮/书签偏移漂移（`apps/web/src/utils/chapter-text.ts:46`、`:72`） |
| 拍板 | 默认开还是关？旧书偏移如何兼容（重定位/指纹）？ |

### B24. TXT 硬换行修复

| 项 | 内容 |
|---|---|
| 缺口 | `packages/core/src/local-book/txt.ts:415` parseTxt、`:449` 明确「换行原样保留，按行渲染」 ⇒ 老 TXT 参差短行 |
| 来源 | EdgeNovel·评估 L214-222、深挖 L351-385 |
| 许可 | 禁止（仅思路） |
| 面 | M |
| 收益 | 老书体验立竿见影 |
| 风险 | 诗歌/引文误合并；旧书偏移需迁移 |
| 拍板 | 默认开关？旧书是否自动迁移（可回退）？ |

### B25. 规则式人物/关系/节奏分析

| 项 | 内容 |
|---|---|
| 缺口 | `packages/core/src` 无 pace/cast 业务实现；详情页无人物表 |
| 来源 | EdgeNovel·评估 L137-148、深挖 L260-296 |
| 许可 | 禁止（仅思路） |
| 面 | L |
| 收益 | 零模型、可解释 |
| 风险 | 误判/重名；词表需自标定 |
| 拍板 | 是否作为产品级能力立项（还是只做实验页）？ |

### B26. 拖拽本地书导入

| 项 | 内容 |
|---|---|
| 缺口 | `ShelfView.vue:567,583-589` 只有按钮 + file input；`App.vue` 无 drop（grep 0） |
| 来源 | MoRead·评估 L123-128、深挖 L105-138 |
| 许可 | 可移植（MIT） |
| 面 | S |
| 收益 | 少一步点选 |
| 风险 | 与阅读页拖选冲突；需 `webUtils.getPathForFile`（`preload.js:22`） |
| 拍板 | 阅读页内也允许拖入换书，还是只在书架页？ |

### B27. 任务栏角标（未读数）

| 项 | 内容 |
|---|---|
| 缺口 | `apps/desktop` 无 `setBadgeCount/setOverlayIcon/setAppUserModelId`（仅测试桩）；未读数已有 `ShelfView.vue:347` |
| 来源 | Legado-WP·评估 L165-172、深挖 L114-138 |
| 许可 | 参考设计（无 LICENSE） |
| 面 | S |
| 收益 | 最小化后有感知 |
| 风险 | 开发态 AUMID 不生效，须 overlay 兜底；关窗后前端不刷新 |
| 拍板 | ~~数字 / 红点 / 兼有？~~ **用户决定不做**，理由：书架已有未读数字（2026-11-07）。 |

### B28. 扫码导入书源

| 项 | 内容 |
|---|---|
| 缺口 | `ImportSourcesDialog.vue:318-326` 仅拖拽/文件；`legado://` 深链已有 |
| 来源 | Legado-WP·评估 L174-179、深挖 L201-222 |
| 许可 | 参考设计（无 LICENSE） |
| 面 | M |
| 收益 | 手机分享到 PC |
| 风险 | `BarcodeDetector` 部分机型不可用，需降级 |
| 拍板 | 场景是否够强、是否做（建议先不做）？ |

### B29. 歌词更新检查（结论冲突）

| 项 | 内容 |
|---|---|
| 缺口 | portable exe 无 `electron-updater`（`apps/desktop/package.json:11/59-67`） |
| 来源 | 歌词·评估 L324-343（建议做提示版 v1）；深挖 C10 L379（建议不做） |
| 许可 | 参考设计 |
| 面 | S-M |
| 收益 | 提醒新版本 |
| 风险 | 清单劫持，必须 SHA-256；portable 静默更新不可行 |
| 拍板 | 只做「提示 + 跳转下载」v1，还是完全不做？ |

---

## 4. 不做（17 条，含理由与我们的对等实现）

| # | 能力 | 理由 | 我们的对等 / 说明 |
|---|---|---|---|
| N1 | EdgeNovel 任何代码/注释/文案/词表/资源 | **许可风险**：无 LICENSE，README:88 明确不授权 | 全部只能独立重实现思路 |
| N2 | EdgeNovel：本地小模型 / AI 封面 / 优书网 / 移动 AI 调度 / 情绪图 / 卷曲翻页 / 其规则引擎 | **许可风险 + 架构冲突**（模型/GPU/第三方登录） | `packages/core/src/selector/` 更强；`ReaderOverlay.vue` 已有仿真翻页近似 |
| N3 | 移动端保活（静音 WAV/前台服务）、Android 歌词平台机制（overlay 权限/通知栏/唤醒锁） | **架构冲突**（无移动端） | 桌面已有 `main.js:294/870` 保活 |
| N4 | AbyssReader 的 Deno Core V8 沙箱替换 | **架构冲突**（需 Rust sidecar，回归不可控） | `packages/core/src/sandbox/worker-pool.ts` |
| N5 | AbyssReader 的 EPUB 原版 XHTML/iframe 保真 | **架构冲突**（与段落/高亮/分页/TTS 模型冲突） | `packages/core/src/local-book/epub.ts:641` + `/api/local-books/asset` |
| N6 | AbyssReader 侧栏动画 / 多窗口对照 / OS keyring / 调试助手整包 / 源测试回写注释 | **架构冲突 + 已有对等** | 单 server 单会话；`safeStorage`；源医生 `/api/doctor/inspect` |
| N7 | Legado-WP：Jint/AngleSharp 引擎、相机键翻页、Live Tile 原样、1000 源上限、「耗时最短即最优」、无 UI 常亮 | **已有对等 + 架构冲突** | `packages/engine-legado`；`ReaderOverlay.vue:3444/3451` 键盘翻页；任务栏角标替代 Live Tile |
| N8 | MoRead：自绘无边框标题栏、网页嗅探、子集规则引擎、JS 分页替换 CSS 多栏、IndexedDB + 自填代理、为对齐升级 Electron 45 | **已有对等 / 架构冲突** | 原生标题栏；规则工坊 + 站点探查 + InAppBrowser；`:4268` CSS 多栏分页 |
| N9 | reader：Tauri/Rust 外壳整体移植、Edge TTS、微软演示 TTS、echarts、订阅盲 upsert | **架构冲突 + 许可/ToS 风险 + 已有对等** | Node server + Electron；`ImportSourcesDialog.vue` 差异预览；统计图用 CSS/SVG 自绘 |
| N10 | 轻页：漫画 AI 超分/着色/翻译/OCR、MiMo 多角色朗读、ReaderV2 排版引擎、HarmonyOS 系统能力（眼动/碰一碰/接续/AVSession/光感/震感）、原生书源格式 + QuickJS、`.qytheme`、局域网阅读+密码 | **许可风险 + 架构冲突**（私有子模块/会员密钥/原生度量） | 自有 CSS 主题；server 只监听 127.0.0.1；`engine-legado` 兼容路线 |
| N11 | 轻页「按精确主机信任证书」 | **架构冲突**：会把显式单次风险变长期隐式信任 | `apps/server/src/index.ts:4816-4822` 按源 `allowInsecureTls` + 二次确认 |
| N12 | 歌词：主题/`--el-*` 整包拷贝、正文逐字着色、共存包名、Web 系统级悬浮、静默自动更新、按页朗读 | **许可风险 + 架构冲突** | `--ui-*`/`--bg-*` 自有体系；句级 `Intl.Segmenter`；连续滚动无稳定「页」 |
| N13 | `reader/vendor/pdf-extract`（GBK CMap 补丁） | **许可风险**：Cargo.toml 自报 MIT 但无 LICENSE 全文，离线无法核实 | 本仓 PDF 走自有解析链，本阶段不动 |
| N14 | EdgeNovel 的 Job Object 子进程回收 | **架构冲突 + 许可风险**（Windows 内核 API） | `browser-session.ts:1015-1034` taskkill 兜底 + `batch-child.ts` |
| N15 | 分页引擎替换 / 分页 key「整体重写」 | **已有对等 + 回归风险** | `ReaderOverlay.vue:4268` CSS 多栏稳定；只允许局部增量校验 |
| N16 | 通用 HTTP Client 池（AbyssReader `network/http.rs`） | **架构冲突**：牵涉整个网络层，收益仅高频同域 | curl 兜底 `packages/core/src/selector/js.ts:17`；列观察项，不立项 |
| N17 | 自动备份 tick「休眠补漏」 | **已有对等/待核对**（报告为条件句） | 先核对现有自动备份策略，不为未证实的缺陷立项 |

---

## 5. 建议路线（三批，按依赖排序）

> 顺序原则：**先补能力缺口 → 再补体验 → 最后碰架构**。每批内部按「收益/改动面」排序；批次之间只有下列显式依赖。

### 第一批：能力缺口（数据与引擎）

1. **阅读统计日表 + 看板**（B1）——先定「服务端日表 vs 本地日桶」。
2. **图片磁盘缓存 + 分类治理**（B5）——**必须一次做**：同一缓存层，分两次会重复改 `/api/proxy`。
3. **书源体检升级**（B6）——可中止与五态一次；质量分先「只展示」。
4. **在线朗读 HttpTTS + 缓冲流**（B2）——双音色（B2④）在此批末或下一批。
5. **零散修复**：D1、D2、D5、D6、D9（全是 S/M，随第一批顺手）。

### 第二批：体验（阅读与歌词）

1. **阅读体验包**：B8 常亮/自动翻页 → D8 悬停工具栏 → D3 右键菜单 → D4 F11 → B18 迷你窗。
2. **歌词体验包**：D7 → B10 起播/跟随 → B11 3 行/窗高/浮条 → B14 设备暂停 → B16 PC 交互 → B15 OLED。
3. **轻量入口**：B26 拖拽、B27 角标、B21 订阅、B7 备份轮转。

依赖：B11 的窗高与 `clampLyricsBounds`（`desktop-lib.js:535-562`）联动；B16 依赖 B11 的按钮布局；B2 双音色依赖第一批的 HttpTTS 引擎稳定。

### 第三批：架构（跨模块/迁移）

1. **跨源缺章补齐**（B4）——依赖 `chapter-match` + `download-manager` 改造。
2. **有声书离线**（B3）——依赖 `/api/proxy` 的 `sid` 注入 + `apps/server/src/hls.ts`。
3. **语音章节解耦**（B12）——依赖独立「语音章节文本」缓存；若不做 B12，B10 已够。
4. **OPDS/WebDAV 书库**（B20）——依赖本地导入与 WebDAV 凭据。
5. **隐私书架**（B19）——依赖服务端查询层过滤（搜索/历史/统计）。
6. **规则式人物/关系**（B25）与 **TXT 硬换行**（B24）——后者依赖偏移迁移。
7. **跨源封面**（B22）与 **`reSegment`**（B23）——两者都依赖偏移重定位策略。

### 关键依赖（不满足则不要开工）

- **统计面板 ← 日表迁移**（`SCHEMA_VERSION=6→7`）或前端日桶；「自动阅读是否计时」与 B8 同一决策。
- **HTTP TTS ← 服务端代理**（复用 `/api/proxy` 的会话/凭据注入）；**缓冲流/双音色 ← TTS 引擎抽象**。
- **图片缓存 ← 缓存 key 含「源 id + URL 摘要」**，否则跨源串图。
- **五态 ← 批量 job/中止**；**质量分 ← 五态结果**（先展示、后排序）。
- **备份自愈 ← 统一 `atomicWriteJson`**；**手机 zip ← 字段映射 + `overwrite` 语义**。
- **歌词起播 ← `locateSentence` + 阅读器暴露视口字符偏移**。
- **有声书离线 ← HLS 重写与 `sid` 注入**。
- **`reSegment`/TXT 修复 ← 偏移重定位/指纹**。

---

## 6. 合规红线（单独一节）

### 6.1 三条红线

| 项目 | 事实 | 结论 |
|---|---|---|
| **EdgeNovel（挚阅）** | 根目录**无 LICENSE**（唯一 LICENSE 在 `app/rust_builder/cargokit/`，属第三方）；`README.md:88` 原文「本仓库暂未选定开源许可证，在此之前**不授予复制、修改或再发布的权利**」；三个 Cargo/pubspec 均无 `license` 字段（评估 L84-106、深挖 L408-410） | **禁止**：不得复制任何代码、注释、测试、文档文案、资源、模型词表；只能阅读后**独立重实现思路**。模型/二进制另有许可，未来引入需逐一核对模型卡 |
| **Legado-WP** | 根目录**无 `LICENSE`/`LICENSE.md`/`COPYING`**；只有 `README.md:217-219` 的「License: MIT」文字声明；`Package.appxmanifest` 与 `.csproj` 均无许可字段（评估 L72-80、深挖 L230-236） | **禁止粘贴源码**（哪怕 5 行）；只能参考行为独立实现；如需复制，先要求作者补 `LICENSE` 全文或书面确认 |
| **reader / `vendor/pdf-extract`** | `Cargo.toml#L96-L98` 以 `[patch.crates-io]` 指向 vendor；`vendor/pdf-extract/Cargo.toml#L14-L36` 自报 `MIT`，但**vendor 目录无上游 LICENSE 全文、README 未提，离线无法核实**（深挖 L199-205；评估 L116 与深挖 L203 自相矛盾） | **禁止**（核实前）；本阶段不动，PDF 走自有解析链 |

补充两条非许可证但同级的红线：

- **Edge TTS / 微软演示 TTS**：走非官方 WebSocket / demo token，MIT 只覆盖代码、不覆盖第三方 ToS，**不作为默认引擎，不移植**。
- **轻页私有子模块（漫画 AI、MiMo）**：README 明确不在本仓库开源，绑账号/密钥，**不得复用**。

### 6.2 其他许可状态（可移植/参考）

- **AbyssReader**：GPL-3.0（`LICENSE:1-2`、README:165-167）；元数据无 license 字段，以 LICENSE 为准；与本仓 `GPL-3.0-only` 兼容。
- **MoRead-Windows**：MIT（LICENSE 与 `package.json:7-8`、README 徽章三处一致）。
- **reader**：MIT（`LICENSE` 在仓内为 MIT；`hectorqin/reader`、`givenge/reader-rust`、Legado 的 LICENSE 未随仓附带 ⇒ 引上游语义仍按 GPL 处理）。
- **轻页**：GPL-3.0（NOTICE 与 README 作者署名不一致，致谢两处都列；其 §7 AI 链接例外不适用于本仓）。
- **歌词项目**：GPL-3.0（fork `LICENSE` L1-2 + README:8 沿用上游）；`package.json` 的 `ISC` 是上游残留，不作依据。

### 6.3 要写进 `NOTICE.md` 的致谢名单

> 现状 `NOTICE.md:26-27` 已有 Legado 与 byl669/legado-lyrics-overlay；以下是**需要新增**的条目（按项目分组，未复制代码也建议致谢）。

| 项目 | 建议写法的关键要素 |
|---|---|
| **AbyssReader（墨阅）** | `gncysy/AbyssReader`，Copyright (C) gncysy，GNU GPL v3；「图片磁盘缓存/三级请求降级/分类缓存治理」设计参考；若含移植代码，该部分同 GPL-3.0 |
| **EdgeNovel（挚阅）** | `Ian Dang / envymoon/EdgeNovel`；**无许可证**，只能写「设计思路参考，未复制任何代码/文案/资源」 |
| **Legado-WP** | `superxyline / Legado-WP`；「MIT 仅 README 文字声明、仓库无 LICENSE 文件」；规则语义参考 `gedoor/legado`，界面/自动阅读/导入流程为设计参考 |
| **MoRead-Windows** | `Copyright (c) 2026 MoRead`，MIT |
| **reader** | `hadc188/reader`，Copyright (c) 2026 adc，MIT；列明借鉴：迷你几何、多通道朗读、缓冲流、双音色、统计模型、自动滚动、右键、订阅、中止语义 |
| **开源轻页（qingye-reader）** | `Copyright © 2026 李其健 及 qingye-reader contributors`，GPL-3.0；列明借鉴：离线策略层/Range/AES、统计日表、五态、图片解密参数、隐私书架语义、OPDS/WebDAV |
| **legado-lyrics-overlay** | 已在 NOTICE；如需补「从可见处起播/跟随解耦/3 行布局」的设计参考，追加到同一条 |
| **上游工具** | jsoup（已有）、apple-cms 生态（已有）；不因上述项目新增 jsoup/Zxing 依赖 |

---

## 7. 来源与核验说明

### 7.1 报告清单（`tmp/`，只读）

| 项目 | 概览 | 深挖 |
|---|---|---|
| AbyssReader（墨阅） | `abyssreader-评估报告.md` | `abyssreader-深挖报告.md`（最新版，含沙箱/WebView 对比，以它为准） |
| EdgeNovel（挚阅） | `edgenovel-评估报告.md` | `edgenovel-深挖报告.md` |
| Legado-WP | `legado-wp-评估报告.md` | `legado-wp-深挖报告.md` |
| MoRead-Windows | `moread-windows-评估报告.md` | `moread-windows-深挖报告.md` |
| reader | `reader-评估报告.md` | `reader-深挖报告.md` |
| 开源轻页 | `qingye-reader-评估报告.md` | `qingye-reader-深挖报告.md` |
| legado-lyrics-overlay | `legado-lyrics-overlay-评估报告.md` | `legado-lyrics-overlay-深挖报告.md` |

### 7.2 已核实的报告矛盾（本文按核实结果处理）

1. **reader 深挖 L236** 把「自动滚动 / 悬停工具栏」列为「我们已有」，与本仓 grep 及 reader 评估 L16/L233-239 矛盾 ⇒ 本文按**缺口**处理（D8/D9）。
2. **reader 评估 L116** 称 `vendor/pdf-extract` 为「MIT 可引用」，深挖 L203 称「无法核实」⇒ 本文按**禁止（未核实）**处理（N13）。
3. **歌词深挖 L179-181** 称「关闭」只设内存标志；实际已落盘 `prefs.lyricsEnabled=false`（`apps/desktop/main.js:1706-1717`）⇒ 现状已是「持久关闭」，不需要改代码。
4. **Legado-WP / MoRead 报告** 称 `/api/aggregate/search` 缺同名归并；实际前端 `search-merge.ts` 已实现 ⇒ 本文只保留「探活择优」缺口（B9）。
5. **歌词评估 L19/L246** 称主窗口缺 `backgroundThrottling:false`；现已补（`main.js:294/870`）⇒ 不计缺口。

### 7.3 未覆盖/未核实（沿用报告声明）

- 全部报告均为静态阅读：未构建、未运行、未装机；手感类结论（离线、朗读、统计）未实测。
- 轻页两个 Git 子模块本机为空（`harmony-book-source-engine` / `harmony-book-ai-engine`），其内核实现无法核对。
- AbyssReader 的 WebView Cookie 是否回灌 cookie jar 未确认。
- 本仓进度保存防抖是否与 800ms 一致未核对；EdgeNovel `OfferProbe` 是否有前端二次打分未确认。

---

## 8. 结论（一句话）

能力缺口里**性价比最高的是「统计看板 + 图片缓存治理 + 书源体检升级 + HttpTTS」**；体验里**歌词起播/跟随与常亮自动阅读**最贴近当前用户；架构级只建议排「跨源缺章补齐」与「有声书离线」两项。合规上，**EdgeNovel 与 Legado-WP 一条代码都不能拷**，`pdf-extract` 在核实前不动。
