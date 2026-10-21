# 2026-10-22（`#560` 书源目录解析：默认值不再悄悄指向测试夹具）

> 用户报「源 ID 从 URL 变成数字编号、导入的七猫 v3.9.61 突然没了」，并连问四条：
> 「我只在浏览器用 Web 端导入，为何说在桌面 App 数据目录？」「Web 端到底加载哪的数据？」
> 「为何 `start-server.bat` 启动也会加载不通位置的源？」「这种问题已第 2/3 次出现，修正这种偏差」。
> **结论先说：这次是我自己造成的** —— 我整天用裸 `node apps/desktop/server-bundle.mjs` 起服务，
> 而 `.bat` 里有一行硬编码 `YUEDU_BOOK_DIR` 盖住了默认值 ⇒ 两条启动路径读的是**两份不同的源库**。
> 用户从浏览器访问的 `:3000` 正是我起的那个进程（读的是测试夹具），不是 `.bat` 起的那个。

---

## 1. 症状 → 真因（一条链，四个断点）

| 用户看到的 | 真因 |
|---|---|
| 源 ID 从 `https___api-bc.wtzw.com_____API` 变成 `7698` 这类数字 | 夹具目录 `tests/fixtures/sources/book` 里 502 个文件中 **499 个文件名是数字**，源 id 默认取文件名 ⇒ 界面上一片数字编号 |
| 导入的七猫 v3.9.61「没了」 | 用户的源在 `data/sources/book-482`（文件名是 URL 派生的 id）。夹具里恰好也有一个内置 `七猫[官方]v3.1`（`7698.json`）—— **同名不同源**，看着像「被换成旧版」 |
| 「我只在浏览器导入，为何说桌面 App 数据目录」 | `#559` §15.6 我说过「桌包装 `userData/yuedu-data`」。这句话本身没错，但**回答错了对象**：用户访问的 Web 端加载哪个目录，取决于**那个服务进程**怎么起的、`YUEDU_BOOK_DIR` 是什么 —— 与桌面 App 是否在跑无关 |
| 「为何 .bat 启动也加载不通位置的源」 | `.bat` 里 `set YUEDU_BOOK_DIR=…\data\sources\book-482` 是**硬编码批号**。它盖住了默认值 ⇒ `.bat` 一路正常；而我裸起 node 没有这行 ⇒ 默认值悄悄落到夹具。**两条路径两套判据，必然分叉** |

> ★ 与 §15.6 同一个病根：**「我查的实例 ≠ 你在用的实例」**。这是同类偏差的第 2 次
> （第 1 次：把 dev 实例的当前状态当成「用户的源被覆盖了」）。用户说「已第 2/3 次出现」——
> 所以要修的不是这一次的表象，是**让这类偏差不可能再发生**。

## 2. 改法

| 件 | 落点 | 说明 |
|-|-|-|
| 目录解析 | `apps/server/src/source-dirs.ts`（新，114 行） | `resolveBookDir()`：① `YUEDU_BOOK_DIR` 显式给 ⇒ 用它（`env`，空目录也告警）② 否则扫 `data/sources/book-*` 取**批号最大且有源**的那批（`data`）③ 再退 `data/sources/book` ④ 都没有才用夹具，**必须带 `warning`**（`fixtures`）。批号只在**选目录**时用一次，之后一律以目录里的文件为准 —— 不硬编码 482 |
| 服务入口 | `apps/server/src/index.ts` | `BOOK_DIR` 改走 `resolveBookDir`；启动日志打印「书源目录：…（N 个 .json · 来源 …）」；`/api/diag` 新增 `paths`（`bookDir/bookDirOrigin/bookDirCount/batches/dataDir/cmsDir/importedFile/sourceCount/warning`）—— **「这个进程读的是哪」从靠猜变成可显示判据** |
| 启动脚本 | `start-server.bat` | **删掉硬编码 `set YUEDU_BOOK_DIR=…book-482`**，改注释说明「这就是 .bat 与裸 node 加载不同源库的原因」，保留一行可取消注释的 pin 行 |
| 前端 | `apps/web/src/views/SourceManagerView.vue` | 源管理页顶部横幅：`bookDirOrigin === 'fixtures'` ⇒ 红字「当前服务加载的是测试夹具源，不是你的源库」（含目录、文件数、**实际读进多少个源**、检测到的批次、修法）；其他 `warning` 也展示 |
| 回归锁 | `apps/server/src/__tests__/source-dirs-560.test.ts`（新） | 5/5：env 优先 / 挑最大批号（483 盖过 482）/ 空批号顺延 / 落夹具必须带 warning / env 指空目录也告警 |

★ 踩坑：`/api/diag` 的 `sourceCount` 写成 `hub.sources.size` —— `SourceStore#size` 是**方法**不是 Map 属性，
序列化后是个函数（JSON 里被直接丢掉）⇒ 前端拿到 `undefined`，「服务读进多少源」这个判据**静默失效**。
已改 `hub.sources.size()` 并在注释里钉死原因。这类「属性 vs 方法」在 TS 里不报错（`size` 确实存在），
只有**端到端看接口回体**才能发现 —— 与 `#553`「可下钻空桩让 `typeof` 失效」同族。

## 3. 数字

- **无环境变量裸起**（复现用户场景）：解析到 `data/sources/book-482`（484 个 .json · 来源 `data/sources` 最新批次）⇒
  加载 **479 书源 + 1 CMS**；巡检报 **715 源**（含覆盖层）；`/api/diag` 回 `bookDirOrigin: "data"`；**0 个数字 id**；七猫 v3.9.61 在位。
- 回归锁 `source-dirs-560` **5/5**。
- server 全量 **155/156**（唯一失败是 `login-window` 真 Chromium 端到端「关窗后补读」—— 即挂账中的 `#554` 抖动，单跑该文件 1/1 过；与 `#560` 无关联：本次改动不碰浏览器代码）。
- server `tsc --noEmit` **0 错**。

## 4. 顺手修（跑测试时撞见的既有抖动）

`webdav-sync.test.ts`「远端为空 ⇒ 全部上传」连跑 3 次 = 过/败/败：`uploaded` 期望 `['a','b']` 实得 `['b','a']`。
真因：`emptyShelfBook()` 的 `durChapterTime` 默认取 `Date.now()`，两本书创建差 1ms 就让 `listBooks` 的
默认排序（`lastRead` = `durChapterTime` 倒序）反转。修 = 该用例两本书显式给同一个 `durChapterTime`（平局 + 稳定排序 = 确定性）。
修后连跑 **5/5**。

## 5. 偏差修正（用户点名「第 2/3 次」）

1. **一切结论以「用户实际访问的那个进程」为准。** 报「你的源怎么了」之前，先确认自己查的是哪个实例：
   `/api/diag` 的 `paths` 就是干这个的。以后写结论必须带实例判据，不带就是猜。
2. **默认值不许指向测试数据。** 夹具只该被测试显式选中，不该是「忘了设环境变量时的静默归宿」。
3. **两处判据 = 必然分叉。** `.bat` 硬编码批号 + 代码默认值，就是「走 A 正常、走 B 换数据」的教科书形态；
   判据只能有一处（`resolveBookDir`），批号只在选目录时用一次。
