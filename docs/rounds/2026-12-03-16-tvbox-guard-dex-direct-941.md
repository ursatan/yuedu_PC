# 2026-12-03-16 · `#941` / `D16` 已脱壳明文 dex 直连 sidecar-jvm（PoC）

> 承接 `2026-12-03-12~14`。12-13 的结论是「Guard Java 层 0/95，真实实现只在
> `wexshinidie.guard`」；本轮用**已脱壳的明文 dex**（`tmp/guard-941/classes.dex`，
> 2,147,180 B，`dex\n035`，adler32 通过）反推：**直连可行**，但 dex2jar 的
> 构造器翻译缺陷必须修，另有 8 个站仍卡在 native `libwex`。
>
> 约束遵守：**未重启 3000、未重建 dist**；用户数据只读，全部实验在 `tmp/` 副本；
> 代码提交按显式路径。

## 0. 一句话结论

| 项 | 结果 |
|-|-|
| 95 个 Guard 真实类实例化 | **95/95**（补 `InitOrigin` Context + 7 个 Android 桩后） |
| `homeContent` 覆盖 | **82/95 站点条目**，**75/83 唯一类**（86.3% / 90.4%） |
| 10 个代表站完整 home→category→detail | **4 站全通**（WexAiReBo / AnimeAiMoDu / AiNewHuaJuan / AiNewPianKu） |
| 剩余 13 条 home 失败 | 配置未初始化 11、native crypto 1、超时 1 |
| `libwex` 依赖 | `LoadNiMa.decode/decodedata/contains` **仍是 native**，无纯 Java 实现 |
| 网盘复用 | 仅 **AList** 与 **Quark/UC/Baidu 驱动**可复用；10 个 Guard 网盘站多为 6~7 平台聚合，标准 jar 覆盖不到 115/123/139/光雅/迅雷/天翼 |
| 可复用加载路径 | `packages/sidecar-jvm/src/guard-dex.ts` + `SpiderRunner` InitOrigin + `tvbox-jar-runtime` 自动识别 |

## 1. PoC：dex → jar → JVM 的三个真实坑

### 1.1 直接 dex2jar 不能跑（证据）

- `dex2jar 2.4` 直转 `tmp/guard-941/decrypted-dex2jar.jar` 后：
  - OkHttp `d.b()` 里 `new-instance h0/a` + `invoke-direct Object.<init>` 被译成
    `new java/lang/Object` → `IncompatibleClassChangeError: Class java.lang.Object
    does not implement javax.net.ssl.X509TrustManager`；
  - `merge.l.h.u` 的 `new-instance l/f` 被译成 `new g1.a`（抽象 TypeToken）→
    `InstantiationError`；
  - `merge.z0.a.<init>` 调 `Enum.<init>`，JVM 校验器拒绝 → `VerifyError`。
- 根因：R8 省略了**无状态默认构造器**，DEX 允许 `new-instance 子类` +
  `invoke-direct 祖先.<init>`；dex2jar 用 `invoke-direct` 的 owner 反推 `new-instance`
  类型，于是把子类误判成祖先（`Object` / 抽象类）。

### 1.2 修复（可复现，不是一次性脚本）

`packages/sidecar-jvm/src/guard-dex.ts`：

1. `baksmali` 明文 dex；
2. 扫描 `new-instance vX, Lcls;`，向前找第一个作用在 `vX` 上的
   `invoke-direct Lsup-><init>(...)`；
   - 若 `sup != cls`：给 `cls` 补一个转发构造器（`cls.<init>` 调 `sup.<init>`），
     并把调用点改到 `cls.<init>`；
   - 支持 `v`/`p` 寄存器、逗号列表、`/range`、最远 300 行（构造参数准备可能很长），
     遇到该寄存器被重新赋值即停止；
3. 去掉 d2j-smali 写回不支持的 `AnnotationDefault` / `Target` / `Documented`，
   **保留 `Retention(RUNTIME)`** —— 否则 Gson 看不到 `@SerializedName`，home 会
   输出 `a/b/c` 而不是 `class/list`；
