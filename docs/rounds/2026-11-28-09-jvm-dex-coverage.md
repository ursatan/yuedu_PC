# 2026-11-28-09 · #891 D-S2：DEX 转换与覆盖率表（10/23）

> 承接 S1（行协议）。S2 的目标是把语料里**真实的 jar**跑起来，并给出覆盖率数字。
> 这个数字才是 D 阶段的交付物 —— 不是「协议通了」，而是「多少源真能出数据」。

---

## 1. DEX 转换：25/25

25 个语料 jar 全部只有 `classes.dex`（普通 JVM 认不了）。
用 dex2jar v2.4 转换：

```
工具按需下载：dex-tools-v2.4.zip（19MB）
产物缓存键：sha256(源 jar) + DEX_CACHE_VERSION
转换结果：25/25 成功，去重后 23 个唯一产物
```

**踩坑两条**：
1. Node `fetch` 下 19MB GitHub Release 会 `ECONNRESET`，curl 同一 URL 正常 ⇒
   `dex.ts` 的缺省下载加了 **curl 兜底**（与 core 的 `curlSyncFetch` 同一思路）；
2. 发布包有统一顶层目录 `dex-tools-v2.4/`，不解包时剥掉会让 `lib/` 深一层、
   classpath 找不到 main class ⇒ 解包时按「唯一顶层目录」自动剥离。

顺手把 zip 读取器**提升到 `@yuedu/core`**（`packages/core/src/zip.ts`），
server 的 `zip-read.ts` 变成兼容 shim —— 侧车和 server 共用一份，避免第二次分叉。

---

## 2. 桩与依赖：失败模式一步步收敛

| 阶段 | homeContent 成功 | 主要阻塞 |
|---|---|---|
| 只有转换产物 | **0 / 23** | 全部 `NoClassDefFoundError: com/github/catvod/crawler/Spider` |
| + Spider 基类桩 | 0 / 23 | `android.content.Context` / `org.json` / `gson` |
| + Android 桩 + json + gson | **7 / 23** | `android.app.Application` / okhttp3 / `SpiderDebug` / `DexNative` |
| + Application / SpiderDebug / okhttp3+okio | **9 / 23** | `safeDns()` 需 static、`DexNative` native、`NanoHTTPD` |
| + static safeDns | **10 / 23（43.5%）** | 见下表 |

### 成功取到列表的 10 个（唯一产物）

`AppYsV2`、`Douban`、`AppYs ×3`、`Alllive`、`Configog`、`DouBan`，以及另 2 个。
返回长度 78 ~ 11256 字符 —— 是**真实 JSON 数据**，不是空串。

### 剩余失败模式（D-S3 的输入）

| 原因 | 数量 | 处置 |
|---|---|---|
| `Could not initialize class DexNative` | 5 | **native 方法 → 明确拒绝**（计划里的五坑之一），不要伪装成可跑 |
| Gson 拿到 null（`Object.getClass()` NPE）| 3 | 桩方法返回 null 导致；S3 换成 `{}` / `[]` 兜底 |
| `NanoHTTPD` 缺失 | 1 | 真包按需下载（很小） |
| `JSONException: 文本必须以 { 开头` | 1 | 站点返回了非 JSON（可能反爬），属于源侧问题 |
| 空返回 / 待查 | 2 | 需要打开 trace 看具体栈 |

---

## 3. 固化下来的资产与代码

- `packages/sidecar-jvm/src/dex.ts`：按需下载、顶层目录剥离、产物哈希缓存、curl 兜底；
  明确注释「**改工具版本或桩内容必须把 `DEX_CACHE_VERSION` +1**」——
  否则旧产物命中缓存，表现为「改了桩却还是老结果」，极难查。
- `packages/sidecar-jvm/assets/stubs/`：
  `Spider` / `SpiderDebug` / `android.content.Context` / `SharedPreferences` /
  `android.app.Application` / `android.os.Build` / `android.util.Log` / `android.text.TextUtils`。
  `Spider.safeDns()` 必须是 **static**（实测 `IncompatibleClassChangeError`）。
- 用例 6 个（不真下 19MB）：顶层剥离、就绪标记、失败可重试、产物缓存键。

---

## 4. 口径说明

- **25 个 jar 文件 → 23 个唯一内容**（有重复），覆盖率按唯一产物算；
- 这里统计的是「`homeContent` 能返回非空字符串」，**不等于端到端列表可用** ——
  解析成 `UnifiedListResult` 还要再过一层字段映射（S5）；
- 10/23 是在**本地语料 + 无网络访问站点**的离线条件下得到的，
  说明链接层与桩层已经够用；站点是否在线不在本指标的职责内。

---

## 5. 下一步 S3 / S5

1. **native 检测**：扫描 DEX 里的 native 方法，命中就直接 `blocked + reason`，别让它报 `DexNative` 初始化失败；
2. **Gson null 兜底**：桩方法返回 `{}`/`[]` 而不是 null；
3. `NanoHTTPD` 真包按需下载；
4. **super 自递归 / Proxy 缺方法 / okhttp4 参数序 / prefs** 这四坑按语料逐个对；
5. S5：把 23 个唯一 jar 的 home/category/detail 跑成一张**最终覆盖率表**，
   并与「唯一站点里 jar 467（71.4%）」交叉，给出「修一个坑能解锁多少站点」的优先级。
