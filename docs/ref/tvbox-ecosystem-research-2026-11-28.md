# TVBox 引擎纳入开发报告（9 参考项目 · 许可 × 可行性）

> 2026-11-28 · 调研 `F:\` 下 9 个 TVBox/FongMi 系项目，产出「能不能进、进哪部分、先做哪步」。
> 本文放 `docs/ref/`：它是**跨项目参考结论 + 开发方案**，不是待办清单；编号待办落 `docs/live/backlog.md` 后另行排期。
> 调研方式：直接读源码与 ADR，不依赖二手描述；每条结论可指到文件/行。
>
> **修订记录**
> - `v1`（本日 10:34 首版）：基于 7 个项目，结论「jar 侧车不立项」。
> - `v2`（本日 12:40）：用户补充 `F:\Win-box`（MIT）与 `F:\MisaTV`（GPL-3.0），**两者都已实现 PC 端 JVM 侧车 + 嵌入式 CPython**；
>   同时实测自有语料 `data/TVBox`（697 站点中 **jar 占 77%**）。⇒ **推翻 v1 的 jar 结论**，改为「立项，走 PC 端侧车」。
>   细节分册：[`tvbox-sidecar-design-2026-11-28.md`](tvbox-sidecar-design-2026-11-28.md)（三运行时）、
>   [`tvbox-source-management-eval-2026-11-28.md`](tvbox-source-management-eval-2026-11-28.md)（源管理评估）。

---

## 0. 口径与读法

- **许可三态**（沿用 `external-capability-synthesis-2026-11-06.md` 口径）：
  - **可移植**＝许可兼容，可拷代码进本仓（须保留版权声明）；
  - **参考设计**＝可读思路、**独立实现**，不拷代码；
  - **禁止**＝许可不允许（保留所有权利），只能借思想，任何源码都不得粘贴。
- **改动面**：`S`（≤1 天、单层）· `M`（跨 1~2 层、需回归）· `L`（跨端 + 新契约）。
- **本仓基线**：`yuedu_PC` 为 **GPL-3.0**（`LICENSE`），引擎已有 `legado` / `maccms` / `rss` 三个 `RuleEngine`。
- **一句话前提**：TVBox 生态的「源」是**用户的配置文件**，本仓立场（`#885` 首启空库）是**不内置、不提供任何源**——本方案不改这条。

---

## 1. 一页结论

| # | 结论 | 依据 | 影响 |
|---|---|---|---|
| **1** | **jar（DEX）支持立项，走 PC 端 JVM 侧车**（Android Runtime 暂搁置，待可行性评估） | `F:\Win-box`（MIT）与 `F:\MisaTV`（GPL-3.0）**各自独立实现过**：dex2jar + jlink JRE + Android 桩 + 反射 Runner；Win-box 的 spider 目录 **5715 行**且在迭代（产物格式已到 v5） | 这条路**被验证两次**，但代价是 6000 行级工程量，且**永远达不到 100% 覆盖** |
| **2** | **`.py` 支持立项**，嵌入式 CPython | Win-box 首次用到 `.py` 时下载 `python-3.11.6-embed`（≈11MB），装 wheel，离线降级 | 与 jar 共用「侧车 + 按需下载」模式 |
| **3** | **TVBox type 0/1 已被本仓 `engine-maccms` 覆盖** | `engine-maccms` 已支持 XML（`src/xml.ts`）与 `ac=videolist` 回退（`engine.ts:142-151`）；安卓端 type 0 = `ac=videolist`+XML、type 1 = `ac=detail`+JSON | 不写新解析器，只做 `site → CmsSource` 映射（`S`） |
| **4** | **自有语料里 jar 占七成**，这是必须做侧车的直接理由 | 实测 `data/TVBox`（A 阶段脚本全链路跑出，JSONC 生效后的权威口径）：98 份配置 / 11 个多仓 → 6775 条站点条目、**去重 654 个**；唯一站点里 **jar 467（71.4%）**、cms 122（18.7%）、js 55（8.4%）、py 9（1.4%）。**条目层面 77.5% 是 jar，且 90.3% 是跨仓库重复** | v1 的「jar 不划算」判断建立在别人的 13 个样本上，**不适用于我们的语料** |
| **5** | **源管理不另起页面**，做「三层模型 + 同一列表 + kind 过滤」 | 现有页面已有动态引擎下拉、健康检查、批量、回收站、导入预览、订阅地址簿 | 只需加「仓库折叠」与「运行时状态」两列（见评估分册） |