4. 重新 `smali` → dex → dex2jar；
5. 从「原始 dex 直转 jar」把带 `AnnotationDefault` 的注解类覆盖回来
   （`SerializedName.alternate()` 缺默认值会 `IncompleteAnnotationException`）。
6. 结果缓存：`data/tvbox-assets/dex2jar/guard-dex/v1/<sha20>/classes.jar`。

实测修复量：**1,196 个类 / 627 处调用点改写 / 189 个补构造器 / 3 个注解类回填**。

### 1.3 运行时补齐

- `SpiderRunner.initGuardOrigin(ctx)`：把 `InitOrigin.c` / `InitOrigin.f` 直接注入，
  **不调** `InitOrigin.init()`（会拉 ARM 的 libwex / GoProxy native）；同时把
  `ProxyOrigin.b` 预置 9978，避免首次 `getUrl` 扫 8964..9999 端口。
- 新增/补齐 Android 桩：`Editable`、`EditText`、`Cursor`、`TextWatcher`、
  `Layout`、`Spannable`、`MovementMethod`、`ArrowKeyMovementMethod`、`Canvas`、
  `RectF`、`Path`、`Shader`、`LinearGradient`、`PorterDuff`、`ColorStateList`、
  `ApplicationInfo`、`Build.CPU_ABI/SUPPORTED_ABIS`、`SharedPreferences.putLong/putFloat` 等。
- 脱壳 guard jar 启动 JVM 时加 `-noverify`（仅此路径；见
  `JvmSidecarOptions.jvmArgs`）。原因：仍有少量「调祖先构造器」的 DEX 合法字节码，
  JVM 校验器不接受；`-noverify` 实测可稳定跑完 home/category/detail。

## 2. 覆盖统计与失败分类

### 2.1 全量

| 阶段 | 结果 |
|-|-|
| 实例化 `Class.forName + newInstance + init` | **95/95**（`tmp/guard-941/poc/reuse-init.jsonl`） |
| `homeContent` | **82/95 条目**、**75/83 唯一类**（`reuse-home-all.jsonl`） |

### 2.2 home 失败 13 条 / 8 个唯一类

| 分类 | 站点 | 证据 |
|-|-|-|
| 配置未初始化（11 条） | WexAppV7 ×6、Emby、EmbyDiy、AList、WebDAV、DiyVod | 类能实例化，home 需要 ext/prefs（Emby 服务器、WebDAV 地址、Wex 配置、DiyVod 远程配置） |
| native crypto（1） | WexAiYiYs | `javax.crypto.BadPaddingException`，`MyCrypto` 的 AES 族为 native |
| 网络超时（1） | WexAiJuXiaFan | 30 s 无响应 |

### 2.3 10 个代表站

| 站点 | home | category | detail | 结论 |
|-|-|-|-|-|
| WexAiReBo | 10 类 / 16,178 B | 12 条 | 1 条，播放串 16,286 B | 全通 |
| AnimeAiMoDu | 5 类 / 216 B | 20 条 | 1 条，播放串 1,079 B | 全通（标准 MacCMS JSON） |
| 花卷 `AiNewHuaJuan` | 52 B | 40 条 | 1 条，播放串 615 B | 全通（pan 聚合） |
| AiNewPianKu | 4 类 / 25,689 B | 0 条* | 1 条（详情 429 B） | home/detail 通，category 列表为空* |
| AiNewGuanYing | 3 类 / 9,461 B | 0 条 | — | category 需 `gy:` 等扩展参数/服务端返回空 |
| ManJuAiHongGuo | 通 | 失败：`签名服务 HTTP 400: series_id must be numeric` | — | 需要数字 series_id / 远程签名参数 |
| ChildrenAiBaoBao | 通 | 失败：`Expected URL scheme 'http' or 'https'` | — | `ChildrenBase` native decode 返回空/乱码 |
| MyPan | 通 | 失败：`还没有配置夸克 Cookie` | — | 需要 `Wex_quark_cookie` |
| PanConfig（Wexconfig） | 通 | category “settings” 失败：`Canvas.drawOval` 等 UI 绘制桩缺失 | — | 配置面板是 Android 自绘 UI，非内容列表 |
| SoAiHaiYin | 通 | 失败：category 返回空串 → `JSONObject text must begin with '{'` | — | Push 聚合需 ext/配置 |

