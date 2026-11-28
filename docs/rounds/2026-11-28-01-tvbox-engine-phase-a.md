# 2026-11-28-01 · #891 TVBox 引擎接入 A 阶段：配置层落地

> 本日三轮：①（凌晨）公开仓库/Release 收尾 → ②（上午）TVBox 生态调研出报告 → ③（本轮）开工 A 阶段。
> 决策来源：用户 2026-11-28 拍板 5 条（jar 侧车立项 · 首版不含直播 · parse 只按配置执行 · 先评估源管理 · 要订阅实体 + 单线路/多仓/本地）。
> 方案文档：`docs/ref/tvbox-ecosystem-research-2026-11-28.md`（v2）· `tvbox-sidecar-design-2026-11-28.md` · `tvbox-source-management-eval-2026-11-28.md`。

---

## 1. 本轮交付

新建 `packages/engine-tvbox`（`kind = 'tvbox'`），**只做配置层**：

| 文件 | 职责 |
|---|---|
| `src/config/shell.ts` | 五种配置外壳解开：明文（JSONC）/ `hex-dollar`（AES-128-CBC）/ `base64-star` / 裸 hex / `;pk;`（AES-128-ECB，需联网） |
| `src/config/model.ts` | 站点/配置模型 + 归一化（`type` 字符串、`ext` 对象序列化、开关 0/1、重复 key 先去者） |
| `src/config/triage.ts` | **分诊**：`api` 形态优先于 `type` → cms / js / py / jar / local，带 `status: ready\|planned\|blocked` |
| `src/config/repo.ts` | 仓库三形态（单线路/多仓/本地包）+ `clan://`/`file://` 解析（**逐段大小写不敏感**、拒绝 `..` 越界） |
| `src/config/cms.ts` | type 0/1 → `CmsSourceLike`（投影给 `engine-maccms`，**不 import 别的引擎**） |
| `src/engine.ts` | `RuleEngine` 骨架：`detect`/`compile`/`validate`，`capabilities = []` |

注册：`apps/server/src/{index,batch-child}.ts` 各加一行 `registerEngine(new TvBoxEngine())`；
`/api/engines` 实测返回 `{"kind":"tvbox","version":"0.1.0","capabilities":[]}`。

用例：**53 个全绿**（shell 10 · model 9 · triage 12 · repo 8 · cms 5 · engine 8 + 若干断言内嵌）。

---

## 2. 关键发现（都是真跑出来的）

### 2.1 「JSONC 需求」其实已经解决了

调研阶段判「需要新写 JSONC 解析器」。实测发现 `@yuedu/core` 的 `parseJsonLoose`（`json-loose.ts`）
**本来就吃 `//`、`/* */`、尾逗号、无引号键、BOM**：

| 口径 | 数字 |
|---|---|
| `data/TVBox` 里含 `{` 的文件 | 1044 |
| strict `JSON.parse` 通过 | 618 |
| `parseJsonLoose` 通过 | **1034**（**救回 416 个**） |
| 仍失败 | 10（README / 说明 / 直播 txt，本就不是配置） |

⇒ **不新写解析器**，`shell.ts` 直接复用。评估文档已按此回改（原写「缺 `S`」）。

### 2.2 站点总数被低估了 10 倍（口径修正）

上一版文档写「697 个站点」。那是**只统计严格 JSON 解析成功**的 32 份配置得出的 —— 大量配置是 JSONC，被直接跳过。
用新包全链路（外壳 → 仓库展开 → 归一 → 分诊）跑真实语料：

| 口径 | 数字 |
|---|---|
| 扫描入口文件 | 1098 |
| 真正含站点的配置 | **98**（多仓 11） |
| 站点条目 | **6775** |
| 去重后唯一站点 | **654**（**跨仓库重复 90.3%**） |
| 唯一站点分诊 | **jar 467（71.4%）** · cms 122（18.7%） · js 55（8.4%） · py 9（1.4%） · local 1 |
| 计数自洽 | ✅ 各运行时相加 == 总数 6775 |

