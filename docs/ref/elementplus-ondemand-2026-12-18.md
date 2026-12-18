# ElementPlus 按需引入评估（R29 · 2026-12-18）

> base `2e557da`（tree `5c623e0`）· 只读评估，本轮**不改** `apps/**`、`packages/**`
> 全部数字为本机实测（Node 22.23.4 / element-plus 2.14.5 / Vite 5 正式构建），复算命令见 §8。

## 0 结论（先行）

1. **底座的大头不是「没用到的组件」，而是「从根入口导入」**：`import ElementPlus from 'element-plus'`
   把 `es/index.mjs`（静态 import **247 个组件模块**、导出 **539 个名字**，末尾 `makeInstaller`）**整包**
   拖进 `vendor-element`。
   实测：把根导入换成**具名导入**（`import { ElMenu } from 'element-plus'`）只省 **2,557 B（−0.27%）**
   —— 根入口**不摇树**。
2. **必须走深路径**（`element-plus/es/components/<name>/index.mjs`）才真省：实测 `vendor-element`
   **939,407 B（917.39 KiB）→ 195,440 B（190.86 KiB），−79.2%**；首屏 closure **1,893.38 → 1,166.87 KiB**。
3. **方案 A 的默认配置拿不到 JS 收益**：`ElementPlusResolver` 解析结果是 `from: 'element-plus/es'`
   （= 同一个根入口）。实测 A 的 `vendor-element` 仍是 **936,850 B**，只有 CSS 降（364,058 → 80,432 B）。
   换句话说：**A 默认 = 只做样式按需；想省 JS 得换自定义 resolver，代码量反超 B**。
4. **建议做，且做 B**（手写最小注册表 + 深路径）：本仓组件面只有 **14 个标签 / 25 处 / 3 个文件**，
   维护成本 ≈ 每新增组件 1 行；零新依赖（A 要新增 1 个 devDependency，实测带进 **31 个包**）。
5. 门槛**不放宽**：2.5 MB / 800 kB 原样，改完 raw 占 **45.6%**、gzip 占 **50.7%**（今天 74.0% / 79.5%）。

## 1 现状实测（基线 `2e557da`）

### 1.1 首屏与分块

| 口径 | 实测 | 说明 |
|---|---|---|
| 首屏 closure raw | **1,938,818 B = 1,893.38 KiB** | `apps/web/scripts/check-bundle-budget.mjs` 口径：入口 + 全部 `modulepreload` |
| 首屏 closure gzip | **651,556 B = 636.29 KiB** | 同上 |
| `index-*.js`（入口） | 814,750 B | 业务代码 |
| `vendor-element-*.js` | **939,407 B = 917.39 KiB** | **占首屏 raw 48.5% / gzip 46.4%** |
| `vendor-vue` / `vendor-core` | 112,810 / 71,851 B | |
| `vendor-element-*.css` | **364,058 B = 355.52 KiB** | **不计入 closure**（`rel=stylesheet` 被口径排除） |
| 全量 CSS（dist 里所有 .css） | 735,431 B = 718.19 KiB | 底座 CSS 的 48.5% 来自 element-plus |

### 1.2 真的用了多少 ElementPlus

`grep -rho '<el-[a-z-]*' apps/web/src` ⇒ **14 个组件 / 25 处标签 / 3 个文件**：

| 组件 | 处数 | 文件 |
|---|---|---|
| `el-dropdown` / `-menu` / `-item` | 3 / 3 / 6 | `layouts/MainLayout.vue` |
| `el-container` / `el-header` / `el-main` / `el-aside` | 2 / 1 / 1 / 1 | 同上 + `views/LiveView.vue` |
| `el-menu` / `el-menu-item` | 1 / 1 | `layouts/MainLayout.vue` |
| `el-input` / `el-select` / `el-option` | 2 / 1 / 1 | `views/SourceManagerView.vue` 等 |
| `el-icon` / `el-tooltip` | 2 / 1 | `layouts/MainLayout.vue` |

其余口径（全部实测为 0，这决定了风险面）：

| 面 | 实测 |
|---|---|
| 服务式 API `ElMessage` / `ElMessageBox` / `ElNotification` / `ElLoading` | **0 处**（本仓用自己的 `src/toast.ts`，零依赖） |
| 指令 `v-loading` / `v-infinite-scroll` / `v-el-*` | **0 处** |
| 动态组件 `<component :is>` | **0 处** |
| 模板里拼 `'el-'` 字符串 | **0 处** |
| `@element-plus/icons-vue` | 2 个具名导入（`Search` / `Location`，`layouts/MainLayout.vue:8`），已摇树（chunk 里无未用图标名） |
| 挂载测试（`tests/mount/*.mount.ts`，152 例）里注册 ElementPlus | **0 处** |
| 主题变量覆盖 | `styles/theme.css` 覆盖 8 个 `--el-*`（button 4 + menu 4）；其中 **button 当前未使用**（覆盖是死代码），menu 在用 |

