# TVBox 三运行时（JVM / CPython / JS）侧车技术方案

> 2026-11-28 · 回应 `docs/ref/tvbox-ecosystem-research-2026-11-28.md` 的遗留问题：
> **JVM 侧车、`.py` 支持，当前只走 PC 端方案；Android Runtime 暂时搁置，待可行性评估后再定。**
> 本文给出「能不能做」的实测依据、架构、资产清单、已知五坑与降级策略。
> 结论先说：**能做，而且已经被两个项目各自验证过一遍**；我们不是发明，是移植 + 接自己的契约。

---

## 0. 一句话结论

| 运行时 | 结论 | 依据 |
|---|---|---|
| **JAR（DEX）** | **可做**，dex2jar + jlink JRE + Android 桩 + 反射 Runner | `F:\Win-box`（MIT）与 `F:\MisaTV`（GPL-3.0）**都走这条路**，且都在生产里跑了多轮修坑 |
| **`.py`** | **可做**，嵌入式 CPython + `base.spider` 桩 | Win-box 首次用到 `.py` 时下载 `python-3.11.6-embed`（≈11MB），离线降级 |
| **`.js`** | **可做**，`node:vm` 沙箱（无需新引擎） | 本仓 `core/sandbox` 已有 worker 池；Win-box 用 `node:vm` + drpy 方言层 |
| **Android Runtime** | **暂时搁置（待可行性评估）** | 用户 2026-11-28 调整：不再「明确不做」。当前实现仍遵守四条不变量（不模拟 Dalvik、不模拟 WebView、不加载 `.so`、不执行二级动态 DEX），但 native 方法类 / WebView 类源**不做硬拒绝**，标记「搁置·待评估」后如实呈现取数失败原因 |

**代价要提前说清**：这是一条 `6000+ 行`级别的工程量（Win-box 的 spider 目录合计 **5715 行**），而且在**当前 PC 侧车方案下达不到 100% 覆盖**——native 方法类、WebView 类取不到数据。它的价值是「把 77% 的站点从不可用变成多数可用」，不是「全都能跑」。native 方法类 / WebView 类在当前 PC 侧车下取不到数据；是否补 Android Runtime 属于**待评估项**，不再预先判死刑。

---

## 1. 语料实测（`data/TVBox`，1986 个文件）

先给数字，后面的所有取舍都建立在这张表上。

### 1.1 文件构成

| 类型 | 数量 | 说明 |
|---|---|---|
| `.json` | 992 | 配置 / 多仓清单 / 仓库内 api.json |
| `.js` | 803 | **两种方言混放**（见 1.3） |
| `.txt` | 106 | 直播源、仓库清单、说明 |
| `.py` | 30 | Python spider |
| `.jar` | 25 | **全部是 DEX 打包**（见 1.2） |
| `.html` | 22 | 本地仓里的落地页 |

### 1.2 站点分诊（A 阶段脚本全链路实测，JSONC 生效后的**权威口径**）

| 维度 | 数字 |
|---|---|
| 扫描入口 / 真正含站点的配置 | 1098 / **98**（多仓 11） |
| 站点条目 | **6775** |
| 去重后唯一站点 | **654**（跨仓库重复 **90.3%**） |
| 唯一站点按运行时 | **jar 467（71.4%）** · cms 122（18.7%） · js 55（8.4%） · py 9（1.4%） · local 1 |

> 早期用「严格 JSON + grep `"sites"`」统计只得到 32 份配置 / 697 个站点 —— **那是个低估**：
> 大量配置是 JSONC（带 `//` 注释），strict `JSON.parse` 直接失败被跳过。换成 `parseJsonLoose`
> 之后才是 98 份 / 654 个唯一站点。

> **这条数据推翻了上一版报告的取舍**：`docs/ref/tvbox-ecosystem-research-2026-11-28.md` v1 §5 原本判「jar 不立项」。
> 现在看清了——那个判断建立在别人 13 个样本「纯 JVM 0 个」之上，而**我们自己的唯一站点里 71% 是 jar**。
> 技术方案（`影视规则容器技术方案.docx`）自己写的判据也是「若 type 3 占比过半，就该先把 jar 旁路提前」——**判据被触发，方案必须改**。