**两个产品结论**：
1. jar 仍是大头（七成），侧车立项的决定站得住；
2. **多仓之间 90% 重复** ⇒ 导入必须按 `(type, api, key)` 去重，否则用户导 3 个仓库就看到 2000 条近似重复源。

### 2.3 语料里没有任何加密外壳

`random**` 0 处、`;pk;` 0 处、`$#` 仅 3 处且**全是 `lf_live*min.js` 的 JS 代码**（不是配置）。
⇒ 五种外壳是为**在线配置**准备的，本地语料验证不到；`hex-dollar` 只能靠自造密文做往返自洽（用例已覆盖）。

---

## 3. 踩坑（4 个用例先红，值得记）

| # | 现象 | 真因 | 修法 |
|---|---|---|---|
| 1 | JSONC 用例红 | 判据是「首字符 `{`」，而真实配置开头是 `//` 注释 ⇒ 掉进「未知外壳」 | **先 `parseJsonLoose` 看结果是不是对象**，不要看首字符 |
| 2 | `base64-star` 用例红 | 我照抄上游正则 `[A-Za-z0]{8}\*\*`（只认字母与字符 `0`），测试标记 `ab12CD34**` 含数字 | 放宽到 `[A-Za-z0-9]{8}\*\*`（标记只是锚点，放宽不会误判：明文已被 ① 先判掉） |
| 3 | `hex-dollar` 往返失败 | 我把外壳造成 `2423` + hex(`$#key#$iv13`) + …，**多套了一层** | 正确布局：`hex("$#"+key+"#$") + hex(密文) + hex(iv13)`；`2423` 本身就是 `$#` 的十六进制 |
| 4 | 大小写纠正用例红 | `existsSync(join(root, seg))` 在 Windows 上**大小写不敏感**，直接命中却保留了配置里的错误大小写 | 一律 `readdirSync` 回读**真实文件名**，不依赖文件系统宽容 |

> 第 4 条对实现有长期价值：返回真实路径后，缓存键、日志、二次打开都不会出现「同一个文件两个写法」。

---

## 4. 边界（刻意没做）

- `capabilities = []`：**没跑通的能力不声明**。js/jar/py 全是 `planned`，源管理页按 `status` 显示原因，
  不给用户一个点了必报错的入口。
- `jar` 站点 `compile` 返回 **warn 而非 error**：源是合法的，只是本仓还没接 JVM 侧车 ——
  把「我们没做」写成「源有问题」是甩锅。
- `local`（`clan://` 当 api 用）与未知 `type` 记 `blocked`：这类源在上游靠 App 内置资源兜住，桌面端没有。

---

## 5. 验收

| 判据（A 阶段约定） | 结果 |
|---|---|
| 3 份真实仓库导入成功 | ✅ 实际跑到 98 份配置 / 11 个多仓（远超 3 份） |
| 分诊计数相加 == sites 总数 | ✅ 6775 == 6775 |
| type 0/1 派生源能端到端 | ⏳ 投影函数 `toCmsSource` 已就绪并有用例；**真正入库+跑通留到 B 阶段**（需要改 importer 加 `tvbox` 格式） |
| 全仓类型检查 | ✅ `pnpm -r typecheck` 9 个包全过 |
| 引擎注册 | ✅ `/api/engines` 出现 tvbox |

---

## 6. 下一步（B 阶段）

1. `ImportFormat` 增加 `'tvbox'` + `detectImportFormat` 里**排在 maccms 之前**（`detectCmsSource` 只要看到非空 `api` 就认领，会把 tvbox 站点抢走 —— 这是已知冲突）。
2. 导入期：一份配置 → N 行（`cms` 投影成 `maccms` 源；其余入 `tvbox` 源；`planned` 的也入库但带原因）。
3. `SourceSubscription` 扩 `dialect/scope/parentId/triage` 四字段 + 多仓展开（`parentId` 折叠）。
4. 去重键 `(type, api, key)` —— 语料 90.3% 重复，不做的话列表会爆。