### 1.3 为什么 917 KiB：根入口不摇树

`element-plus/es/index.mjs` 前 283 行把每个组件模块都 `import` 进来，末尾 `makeInstaller([...])` 把全部
组件收进一个数组 ⇒ 数组构造是顶层副作用 ⇒ 只要从根入口导入任何名字，**所有组件模块都留下**。
对照实测（同一次构建、只改导入写法）：

| 导入写法 | `vendor-element` |
|---|---|
| `import ElementPlus from 'element-plus'`（现状） | 939,407 B |
| `import { ElMenu, … } from 'element-plus'`（14 个具名） | **936,850 B（−2,557 B）** |
| `import { ElMenu, … } from 'element-plus/es/components/menu/index.mjs'` 等 7 个深路径 | **195,440 B（−743,967 B）** |

## 2 方案对比

| 维度 | **A：`unplugin-vue-components` + `ElementPlusResolver`** | **B：手写最小注册表** |
|---|---|---|
| 改动文件 | `apps/web/vite.config.ts`（+3 行：import、`Components(...)`、resolver）+ `apps/web/src/main.ts`（−3 行：`ElementPlus` 导入 / `dist/index.css`；保留 `dark/css-vars.css`）；生成物 `components.d.ts`（`dts:false` 可关） | `apps/web/src/main.ts` **1 个文件，+30/−3**：7 行深路径 import（container/dropdown/menu/select/input/icon/tooltip 覆盖 14 个组件）+ 15 行样式入口 + 4 行组件数组 + 3 行 `app.use()` 循环 |
| 新依赖 | **+1 devDependency**（`unplugin-vue-components@32.1.0`）；实测 `npm i` 落地后 `node_modules` 顶层 **32 个条目（≈+31 包）**：`unplugin`/`unplugin-utils`/`local-pkg`/`mlly`/`magic-string`/`picomatch`/`tinyglobby`/`chokidar`/`obug` 及其传递依赖 ⇒ **与「零新依赖」硬约束直接冲突，须单独批** | **0**（`pnpm-lock.yaml` 零变动） |
| JS 收益（默认配置） | **0**：resolver 的 `from` 是 `element-plus/es`（= 根入口）。实测 `vendor-element` 936,850 B，与「根具名导入」同值 | **−743,967 B（−79.2%）** |
| CSS 收益 | 364,058 → **80,432 B**（resolver 的 `importStyle:'css'` 只引 `es/components/*/style/css`） | 364,058 → **80,432 B**（手写同样的 15 个 style 入口） |
| 服务式 API 处置 | 组件解析器**只管模板标签，不管函数式调用**。本仓 0 处 ⇒ 本轮无需 `unplugin-auto-import`；将来要用 `ElMessage` 必须自己写 `import { ElMessage } from 'element-plus/es/components/message/index.mjs'` + `import 'element-plus/es/components/message/style/css'`（`ElLoading` 还要 `app.use(ElLoadingDirective)`） | 同上，两行手写即可 |
| 可见性/可调试性 | 注册发生在构建期（模板里看不到注册表）；解析失败静默渲染空 + 控制台 warning | 注册表就是 `main.ts` 里的数组，**肉眼可审**；漏注册同样只是 warning，但可用静态扫描锁住（§6 步 3） |
| 与 `manualChunks` 交互 | 深路径 id 仍命中 `node_modules/(element-plus|@element-plus)/` ⇒ 仍归 `vendor-element`（实测 chunk 名保留）；但带上 `?` 的虚拟模块会被 `vite.config.ts:59` 的 `if (id.includes('?')) return undefined` 排除 ⇒ 有落进入口 chunk 的风险 | 纯静态 import（无 `?`），归组行为与今天完全一致（实测） |
| 结论 | 只有 **CSS** 收益 + 31 个新包 + 构建期魔法 | **JS + CSS 双收益、零依赖、30 行可审代码** |

> **A 想拿到 JS 收益**就得自定义 resolver 把 `from` 改成 `element-plus/es/components/<kebab>/index.mjs`，
> 那是 ≈20 行新 resolver + A 的全部依赖开销，**严格劣于 B**。

## 3 三口径收益（实测 vs 预估区间）