\* AiNewPianKu 的 category 返回 12,769 B，但 `list` 为空；详情可用，属站点端列表策略，不是运行时错误。

## 3. `libwex` 评估（8 个站）

`javap` 确认 `com.wexfnw.libso.LoadNiMa` 的
`contains` / `decode` / `decodedata` / `init` 全部是 **native**，dex 里没有纯 Java
替代实现。真实使用点：

| 类 | native 调用 | 影响 |
|-|-|-|
| `AnimeLegacyCyc`（`AnimeXiFan` 继承） | `decode` | home/category/detail 都需解码 |
| `ChildrenBase`（BaoBao/BeiWa/TuTu） | `decode` | category/detail |
| `ManJuAiHeMa` | `decode` | category/detail |
| `MusicAiIKtv`、`MusicAiLiYuan` | `decode` | 播放地址 |
| `MyPan$Pan115MineProvider` | `decode` | 115 网盘的“我的”列表；主流程可不用 |
| `MusicAiTangDou` | `decode` | 播放地址 |

另有 20+ 类只调 `LoadNiMa.contains(url)` 做域名判断；多数被 catch 或只影响
search/player，**不影响 home**（这也是 82/95 能出首页的原因）。

结论：这 8 个站若要在 Windows 端完整可用，仍需 **native 或逐站纯 Java 重写
decode 算法**；直连 dex 只能让它们的类加载/首页通过，不能解决解码。

## 4. 网盘复用核查（标准 jar `tan2.php`）

### 4.1 标准 jar 里确实有网盘实现

`data/tvbox-assets/jars/fba25c79f31b73d933f3.jar`（tan2.php，影视仓 36 站）：

- `com.github.catvod.spider.PanCms`、`PanTaskDialog`、`WoggSite`、`Ali`、`AList`；
- 驱动：`merge.a.H`（夸克）、`merge.a.L`（UC）、`merge.a.E`（百度）；
- 仓库侧：`tvbox-cookies.ts`（按站点/cookie 存储与注入）、
  `tvbox-pan-login.ts`（夸克/UC/百度扫码登录收取）、`tvbox-pan-cleanup.ts`（失效清理）。
- **没有**自动续期（无 refresh 定时任务）；**没有**转存实现（转存在 jar 的
  `PanTaskDialog`/驱动里，仓库只负责 cookie 与登录）。

### 4.2 10 个 Guard 网盘站映射

| Guard 类 | 平台（代码里的 ASCII 证据） | tan2 等价 | 复用结论 |
|-|-|-|-|
| `AList` | AList / 115 / 百度 | `AList`（AList 驱动） | **部分**：AList 部分可直接换，115/百度无 |
| `AiNewGuanYing` | 115/139/百度/光雅/magnet/夸克/迅雷 | `PanCms`（夸克/百度） | 2/7，部分 |
| `AiPan1Me` | 123pan 分享搜索 | 无 | 否 |
| `DiyVod` | 动态多平台（Push 派生） | 无 | 否 |
| `PanConfig` | 115/139/AList/百度/光雅/夸克/迅雷（配置中心） | 无等价 UI | 否（cookie 登录可复用） |
| `Push` | 115/ed2k/光雅/magnet | 无 | 否 |
| `SoAiAiPanSo` | 阿里云盘/夸克 | `Ali` + 夸克驱动 | 部分；仓库缺阿里 token 续期 |
| `SoAiHaiYin` | 115/139/阿里/百度/夸克/天翼/迅雷 | `PanCms`（夸克/百度/阿里） | 3/7，部分 |
| `SoAiPanSoo` | 夸克 | 夸克驱动 | **可复用（仅夸克）** |
| `SoAiQuanPan` | 115/139/百度/光雅/夸克/天翼/迅雷 | `PanCms`（夸克/百度） | 2/7，部分 |
| `MyPan`（附加） | 139（+115 “我的”） | 无 | 否（139 无驱动） |

### 4.3 实测（同一 sidecar 加载标准 tan2 jar）

