# `#831` 分页翻页动画：覆盖 / 滑动 / 仿真 / 滚动（四套几何）

> 用户要求：四种动画都要能在「更多 → 样式 → 动画」里选且持久化；**几何模型分开实现，不得用同一套
> transform 换参数**；动画期间不得重新分页/测量；连续快速翻页不叠帧；`prefers-reduced-motion` 自动降级。
> 依据：`docs/ref/2026-11-07-reader-pagination-scroll-comic-research.md`（Q2 结论）。
> 编号说明：`--next` 返回 `#831`（`#830` 已被「cmd 弹窗排查」占用），故本轮用 `#831`。

## 1. 现状（改前）

四种档位在 `PageAnim.kt` 语义下**都只是同一个 3 页轨道的 `translateX(dx*100%)`**，
仅 `transition` 时长不同 + 一次 `rd-turn-dim` 亮度变化 ⇒ 几何完全没分开；
另外「覆盖」= 新页盖上去，与上游方向相反。

## 2. 上游语义与本轮落点

| 档位 | 上游 | 本仓实现（本轮） |
|-|-|-|
| 0 覆盖 | 旧页滑走、新页固定被揭开；`withClip` + `withTranslation(distanceX-width)`，约 30px 投影 | **对齐**：前进 = 旧页 `0 → -100%` 滑走（`z-index:2` + `30px 0 30px` 阴影），新页固定；后退 = 新页 `-100% → 0` 滑回来盖住，旧页被 keyframes 按住 |
| 1 滑动 | 新旧页一起水平位移 | 两页同时 `translateX`，`0.26s cubic-bezier` |
| 2 仿真 | 双贝塞尔折角 + 正反面 ColorMatrix + 逐帧位图 | **近似**（文档明确不是等价）：`perspective(1400px) rotateY(0 → -70deg)` 绕书脊 + 静态页边阴影；前进旧页翻走、后退新页翻回 |
| 3 滚动 | 纵向连续位移 + fling，本身跨章 | 分页模式下 = **线性匀速**横向连续位移（`0.3s linear`，无缓动、无阴影）；跨章能力交给任务 3 的「无限滚动」开关 |
| 4 无动画 | 瞬切 | `transition/animation: none` |

- `prefers-reduced-motion: reduce`：媒体查询统一降级为瞬切（过渡/动画 `none`）。
- 选择持久化沿用既有 `patchReadStyle({ pageAnim })`（`yuedu-reader-prefs` + 服务端 prefs），本轮未改通道。

## 3. 实现要点（`ReaderOverlay.vue`）

- **角色派发**：`flip = { from, to, dir }`（`markFlip`）只在一次翻页的动画窗口内存在；
  `pagedViews` 给「起点页」挂 `se-pg-out`、落点页挂 `se-pg-in`，`.se-body` 同时挂
  `se-flip-fwd` / `se-flip-back`。四种几何各自用选择器命中不同角色，不是换参数。
- 动画窗口结束（`FLIP_MS + 40ms`）清 `flip`：只改 class，**不改任何页的 inline transform**。
- **性能红线**：动画全程零 JS 测量；只动 `transform` / `opacity`；页边阴影是**静态** `box-shadow`，
  不逐帧改；`gotoPage` 仍只写页码。
- **覆盖/仿真需要不透明页**：两页会重叠，页面加了底色 `var(--rd-bar-bg)`（当前阅读底色），
  背景图（若配置）用 `::before` 逐页复刻（已知近似：与面板那层锚点可能有几像素差异）。
- 换章 / 切视图模式 / 卸载 ⇒ `clearFlip()`，预渲染页不继承旧动画规格。

## 4. 实测（`tmp/probe830-anim.mjs`，CDP + headless + 3000 构建产物）

合成书：第 4 章 120 段（21 页），从第 1 页起逐档翻下一页；动画窗口内采样 computed 几何。

| 项 | 结果 |
|-|-|
| ② 0 覆盖 | **PASS**：`se-paged-0` + `se-flip-fwd`；旧页 `z-index:2`、`transition 0.24s`、`box-shadow 30px 0 30px`；新页 `transition:none` |
| ② 1 滑动 | **PASS**：两页 `transition 0.26s cubic-bezier`；轨迹 40ms `886px → 220ms 73.7px → 600ms 0`，真实在动 |
| ② 2 仿真 | **PASS**：旧页 `animation rd-sim-out`、`z-index:2`；60ms computed `matrix3d(...)`（带透视旋转） |
| ② 3 滚动 | **PASS**：`transition 0.3s linear`（匀速），无阴影 |
| ② 4 无动画 | **PASS**：`transitionDuration 0s`、`animation none`，不派发角色 |
| ③b 轨迹探针 | **PASS**：`1000ms` 落定当前页 `0` 位移、邻页 `±886` |
| ③c 覆盖后退 | **PASS**：新页 `0.24s` + `z-index:2`，旧页 `animation rd-cover-hold`（被按住） |
| ③ 连点 3 次（滑动） | **PASS**：页码 `6 → 9`，只前进 3 页，落定后无残留角色 |
| ② 动画窗口内测量次数 | **0**（`getBoundingClientRect` + `getClientRects` 计数均为 0）×5 档 |
| ①② 是否有排版等待 | **0 次**（`.se-paged-wait` 未出现） |
| ④ `prefers-reduced-motion: reduce` | **PASS**：进入页/旧页 `transition 0s`、`animation none`，落点正确 |
| ⑥ 持久化 | **PASS**：`readStyle.pageAnim` 与 `localStorage yuedu-reader-prefs.pageAnim` 同步为所选档 |
| Vue 运行时错误 | **0** |

另：静态落定截图 `tmp/shot830-anim.png` 人工核对——正文正常显示、底色没有遮住文字、页码胶囊 `10 / 21`。

## 5. 未自动化验证（如实标注）

| 项 | 原因 |
|-|-|
| 四种动画的**观感**（顺滑度 / 仿真像不像翻书） | headless shell 的动画时钟被节流，只能证明几何声明与落点；需真机肉眼确认 |
| **拖动跟手**（手指位移驱动动画进度） | 上游是触摸拖动驱动，本轮未做拖动进度（见调研 Q2：本仓只有离散翻页） |
| 配置**背景图**时的覆盖/仿真 | 页面 `::before` 逐页复刻背景图，与面板那层锚点可能有差异；未用真实背景图测 |
| iOS/Safari 的 `perspective` 表现 | 只在 Chromium headless 跑过 |
| 动画中途**换章**/换书的边界 | 代码有 `clearFlip()`，未构造端到端场景 |

## 6. 门禁与提交

| 项 | 结果 |
|-|-|
| `pnpm --filter web typecheck` | ✅ 0 错 |
| `pnpm --filter web build` | ✅（用于刷新 3000 预览产物；不重启 3000、不做安装包） |
| `pnpm --filter web test` | 见提交回报 |
| `pnpm check:docs` | 见提交回报 |

提交：单独一条（不 push / 不 amend / 不用 `git add -A`；探针与截图留在 `tmp/` 不入库）。
