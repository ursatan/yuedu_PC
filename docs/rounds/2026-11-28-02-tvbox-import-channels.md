# 2026-11-28-02 · #891 TVBox 导入链路：五条通道里的三条

> 承接 `2026-11-28-01`（A 阶段配置层）。用户补充需求：导入要支持「订阅地址 / 粘贴 JSON / 本地 JSON /
> 本地 py（多选）/ 本地包（含 zip）」五条通道，并确认 `data/TVBox`、`data/IPTV` 只是开发语料、不入库。
> 本轮把**前三条打通并端到端验证**，后两条给出设计（都依赖本轮没有的「资产落盘 + 新端点」）。

---

## 1. 本轮交付

| 改动 | 说明 |
|---|---|
| `ImportFormat` 加 `'tvbox'` | `importer.ts` + `api.ts` + 导入对话框格式选项（📺 TVBox 站点源） |
| **格式识别优先级** | tvbox 判据排在 maccms **之前** —— 一条 TVBox 站点也有 `api`，`detectCmsSource` 会把它抢走（`cms-source.ts:206-220` 只要非空 `api` 就认领） |
| **JSONC / 加密外壳兜底** | 严格 `JSON.parse` 失败后走 `unwrapConfigShell`，顺带支持 `base64**` / hex / hex-dollar 的配置 |
| **一份配置 → N 条源** | `expandTvBox`：CMS 型（type 0/1）投影成 `maccms` 源；js/jar/py 入 `tvbox` 源；`blocked` 不入库只记原因 |
| **分诊计数上屏** | `ImportParseResult.triage` → `ImportPreview.triage` → 对话框显示「本配置 N 站：现在能跑 X / 需 JS Y / 需 jar Z」 |
| 多仓引导 | `{urls:[…]}` 不展开（要联网），返回一条 hint 引导走订阅导入 |

用例：`packages/facade/src/__tests__/importer-tvbox.test.ts` **11 个**；facade 合计 **154 全绿**；engine-tvbox 53 全绿；`pnpm -r typecheck` 全过。

---

## 2. 端到端实测（真语料，走真实 HTTP 接口）

启服务（隔离实例 `PORT=3418`）→ `POST /api/sources/import-preview`：

| 输入 | format | parsedTotal | 分诊 |
|---|---|---|---|
| `TVBoxOSC/tvbox/api.json`（单仓） | tvbox | **178** | cms 7 · js 29 · py 5 · jar 137（ready 7） |
| `TVBox/lib/无忧.json`（**带 `//` 注释的 JSONC**） | tvbox | **154** | cms 7 · js 14 · py 0 · jar 133（ready 7） |
| `TVBox/本地仓库.json`（多仓） | tvbox | 0 | — 返回「请改用订阅导入」的 note |
| `TVBox/Bilibili/哔哩球星.json` | legado | 0 | 正确拒绝：那是**CMS 接口返回样本**（`{classes:[…]}`），不是配置 |

> 第二行是本轮最关键的验证：**四成语料是 JSONC**，不改解析层的话这批配置一份都导不进来。

---

## 3. 两个「差点写错」的地方

### 3.1 宽松解析不能对所有文本生效

第一版把 `unwrapConfigShell` 当成 `JSON.parse` 的通用兜底，结果既有用例立刻红：

```
输入 '{ "bookSourceUrl": }'（语法错误）
期望 「既不是合法的书源 JSON…」
实得 「第 1 条缺少 bookSourceUrl」
```

`parseJsonLoose` 会把空值"修"成 `''`，于是一个**语法错误**被伪装成**缺字段** —— 诊断质量倒退。
⇒ 只在「解出来确实是 TVBox 形态」或「走的是加密外壳（`kind !== 'plain'`，形态无歧义）」时放行。

### 3.2 不能按 `(type, api)` 去重

上一轮报告里我写过「导入必须按 `(type,api,key)` 去重（语料 90.3% 重复）」。落到实现发现**前提不成立**：

- 同一份配置内的同 `key` 重复，`normalizeConfig` **已经**按上游语义（后者不覆盖前者）丢掉了；
- 跨仓库/跨导入的重复，`hub.importRows` 按派生 id 判「重复」，预览默认不勾选（`#351`）—— 已有现成机制；
- 而**同一个 CMS 接口挂两条不同线路名（`key` 不同）是合法且常见**的，按 api 合并会让用户丢一条线路。

⇒ 那层去重是重复劳动且有害，删掉，用例改成锁真实语义（同 key 留先者 / 同 api 不同 key 两条都留）。

---

## 4. 五条通道的现状

| 通道 | 状态 | 说明 |
|---|---|---|
| ① 订阅地址导入（**单仓**） | ✅ | 服务端抓 URL → 同一 text 管道 |
| ② 粘贴 JSON | ✅ | 含 JSONC、加密外壳 |
| ③ 本地 JSON | ✅ | 浏览器读文本 → 同一管道（`.json/.txt/.csv/.js`） |
| ①' 订阅地址（**多仓**） | ⏳ | 需联网抓 N 个子配置 ⇒ 归订阅层（下一轮） |
| ④ 本地 `.py`（多选） | ⏳ | 需资产落盘 + 新端点（见 §5） |
| ⑤ 本地包 / 本地包 zip | ⏳ | 需解包 + 每包独立根目录 |

---

## 5. ④⑤ 的设计（下一轮直接照做）

**共同前提**：需要一个「本地资产目录」。约定：

```
<DATA_DIR>/tvbox-assets/<sha256前16位>/<原文件名>
```
- 按内容哈希分目录 ⇒ 同一文件重复导入不产生副本；换名同内容也算同一个。
- `.gitignore` 必须加 `data/tvbox-assets/`（与 `data/TVBox/` 同理：都是第三方源资产，不入库）。

**④ 本地 `.py` 多选**
- 端点 `POST /api/tvbox/assets`（body 是 `{files:[{name, text}]}`，浏览器读文本后上传，**不需要 multipart**，避免新增依赖）；
- 落盘后为每个文件生成一条源：`{key, name, type:3, api:'localpy://<hash>/<name>.py'}`；
- `triage.ts` 需新增 `localpy:` 前缀识别 → `runtime:'py'`, `status:'planned'`（当前会被误判成 jar）。

**⑤ 本地包 / zip**
- zip：`POST /api/tvbox/package` 上传 → 解包到 `<DATA_DIR>/tvbox-packages/<hash>/`（**必须防 zip 穿越**：拒绝 `..` 与绝对路径）；
- 目录：Electron 下可直接给路径；Web 下用 `<input webkitdirectory>` 收集相对路径后同样上传；
- 解包后扫描包内清单（`config.json` / `api.json` / `*.txt` 的 `urls`），把 `clan://localhost/<rel>` 的根**绑定到这个包目录**（而不是全局单根）⇒ 订阅实体要带 `root` 字段；
- 包内 `spider.jar` / `*.js` / `*.py` 就是 ④ 的资产，接口可直接复用。

---

## 6. 下一步

1. 订阅实体扩展（`dialect/scope/parentId/root/triage`）+ 多仓展开端点；
2. 本地资产目录 + `/api/tvbox/assets` + `triage` 认 `localpy:`;
3. 本地包/zip 解包与包根绑定；
4. 然后才轮到 C（JS/drpy 运行时）—— 因为导入链路不打通，运行时做出来也没东西可跑。