**净结论**：TVBox 可以纳入，路线是 **「协议兼容 + 四条运行时（CMS / JS+drpy / JVM / CPython）」**；
**Android Runtime 暂搁置**：当前不模拟 Dalvik / WebView / `.so` / 二级动态 DEX；是否实现待可行性评估后再定（用户 2026-11-28 调整）。

---

## 2. 许可矩阵（决定「能不能抄」）

| 项目 | 许可 | 三态 | 约束与动作 |
|---|---|---|---|
| `F:\Win-box` | **MIT**（Copyright 2026 yagami-hue） | **可移植** | ★ **首选移植对象**：TS/Electron 同栈；`src/engine/spider/` 5715 行覆盖 jar/py/js 三运行时。须在 `NOTICE.md` 记 MIT 声明 |
| `F:\MisaTV` | **GPL-3.0**（Win-box 的 Flutter 重写） | **可移植** | 与本仓同协议，可移植；但需跨语言翻译。**价值在它把运维痛点写成了基础设施**（`JvmStderrFilter`、`spider_env`、单源兜底 `hyms_native`） |
| `F:\tvbox-desktop-electron\tvbox-desktop` | **MIT** | **可移植** | 60 文件 / 11.2k 行：CMS+HTML 规则+直播+解析+代理全套 |
| `F:\tvbox-desktop` | **MIT**（Tauri 重写） | **可移植** | 5.5k 行；Rust 并发搜索/测速思路可借，栈不同只挑算法 |
| `F:\zyfun` | **AGPL-3.0**（原版全文，无附加条款） | **参考设计** | 88k 行最完整；但本仓有 Web 端被浏览器访问，内联 AGPL 会触发 §13 网络源码义务 ⇒ 等于全仓换证 |
| `F:\Box` | **AGPL-3.0** | **参考设计** | `catvod.crawler.Spider` 契约的权威出处 |
| `F:\AVBox` | **AGPL-3.0** | **参考设计** | 112k 行；`Global.kt` 的 JS 桥函数清单是最佳规格书 |
| `F:\TVBoxOS` | **AGPL-3.0** | **参考设计** | `pyramid/`＝Chaquopy，证明 py spider 是「打包 CPython」 |
| `F:\free-new-desk-public` | **保留所有权利** | **禁止** | 只能引其 ADR 与 census 结论当事实；代码一行不碰 |
| `F:\hikerView_PC`（技术方案 docx） | **无 LICENSE** | **禁止** | 按伯尔尼公约默认保留所有权利；**方案可以读，代码不能抄**。它给的 hiker 规则语法与 API 清单属「格式规格」，可独立实现 |

> **AGPL 边界**：GPLv3 §13 允许把 GPLv3 与 AGPLv3 链接成组合作品，但「AGPL 那部分仍归 AGPL」。实践上只要内联 AGPL 代码并对外分发/提供网络服务，整包须满足 AGPL。**本仓选择：AGPL 项目一律只取规格。**

---

## 3. 九项目画像