实验方式：临时改 `apps/web/src/main.ts` / 临时 `vite.config.exp.ts` + 仓库外插件（`/tmp/exp-ep`），
构建后**全部还原**（`git status` 只剩本轮脚本改动），未产生任何 `apps/**` 提交。

| 口径 | 基线 | A（默认 resolver） | B（深路径注册表） | 预估区间（B 的落地值） |
|---|---|---|---|---|
| `vendor-element` JS | 939,407 B / 917.39 KiB | 936,850 B（**−0.27%**） | **195,440 B / 190.86 KiB（−79.2%）** | 190~205 KiB |
| `vendor-element` CSS | 364,058 B / 355.52 KiB | 80,432 B（−77.9%） | **80,432 B / 78.55 KiB（−77.9%）** | 78~85 KiB |
| 全量 CSS | 735,431 B / 718.19 KiB | 451,805 B（−38.6%） | **451,805 B / 441.22 KiB（−38.6%）** | 440~455 KiB |
| 首屏 closure raw | 1,938,818 B / **1,893.38 KiB** | 1,936,167 B（−0.14%） | **1,194,874 B / 1,166.87 KiB（−38.4%）** | 1,167~1,185 KiB |
| 首屏 closure gzip | 651,556 B / **636.29 KiB** | 650,410 B（−0.18%） | **415,511 B / 405.77 KiB（−36.2%）** | 406~414 KiB |
| 入口 `index-*.js` | 814,750 B | 814,665 B | 814,941 B（+191 B，注册代码搬家） | 815 ± 1 kB |
| raw 占门槛（2,621,440 B） | 74.0% | 73.9% | **45.6%** | ≤46% |
| gzip 占门槛（819,200 B） | 79.5% | 79.4% | **50.7%** | ≤51% |

**假设（写清楚，免得把区间当承诺）**

1. 区间下界 = 本次实测（14 个组件 + 15 个 style 入口 + `dark/css-vars.css`）；上界留给
   「新增组件 / 深路径模块内部再引一个小依赖」的余量（每个组件实测增量 3~25 KiB，select/menu 最大）。
2. `vendor-element` 的树摇覆盖率不再有第二个大礼包：剩下的 190 KiB 里，`select`/`menu`/`dropdown`/`tooltip`
   四族 + `@floating-ui`/`@vueuse`/`async-validator` 的**共享运行时**是主体，继续拆会伤功能。
3. CSS 侧占比：element-plus 占今天全量 CSS 的 **49.5%**（364,058 / 735,431）；按需后占 17.9%（80,432 / 451,805）。
   样式文件粒度由 `es/components/*/style/css` 决定，**不随 tree-shaking 覆盖率变化**，所以 CSS 数字可当硬预算。
4. 已排除的假收益：`vendor-pdf` / `vendor-media` / `vendor-editor` 都是懒加载，不进 closure，本轮不碰。

## 4 风险清单（后果 + 检测手段）

| # | 风险 | 后果 | 检测手段 |
|---|---|---|---|
| 1 | **根导入陷阱**（把 `ElementPlus` 换具名导入就当按需做了） | JS 一分不省（实测 −0.27%），白改 | 构建后看 `vendor-element-*.js` 字节：**>220,000 B 即未生效** |
| 2 | **服务式 API**（`ElMessage`/`MessageBox`/`Notification`/`Loading`）不吃组件解析 | 运行时 `ElMessage is not defined` 白屏/报错（本仓今天 0 处，属预防） | `grep -rn "ElMessage\|ElMessageBox\|ElNotification\|ElLoading" apps/web/src`；阶段 3 加进扫描脚本 |
| 3 | **动态组件名** `<component :is>` | 值为 `'el-*'` 且未注册 ⇒ **静默渲染空**（最阴的一类） | 今天 0 处；阶段 3 静态扫描 `:is` 的字面量；运行时看 `[Vue warn] Failed to resolve component` |
| 4 | **指令** `v-loading` / `v-infinite-scroll` | 指令不注册 ⇒ 功能静默失效（loading 遮罩不出现） | 今天 0 处；`grep -rn "v-loading\|v-infinite-scroll" apps/web/src`；引入时 `app.use(ElLoadingDirective)` + `loading/style/css` |
| 5 | **主题变量 / 暗色模式** | `theme.css` 覆盖 8 个 `--el-*`（button 4 + menu 4）；少引对应组件的 `style/css` ⇒ 变量无定义 ⇒ **颜色静默退化**（暗色下最明显）。button 的 4 个覆盖今天是死代码（未使用该组件） | 逐组对表（覆盖的变量 ↔ 注册的组件）；视觉回归：暗色下菜单/下拉/输入框/分页；`getComputedStyle(el).getPropertyValue('--el-menu-bg-color')` 非空 |
| 6 | **模板里拼 `'el-'` 字符串**（`:is="'el-' + name"`） | 同 #3，静态扫描抓不到 | 今天 0 处；扫描 `'el-'` + `+` 组合 |
| 7 | **与 `manualChunks` 的交互** | 深路径仍归 `vendor-element`（实测）；带 `?` 的虚拟模块被 `vite.config.ts:59` 排除 ⇒ 组件落进入口 chunk，首屏总量不变但缓存粒度变差 | 构建后 `dist/assets/` 里必须仍有 `vendor-element-*.js` 且 ≈190 KiB；`index-*.js` 不得越过 830,000 B |
| 8 | **测试面** | `tests/mount/*`（152 例）不注册 ElementPlus，不受影响；但**没有一条用例会因漏注册而红**（未知组件只是 warning） | 靠阶段 3 的「模板标签 ⊆ 注册表」静态断言兜；本轮不改测试 |
| 9 | **首屏字节不变性**（本轮） | 若 `apps/web` 被误改，closure 会动 | 本报告基线 1,893.38 / 636.29 KiB，任何偏差即误改 |

