# 2026-11-06 · 第 24 轮 · `#827` B5 缓存与分类治理（第一批）

> 依据 `docs/ref/external-capability-synthesis-2026-11-06.md` 的 B5 与「5. 建议路线」。
> 用户决策：**六类按建议的类型划分**（封面/目录/正文/漫画/图片/本地书）；**分类、每类上限、总上限都不写死**，
> 必须留可改入口；**每一类能单独看占用、单独清理，并有全部清理**；清理要写明清的是什么，
> 不能误删阅读进度之类的数据。文件归属：只动 server 缓存模块/接口 + `SettingsView.vue` 与新增设置子组件。

> ★ **编号订正（11-07 日终）**：本任务原取 `#816`，与并行会话 B1 阅读统计（`#816`/`#817`/`#818`）撞号；
> 文件名曾拟改 `#820`，但 `#820` 已被 B2 HTTP TTS 内核占用。按「不改 git 历史、不 amend、只修文档」统一改号为
> **`#827`**。已提交的 commit message 与源码注释/测试文件名仍写 `#816`（历史事实，不追改）。

## 1. 目标

给六类缓存建立**统一分类账**：看得见每类占多少、能一类一类清、条数/字节/总上限都能在设置页改；
服务端图片与本地书解析结果跨请求落盘，同类超限按 LRU 淘汰。

## 2. 六类划分与存储归属

| 键 | 名称 | 存储 | 装什么 | 默认上限 | 默认有效期 |
|-|-|-|-|-|-|
| `cover` | 封面缓存 | 服务端磁盘 | `/api/proxy?cover=1` 的封面字节（解密后） | 300 条 / 50MB | 30 分钟 |
| `toc` | 目录缓存 | 浏览器 IndexedDB | 书籍详情 + 章节目录（`books` store） | 200 条 / 20MB | 不过期 |
| `content` | 正文缓存 | 浏览器 IndexedDB | 已缓存/预缓存章节正文（`chapters` store） | 200 条 / 50MB | 不过期 |
| `manga` | 漫画缓存 | 服务端磁盘 | 漫画/图集源（Legado `bookSourceType=2`）页面图 | 1000 条 / 150MB | 7 天 |
| `image` | 图片缓存 | 服务端磁盘 | 正文/详情里的普通图片 | 500 条 / 100MB | 7 天 |
| `localbook` | 本地书缓存 | 服务端磁盘 | 本地书章节的**解析结果**（txt 切章/epub 解压） | 50 条 / 30MB | 24 小时 |

总上限：**服务端四类合计 200MB**（跨类按最久未用淘汰）。分项字节合计 330MB > 总上限 200MB
是有意设计：分项是天花板、总量才是闸门，谁在被用谁留下。

## 3. 方案

### 服务端（`apps/server/src/cache-store.ts`，新）

- **分类记账**：一个键一个 `.bin` 文件（`DATA_DIR/cache/<类>/`），元数据（键/字节/类型/最后使用时间）
  记在 `index.json`（防抖 + 原子替换）。启动时按索引校验文件，没收编的孤儿文件直接清掉
  （索引损坏只会丢「键 → 文件」映射，不会把错图当对图发出去）。
- **配额可调**：`DATA_DIR/cache-config.json` 持久化六类的 `maxItems/maxBytes/ttlMs` + `totalMaxBytes`；
  字段级 clamp，坏值回落默认值，显式 `0` = 关闭该类（总上限的 `0` = 不限）。
- **驱逐**：写入后先按每类上限删最久未用的，再按总上限跨类删；**命中也刷新 `at`**，
  正在用的封面不会被大图挤掉。单条 > 12MB 不进缓存。
- **清理**：`clear(cat | 'all')` 只删服务端四类的缓存文件；浏览器两类明确不在服务端清。

### 服务端接入（`apps/server/src/index.ts`）

- `/api/proxy`：原 `#691` 内存封面缓存改为 `cache-store`。缓存键 = `sid|url`（含源 id，防同图不同解密）；
  分类：`cover=1` → 封面，漫画源 → 漫画，其余 → 图片。仍只收「完整 200 + 图片 + 非 Range」且存解密后字节；
  写盘不挡回包。响应头新增 `x-yuedu-cache: hit`（封面仍保留 `x-yuedu-cover-cache`）。