| 项目 | 形态 | 技术栈 | 规模 | 最后提交 | 定位 |
|---|---|---|---|---|---|
| **Win-box** | Windows 桌面 | Electron + TS + Vite | spider 目录 5.7k 行 | — | ★ **三运行时全实现、MIT、同栈**：jar(JVM 桥)/py(嵌入式 CPython)/js(node:vm+drpy) |
| **MisaTV** | Win/Android/Web | **Flutter/Dart** + fvp(libmdk) | `jar_spider/` 7.4k 行 | — | Win-box 的 Flutter 重写，**GPL-3.0**；jar 侧运维经验最详细 |
| free-new-desk-public | Windows 桌面 | Electron 44 + Vue3 + C++ PlayerHost + libmpv | 10.3k | 2026-11-21（v1.7.0） | ADR 齐全、有 JAR census；**许可最严** |
| tvbox-desktop-electron | Windows 桌面 | Electron 44 + React 19 + ArtPlayer | 11.2k | 2026-09-27 | 闭环完整，**MIT 可直接用** |
| tvbox-desktop | 三平台桌面 | Tauri 2 + Rust + React 18 | 5.5k | 2026-11-23 | 上者重写版，轻量化思路可借 |
| zyfun | 三平台桌面 | Electron + Vue + Fastify | 88.2k | 2026-06-25 | 适配器最多（17 种 type）；**无 jar** |
| Box | Android TV | Kotlin/Java + media3 + OkHttp | 62.7k | 2026-02-27（停更） | `catvod.crawler` 原始形态，契约最「素」 |
| AVBox | Android 手机/TV | Kotlin + media3 + QuickJS + Chaquopy | 112.4k | 2026-11-18 | 最活跃、工程规范最严，播放内核最强 |
| TVBoxOS | Android TV | Kotlin + media3 + QuickJS + Chaquopy | 71.5k | 2026-11-11 | AVBox 上游；`player/` `pyramid/` `quickjs/` 三模块分立 |

**选型建议**：**代码抄 Win-box（MIT、同栈、三运行时齐全）**；**契约权威看 Box**；**JS 桥函数清单看 AVBox**；**运维经验（堆栈折叠、单源兜底）看 MisaTV**；**架构取舍读 free-new-desk 的 ADR**；**覆盖面参照 zyfun**；**hiker 规则语法只读规格**。

---

## 4. TVBox 协议规范提取（实现依据）

### 4.1 配置外壳（一份配置 URL 可能是五种形态之一）

来源：`free-new-desk-public/docs/compatibility-protocol-reference.md`（独立复现）+ `Box/ApiConfig.java:106-120`（CBC/ECB 解密本体）、`:158-231`（`pk` / `clan` URL 外壳）。

| 形态 | 判据 | 处理 |
|---|---|---|
| 明文 | `{` 开头 | 直接 JSON（**需 JSONC 容错**，见 4.6） |
| `random**<b64>` | 前缀标记 | 去标记后 base64 → JSON |
| 纯 hex | 全 hex 字符 | hex → UTF-8 → JSON |
| `$#<key>#$<hex密文>` + 尾 13 字节 IV | 美元外壳 | **AES-128-CBC**；key 与 IV 用 ASCII `'0'` **右补齐到 16 字节** |
| `<url>;pk;<key>` | 分号 pk | 取前半 URL 抓回 hex，**AES-128-ECB**，key 同样 `'0'` 右补 |

> **纪律**：未知美元外壳要**显式失败**（如 `SRC_CONFIG_DECRYPT_FAIL`），**不要**依次试 MD5/SHA256/裸 key —— 那会把「协议不兼容」伪装成「随机失败」。

### 4.2 站点模型（`Box/ApiConfig.java:361-387`）

```
{ key, name, type, api, ext, jar, playUrl, playerType,
  searchable, quickSearch, filterable, hide, categories, click, style }
```

**`type` 语义（安卓端权威，`SourceViewModel.java:455-480`）**：

| type | 语义 | 请求形态 |
|---|---|---|
| **0** | XML CMS | `GET api?ac=videolist&ids=…` |
| **1** | JSON CMS | `GET api?ac=detail&ids=…` |
| **3** | **spider** | 走 `JarLoader`，`api` 是类名 `csp_Xxx` |
| **4** | api（自定义） | 同样进 `getCSP`，按 `api` 形态再分诊 |

**关键分诊（`ApiConfig.getCSP:739-747`）** —— 决定「这个源归哪个运行时」的唯一依据，**比 `type` 更有用**：

```java
if (api.endsWith(".js") || api.contains(".js?"))  → JsLoader    // JS spider
else if (api.contains(".py"))                     → PyLoader    // Python spider
else                                              → JarLoader   // 类名 / jar URL
```