**回滚方式（任一阶段，30 秒）**

```bash
git revert --no-edit <该阶段的 commit>   # 或 git restore --source=2e557da apps/web/src/main.ts
pnpm --filter @yuedu/web build           # 必须回到 1,893.38 / 636.29 KiB
```
回滚代价只有**一次**供应商 chunk 重下（≈918 KiB）；hash 变更不影响 `manualChunks` 分组与缓存稳定性设计
（`vite.config.ts:20-33` 的「按包拆」前提未变）。

## 5 落地拆分（门槛不放宽：raw 2,621,440 B / gzip 819,200 B 原样）

| 步 | 内容 | 验收值（硬） | 独立回滚点 |
|---|---|---|---|
| **1** | 只换样式入口：`dist/index.css` → 15 个 `es/components/*/style/css`（JS 注册表不动） | 全量 CSS 735,431 → **451,805 B ± 2%**；首屏 closure **不变**（1,893.38 / 636.29 KiB）；暗色/菜单/下拉/输入框/分页视觉无差异 | 是（1 文件） |
| **2** | JS 换深路径 + 最小注册表（本报告 B 的补丁） | `vendor-element` ≤ **210,000 B**；closure raw ≤ **1,210,000 B**；gzip ≤ **420,000 B**；`index-*.js` ≤ 830,000 B；`build` exit 0 | 是（1 文件） |
| **3** | 防漂移：脚本断言「`apps/web/src/**/*.vue` 里的 `el-*` 标签集合 ⊆ `main.ts` 注册表」+ 「`--el-*` 覆盖变量 ⊆ 已引样式」 | 新脚本 exit 0；故意删一个注册项必须 exit 1 | 是（脚本 1 个） |

三步各自独立提交、独立可回滚；**任一步不得改门槛数字**，也不得把组件挪进异步 chunk 来「达标」
（`check-bundle-budget.mjs` 的 closure 口径 + `tests/router-lazy.test.ts` 会抓）。

## 6 结论

- **建议做，选 B。** 实测收益 −743,944 B raw / −236,045 B gzip（closure），`vendor-element` −79.2%，
  且不新增任何依赖、不动模板、不改 `manualChunks`。
- **不建议做 A（至少不是现在做）**：默认配置 JS 收益为 0，却要背 1 个 devDependency / 31 个包，
  以及「构建期注册、失败静默」的调试成本。等组件面涨到 40+ 个、或团队愿意批依赖时再评估 A′（自定义 resolver）。
- **顺序**：先步 1（样式，纯收益、风险最低）→ 步 2（JS，收益主体）→ 步 3（锁漂移）。三步都在本轮之后，另行排期。

## 7 复算命令

```bash
pnpm --filter @yuedu/web build                                  # 基线：1,893.38 / 636.29 kB
node apps/web/scripts/check-bundle-budget.mjs --json             # rawBytes / gzipBytes
ls -l apps/web/dist/assets | grep vendor-element                 # 939,407 B
grep -rho '<el-[a-z-]*' apps/web/src | sort -u | wc -l           # 14 个组件
grep -rn 'ElMessage\|ElMessageBox\|ElNotification\|ElLoading' apps/web/src | wc -l   # 0
grep -rn 'v-loading\|v-infinite-scroll\|<component' apps/web/src | wc -l            # 0
node -e "const vm=require('node:vm');console.log(vm.runInContext('typeof console',vm.createContext({})))"  # object（不属于本仓注入表）
```