| 用例 | 结果 | 说明 |
|-|-|-|
| `csp_AList`（标准 tan2） | home 605 B / 2 分类；category 80 B（`total=1, list=[]`） | 类加载与协议路径可跑；上游 AList 服务器对 category 返回空 |
| `csp_PanCms`（标准 tan2） | home 39 B / 0 分类 | 类加载/init 可跑；`pan1.me` 端不可用/反爬 |
| 夸克/UC/百度驱动 | 只读检查 jar 内 `merge.a.H/L/E` + 仓库 cookie 注入链 | 未做转存（避免写用户网盘）；驱动为 private，需经 `PanCms` 使用 |

结论：**网盘这块不能整体复用**。可复用的是：
1. `AList` 站（协议一致）；
2. 夸克/UC/百度三平台的驱动 + 仓库现有 cookie/扫码/清理；
3. `PanCms` 的 CMS→网盘播放骨架。
其余 115/123/139/光雅/迅雷/天翼/ed2k/magnet 聚合，仍需逐站重写或 native。

## 5. 代码落点

- 新增 `packages/sidecar-jvm/src/guard-dex.ts`（脱壳 dex 修复 + 缓存 + 注解回填）；
- `packages/sidecar-jvm/src/index.ts`：`JvmSidecarOptions.jvmArgs`，导出 guard-dex；
- `packages/sidecar-jvm/assets/SpiderRunner.java`：`initGuardOrigin(ctx)`；
- `packages/sidecar-jvm/assets/stubs/android/**`：上述 18 个桩；
- `apps/server/src/tvbox-jar-runtime.ts`：
  - `isDecryptedGuardJar` 自动识别（`classes.dex` + `assets/libwex_v*.so`，无 `wexguard_v*.so`）；
  - 走 `guardDex.prepare`，`guardRealClassOf(api)` 把 `csp_XxxGuard` → `Xxx`；
  - 该 jar 的 sidecar 加 `-noverify`。
- 验证：`pnpm --filter @yuedu/sidecar-jvm typecheck`、`pnpm --filter @yuedu/server typecheck` 均通过；
  `pnpm exec tsx tmp/poc/guard-e2e.mts` 端到端跑通 `WexAiReBo.homeContent`。

## 6. 结论与下一步

1. **直连可行**：95/95 可实例化，82/95 出首页；4 个代表站 home/category/detail 全通。
2. **仍需 native 的只有 `libwex.decode` 系**（8 站）和 `MyCrypto` 的 WexAiYiYs；
   其余失败都是配置/超时/UI 面板，不是加载器问题。
3. **与逐站重写的工量差**：直连路径已覆盖 90% 唯一类的 home；逐站重写 95 站
   至少 95 份抓取/解析/播放逻辑。剩余 13 条里 11 条是配置，补齐配置即可；
   真正要重写的仍是 8 个 native decode 站 + 123/139/115/光雅/迅雷等网盘平台。
4. **下一步**：
   - 把 `data/tvbox-assets` 的 `-noverify` 限制在 guard jar（已按 jar 设置，不全局）；
   - 给 PanConfig 的 settings/category 补 `Canvas.drawOval` 等 UI 桩，或把它降级为
     “配置中心仅 home”；
   - 用仓库 cookie 注入 `Wex_quark_cookie/Wex_baidu_cookie`，验证 Push/SoAi 系
     category/detail 的夸克/百度子集；
   - 若要覆盖 8 个 native 站，评估逆向 `libwex` 的 `decode` 或逐站纯 Java 重写。

## 7. 证据文件

- `tmp/guard-941/poc/reuse-init.jsonl`（95/95）
- `tmp/guard-941/poc/reuse-home-all.jsonl`（82/95）
- `tmp/guard-941/poc/reuse-full.jsonl`（4 站全通）
- `tmp/guard-941/poc/panconfig-full.jsonl`（部分站失败原因）
- `tmp/guard-941/poc/alist-standard-out.jsonl`、`pancms-standard-out.jsonl`
- `tmp/guard-941/poc/scan_ctors.py`、`repair_ctors2.py`（一次性取证脚本，仅 tmp）
