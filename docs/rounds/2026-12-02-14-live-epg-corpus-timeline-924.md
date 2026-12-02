# `#924` 直播 EPG：真实语料匹配修复 + 横向时间轴

日期：2026-12-02（第 14 轮）
关联：`#914`（直播 / IPTV）、`#921`/`#922`（自定义 EPG 源）、`#923`（直播增强四项）

## 1. 用户实测问题

1. `https://epg.pw/xmltv/epg_CN.gz` → `EPG 抓取失败：HTTP 404`（正确文件名是 `epg_CN.xml.gz`）
2. `https://laobaiepg.laobaitv.net/guide.xml.gz` → 「没有可用的自定义 EPG，请在设置 → EPG 中添加并启用」
3. `https://epg.pw/xmltv/epg_CN.xml.gz` → 同上
4. 节目单仍是纵向列表，溢出视口、遮挡内容，播放区被挤压

## 2. 真实语料核查（本机 curl，2026-12-02）

| 地址 | 结果 |
|---|---|
| `epg.pw/xmltv/epg_CN.gz` | **HTTP 404**（146 B HTML，文件名少 `.xml`） |
| `epg.pw/xmltv/epg_CN.xml.gz` | **HTTP 200**，gzip 475,879 B；解压 705 频道 / 39,123 节目；含 `CCTV-1综合`（id 572136）、`CCTV-1 综合`（id 545932）、`CCTV1`（id 583631）等同名多路 |
| `laobaiepg.laobaitv.net/guide.xml.gz` | **HTTP 200**，gzip 350,465 B；`CCTV1` 频道 184 条节目；`CCTV-1` 的 tvg-id 可直接命中 |
| `epg.51zmt.top:8000/e.xml` | 跳转后不可用（未采用） |
| `e.erw.cc/all.xml` | **HTTP 567**（上游故障，未采用） |

> epg.pw 上游会间歇性限速：有一次 40s 只收到 5.4 KB / 475 KB。抓取层保留 20s 超时并如实提示，不把「慢」伪装成「未匹配」。

### 2.1 为什么之前匹配不上

- 旧 `normalizeChannelName` 只去空白：`CCTV1综合` → `cctv1综合`，而节目单里是 `CCTV-1 综合` / `CCTV1` / `CCTV-1`，连字符没抹平 → 全部 miss。
- 旧索引遇同名直接「先到先得」，真实 EPG 里同名多路（SD/HD、美洲/欧洲）极常见，既可能错配也容易整片空白。
- tvg-id 只做精确 `programs.has(tvgId)`：`CCTV-1` 与节目单 id `CCTV1` 差一个连字符就失败。

## 3. 改动

### 3.1 匹配（`apps/server/src/live-epg.ts`）

- 归一：NFKC + 小写 + 去掉空白/连字符/下划线/点/间隔号；保留中文与 `+`。
- `tvg-id` 优先，名称其次；两者都做归一。
- 名称索引保留**候选集合**：同名多路时选「节目最全」的一路，至少不空白；`CCTV4` 这类只靠核心号且存在美洲/欧洲歧义时**不猜**（核心号仅无歧义时生效）。
- 兼容 `CCTV-1` / `CCTV1` / `CCTV 1 综合` / `中央1套` 等真实写法。
- 200 但返回 HTML 时提示「地址返回网页而不是 XMLTV」，不再误报「未匹配频道」。
- 默认抓取超时 10s → 20s（大文件更稳）。

### 3.2 多条启用 + 明确优先级（`apps/server/src/epg-sources.ts`）

- 存储从 v1（`activeId` 单选）升级 v2：每条 `enabled`，列表顺序 = 优先级；旧文件自动迁移（原 `activeId` 置为唯一启用）。
- `resolveEpgLookup` 支持 `actives[]`：按优先级依次尝试，**第一个真正匹配到频道的源胜出**；仍不合并节目单。
- 提示语义拆开：
  - 未添加：「还没有添加 EPG 源…」
  - 已添加但未启用：「已添加 N 个 EPG 源，但都没有启用…」
  - 已启用但抓取失败：逐条列出源名 + HTTP/超时原因
  - 抓取成功但 0 匹配：「已加载，但未匹配到本清单的频道…」
- 新增接口：`deactivate`、`move`（调整优先级）；`activate` 改为「启用」而非「单选」。
- 设置页：每行启停、↑/↓ 调优先级、显示「已启用 · 优先级 N」。

### 3.3 横向时间轴（`apps/web/src/views/LiveView.vue`）

- 横轴按分钟线性铺开当前自然日（2.2 px/分钟，约 3,168 px），小时刻度 + 当前时刻竖线 + 「现在 HH:MM」气泡。
- 正在播节目块高亮，底部进度 = 当前时间进度；过去节目降透明度。
- 容器 `overflow-x: auto`，加载后自动滚到「现在」附近；视频播放区 `flex:none`，EPG 面板占剩余高度，内容不再纵向溢出/遮挡。
- 面板高度固定为刻度 + 单行节目块，节目再多也不会撑高。

## 4. 自查

- 临时端口 3191 + 临时数据目录（未重启 3000、未重建 dist、未写源码内 EPG 地址）。
- 真实地址结果：
  - `epg_CN.xml.gz`：`available=true, mode=custom, matched=4/4`，`CCTV1综合` / `CCTV-1` / `tvgId=CCTV-1` / `湖南卫视` 全部命中，单频道 185 条节目。
  - `guide.xml.gz`：`available=true, matched=4/4`，`CCTV1` 184 条节目。
  - `epg_CN.gz`：`available=false`，原因 `自定义 EPG「wrong-name」EPG 抓取失败：HTTP 404`。
  - 全部停用：`已添加 3 个 EPG 源，但都没有启用…`。
- 无头浏览器在播放 HLS 时会冻结 Vue 更新（搜索/分组同样不刷新，属本地无头环境问题）；改用 DOM 级校验：种子 20 档节目后渲染出 `epg-timeline`、10 个今日节目块、25 个整点刻度、当前竖线，`scrollWidth=3216 > clientWidth`，确认横向滚动结构成立。
- 单测：`live-epg.test.ts` + `epg-sources.test.ts` 共 26 项全过；server/web `typecheck` 通过。

## 5. 涉及文件

- [live-epg.ts](../../apps/server/src/live-epg.ts)
- [epg-sources.ts](../../apps/server/src/epg-sources.ts)
- [index.ts](../../apps/server/src/index.ts)
- [api.ts](../../apps/web/src/api.ts)
- [EpgSourcesPanel.vue](../../apps/web/src/components/EpgSourcesPanel.vue)
- [LiveView.vue](../../apps/web/src/views/LiveView.vue)
- 测试：[live-epg.test.ts](../../apps/server/src/__tests__/live-epg.test.ts)、[epg-sources.test.ts](../../apps/server/src/__tests__/epg-sources.test.ts)

## 6. 遗留

- 3000 真机长时验收（`#914`）仍需在真实窗口确认横向时间轴在播放中的滚动/高亮表现。
- 用户本机 `data/epg-sources.json` 只迁移原启用项；建议把 `epg_CN.xml.gz` 与 `guide.xml.gz` 都启用（前者频道更全，后者更稳），由用户自行决定优先级。
- epg.pw 上游偶发限速，20s 超时会如实报超时；后续如频繁，可考虑缓存上次成功结果再降级。
