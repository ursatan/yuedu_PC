# 2026-12-03-12 · `#941` TVBox Guard 加固 jar：PC 端无解（ARM-only）+ 明确拦截

> 承接 `#939` / `D16`。用户给出 95 源整份配置（`http://tvbox.xn--4kq62z5rby2qupq9ub.top/`），
> 顶层 `spider` = `http://oss4liview.moji.com/thd_file/2026/12/03/223fc0ebcc6b8cd467e07d69b35aaf6c.jpg;md5;e6f918b56ed581000d9c5e2c12fc4771`，
> 本机已按 MD5 落盘（`e6f918b56ed581000d9c5e2c12fc4771.jar`，1,049,962 B）。
>
> **结论：这套加固 jar 在 Windows PC 上无解。** 它不是「缺 dalvik 桩」的问题，而是
> **Java 层全是空壳 + 原生库只有 ARM32/ARM64**；PC 上没有任何可执行的 Java 实现。
> 已加「ARM-only Guard jar」明确拦截（`#941`），不改用户 95 条数据，不重启 3000、不重建 dist。

## 0. 四条路一眼结论

| 路径 | 判定 | 一句话证据 |
|-|-|-|
| 1 解包找 x86 / 其它 spider | ❌ 无 | jar 内仅 `wexguard_v7.so`(ELF32/EM_ARM=40) + `wexguard_v8.so`(ELF64/EM_AARCH64=183)；配置只有 1 个 `spider` |
| 2 HTTP 直连绕开 | ⚠️ 仅公共 API 子集 | B站/豆瓣/斗鱼首页+详情可复刻；16 个 `ext` 只是分类/筛选配置，不含内容；95 条的 Guard 协议在加密 dex 里，无法通用复刻 |
| 3 补 dalvik 桩 | ❌ 必须原生 ARM | 补齐 `DexClassLoader`/`Build.CPU_ABI`/缓存目录/assets 后，卡在 `System.load(...wexguard_v8.so)`：`不是有效的 Win32 应用程序` |
| 4 Android 侧车 | ⚠️ 理论可行、代价高 | 需 ARM64 Android 运行时 + 宿主 App + RPC 桥；本机无 adb/emulator，x86_64 模拟器也载不动 ARM64 `.so` |

## 1. 路径 1：只有 ARM 原生库，没有 x86/x86_64

`jar tf` / zip 目录：

```
classes.dex                 40024
META-INF/MANIFEST.MF           69
assets/wexguard_v7.so       48364   ELF class=1 e_machine=40  (ARM 32)
assets/wexguard_v8.so       48680   ELF class=2 e_machine=183 (AArch64)
assets/wexshinidie.guard   986326   entropy 7.994，无 dex/zip 头（加密载荷）
```

`classes.dex` 只有 162 个类，全是空壳：`BaseSpiderGuard` 的 home/category/detail/search/player
全部转发给 `Init.getSpider(className)`；`DexNative` 的
`getLoader/getSpider/proxyInvoke` 都是 `native`；`DexNative.<clinit>` 按
`Build.CPU_ABI.contains("64")` 选 `wexguard_v8.so`，否则选 `wexguard_v7.so`，然后 `System.load`。
**没有 x86/x86_64 分支，也没有 Java 兜底实现。**

配置侧：95 个站点全部 `type=3`、`api=csp_*Guard`；16 条带 `ext`（8 个唯一 URL，全是分类/筛选配置）。
顶层只有 1 个 `spider`，没有第二份 spider 地址；`sites` 里也没有 per-site `jar`。
→ 路径 1 不能提供 PC 可执行版本。

## 2. 路径 2：HTTP 直连只对公共 API 子集成立

先看 `ext`：实测 3 个（豆瓣/戏曲/B站合集）内容都只有 `class`/`filters` 配置，**没有 vod 列表/详情**。
所以不能只靠 `ext` 复刻；Guard 自己的接口地址在 `.guard` 加密 dex 里。

抽 8 个家族 / 11 个接口实测：

| 家族 | 接口 | 结果 |
|-|-|-|
| 哔哩哔哩 | `x/web-interface/popular`、`x/web-interface/view` | 列表 + 详情 200；`search/type` 412（需 wbi/cookie） |
| 豆瓣 | `j/search_subjects`、`m.douban.com/rexxar/.../movie/{id}` | 列表 20 + 详情 200 |
| 斗鱼 | `gapi/rkc/directory/0_0/1`、`betard/{rid}` | 列表 + 房间详情 200 |
| 虎牙 | `cache.php?m=LiveList` | 列表 200；`profileRoom` 未返回可解析详情 |
| 网易云 | `api/search/get/web`、`api/song/detail` | 搜索 + 详情 200；outer url 返回 HTML 而非直链 |
| 哔哩直播 | `xlive/.../second/getList` | `-352` 风控 |
| 酷我 | `api/www/search/...` | 拒绝（需 token/cookie） |

判定：**公共 API 子集（B站/豆瓣/斗鱼等）可以做成 HTTP 直连**，但 95 条里大量是
`AiNew*/WexAi*/ManJu*/DuanJu*/Anime*/Book*/Children*/Music*/Sport*/So*` 私有接口，
不运行 Guard 无法知道路径/签名/字段；不存在「一套 HTTP 适配器覆盖 95 条」的方案。

## 3. 路径 3：补 dalvik 桩只能把错误推到原生加载

按 `SpiderRunner` 的真实调用链逐层补桩（临时 classpath，不改仓库产品代码）：

