# `#885` 空库引导（公开仓库首启没有源）+ 探针数据缺失护栏

> 本轮是**接管后的收尾轮**：上一会话在 `82d0ccb`（11-27 15:15）之后改动未提交即中断，
> 本次按交接四态表判为「做完没提交」——先补验证、再提交，未覆盖任何改动。
>
> 约束：不建分支、不 push、不 amend、显式路径 add；`stash@{0}`（`audio-p1-wip`，11-10）未动。

## 1. 为什么需要这个引导

公开仓库（`docs` + 代码 + **不含任何源语料**）clone 下来首次启动时：

- 服务端自动建好 `data/yuedu.db`，`data/seed/` 不存在 ⇒ 空库；
- 但服务端会**无条件注入一个内置「演示源」**（`apps/server/src/index.ts` 里 `{ id: 'demo', kind: 'demo' }`），
  只用于本地 UI 验证；
- 于是 Web 端「源管理 / 书院」看到的是**一条演示源 + 一行『没有匹配的源。』**，
  用户既不知道库是新的，也不知道源得自己导入，更不知道本站不提供源。

上一会话的改法（本轮的实质内容）：把「空库」这件事**常驻写在列表位置**（不弹窗），
并在两处给出出口按钮。

## 2. 改动

### 2.1 判定口径：`realSources`（排除内置演示源）

`apps/web/src/stores/sources.ts` 新增 `realSources = computed(() => sources.filter(x => x.kind !== 'demo'))`。
用 `sources.length` 判断会被演示源顶成 1，空库引导永不出现 —— 这是本轮唯一的新增状态源。

### 2.2 两个页面

| 页面 | 位置 | 内容 |
|---|---|---|
| 源管理 | `.sm-list` 内的虚线卡（660px 居中） | 「🗃️ 源库是空的 —— 这是全新安装」+ 库文件实际路径（`srcPaths.sourceDb`）+「本软件不内置、也不提供任何源」+ 合规提示 + 「＋ 导入源 / 新建源 →」 |
| 书院 / 影院 / RSS（共用 `DiscoverView`） | 左栏 `.src-list` 内的窄版卡（竖排小字） | 「还没有任何源」+ 「这是空库（`yuedu.db` 已自动创建）。{书院\|影院\|RSS 订阅} 要有源才能发现内容」+ 合规提示 + 「去源管理 →」 |

两处都是 `v-if="st.loaded && !st.realSources.length"`，**比原来的空态优先**；
原空态降级为 `v-else-if`，只在「有源但筛选不匹配」时出现（文案不变）。

### 2.3 窄窗兜底（上一会话 15:27 那次补的）

`.src-list` 原本 `flex:1` 吃剩余高度，窄窗把工具条排高后剩余高度会掉到个位数 px（实测 4px）⇒
整块引导被裁掉（DOM 有、屏幕没有）。加：

```css
.src-list:has(.empty-guide) { min-height: 210px; }
.left-panel:has(.empty-guide) { overflow: auto; }
```

### 2.4 顺带收口的老遗留（11-25，另一笔）

`scripts/analyze-rules.js` / `cluster-rp.js` 直接 `require(process.cwd() + '/probe-failures.json')`，
公开树没有该文件 ⇒ 报 `Cannot find module` 这种只有内部人看得懂的行。改为 `existsSync` 检查 +
一句可执行提示（「该文件是 `scripts/probe-legado.mjs` 的产出，不属于仓库内容」）。

### 2.5 编号订正

原注释里写 `` `#884` ``，但 `#884` 已是「版本号三段式 + release-1.0.26112701」那轮 ⇒ 统一改 `#885`（4 处）。

## 3. 验证（真浏览器 + 真空库）

空库实例：`PORT=3415` + `YUEDU_DATA_DIR=tmp/probeTmp/empty-885` + `YUEDU_SOURCE_SEED=…/absent-seed.json`（指向不存在文件）⇒ `/api/sources` 只回 `demo` 一条，与公开仓库首启一致。实例验证后已收。

探针 `tmp/probe885-empty-guide.mjs`（CDP，`/json/list` 连页面目标）：

| 场景 | 断言 | 实测 |
|---|---|---|
| 源管理 1440×1000 | 引导块尺寸/可见性/在视口内 | `660×269`、`display:block`、`top 306 / bottom 574`（视口 1000） |
| 源管理 | 文案与出口 | 「源库是空的」· 库文件路径 · 「不内置、也不提供任何源」· 按钮 `["＋ 导入源","新建源 →"]` |
| 源管理 | 旧空态不残留 / 列表事实 | 「没有匹配的源。」不出现；列表 1 行 = 演示源 |
| 书院 1440×1000 | 左栏窄但完整可见 | `211×210`、`top 292 / bottom 501`；「还没有任何源」+「去源管理 →」；`.src-list` 681px |
| 窄窗 960×560 | 可滚到且滚到后完整可见 | 源管理 `h 269 / bottom 555 ≤ 560`；书院仍在视口内 |

**24/24 全绿**；截图 `tmp/probeTmp/r885-empty-source-mgr.png` / `-discover.png` / `-narrow.png`。

其它门禁：

- `pnpm -r typecheck`：**exit 0，无输出**（9 包）
- `pnpm --filter @yuedu/web test`：**721/721**
- `pnpm --filter @yuedu/web build`：重建 `dist`（22:29），`3000` 已即时返回新入口 `index-DiXWLOCt.js`（前端改动无需重启）
- `node scripts/docs-size.mjs`：0 超标

## 4. 探针两处假红（写进探针注释）

1. **只等 `.sm-list` 就在 `st.loaded=false` 的半秒里量旧空态** ⇒ `exists:false` + `oldTextShown:true`，
   而同一页多等一会儿完全正常。改为等 `.empty-guide` 出现再量。
2. **窄窗用「一进页面整块在视口内」当判据**：`.sm-list` 是内部滚动盒，560 高时引导上半截天然在首屏外。
   正确形态是「能滚到、滚到后完整可见」⇒ 改成 `scrollIntoView` 后再量。
   （同 `#700` 表头 sticky 那次：判据要描述**正确形态**，不是描述「我脑内的样子」。）

## 5. 未验证 / 边界

- `DiscoverView` 同时服务**书院 / 影院 / RSS** 三条路由，本轮只对书院做实机探针；
  另两条共用同一组件与同一条件（`pageName` 仅换文案），**未单独实机验证**。
- `3000` 上有 764 个源 ⇒ 该引导在 3000 不会出现；要看只能空库实例（本轮验证用的 3415 已收，
  需要长期可看时另起一个空库实例）。

## 6. 提交

| 提交 | 内容 |
|---|---|
| `feat(web): 首启空库引导（源管理 + 发现页）（#885）` | 3 个前端文件（含编号订正） |
| `chore(scripts): 探针数据缺失时给可执行提示（#885）` | `analyze-rules.js` / `cluster-rp.js`（11-25 遗留） |
| 本文 + `backlog.md`（下一号 `#886`）+ `project-status.md` 批次行 | 文档 |
