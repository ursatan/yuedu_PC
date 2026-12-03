# 2026-12-03-13 · `#941` wexguard 复刻评估：`classes.dex` 反编（106 个空壳）+ `wexshinidie.guard` 归属

> 承接 `#941` / `D16`。上一轮只做静态结论：jar 里是 `classes.dex` + ARM32/ARM64 `.so` + 986KB 加密载荷，
> 判定 PC 端无解并加拦截。本轮按用户要求**真正反编 `classes.dex`**，逐类确认实现位置，
> 并对「加密载荷里到底有没有接口逻辑」做可执行验证（Unicorn 模拟 ARM）。
>
> **结论不变，但证据升级：106 个 `csp_*Guard` 100% 是空壳（0/95 Java 可还原）；
> 真实实现只在 `wexshinidie.guard` 里，由 ARM-only `.so` 在运行时解密后交给 `DexClassLoader`。
> 机械翻译做不到；可用的只有标准 jar 的 17/95 等价类。**

## 0. 一句话结论

| 问题 | 结论 |
|-|-|
| `csp_*Guard` 类里有 URL / 参数 / 签名 / 解密逻辑吗？ | **没有。106 个 Guard 全部 `extends BaseSpiderGuard`，类体为空（174~187 B）。** |
| 95 条里 Java 层可还原多少？ | **0/95**（`BaseSpiderGuard` 只转发 `Init.getSpider(getClass().getName())`；`DexNative` 3 个方法全 `native`）。 |
| `wexshinidie.guard` 承载真正接口吗？ | **是。** 模拟 `.datadiv_decode` 后还原出 `assets/wexshinidie.guard`、`DexClassLoader`、`getResourceAsStream`、`loadClass` 等字符串；`.so` 的 `getLoader` 就是解密/装载入口。 |
| 能机械翻译成 Windows 实现吗？ | **不能。** 载荷熵 7.9942、无 dex/zip 头、非单字节 XOR/位置变换；`.so` 无 AES/ChaCha/SHA/TEA 常量，且 Obfuscator-LLVM 做了 data-div + 控制流平坦化；密钥不在已解密的 `.data` 里。 |
| 现实可用覆盖 | 标准 jar（`tan2.php`）**17/95** 同名/等价；公共 HTTP API 另有一小批（B站/豆瓣/斗鱼/虎牙/网易云等），其余 78 条必须跑 Guard。 |

## 1. 工具与产物

- `jadx`：GitHub 直连 116 MB，120 s 只下到 2.5 MB（超时），**未采用**。
- 反编链：仓库已有 `data/tvbox-assets/dex2jar/dex-tools-2.4` → `classes.dex` 转 `classes-dex2jar.jar`（76,996 B）
  → **CFR 0.152**（Maven 阿里云镜像，2.1 MB）反编出 **142 个 `.java`**（141 类 + `summary.txt`）。
- `baksmali 2.5.2` / `smali 2.5.2` thin jar（Maven 阿里云）已下载备用；thin jar 无 Main-Class，未使用。
- 本机无 `dexdump`/`jadx`/`adb`/`qemu-*`；`python 3.11` + `unicorn 2.1.4` + `capstone`/`pyelftools` 可用。
- 全部中间产物在 `tmp/guard-941/`（`cfr-out/`、`dec_v7.seg_bda4.bin`、`emu_*.py`、`verify-*.mjs`），未入库。

## 2. `classes.dex` 全量分类

`classes.dex` 40,024 B → CFR 142 个文件：

| 类别 | 数量 | 说明 |
|-|-:|-|
| `*Guard.java` | 107 | 106 个 `extends BaseSpiderGuard` + `BaseSpiderGuard` 本身 |
| 空壳 Guard | 106 | 文件 **174~187 B**，只有 `package/import/class X extends BaseSpiderGuard {}` |
| `BaseSpiderGuard` | 1 | 1,770 B；home/category/detail/search/player/action/destroy/init **全部转发**给 `Init.getSpider(getClass().getName())` |
| `DexNative` | 1 | `getLoader/getSpider/proxyInvoke` 三个 `native`；`<clinit>` 按 `Build.CPU_ABI` 选 `wexguard_v7/v8.so` 并 `System.load` |
| `Init` / `NativeFile` / `Proxy` | 3 | `DexClassLoader` 持有、缓存目录清理、`chmod 0500`、`Proxy.proxy` 转发 |
| `mergeguard/*` | 30 | JSON/注解库（`xmlpull` 字符串即来自这里），与站点逻辑无关 |