| 补到哪 | 下一步真实报错 |
|-|-|
| 原样 | `Init.class.getMethods()` → `NoClassDefFoundError: dalvik/system/DexClassLoader`；`initGlobal` 静默 catch ⇒ `Init.init` 未执行 ⇒ `Init.context()` 为 null |
| +`dalvik.system.DexClassLoader` 桩 | `NoSuchFieldError: android.os.Build.CPU_ABI` |
| +`Build.CPU_ABI` 桩 | `FileNotFoundException: ...\tvbox-cache\.wexfnw...`（桩 `getCacheDir()` 不 mkdir） |
| +mkdir 缓存目录 | `NullPointerException: InputStream.read`（converted jar 只有 class，没有 `assets/`） |
| +原 jar 进 classpath | **`UnsatisfiedLinkError: ...\.wexfnw...: 不是有效的 Win32 应用程序`** |

直接 `System.load` 两个 ELF：

- `wexguard_v8.so` → `不是有效的 Win32 应用程序`
- `wexguard_v7.so` → `Can't load this .dll (machine code=0x34) on a AMD 64-bit platform`

判定：即使把 `Init.context()`、`DexClassLoader`、`Build.CPU_ABI`、缓存目录全部补齐，
最终仍要执行 ARM 原生代码；**必须原生代码 ⇒ PC 不可行**。

## 4. 路径 4：Android 侧车评估

- 本机 `where adb` / `where emulator` 均无；WSL Ubuntu-22.04 存在，但未装 qemu，不能直接跑 Android ARM64 `.so`。
- x86_64 Android 模拟器不能加载 ARM64 `.so`（无通用 ARM translation）；ARM64 镜像在 x86 主机上靠 QEMU TCG，极慢。
- 真要做：ARM64 真机/云机 + 一个宿主 App（`Init.init(Context)` + `Spider` 接口）+ adb/HTTP RPC 桥；
  还要处理进程保活、超时、打包分发。
- 判定：**技术上可行，但不是桌面端轻量修复**；仅作为兜底。

## 5. 已实测的替代：纯 Java spider 配置

现有「影视仓」标准 jar（`http://118.89.172.248:8025/jar/tan2.php`，950,896 B，
SHA256 `0db21991380c90655773eea500309b5c13002d804a0d5b11152aa181a12243d3`）
里已有同名/等价实现。用 SpiderRunner 实测 9 个标准类：

| Guard 源 | 标准类 | 实测 home/category |
|-|-|-|
| `NewDouBanGuard` ×2 | `csp_Douban` | home 20 条 |
| `BiliGuard` ×7 | `csp_Bili` | category「吕剧」有数据（xiqu ext 实测；其余 6 条同结构未逐条） |
| `AiNewWoggGuard` | `csp_WoggSite` | home 20 条 |
| `AiNewHuaJuanGuard` | `csp_HjZhenCai` | home 5 分类 / 16 条 |
| `AiNewJuTouGuard` | `csp_Star2` | home 10 分类 / 540 条 |
| `WexAiGuaZiGuard` | `csp_Gz360` | home 10 分类 / 5 filters |
| `WexAiJianPianGuard` | `csp_Jianpian` | home 7 分类 / 10 条 + filters |
| `WexAiReBoGuard` | `csp_AppRJ` | home 10 分类 / 10 filters |
| `MusicAiTangDouGuard` | `csp_AppTd` | home 9 分类 / 16 条 |
| `WexAppV7Guard`（仅大师兄） | `csp_DaShiXiong`（ext `AppV7Dsx`） | home 6 分类 / 20 条 |

合计 **17/95** 能在标准 jar 里找到同名/等价实现（B站 7 条共用 `BiliGuard`，只逐条验证了戏曲；
其余为类级匹配）；剩余 78 条（直播/漫剧/短剧/动漫/听书/儿歌/音乐/
体育/盘搜/Emby/AList/WebDAV 等）当前标准 jar 没有对应类。
注意：这 17 条绝大多数已经在「影视仓」33 源里，**建议直接用纯 Java 配置**，不再为 Guard 做运行时硬映射。

## 6. 代码：只加「明确拦截」，不伪造可用

- `apps/server/src/tvbox-jar-runtime.ts`
  - 新增 `isArmOnlyGuardJar(path)`：zip 内有 `classes.dex` + `wexguard_v*.so` 且没有任何 x86/x86_64 `.so` → true。
  - `prepare()` 在 `jars.ensure()` 后先拦，抛：
    「该配置的 spider 是 ARM 加固包（wexguard：classes.dex + 仅 ARM32/ARM64 .so），Windows PC 端无法加载；
    请改用纯 Java spider 的配置，或在 Android 端使用该配置」。
- `apps/server/src/tvbox-jar-runtime.test.ts`：新增 2 个用例（ARM-only → true；普通 dex/普通 class/带 x86 → false）。

## 7. 验证与边界

- `pnpm exec tsx --test src/tvbox-jar-runtime.test.ts`：**5/5 pass**，exit 0。
- `pnpm typecheck`（@yuedu/server）：exit 0。
- 未重启 3000、未重建 dist；新文案要下次构建/重启后生效。
- 用户 95 条数据只读：只在备份库/临时副本上查询与抓取，未写库、未改 `raw`、未改配置。

## 8. 后续（D16）

- A（提供原 jar）已执行：jar 到位但 ARM-only，**PC 无解**。
- 建议 B：直接使用「影视仓」纯 Java spider 配置（33 源已可用；17 条与 Guard 同名/等价）；
  剩余分类找对应纯 Java 配置，或走 **C / Android 侧车**。