### 1.3 JAR 普查（25 个，逐字节读出来）

| 项 | 结果 |
|---|---|
| 结构 | **25/25 全是「zip 里装 `classes.dex`」**，`.class` 数为 0 ⇒ **dex2jar 是必经步骤，不是可选项** |
| Android 引用 | 25/25 引用 `android/app`、`android/content`、`android/os`；23 引用 `android/util`；21 `android/text`+`android/widget`；**12 引用 `android/webkit`**；8 `android/security` |
| native | 5 个含 `.so`（`小米`、`摸鱼儿`、`欧歌/csp_Netfixtv`、`王二小`、`饭太硬`） |
| 可替代依赖 | 约 21 个同时引用 `okhttp3/` 与 `org/json/` ⇒ **这两个不用桩，直接给真包**（都是纯 JVM 库） |

> 注意：`android/*` 的「引用」不等于「运行期需要」。大量引用来自 jar 里**顺带打进去的 glide/androidx**。真正的判据只能靠跑——这正是 `nativeClass.ts`（36 行）与 `UnsupportedSpider.ts`（56 行）存在的理由：**跑不了的当场降级并说明原因**。

> **一个必须知道的口径差**：467 个 jar 站点里，本地只有 **25 个 jar 文件**，其余指向**远程 jar**。
> 所以 S5 的覆盖率表只能拿这 25 个 + 用户自备的远程 jar 来测；
> 「24 个站点共用一个 spider.jar」是常态（语料里 `spider.jar` 反复出现），测试时要按 **jar 去重**再跑，否则同一个 jar 会被重复加载几十次。

### 1.4 JS 方言（803 个）

| 方言 | 数量 | 特征 | 需要什么 |
|---|---|---|---|
| **drpy 规则** | 492（+34 混写） | `var rule = {...}`、`muban.`、`class_parse`、`lazy: 'js:...'` | drpy 规则解释器（模板继承 + `fy*` 占位 + `pdfh/pdfa`） |
| **catvod JS spider** | 22（+34 混写） | `__jsEvalReturn` / `export default`，方法 `home/category/detail/search/play` | 方法映射 + hiker 桩 |
| 其它 | 255 | 库文件 / 片段 | 不作为源 |

> **这一条最容易估错工作量**：`.js` 三个字母下面其实是两套东西。drpy 是「规则解释器」（占 65%），catvod 是「脚本 spider」（占 3%）。前者能复用本仓 `selector`，后者能复用 `sandbox`，**但两者的编译/装载路径完全不同**。

### 1.5 PY spider（30 个）

| 观测 | 数据 |
|---|---|
| 导入 | `Crypto` 45 次、`base` 29、`requests` 6、`urllib` 7 |
| 契约 | `from base.spider import Spider`，**`base` 由宿主提供**（Chaquopy 里是内置模块） |
| 宿主必须给的 `self.*` | `fetch`(158) · `getdata`(33) · `getProxyUrl`(15) · `setCache`/`getCache`(各 12/9) · `gethost`(12) · `post`(6) · `header`/`url`/`aes`/`md5`/`d64`/`random_str`/`device_id` 等 |

---

## 2. 两个已验证的实现（照哪个抄）

### 2.1 `F:\Win-box`（**MIT**，TS/Electron，与本仓同栈）

`src/engine/spider/` 合计 **5715 行**，是这条路线最直接的模板：

| 文件 | 行数 | 职责 |
|---|---|---|
| `JarSpiderBridge.ts` | **2606** | 全流程编排：下载 → 提 `classes.dex` → dex2jar → JVM 子进程反射；含 py 运行时下载 |
| `prefsShim.ts` | 505 | `SharedPreferences` 桩（jar 里高频用） |
| `SpiderProcPool.ts` | 489 | JVM 进程池（复用 JVM、不复用实例） |
| `classFix.ts` | 470 | dex2jar 产物修补（见 §4 坑 1） |
| `JarSpider.ts` | 289 | 引擎侧适配器 |
| `PySpider.ts` | 235 | `.py` 适配器（转发到桥的 `callPython`） |
| `okhttp4Compat.ts` | 202 | okhttp 4.x 参数序兼容（坑 3） |
| `appProxyStub.ts` | 184 | 补 `com.github.catvod.spider.Proxy` 缺方法（坑 2） |
| `jarContentIndex.ts` | 135 | 按内容哈希复用转换产物（同源不同 URL 不重复转） |
| 其余（`Spider`/`SpiderFactory`/`nativeClass`/`UnsupportedSpider`/`errors`…） | 约 600 | 契约、工厂、native 检测、诚实降级 |