**逐类检查结果：没有发现任何一个 Guard 类包含 URL、请求参数、签名、解密或接口字段。**
`Select-String 'https?://'` 在 141 个类里只命中 `mergeguard` 的 `http://xmlpull.org/...`，无业务地址。

配置侧：95 个站点、**83 个不同 `api`**；`BiliGuard` 7 站、`WexAppV7Guard` 6 站、`NewDouBanGuard` 2 站，
其余 80 个各 1 站。类名全部能在 dex 中找到，但全部是空壳。

## 3. 3~5 个完整还原验证（真实拉数据）

因为 Guard 类本身没有逻辑，验证对象转为**标准 jar 里的同名/等价实现**（`tan2.php`，950,896 B）。
用仓库同款 `SpiderRunner`（临时 classpath，不改产品代码）实测：

| Guard 源 | 标准类 | 本次实测 |
|-|-|-|
| `NewDouBanGuard`×2 | `csp_Douban` | home 8 分类 / 20 条（首条《后会友期》） |
| `AiNewJuTouGuard` | `csp_Star2` | home 10 分类 / 540 条 |
| `WexAiJianPianGuard` | `csp_Jianpian` | home 7 分类 / 10 条 + 5 filters |
| `MusicAiTangDouGuard` | `csp_AppTd` | home 9 分类 / 16 条 + 9 filters |
| `AiNewHuaJuanGuard` | `csp_HjZhenCai` | home 5 分类 / 16 条 |
| `BiliGuard` | `csp_Bili` | category「吕剧」20 条 → detail 28 集（B站线路） |

另有 `AiNewWoggGuard→WoggSite`、`WexAiGuaZiGuard→Gz360`、`WexAiReBoGuard→AppRJ`、
`WexAppV7Guard（仅大师兄）→DaShiXiong` 已在 12-03-12 轮验证。
合计 **17/95** 有标准 jar 等价实现。

公共 HTTP 直连（本次复测，非 Guard 本体）：

| 接口 | 结果 |
|-|-|
| B站 `popular` / `view` / `search/type` | 200 / 200 / 200（这次 search 未 412） |
| 豆瓣 `j/search_subjects` / `rexxar` | 200 / 200 |
| 斗鱼 `gapi/rkc/directory` | 200 |
| 虎牙 `cache.php?m=LiveList` | 200（HTML 包裹 JSON） |
| 网易云 `api/search/get/web` | 200 |
| B站 `region` / 直播 `getList` / 酷我 `search` | -404 / -352 / `illegal` |

→ 公共 API 只能覆盖少数「大厂站」，不能覆盖 78 个 `AiNew*/WexAi*/ManJu*/DuanJu*/Anime*/Book*/Children*/Music*/Sport*/So*` 私有站。

## 4. `wexshinidie.guard` 与 `.so`：逻辑到底在哪

### 4.1 载荷不是明文 dex

| 指标 | 值 |
|-|-|
| 大小 / 熵 | 986,326 B / **7.9942**（参照标准 `tan2` classes.dex 2,480,440 B / **5.6008**） |
| 头 16 字节 | `ff c9 59 57 77 5f 4f 4f 4f 5f 05 47 58 e5 5f 5f`，无 `dex\n`/`PK`/gzip |
| 单字节 XOR / `^i` / `±i` | 256 个 key 均无 dex/zip 命中 |
| 16 B 块重复 | 61,645 块仅 1 个重复 → 非 ECB |
| 4 KB 窗口熵 | 7.52~7.95，整体接近均匀 |

### 4.2 `.so` 是唯一的解码器（Unicorn 实测）

- `wexguard_v7.so`（ARM32，48,364 B）/ `wexguard_v8.so`（AArch64，48,680 B），
  `DT_SONAME=libDexNative.so`，导出 `JNI_OnLoad`，三个 native 通过 `RegisterNatives` 动态注册；
  `.datadiv_decode*` 函数 10,184 / 11,248 B（Obfuscator-LLVM），`getLoader` 入口控制流平坦化。
