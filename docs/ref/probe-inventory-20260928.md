# 探针完整清单（原始数据，只读）

> 抽取自 docs/live/handover-manual.md 的折叠块（2026-09-28 重构）。
> 常用探针的用途说明见 ../live/handover-manual.md §4.2。

<summary><b>完整探针清单（点击展开）</b></summary>

**引擎/取证类**：`probe-webp.mts`（webp 解码自检）· `gen-webp-fixture.mjs`（用无头 Chrome 造 webp 样本）·
`probe-jm-render.mjs`（真 Chromium 渲染后再数选择器）· `probe-jm-scan.mjs`（挑真正的多话作品）·
`probe-jm-site{,2}.mjs`（站点侧对照，带重试）· `probe-jm-decode3.mts`（图片切条还原逐像素比对）·
`probe-92-probes.mjs`（站点环境探针**枚举**）· `probe-92-verify.mts` / `probe-92-bisect.mts`（线上验收 / 逐步求值）·
`probe-93-fragment.mts` / `probe-93-hotspot.mts`（DOM 快路语义 / 解析热点占比）·
`probe-css.mts` · `probe-css-prefix.mts` · `probe-clean.mts` · `probe-var-shadow.mts` · `probe-shuhuang.mts` ·
`probe-yunqi-page.mjs` / `probe-yunqi-full.mjs`（万级元素目录取证 / 真实链路验收）·
`probe-toc-elements4.mts`（#115 最小复现）· `probe-gn.mts` / `probe-gn-raw.mts` / `probe-jj2.mts` / `probe-req2.mts` ·
`probe-loginwin-live.mts` / `probe-lw-module.mts` / `probe-cdp-cookies{,2,3,4}.mts`（登录窗口与 CDP 读 cookie）
**属性选择器语义类（2026-09-28，类BP / 类BQ / 类BR）**：`probe-129-repro.mts`（nwsapi vs `selectJsoup` 逐选择器差异）·
`probe-129-path.mts`（走真实规则求值路径 `cssGetStringList`）· `probe-129-effect.mts`（修前/修后对照，含 Elements 桥）·
`probe-bq-attr-regex.mts`（jsoup `~=` 正则语义 10/10）· `probe-bq-yjxsw.mts`（真源详情页逐规则 A/B，带 meta 清单）·
`probe-bq-ab.mjs`（同一本书在两实例上端到端 A/B，`DUMP=1` 打印全部响应键）·
扫描：`scan-attr-quote.mjs`（未加引号值规模）· `scan-js-select-attr.mjs`（JS 规则 `.select('[…]')` 规模）·
`scan-jsoup-attr-ops.mjs`（`~=`/`!=` 规模与形态）· `scan-bq-targets.mjs`（挑 `~=` 落在**对外可见字段**上的源）