**它的文件头已经把架构写死了**：

```
jar(dex) URL → 下载 → 提取 classes.dex → dex2jar 转换 → JVM 子进程 SpiderRunner 反射调用
运行时资产（resources/jvm/）：jre/（jlink 裁剪）· d2j/（dex2jar 20M）
                              · stubs/（安卓 stub + Spider 基类 + SpiderRunner）· libs/（okhttp/gson/jsoup）
```

> ⚠️ 该仓 `resources/jvm/` 里**只有源码**（`SpiderRunner.java` 34KB、`stubs-src/` 960KB、`tools/`），
> 二进制（`jre/` `d2j/` `libs/` `stubs/` `*.jar`）**被 `.gitignore` 排除**，由构建脚本获取。
> 也就是说：抄代码拿不到运行时，**运行时资产要我们自己搞**（见 §3）。

### 2.2 `F:\MisaTV`（**GPL-3.0**，Flutter 重写）

与 Win-box 同作者、同路线，但把痛点写成了 Dart 侧的基础设施：

- `lib/services/jar_spider/spider_host.dart`（563 行）：`JvmStderrFilter` —— **专门折叠 Java 堆栈**。它的注释直说了规模问题：
  「加固载荷里大量 `catch (Exception e) { e.printStackTrace(); }`，一条异常会刷 15–25 行」。
- `spider_env.dart`（486 行）：JVM 环境装配（classpath、`-D` 参数、进程 job）。
- `jar_spider.dart`（**195KB**）：主体。
- `hyms_native.dart`：**给单个 spider 写 Dart 兜底**——`csp_HmysGuard` 的播放接口改版后壳里永远拿到空 `url`，只能按它的客户端协议重写两步请求。

> 这条经验很值：**jar 能跑 ≠ 能取到数据**。壳改版、加固、服务端改协议，都会让「能加载」的源「取不到内容」。所以 §5 的「健康分诊」不是可选功能，是必需品。

**许可结论**：Win-box 的 MIT 代码**可以移植**（须在 `NOTICE.md` 记 `Copyright (c) 2026 yagami-hue, MIT`）；MisaTV 是 GPL-3.0，与本仓同协议，**设计可以对齐、代码可移植但优先抄 MIT 那份**（同栈、少一层翻译）。

---

## 3. 目标架构

### 3.1 包与进程边界

```
packages/engine-tvbox/            # kind='tvbox'，只依赖 @yuedu/core
  src/config/                     # 外壳解密 + site 模型 + 三分诊（上一份报告 §4）
  src/runtimes/
    jar.ts                        # → 调 sidecar-jvm（JSON-RPC 客户端）
    py.ts                         # → 调 sidecar-py
    js.ts                         # → 走 core/sandbox（node:vm / worker）
    drpy.ts                       # drpy 规则解释器（492 个规则的主体）
  src/engine.ts                   # RuleEngine 实现（capabilities 按运行时动态声明）

packages/sidecar-jvm/             # 只管「进程 + 协议」，不认识 TVBox
  assets/SpiderRunner.java        # 移植自 Win-box/MisaTV（MIT/GPL 均可）
  assets/stubs-src/               # Android 桩源码：Context/Log/TextUtils/SharedPreferences…
  assets/fetch-runtime.mjs        # 运行时资产按需下载（见 §3.3）
  src/index.ts                    # 池化、超时、stdout 行协议、stderr 折叠

packages/sidecar-py/              # 同理，CPython embed + base.spider 桩
```

**为什么分成独立包**：sidecar 只做「把一段外部代码跑起来并把 JSON 换回来」，与 TVBox 语义无关；
`engine-tvbox` 只做「把站点字段翻译成调用」。这两者的变更节奏完全不同（前者跟运行时，后者跟生态）。