### 4.3 spider 接口契约（`Box/.../crawler/Spider.java`）

```java
void   init(Context ctx, String extend)                    // extend = site.ext，原样透传
String homeContent(boolean filter)                         // {"class":[…], "filters":{…}, "list":[…]}
String homeVideoContent()                                  // {"list":[…]}  首页「最近更新」
String categoryContent(String tid, String pg, boolean filter, HashMap<String,String> extend)
String detailContent(List<String> ids)                     // {"list":[{vod_*, vod_play_from, vod_play_url}]}
String searchContent(String key, boolean quick)            // 三参重载多一个 pg
String playerContent(String flag, String id, List<String> vipFlags)
boolean manualVideoCheck() / isVideoFormat(String url)     // webview 嗅探判据
Object[] proxyLocal(Map<String,String> params)             // 源要自己当代理
String liveContent(String url)                             // 直播列表
void   destroy()
```

- **加载方式**：Android 用 `DexClassLoader`，类名固定 `com.github.catvod.spider.<api 去掉 csp_>`（`JarLoader.java:161,183`）。
- **jar 字段格式**：`<url>;md5;<hash>`；`jar` 为空表示用内置 main jar。
- `vod_play_from` / `vod_play_url` 用 `$$$` 分线路、`#` 分集、`$` 分「集名/地址」——与 `engine-maccms/src/playlist.ts` 口径一致。

### 4.4 JS 双层方言（**最易估错的地方**）

| 方言 | 语料实测 | 特征 | 需要 |
|---|---|---|---|
| **drpy 规则** | 492（+34 混写） | `var rule={…}`、`muban.`、`class_parse`、`lazy:'js:…'` | 规则解释器（模板继承 + `fy*` 占位 + `pdfh/pdfa`） |
| **catvod JS spider** | 22（+34 混写） | `__jsEvalReturn` / `export default`，方法 `home/category/detail/search/play` | 方法映射 + hiker 桩 |

JS spider 装载约定：`__jsEvalReturn()`（drpy 风格）或 `export default`；挂到 `globalThis.__JS_SPIDER__`（`Box/.../js/JsSpider.java:198-232`）。
方法名是**短名**：`init/home/homeVod/category/detail/search/play/action/proxy`。

宿主必须注入的全局（AVBox `crawler/js/Global.kt` 的 29 个 `@Function` 去重后）：

| 类别 | 函数 |
|---|---|
| HTTP | `req`/`_http`、`joinUrl`、`getProxy`、`js2Proxy`、`openStream`、`stream`、`streamClose` |
| HTML | `pd`、`pdfh`、`pdfa`、`pdfla`、`_htmlQuery` |
| 编解码 | `s2t`、`t2s`、`aesX`、`rsaX`、`rsaEncrypt`、`rsaDecrypt`、`md5`、`base64` |
| 环境 | `_getUserAgent`、`_getCookie`/`_setCookie`、`_session*`、`setTimeout`、`local`（源级 KV） |

### 4.5 parse 链（`PlayActivity.doParse:1569-1720`）

| parse.type | 行为 |
|---|---|
| **0** | **WebView 嗅探**：打开 `parse.url + 目标地址`，拦 m3u8/mp4，20s 超时 |
| **1** | **JSON 直链解析**：`GET parse.url?url=<目标>`，取直链（带 `ext.header`） |
| **3** | **JSON 聚合**：全部 `jx` 交给聚合接口 |
| **4** | **超级解析**：同上走「super」通道 |

> **决策 3（按建议）**：parse 链**只按用户自备配置执行、默认关闭**，不做开箱可用的一键解析（合规见 §7）。

### 4.6 仓库形态与 JSONC（决策 5 的落地前提）

