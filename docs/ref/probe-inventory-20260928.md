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
· **已提升为受控脚本（`scripts/`，受 git 跟踪，可长期复用）**：`scripts/scan-jsoup-attr-sel.mjs`
  —— 选择器语料扫描，**先 `JSON.parse` 再在字符串叶子节点匹配**（避开 raw grep 假阳性）；
  出 `=`/`~=`/`$=`/`*=`/`^=`/`!=` 分类计数 + 类BP/类BQ/类BR 候选，`--op=` 单算符、`--upper` 只看大小写候选。
  用法：`node scripts/scan-jsoup-attr-sel.mjs [源目录] [--op=~=] [--upper] [--dump]`。
  上列 `scan-*.mjs` 都是 `tmp/` 里的一次性版本，这个是正式版
**后端/链路类**：`probe-media-player.mjs`（媒体播放在播/置顶/吸附/关闭彻底退出）· `probe-overlays.mjs`（三个浮窗 +
hash 不变 + Esc 只关最上层）· `probe-tonal`… 见 `probe-audio-*.mjs`（音频源 media 形态与播放失败归因）·
`probe-final-check.mjs`（unhandledRejection + SSE 收尾事件）· `probe-cors.mjs`（页内可达性）
**前端 CDP 类**（共 15+ 个，全在 `tmp/probe-*.mjs`）：`ui-foundation`(32) · `shelf-groups`(34) ·
`discover-toc`(28) · `shelf-local`(37) · `shelf-manage`(26) · `reader-side`(15) · `reader-ui`(29) ·
`pl-list`(17) · `refresh-tip`(16) · `card-lines` · `toc-short`(9) · `selmenu-dict`(34) · `comic-img` ·
`loadmode-browser` · `latency-ab` · `toc-render` · `dict` · `easou-toc` · `toast-ui` · `audio-220`

> 写新探针前先**抄一个最近的同类**（骨架 + `check/waitFor/mouseClickAt` 都在里面），别从零写。