### 3.2 JVM 侧车协议（照抄 `SpiderRunner` 的行协议）

```
常驻: java -cp <stubs>:<libs>:<spider.jar> SpiderRunner --serve <jar列表>
请求(stdin, 单行):  {"id":"1","className":"com.github.catvod.spider.Xxx","method":"homeContent","args":["<ext>",true]}
响应(stdout, 单行): {"id":"1","ok":true,"data":"<结果JSON字符串>","pp":19973}
```

三条设计要点（都是别人的血泪，照做）：

1. **每请求 new 实例、复用 JVM**：避免跨请求状态串扰，又不必反复付启动成本。
2. **`data` 是「JSON 字符串」而不是内嵌对象**：物理单行，结果里的换行被转义，行协议不会被内容打穿。
3. **信封里的 `pp` = JVM 内宿主代理真实端口**：jar 里 `com.github.catvod.spider.Proxy` 会探 `9978~9999` 的 `/proxy?do=ck` 来决定播放端口；多 JVM 并存时**必须把播放地址改写到真正服务过这次调用的那一只**，否则 `Pan.proxy` 的 shareid 状态在另一只里，取流必失败。

### 3.3 运行时资产（体积是产品决策点）

| 资产 | 体积（量级） | 获取方式 | 建议 |
|---|---|---|---|
| `jre/`（jlink 裁剪） | 40–50MB | jlink 自建 | **按需下载** |
| `d2j/`（dex2jar） | ≈20MB | 官方 jar | **按需下载** |
| `libs/`（okhttp/gson/jsoup） | ≈5MB | Maven | 随包（小） |
| `stubs/`（编译产出的桩 jar） | <2MB | 我们自建 | **随包** |
| `python-3.11.6-embed` | ≈11MB | 华为云 → npmmirror → python.org | **按需下载**（Win-box 就是这么做的） |

**为什么建议按需下载**：本仓发行包已经 117MB，全量塞进去 ≈ +75MB。而 `fetch-runtime` 的模式已被验证可行（Win-box 的 py 就是首次用到才下，离线降级 `PY_UNSUPPORTED`）。
**代价**：首次用 jar 源的第一个请求会等下载；界面必须有明确进度与「稍后再试」，不能白屏。

---

## 4. 已知五坑（这五个不修，覆盖率会掉一半）

| # | 症状 | 根因 | 修法 |
|---|---|---|---|
| **1** | 某族源一调用就 `StackOverflowError` | **dex2jar 把 `super.xxx()` 误译成自递归 `invokespecial`** | 转换后修补字节码（Win-box `classFix.ts` 470 行），并给产物打**版本号**（他们已迭代到 v5，改产物内容就必须 +1，否则用户拿到旧缓存永远修不好） |
| **2** | `NoSuchMethodError: Proxy.getProxyUrlDo` | jar 自带的是极简 `com.github.catvod.spider.Proxy`，安卓端靠 App dex 里的完整同名类兜住，**桌面端没有** | 往产物里补全该方法（`appProxyStub.ts`） |
| **3** | `NoSuchMethodError: RequestBody.create` | 蜘蛛按 **okhttp 4.x 参数序**调用，我们给的是 3.14.9 | 打一个「补 4.x 重载」的小 jar，**排在 `-cp` 最前**（父加载器先命中） |
| **4** | 源初始化就崩 / 读到脏配置 | 蜘蛛用 `SharedPreferences`、`getFilesDir()` | `prefsShim.ts` 类桩：Context 非空 + 目录映射到本仓数据目录 |
| **5** | 整个 JVM 崩 / 静默失败 | jar 含 `native` 方法（5 个含 `.so` 的源） | `nativeClass.ts` **转换前**检测并直接拒绝，降级为 `JAR_NATIVE_UNSUPPORTED`，不要让它进 JVM 才炸 |

> 另有一条不属于「坑」但决定体验：**加固（强混淆/加固壳）**。`assets/**` 在 v1 产物里被丢掉过一次（「加固壳因此全废」），v2 才补回。所以转换产物必须是「raw jar 全量 + 替换/新增 dex 产物」，**不能只写 dex2jar 输出**。

---

## 5. 降级矩阵（用户看到的必须是原因，不是白屏）