| 形态 | 结构 | 语料样本 |
|---|---|---|
| **单线路** | `{"sites":[…]}` | `TVBoxOSC/tvbox/api.json` |
| **多仓** | `{"urls":[{"url","name"}]}` | `TVBox/本地仓库.json`、`TVBox/dc.txt`、`tvboxqq/index.txt` |
| **本地包** | `clan://localhost/<path>` · `file://<path>` | `clan://localhost/TVBoxOSC/本地仓/本地仓.txt` |

**JSONC 是硬需求**：语料 1046 个含 `{` 的文件里 **428 个（41%）strict `JSON.parse` 失败**，其中 **403 个含 `//` 注释**、15 个含尾逗号。
典型：`TVBox/本地仓库.json` 开头 4 行 `//公众号…` 注释。⇒ 解析层必须容忍注释/尾逗号/BOM。
**`clan://` 大小写不敏感**：语料里 `TVBox` 与 `tvbox` 混用，按字节比较会有一半读不到。

---

## 5. 为什么 jar 侧车现在可行（v1 结论为何被推翻）

### 5.1 v1 的依据与它的问题

v1 引 `free-new-desk` 的 census：13 个真实 JAR 里 **纯 JVM 可用 0 个**（DEX 2 / native 1 / Android 强依赖 8 / 无效 2），据此判「jar 不立项」。这个数据本身没错，但**推论错了**——它证明的是「纯 JVM 跑不了」，而侧车方案（**dex2jar + Android 桩**）本来就是另一条路，census 并不覆盖它。

### 5.2 决定性反证：两个项目各自实现了

| 项目 | 证据 |
|---|---|
| **Win-box**（MIT） | `JarSpiderBridge.ts` 文件头写死流程：`jar(dex) → 下载 → 提取 classes.dex → dex2jar → JVM 子进程 SpiderRunner 反射调用`；配套 `classFix.ts`(470) / `prefsShim.ts`(505) / `okhttp4Compat.ts`(202) / `appProxyStub.ts`(184) / `SpiderProcPool.ts`(489) / `nativeClass.ts`(36) |
| **MisaTV**（GPL-3.0） | `lib/services/jar_spider/spider_host.dart` 的 `JvmStderrFilter`：专门折叠 Java 堆栈（注释直说「一条异常会刷 15–25 行」） |

⇒ 这不是「理论上可能」，是**已被两个产品跑过多轮修坑的既成事实**。

### 5.3 我们自己的语料也要求它

A 阶段脚本（`unwrapConfigShell` → 仓库展开 → `normalizeConfig` → `triageSite`）跑 `data/TVBox` 的结果：

| 口径 | 数字 |
|---|---|
| 扫描入口文件 | 1098 |
| 真正含站点的配置 | **98**（其中多仓 11） |
| 站点条目 | **6775** |
| 去重后唯一站点 | **654**（跨仓库重复 **90.3%**，多个仓库互相抄同一批源） |
| 唯一站点分诊 | **jar 467（71.4%）**· cms 122（18.7%）· js 55（8.4%）· py 9（1.4%）· local 1 |

技术方案 docx 自己写的判据：「若 8 个源里 type 3 占比过半，说明首发应该先做 jar 旁路」——**七成是 jar，判据触发**。

> **顺带一个产品结论**：多仓之间 90% 重复，导入时**必须按 `(type, api, key)` 去重**，否则用户导入 3 个仓库就会看到 2000 条几乎一样的源。

### 5.4 但边界必须写死（不吹）

| 边界 | 后果 |
|---|---|
| **Android Runtime 暂搁置** | 当前不模拟 Dalvik / WebView / JNI `.so` / 二级动态 DEX；含 native 的 5 个 jar **不硬拒绝**，标记「搁置·待评估」并如实呈现取数失败原因（用户 2026-11-28 调整） |
| **12/25 的 jar 引用 `android/webkit`** | 这些源里「播放解析走 WebView」的部分必然失败 |
| **永远到不了 100%** | 加固壳、服务端改协议、壳 API 变更都会让「能加载」的源「取不到数据」（MisaTV 为 `csp_HmysGuard` 单独写了 Dart 兜底就是证据） |
| **需要运行时资产** | jlink JRE(40–50MB) + dex2jar(≈20MB) + CPython embed(≈11MB)。本机当前**没有 Java**，S1 前必须先拉资产 |