- `/api/local-books/content`：按「书 URL + 章号 + 文件 mtime/大小」缓存解析结果（24h）；
  **不缓存书文件本身**，清掉只会重建。
- 新接口：
  - `GET /api/cache/stats`：六类分类账（服务端四类带真实 items/bytes；浏览器两类返回 `null`）。
  - `PUT /api/cache/config`：补丁式改配额，保存后立即按新上限淘汰一次。
  - `POST /api/cache/clear`：`{category: 类名 | 'all'}`；对 `toc`/`content` 返回 400 并说明
    「在浏览器 IndexedDB，由设置页本地清理」。

### 前端

- `apps/web/src/utils/chapter-cache.ts`：抽出 `clearStore`；新增 `browserCacheUsage()`
  （遍历 `books`/`chapters` 统计条数 + 序列化 UTF-8 字节估算）、`clearBookMetaCache()`、
  `clearChapterCache()`。原 `clearAllCache()` 行为不变（仍含下载任务）。
- `apps/web/src/components/CacheGovernancePanel.vue`（新）：六行分类账 + 每类条数/MB 输入 +
  「清理该类」+ 服务端总量/总上限 + 「全部清理」「刷新占用」。服务端不可用时显示明确提示（不静默）。
- `apps/web/src/views/SettingsView.vue`：左侧新增「缓存治理」分区，渲染上述子组件。

### 不自动驱逐浏览器两类的理由（决策点）

正文缓存里混着预缓存窗口与用户手动「⬇ 离线缓存」的章节，当前实现**没有标记区分**；
自动 LRU 会把手动缓存一起删掉，断网即不可读 ⇒ 不可逆数据损失。因此 `toc`/`content` 只做
「统计 + 手动清理 + 配额提示」，配额不用于强删。服务端四类无此问题，正常 LRU。

### 清理口径（用户可见）

- 只删 `cache-store` 记账的缓存字节与浏览器两类的 IndexedDB 记录；
- **不碰** Cookie、书架/收藏、阅读进度、书签，也不删已导入的 `data/local-books` 书文件；
- 「全部清理」会清正文离线缓存，确认框已写明。

## 4. 验证

- `npx tsx --test src/__tests__/cache-store-816.test.ts`（apps/server）：**10/10 通过**
  （六类默认值/归属、配额补丁与 clamp、存取与命中、TTL、分类 LRU、总上限跨类淘汰、超限拒收、
  单类/全部清理与磁盘同步、索引重载、孤儿文件清理）。
- `pnpm --filter @yuedu/server typecheck`：通过。
- `pnpm --filter @yuedu/server test`：**271/271 通过**（首跑 270/271，失败例为重负载下的
  环境抖动，复跑全绿）。
- `pnpm --filter web typecheck`：通过。
- `pnpm --filter web test`：**653/653 通过**。
- `pnpm --filter web build`：通过（dist 已更新，未重启 3000）。
- 真实页面验证（临时数据目录 + 端口 3107，非 3000）：设置页「缓存治理」六行可见，顶部
  「服务端缓存总量 50 B · 3 项」；`POST /api/cache/clear` 单类清掉 1 项 18 B；
  `PUT /api/cache/config`（总 100MB、封面 5 条）立即生效。
- `pnpm check:docs`：通过（0 超标）。

## 5. 提交

- `feat(server): add six-class cache store with quotas and LRU eviction (#816)`
- `feat(server): wire six-class cache into proxy and local-book plus cache governance APIs (#816)`
- `feat(web): expose per-store usage and clear helpers for toc/content caches (#816)`
- `feat(web): add cache governance section with per-class usage, clearing and editable quotas (#816)`

（未 push、未 amend；未用 `git add -A`；未重启 3000。）

## 6. 遗留 / 待用户确认

- **目录/正文不自动驱逐**（见 §3 决策点）：如果后续要给手动离线缓存打标记，
  才能安全地把这两类也纳入 LRU 强删。
- **配额入口只在设置页**：`data/cache-config.json` 可直接改，但推荐走设置页（有 clamp 与即时淘汰）。
- 浏览器两类的「占用」是按记录序列化 UTF-8 字节估算（IndexedDB 内部还有页/索引开销），
  用于量级展示，不是精确配额计量。
- 本轮未动 `backlog.md`（无 B5 对应行，且文件已 7499/7500 字符，新增需先折叠旧 ✅ 行）。