| 错误码 | 触发条件 | 界面文案（示例） | 可恢复 |
|---|---|---|---|
| `JAR_RUNTIME_MISSING` | JRE/dex2jar 未下载 | 「需要下载 Java 运行时（约 70MB）」+ 按钮 | ✅ 下载后重试 |
| `JAR_NATIVE_UNSUPPORTED` | 含 native 方法/`.so` | 「该源依赖安卓原生库，桌面端无法运行」 | ❌ |
| `JAR_LOAD_FAILED` | dex2jar 失败 / 类找不到 | 「该源无法在桌面端加载（可提交诊断）」 | ❌ |
| `JAR_WEBVIEW_UNSUPPORTED` | 只在 `android/webkit` 路径上失败 | 「该源的播放依赖安卓内置浏览器」 | ❌ |
| `PY_RUNTIME_MISSING` / `PY_DEP_MISSING` | 未装 CPython / 缺 wheel | 「需要 Python 运行时」/「该源依赖 <库名>」 | 部分 |
| `DRPY_RULE_FAILED` | drpy 规则取空 | 「规则字段为空（第 n 段定位串）」——**指向具体段** | ✅ 可改规则 |

> 这张表的用途不只是报错：**它是源管理页的分诊依据**（见 `tvbox-source-management-eval-2026-11-28.md` §4）。

---

## 6. 安全边界（远程代码执行是这条路线的真实成本）

1. **只在子进程**：JVM / CPython / JS 一律子进程或 worker，**绝不进 Electron Main / Renderer / Fastify 主线程**。
2. **能力白名单**：jar 的网络出口只有「宿主代理」（`/proxy?do=ck` 那套）与 `okhttp` 直连；不给文件系统任意写、不给 `Runtime.exec`（桩里直接禁）。
3. **资源限额**：单 JVM `-Xmx` 上限、单次调用超时、进程池上限（Win-box 4 个并发）、空闲回收。
4. **首次确认**：导入含可执行体的配置时，明确告知「将执行第三方代码」，与现有 `#885` 空库立场一致（不内置、不推荐）。
5. **合规**：仍然不内置源、不预置 parse 接口；`.py`/`.jar` 都来自用户自备配置。

---

## 7. 分期与验收

| 期 | 内容 | 验收（硬） |
|---|---|---|
| **S1** | sidecar-jvm 骨架：`--serve` 协议 + Context 桩 + `-cp` 装配 + 一个**已转换的** jar 能 `homeContent` | 1 个真实 jar 源返回非空 `class` 列表 |
| **S2** | dex2jar 自动化 + 产物缓存（内容哈希 + `版本号`） | 同一源换 URL 不重复转换；二次启动命中缓存 |
| **S3** | 五坑修复（classFix / Proxy / okhttp4 / prefs / native 检测） | 原来 StackOverflow 的那一族源能跑；native 源给出正确错误码 |
| **S4** | py 侧车（embed 下载 + `base.spider` 桩 + wheel 安装） | 2 个真实 `.py` 源端到端 |
| **S5** | 覆盖面实测：25 个 jar + 30 个 py 全量跑一遍，出「能/不能/为什么」清单 | 产出一张真实覆盖率表（**这个数字才是本期的交付物**） |

> **S5 是决策点**：如果 25 个 jar 里能跑的比例低于 40%，就该考虑「只保留 JS + py，jar 降级为实验开关」——用数据决定，不要凭感觉。
> **注意 S1 依赖运行时资产**：本机当前**没有 Java**（`java -version` 不存在），JRE 需要先拉下来才能做 S1。

---

## 8. 待确认

| # | 问题 | 建议 |
|---|---|---|
| 1 | 运行时资产：**按需下载**（包体不变，首次慢）还是**随包携带**（+75MB，开箱即用） | 按需下载 + 设置页可预下载 |
| 2 | drpy 规则解释器（492 个，占 js 的 65%）是否与 jar 同期做 | 同期做：它比 jar 便宜得多，且不需要任何外部运行时 |
| 3 | 是否允许「单源 Dart/TS 兜底」这种特例（MisaTV 的 `hyms_native` 做法） | 允许，但必须登记为「特例源」并在界面标注，避免变成隐性维护债 |