详见 [`tvbox-sidecar-design-2026-11-28.md`](tvbox-sidecar-design-2026-11-28.md)。

---

## 6. 与本仓现状的差量

| 能力 | 本仓现状 | 结论 |
|---|---|---|
| JSON CMS | `engine-maccms`（home/category/search/detail/play） | **已有对等**，吃 type 1 |
| XML CMS | `engine-maccms/src/xml.ts` + `ac=videolist` 回退 | **已有对等**，吃 type 0 |
| 选集解析 | `engine-maccms/src/playlist.ts` | **已有对等** |
| 视频播放 | `MediaPlayer.vue`（hls.js + 代理 + m3u8 相对地址补全） | 已有基础，缺多线路/选集编排 |
| 图片代理 / 防盗链 | `/api/proxy` + `#702` 图片独立 origin | **已有对等** |
| 批量导入（文件 → N 源） | `facade/importer.ts`（`previewImport`/`importRows`/`group`） | **已有对等** |
| 源订阅地址簿 | `SourceSubscription`（`B21`）+ `SourceSubscriptionsDialog` | **已有雏形**，需扩字段（见评估分册 §4） |
| 源管理页 | 引擎动态下拉 / 健康检查 / 批量 / 回收站 / 医生 / 导出 | **已有对等**，只需加折叠与运行时列 |
| JS 沙箱 | `core/sandbox`（worker 池 + L1 求值） | **已有对等**，加 hiker 桩 |
| 配置外壳解密 | 无 | **缺**（`S`） |
| JSONC + `clan://` | 无 | **缺**（`S`，41% 语料依赖） |
| drpy 规则解释器 | 无 | **缺**（`M`，覆盖 65% 的 js） |
| JVM / CPython 侧车 | 无 | **缺**（`L`，本期主体） |
| 直播 m3u/txt + EPG | 无 | **缺**（`L`，独立子系统） |
| Android Runtime | — | **暂时搁置**（用户 2026-11-28 调整，待可行性评估） |

---

## 7. 风险与合规

1. **AGPL 传染**（许可）：zyfun/Box/AVBox/TVBoxOS 只取规格；`hikerView` 无 LICENSE ⇒ 连注释结构都不能照抄。
2. **内容合规**：不内置、不推荐、不预置 parse 列表；parse 只执行用户自备配置；**不做付费解析**。
3. **远程代码执行**（安全，本期最高）：jar/py/js 都是陌生代码。必须子进程/worker 隔离、能力白名单、`-Xmx` 与超时、禁止 `Runtime.exec`、导入时二次确认。
4. **覆盖率的观感**：TVBox 源死亡率远高于书源，且失败多为**不可修**。源管理必须有分诊与运行时状态，否则用户会把「源坏了」当「软件坏了」。
5. **包体膨胀**：运行时资产全塞进去 +75MB。建议按需下载（已验证模式）。

---

## 8. 路线图（含决策 1/2/3/4/5 的落点）

| 阶段 | 内容 | 决策落点 | 验收（硬） |
|---|---|---|---|
| **A 配置与导入** | 五种外壳解密 + JSONC + `clan://`/`file://` + 单线路/多仓递归展开 + 分诊 | 决策 5 | 3 份真实仓库导入成功；分诊计数相加 = sites 总数；type 0/1 派生源端到端跑通 |
| **B 订阅与源管理** | `SourceSubscription` 扩展（scope/parentId/triage）+ 仓库折叠 + 运行时状态列 | 决策 4 | 多仓一键重同步；子配置可单刷；老数据零迁移 |
| **C JS 运行时** | hiker 桩（req/pd/pdfh/pdfa/aesX/local/getProxy）+ catvod 装载；**drpy 规则解释器** | — | 2 个 catvod 源 + 3 条 drpy 规则端到端 |
| **D JVM 侧车** | `--serve` 行协议 + Context 桩 + dex2jar + 产物缓存 + 五坑修复 | 决策 1 | 25 个 jar 全量跑出「能/不能/为什么」覆盖率表 |
| **E CPython 侧车** | embed 下载 + `base.spider` 桩 + wheel | 决策 1 | 2 个真实 `.py` 源端到端 |
| **F 播放链** | `playerContent` → `UnifiedPlay`；多线路/选集；parse 0/1 可选 | 决策 3 | 同源多线路可切；m3u8 经代理起播 |
| **G 直播（独立子系统）** | m3u/txt/json + 多线路合并 + 线路体检 + EPG | 决策 2 | 独立排期，不阻塞 A~F |