- 用 Unicorn 模拟 ARM/Thumb 执行 `.datadiv_decode`（v7，0x17a0），**成功解密 `.data`**，还原出：
  `assets/wexshinidie.guard`、`dalvik/system/DexClassLoader`、`loadClass`、`getResourceAsStream`、
  `getCodeCacheDir` / `getCacheDir`、`sharedb` / `config.db`、`setWritable` / `setReadOnly`、
  `com.github.catvod.spider.ProxyOrigin`、`...InitOrigin.init`，以及 JNI 表 `proxyInvoke/getSpider/getLoader`
  （`.data` 0xc004 起；函数指针 0x5549 / 0x59ed / 0x6161）。
- 用 Python 伪造 JNIEnv 继续跑 `getLoader`，已观察到真实调用序列：
  `File(codeCacheDir,"sharedb")` → `File(...,"config.db")` → `exists/mkdirs/delete/setWritable`
  → `Init.classLoader()` → `getResourceAsStream("assets/wexshinidie.guard")`
  → `DexClassLoader(dexPath, optimizedDir, libPath, parent)`。
- 未完成的是**从 asset 字节到 dex 的 C 解密函数**：它不调用标准 crypto 库，`.so` 里也没有
  AES S-box / ChaCha `expand 32-byte k` / SHA-256 K / TEA delta；密钥不在已解密的 `.data` 中，
  而是代码立即数/运行时派生。要拿到明文 dex，必须继续完整模拟 JNI + 平坦化后的解密函数，
  或直接跑 ARM Android 环境。

### 4.3 能不能机械翻译

不能。缺的不是「dalvik 桩」，而是**明文 dex 本身**：

1. Java 层没有任何实现可翻译；
2. 真实类在 `.guard` 里，只有 ARM 原生解密器能还原；
3. 解密器被 Obfuscator-LLVM 做了 data-div + 控制流平坦化，且没有标准算法常量；
4. Windows x86_64 JVM 加载 `wexguard_v7/v8.so` 直接 `UnsatisfiedLinkError`（上一轮已逐层实测）。

## 5. 方案与代价

| 方案 | 覆盖 | 代价 | 建议 |
|-|-|-|-|
| A. Windows「Guard 适配器」硬映射 | 17/95（17.9%） | 低：一张 `Guard 类名 → 标准 jar 类名` 表 + 未命中明确报错；但 78 条仍不可用 | 可作为兜底，**不能当主方案** |
| B. 改用纯 Java spider 配置（影视仓 33 源） | 17/95 同名/等价，其余需另找纯 Java 源 | 低 | **推荐 D16-B** |
| C. 继续 Unicorn 完整 JNI 模拟，dump 明文 dex | 理论 95/95 | 高：要补 20+ JNI 函数、模拟平坦化解密、处理反调试；数天~周级，且成果随加固版本失效 | 仅研究向，不建议产品化 |
| D. Android 侧车（ARM64 真机/云机 + RPC） | 理论 100% | 很高：宿主 App、保活、分发、超时 | 仅最后兜底 |

若做 A，最小形态：

```ts
// 仅示意，本轮未落产品代码
type GuardResolution =
  | { kind: 'local'; target: string }      // 标准 jar 里的等价类
  | { kind: 'unsupported'; guard: string }; // 78 条：明确报错，不伪造可用

resolveGuard('NewDouBanGuard') // -> { kind: 'local', target: 'csp_Douban' }
resolveGuard('WexAiBoBoGuard') // -> { kind: 'unsupported', guard: 'WexAiBoBoGuard' }
```

适配器只应作为「检测到 ARM-only Guard jar 时」的替代路径：命中 17 条就走标准 jar，
未命中就抛「该 Guard 源需要 Android 端运行 wexguard，Windows 无等价实现」——不要静默返回空列表。

## 6. 本轮变更与边界

- 新增本 round；更新 `docs/live/backlog.md` 的 `D16` 证据与建议。
- **未改运行时代码、未重启 3000、未重建 dist**；上一轮 `isArmOnlyGuardJar` 拦截保持原样。
- 用户 95 条数据只读：只在临时副本/临时 classpath 上查询与抓取，未写库、未改 `raw`、未改配置。
- 反编/模拟脚本只在 `tmp/guard-941/`，未入库；如需复现按本文命令重跑即可。