**Web 端交互类（2026-09-29）**：`scripts/probe-workshop-src-filter.mjs`（**源筛选**：规则工坊筛选框/分组
**跨视图保持**用 `location.hash` 同文档跳转 + 防空转断言；源管理「切分类后分组清单跟着换」的期望值由探针
自己 `fetch('/api/sources?kind=…')` 独立算出。★ 源管理改用共用组件后**选择器必须跟着改**——
原 `.toolbar select[0]` 已变成「排序」下拉，会**静默测错对象**；现按 `.src-group-filter` 作用域限定）·
`scripts/probe-workshop-login.mjs`（**规则工坊的登录按钮**：点「登录」必须真的打开 `.lg-panel`；
`loginKind=none` 的源不许有按钮。**刻意不会弹真窗口**：服务端 `YUEDU_CHROMIUM_PATH_FULL` 指到
非浏览器文件 ⇒ `spawnBrowser` 必然失败，断言的是「确实去拉了窗口」）·
`scripts/probe-offline-resync.mjs`（**断网可用 / `#143`**：用 CDP `Network.setBlockedURLs(['*api/user*'])`
模拟「服务端不可达」而**不杀进程**；断言链 ① 正常无指示器 ② 挡住后写入 ⇒ 「离线 · 待同步 N 项」+
本地 `pendingSync` + 服务端仍是旧值 ③ 恢复网络 ⇒ **不刷新页面**指示器自己消失 ④ ★ 服务端**真的收到**
那次改动（**防空转**：否则把重传删掉、只清标记也能过））·
`scripts/probe-workshop-editor-ui.mjs`（**源编辑界面四条**：① MacCMS「基本」页有**分组 (group)** 入口，
且改完保存**真的落进源 JSON**（随后复位）② 提示语**只剩一条**且**几何上位于第一个字段上方**
（`.rfe-tip` 计数为 0）③ 所有编辑框**初始高度相同** + 回车拉伸 + **封顶 9 行**（敲 6 次回车 40→139，
再敲 15 次封顶 176）④ 外框底色 == CodeMirror 编辑器底色（**比 computed style**，看不出色差的那 2px 级差异））
· **已提升为受控脚本（`scripts/`，受 git 跟踪，可长期复用）**：`scripts/scan-jsoup-attr-sel.mjs`
  —— 选择器语料扫描，**先 `JSON.parse` 再在字符串叶子节点匹配**（避开 raw grep 假阳性）；
  出 `=`/`~=`/`$=`/`*=`/`^=`/`!=` 分类计数 + 类BP/类BQ/类BR 候选，`--op=` 单算符、`--upper` 只看大小写候选。
  用法：`node scripts/scan-jsoup-attr-sel.mjs [源目录] [--op=~=] [--upper] [--dump]`。
  上列 `scan-*.mjs` 都是 `tmp/` 里的一次性版本，这个是正式版
**接口 / 引擎对照类（2026-09-29，`#147` Linpx 定性）** ★ **这个套路值得复用**：
`scripts/probe-147-linpx-detail.mjs`（**引擎结果 vs 独立预言机逐项对照**：对每个搜索结果
同时看「引擎 `action:detail` 的 error/chapters」与「直接 `GET` 站点接口的响应形态」，
**只有当「预言机可用而引擎仍挂」才判我方缺陷** —— 我第一版没有这一层，把环境假象写成了引擎缺陷）。
同批一次性脚本（`tmp/`）：`probe-147b-oracle.mjs`（同 id 换 UA / 加头 / 网页版对照）·
`probe-147c-single.mjs`（从**能用的端点**取新鲜 id 再测目标端点）。
⚠️ 前置：这类源常依赖**持久源变量** ⇒ 探针必须 `YUEDU_KV_FILE=<kv.json 副本>` 做种。

**后端/链路类**：`probe-media-player.mjs`（媒体播放在播/置顶/吸附/关闭彻底退出）· `probe-overlays.mjs`（三个浮窗 +
hash 不变 + Esc 只关最上层）· `probe-tonal`… 见 `probe-audio-*.mjs`（音频源 media 形态与播放失败归因）·
`probe-final-check.mjs`（unhandledRejection + SSE 收尾事件）· `probe-cors.mjs`（页内可达性）
**前端 CDP 类**（共 15+ 个，全在 `tmp/probe-*.mjs`）：`ui-foundation`(32) · `shelf-groups`(34) ·
`discover-toc`(28) · `shelf-local`(37) · `shelf-manage`(26) · `reader-side`(15) · `reader-ui`(29) ·
`pl-list`(17) · `refresh-tip`(16) · `card-lines` · `toc-short`(9) · `selmenu-dict`(34) · `comic-img` ·
`loadmode-browser` · `latency-ab` · `toc-render` · `dict` · `easou-toc` · `toast-ui` · `audio-220`

> 写新探针前先**抄一个最近的同类**（骨架 + `check/waitFor/mouseClickAt` 都在里面），别从零写。