**当前不做、但不硬拒绝**：Android Runtime / WebView 仿真 / JNI `.so` / 二级动态 DEX —— 是否实现待可行性评估后决定（用户 2026-11-28 调整）。
**决策 2 的口径**：首版发布**不含**直播；直播作为独立子系统并行开发，但不进首版验收门。

---

## 9. 待拍板

| # | 问题 | 我的建议 |
|---|---|---|
| 1 | 运行时资产：**按需下载** vs **随包携带**（+75MB） | 按需下载 + 设置页可预下载 |
| 2 | drpy 解释器（492 规则，占 js 65%）是否与 JVM 同期 | 同期：比 jar 便宜且零外部依赖 |
| 3 | 是否允许「单源特例兜底」（MisaTV 的 `hyms_native` 手法） | 允许但登记为特例并在界面标注 |
| 4 | D 阶段覆盖率低于 40% 时的处置 | 降级为实验开关，资源转投 JS/drpy |

（原 v1 的「jar 是否接受不支持」「首版是否含直播」「parse 做到什么程度」「源管理共用」「是否要订阅实体」五项已由用户 2026-11-28 拍板，见 §8。）

---

## 10. 出处索引

| 事实 | 路径 |
|---|---|
| 三运行时全套实现（MIT，同栈） | `F:\Win-box\src\engine\spider\`（`JarSpiderBridge.ts` 2606 行等，合计 5715） |
| JVM 侧车流程与产物版本史 | `F:\Win-box\src\engine\spider\JarSpiderBridge.ts:1-56` |
| JVM 行协议 + 宿主代理端口 | `F:\Win-box\resources\jvm\SpiderRunner.java:1-60` |
| 堆栈折叠与单源兜底 | `F:\MisaTV\lib\services\jar_spider\spider_host.dart` · `hyms_native.dart` |
| spider 接口契约 | `F:\Box\app\src\main\java\com\github\catvod\crawler\Spider.java` |
| jar 类名解析 / `;md5;` / DexClassLoader | `F:\Box\...\crawler\JarLoader.java:150-195` |
| `getCSP` 三分诊（.js / .py / jar） | `F:\Box\...\api\ApiConfig.java:739-747` |
| type 0=videolist / 1=detail 实证 | `F:\Box\...\viewmodel\SourceViewModel.java:455-480` |
| JS spider 装载约定 | `F:\Box\...\util\js\JsSpider.java:198-232` |
| JS 桥全函数清单 | `F:\AVBox\...\crawler\js\Global.kt`（29 个 `@Function`） |
| `clan://` 本地包寻址 | `F:\Box\...\api\ApiConfig.java:162,169,229` |
| parse type 0/1/3/4 行为 | `F:\Box\...\activity\PlayActivity.java:1569-1720` |
| 13 个 JAR 的 census 与 Gate C | `F:\free-new-desk-public\docs\compatibility-v2-status.md` |
| 配置外壳五形态 | `F:\free-new-desk-public\docs\compatibility-protocol-reference.md` |
| 本仓 maccms 的 XML 与 ac 回退 | `packages/engine-maccms/src/xml.ts`、`src/engine.ts:142-151` |
| 现有源管理与订阅 | `apps/web/src/views/SourceManagerView.vue`、`apps/web/src/api.ts:1278-1304` |
| 新引擎接入 checklist | `docs/live/engine-integration-spec.md` §11 |
| 技术方案（只读规格） | `F:\hikerView_PC\影视规则容器技术方案.docx` |
