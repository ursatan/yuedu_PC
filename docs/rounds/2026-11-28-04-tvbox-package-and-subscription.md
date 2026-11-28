# 2026-11-28-04 · #891 B3 收口：本地包 / zip、订阅实体扩展

> 承接 `-03`。五条导入通道至此全部打通。本轮主体是**自己写 zip 读取**（不引新依赖）
> 与**包根绑定**，并把订阅实体扩成能承载多仓/包信息的形态。

---

## 1. zip 读取器 `apps/server/src/zip-read.ts`

仓库没有解压依赖（连 `@fastify/multipart` 都没装），为这一个用途引包不划算。
用 `zlib.inflateRawSync` + ZIP 中央目录解析实现，约 180 行，只读、同步、不引依赖。

| 能力 | 状态 |
|---|---|
| stored（method 0） | ✅ |
| deflate（method 8） | ✅ |
| Zip64 / 加密条目 / 符号链接 / 分卷 | ❌ **明确拒绝**，不猜 |

**安全边界**（zip 是用户从网上下的，不可信）：

- `safeEntryPath()`：绝对路径、盘符、`..` 段、控制字符一律拒绝 —— 即便规范化后仍在根内也 **fail closed**；
- Unix 模式里的符号链接（`S_IFLNK`）跳过，不落地成普通文件；
- 解压总量 512MB / 5000 条目上限，声明大小与实际不符视为损坏（zip 炸弹的廉价信号）；
- 失败时返回**空 entries**（不做「部分成功」——半个包比失败更难查）。

用例 7 个：stored / deflate / 目录条目 / 符号链接 / 4 种穿越路径 / 非 zip 与截断。

---

## 2. 本地包 `apps/server/src/tvbox-package.ts`

```
<DATA_DIR>/tvbox-packages/<sha256前16>/
  TVBox/config.json
  TVBox/lib/...
  TVBox/jar/...
  index.json（清单）
```

**候选根而不是单一根**：配置里的 `clan://localhost/TVBox/lib/a.json` 在安卓上指「内部存储/TVBox/…」，
解包后却是 `<packages>/<hash>/TVBox/…`；有的包又把 `TVBox` 这层省掉。
⇒ 每个包记录 `[解包目录, 每个顶层子目录]` 一组候选根，解析时逐个试。
用例里两种写法都验证通过。

**主配置选择**：`config.json` > `api.json` > 路径浅 > 站点多。
只登记**不改写**包内 api —— C/D/E 运行时还没接，现在做「包内资产 → `local*://`」映射只会得到无法验证的引用。

**流程刻意分两段**（重要）：
```
上传 zip → 解包 + 找配置 → 返回主配置原文
                                  ↓
                       喂给既有导入对话框预览 → 用户勾选 → 确认
```
不在上传这一步直接入库：一个包里常有多份配置（不同线路），让用户勾选比服务端猜可靠。
用的是对话框现成的 `initialText` prop，**没有新建确认界面**。

### 端到端实测（真语料打 zip，隔离实例 PORT=3421）

```
POST /api/tvbox/package  → 200
pkg.id=6c7638ebd1d84b39
configs=[{TVBox/config.json, 154站, ready 7}, {TVBox/api.json, 178站, ready 7}]
main=TVBox/config.json (74614 字符)
→ POST /api/sources/import-preview → format=tvbox, total=154, triage={cms7,js14,jar133,ready7}
```

修了一个 UX 细节：配置没有 `name` 字段时提示显示「未命名配置」，改成用文件名兜底。

---

## 3. 订阅实体扩展

`SourceSubscription` 增加 5 个**可选**字段（老地址簿零迁移）：

```ts
dialect?: 'legado' | 'tvbox'
scope?: 'single' | 'multi' | 'local'
parentId?: string     // 多仓展开出的子配置指回父仓库
root?: string         // 本地包根目录（clan:// 解析用）
triage?: { total, cms, js, py, jar, local, unknown, ready }
```

顺带修了一个存量小问题：`FORMATS` 原来只有 `auto|legado|maccms`，**RSS 订阅会被悄悄降级成 auto**，
现在补上 `rss` 与 `tvbox`。非法 scope/dialect、形状不全的 triage 一律丢弃，不存半个对象。
用例 5 个，含「老 6 字段读写一圈字段不变」。

---

## 4. 五条导入通道状态（全部完成）

| 通道 | 落点 |
|---|---|
| ① 订阅地址（单仓 + 多仓自动展开） | `resolveImportInput` + 展开缓存 |
| ② 粘贴 JSON（含 JSONC / 加密外壳） | `parseImportText` |
| ③ 本地 JSON | 同一文本通道 |
| ④ 本地 `.py` / `.js` 多选 | `/api/tvbox/assets` + 「🧩 本地蜘蛛」 |
| ⑤ 本地包 / zip | `/api/tvbox/package` + 「📦 本地包」 |

---

## 5. 用例与检查

| 包 | 数量 |
|---|---|
| `engine-tvbox` | **61** |
| `facade` | **154** |
| `apps/server` | **319**（+18：zip 7 · 包 6 · 订阅 5） |

`pnpm -r typecheck` 全过。`data/tvbox-packages/` 已加入 `.gitignore`。

---

## 6. 下一步：C（JS + drpy 运行时）

导入链路已经能把源弄进来，该让它们跑起来了：

1. **hiker 桩**（`req`/`joinUrl`/`pd`/`pdfh`/`pdfa`/`aesX`/`rsaX`/`local`/`getProxy`…）
   接进 `core/sandbox`，注意 worker 内与 L1 两边要同步（历史教训：漂移导致 11 个 API 缺失）。
2. **catvod JS spider 装载**：`__jsEvalReturn` / `export default` → `globalThis.__JS_SPIDER__` → 方法映射。
3. **drpy 规则解释器**（语料 492 条，占 js 的 65%）：模板继承 + `fy*` 占位 + `pdfh/pdfa`。
4. **包内资产映射**：把 `clan://` 解析接到包的候选根，`localpy:`/`localjs:` 接到资产目录。

验收：2 个 catvod 源 + 3 条 drpy 规则端到端取到列表。
