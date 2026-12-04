# 2026-12-04-06 TVBox 加固源 `RemoteWexConfig` 有界预热（`#941`）

> 目标：修 12-04-05 全量实测里最大的共性阻塞 —— guard spider 的
> `com.github.catvod.spider.merge.b0.f`（`RemoteWexConfig`）没人初始化。
> 本轮**改产品代码**：侧车 JVM 启动/首用做有界预热 + 失败降级 + 按 jar 缓存；
> 再用真实 `TvBoxEngine` 全链路复测受影响站、33 影视仓源、15 站基线与 95 站全量。
> 约束不变：用户数据只读、网盘不转存、不重启 3000、不重建 dist。

## 0. 结论

| 指标 | 结果 |
|-|-|
| 根因（两层） | ① `android.os.Handler` 桩把 `postDelayed` 当同步执行：guard 进度看门狗 `merge.f.b`（case 2）以 **45000ms** 自我重投，桩忽略 delay ⇒ 立即无限递归 `StackOverflowError`，从 `f.p()` 中间打断，`y` 永不落盘；② 侧车没有主动调 `f.h()`，即使不炸也没人拉远程配置 |
| 修复 | `Handler` 延迟任务改**单线程 daemon 调度**（≤0 仍同步，保持既有初始化时序）；`SpiderRunner` 启动即后台预热 `f.h()`，首个 guard 请求最多等 **8s**；失败 60s 内不重试；结果按 **jar 路径哈希**落盘；空结果/未初始化错误降级为「该站未配置：远程配置预热失败（…）」 |
| 受影响 18 站 | **8 PASS**（WexAiDuBoKu、BookAiYueTing、MusicAiKuWoa、MusicAi163、MusicAiKuWo、SportAiGuaZi、SportAiKanQiuTong、SportAiKaFei）· 2 条已拿到播放地址但取流失败 · 1 条详情出剧集但缺外部解析 · 7 条推进到 **ARM native `libwex`** 限制 |
| 33 影视仓回归 | `OKHTTP3 {data:31, empty:2, error:0}` · `OKHTTP4 {data:31, empty:2, error:0}` · `REGRESSIONS=0` |
| 15 站抽测基线 | PASS **7/15（46.7%）**（上轮 5/15）；分类仍 11/15、详情 7→**9**/15；无任何上轮 PASS 回退 |
| **95 站全量（实测）** | **PASS 35/80 = 43.8%**（95 口径 35/95 = 36.8%），上轮 27/80 = 33.8% → **+8 站、+10.0pp**；永不为 0 回退（`WORSE=0`） |
| 阶段 | home **85/95**、分类 **65/95**、详情 **58/95**（+12）、播放地址 **39/80**（+11）、真实起播 **35/80**（+8） |
| 墙钟 | 95 站 3 并发 **283s**（上轮 284s，预热开销被 18 站提速抵消） |

## 1. `RemoteWexConfig` 机制（反编译核实）

反编译 `merge.b0.f`（CFR 0.152，v2 guard jar）：

| 成员 | 含义 |
|-|-|
| `f.u` | `api.txt` 的 3 个固定地址：`upload.baicanuc.cn` / `ossduo.baicanuc.cn` / `9280.kstore.vip` |
| `f.v` / `f.w` / `f.x` | `item.txt` / `newgo.txt`（字段名 `w` 实测按 `newgo.txt` 使用）/ `guangya.txt` 各 2 个地址 |
| `f.y` | 单例配置对象；`f.z` 记录初始化异常 |
| `f.a` / `f.b` | `api.txt` 返回的站点 base URL 与 `base + "/wexfnwshinidie"` |
| `f.c` / `f.d` | `item.txt` / `newgo.txt` 解析后的 `s` 映射 |
| `f.q()` | 站点代码读配置：最多轮询 **8s**，`z!=null` 抛「远程配置初始化失败」，`y==null` 抛「远程配置未初始化，请重启应用」，`y` 未 `k()` 抛「初始化中，请稍后重试」 |
| `f.h()` | 首次初始化：`y==null` 时 `new f()` → `p()` → 成功才赋 `y` |
| `f.o()` | **强制**再跑一次 `p()`（不做 `y` 短路） |
| `f.p()` | 顺序：`e("api.txt",u)` → base；`e("item.txt",v)` 解析 + `m()`；`c()` 把 `config_site` 下载到 `<filesDir>/AiWex/siteconfig`；`e("newgo.txt",w)`；`base+"/gg.php"`（失败忽略）；`guangya.txt`（失败忽略）；`i()` 校验通过后 `t=true` |
| `f.e(name,urls)` | `y0.e.A(urls, headers, 6000ms, 解密回调)`：多 URL 并发抢最快，单文件上限 **6s**；回调 `f.b()` 校验明文/解密 |
| `f.k()` / `f.i()` | `k = t && i()`；`i` 要求 `a,b` 非空且 `c,d` 两个映射非空 |

**缓存与过期**：只有 `config_site` 被写盘（`<filesDir>/AiWex/siteconfig`）；
`api.txt/item.txt/newgo.txt/guangya.txt` **不落盘**，`f.y` 只是进程内单例、**无 TTL**。
所以新 JVM 必须重新拉一次，这正是「重启应用才能好」的来源。

**触发点**：真实 App 在启动时调 `f.h()`；95 站爬虫只调 `f.q()` 读配置。
侧车此前既不调 `h()`，桩又让 `p()` 递归炸掉，于是 18 站全部拿不到 base URL。

## 2. 预热实现要点

### 2.1 根因修复：`android.os.Handler`

[Handler.java](file:///F:/yuedu_PC/packages/sidecar-jvm/assets/stubs/android/os/Handler.java)

- `post(r)` 保持同步（不改变既有 spider 的初始化时序）。
- `postDelayed(r, d>0)` 投递到**单线程 daemon `ScheduledExecutorService`**，不再占用调用栈；
  `removeCallbacks` 取消对应 Future。guard 看门狗的 45s 自我重投从此只是后台定时任务。
- 复现前后：修复前 `f.h()` 882ms 抛 `StackOverflowError`（栈为
  `merge.f.b.run → Handler.postDelayed → InitOrigin.post → merge.f.b.run …`）；
  修复后 `f.h()` **1749ms ok=true**，KTV/咖啡体育分类立即返回。

### 2.2 `SpiderRunner` 有界预热

[SpiderRunner.java](file:///F:/yuedu_PC/packages/sidecar-jvm/assets/SpiderRunner.java)

- **启动即预热**：`main()` 建立 classloader 后 `initGlobal()` → 读缓存 → `maybeStartWarm()`。
- **单飞/重入保护**：`warmState`（0 未开始 / 1 进行中 / 2 成功 / 3 失败）在 `WARM_LOCK` 内切换，
  只有一条 `remote-wex-warm` 线程；预热线程内不再触发预热。
- **有界等待**：首个 guard 请求最多等到 `warmStartAt + warmWaitMs`（默认 **8000ms**），
  超时立即放行；总预算按启动时间计算，不是每个请求各等一遍。
- **失败不阻塞**：失败写 `warmState=3`，60s 内不重复打远程；后续请求直接走 spider，
  不额外等待。
- **同名类防误伤**：只有 `merge.b0.f` 同时存在 `h()`/`k()` 才启用预热；普通影视仓 jar
  里同名的 `merge.b0.f` 会被跳过（实测 `csp_Push` 无 `h()`，若误判会把合法空结果改成错误）。
- **按 jar 缓存**：`--warm-cache <file>` 写 `ok/at/api/error` 四个字段的 properties；
  读取时只有「失败且 <60s」才预置失败态，成功缓存只作诊断元数据（本进程仍会真实拉一次，
  因为 `f.y` 无法跨进程恢复）。
- **明确降级**：预热失败/超时后，
  - `homeContent/categoryContent/detailContent` 返回空 → `ok=false` +
    `该站未配置：远程配置预热失败（<原因>）；请稍后重试或换源`，不再给空列表；
  - spider 抛「远程配置未初始化 / 请重启应用 / Expected URL scheme … no scheme」→ 同一提示
    置前，并保留原始因果链。

### 2.3 服务端接线（按源隔离）

[index.ts](file:///F:/yuedu_PC/packages/sidecar-jvm/src/index.ts) 新增
`warmCacheFile` / `warmWaitMs` 选项并拼到 `SpiderRunner --warm-cache/--warm-wait`。
[tvbox-jar-runtime.ts](file:///F:/yuedu_PC/apps/server/src/tvbox-jar-runtime.ts) 用
`sha256(jarPath)` 前 16 位作为键：`<DATA_DIR>/tvbox-assets/warm/<key>.properties`，
不同加固 jar 各用各的结论，**不会串站**。

## 3. 受影响 18 站实测（真实 `TvBoxEngine` 全链路）

> 命令：`ONLY='<18 keys>' tsx tmp/chain-941-full/chain-full.mts`；
> 结果：`tmp/chain-941-warm18/results-w*.jsonl`。

| 站 | 上轮 | 本轮 | 说明 |
|-|-|-|-|
| WexAiDuBoKu | 远程配置未初始化 | ✅ PASS | 9 类 / 81 条 / 1 集 1 线 / 真实起播 |
| BookAiYueTing | 远程配置未初始化 | ✅ PASS | 20 条 / 1352 集 / 真实起播 |
| MusicAiKuWoa | 远程配置未初始化 | ✅ PASS | 30 条 / 300 集 / 真实起播 |
| MusicAi163 | 远程配置未初始化 | ✅ PASS | 96 条 / 真实起播 |
| MusicAiKuWo | 远程配置未初始化 | ✅ PASS | 95 条 / 真实起播 |
| SportAiKanQiuTong | 远程配置未初始化 | ✅ PASS | 23 条 / 2 集 / 真实起播 |
| SportAiKaFei | 远程配置未初始化 | ✅ PASS | 30 条 / 3 集 / 真实起播 |
| SportAiGuaZi | 远程配置未初始化 | ✅ PASS | 20 条 / 3 集 / 真实起播（18 站单轮曾瞬时 JSON 失败，全量轮 PASS） |
| WexAiYueYue | 远程配置未初始化 | 🟡 有播放地址 | `http://127.0.0.1:9978/proxy?do=WexAiYueYue…` 取流失败（站点侧 25s） |
| MusicAiQingTing | 远程配置未初始化 | 🟡 有播放地址 | 76s 长尾，取流失败 |
| SportAiKanqiu | 远程配置未初始化 | 🟡 详情出剧集 | 24 集；播放 URL 为空，站点 `parse>0` 需外部解析 |
| MusicAiIKtv | 相对 URL `/singe…` | ⚠️ 部分分类 | `ktv1 点歌` 2 条正常；`ktv3/ktv2` 需 `com.wexfnw.libso.LoadNiMa`（ARM `.so`），Windows 无解 |
| ManJuAiHeMa | 相对 URL `/list…` | ⚠️ native | 同上，`LoadNiMa` 静态初始化 `InputStream==null` |
| ChildrenAiBaoBao / BeiWa / TuTu | 相对 URL `/list…` | ⚠️ native | 同上 |
| MusicAiTangDou / MusicAiLiYuan | 相对 URL | ⚠️ native | 同上 |

- 自动预热首调耗时实测 **2301ms**（含预热等待），随后 `homeContent` 几毫秒返回；
  缓存文件示例：
  ```properties
  ok=1
  api=http://103.36.222.35:9595
  at=1796350946874
  error=
  ```
- 结论：远程配置阻塞**已解除**；8 站直接转为 PASS。剩余 7 条不是配置问题，
  而是 `libwex_v7/v8.so` 只有 ARM 版本（与 `賤賤` 同因），PC 端无法 `System.load`。

## 4. 回归

### 4.1 33 条影视仓 jar 源

命令：`tsx tmp/reg-941/regress-33.mts`（真实 33 源，OkHttp3 / OkHttp4 各一遍）：

```text
OKHTTP3 {"data":31,"empty":2,"error":0,"timeout":0}
OKHTTP4 {"data":31,"empty":2,"error":0,"timeout":0}
REGRESSIONS=0 IMPROVEMENTS=0
```

与 12-04-04 基线完全一致（31 有数据 / 2 空 / 0 错误）。
> 首跑曾出现 1 条误伤：`csp_Push` 的普通 jar 里也有同名 `merge.b0.f` 但无 `h()`，
> 被预热判成失败后把合法空结果改成错误；已用 `h()/k()` 方法探测修正，重跑恢复 0 错误。

### 4.2 15 站抽测基线

命令：`ONLY='<12-04-03 的 15 keys>' tsx tmp/chain-941-full/chain-full.mts`。

| 指标 | 12-04-05（v2 jar） | 本轮 | 变化 |
|-|-:|-:|-|
| home | 14/15 | 14/15 | 持平 |
| 分类 | 11/15 | 11/15 | 持平 |
| 详情 | 7/15 | **9/15** | +2（小酷音乐、咖啡体育） |
| 播放地址 | 5/15 | **7/15** | +2 |
| 真实起播 | 5/15（33.3%） | **7/15（46.7%）** | +2 |
| 全链路 PASS | 5/15 | **7/15** | 无回退 |

新增 PASS：`MusicAiKuWoa`、`SportAiKaFei`；上轮 5 个 PASS 全部保持。

## 5. 95 站全量实测

命令：`ALL=1 WORKERS=3 tsx tmp/chain-941-full/chain-full.mts`
（`OUT_DIR=tmp/chain-941-warm-full`，15 条网盘/配置类仍只测目录）。

| 指标 | 12-04-05 | 本轮 | 变化 |
|-|-:|-:|-:|
| 全链路 PASS（非网盘 80） | 27/80 = 33.8% | **35/80 = 43.8%** | **+8 站 / +10.0pp** |
| 95 站口径 | 27/95 = 28.4% | **35/95 = 36.8%** | **+8 站 / +8.4pp** |
| home | 85/95 | 85/95 | 0 |
| 分类 | 65/95 | 65/95 | 0 |
| 详情 | 46/95 | **58/95** | +12 |
| 播放地址 | 28/80 | **39/80** | +11 |
| 真实起播 | 27/80 | **35/80** | +8 |

- 逐站对比：**`WORSE=0`**，`BETTER=11`（8 条转 PASS，DiyVod/WexAiYueYue/MusicAiQingTing
  从配置错误推进到「有地址但取流/示例配置」）。
- 失败归类变化：远程配置组从 18 条降到 0 条；`spider/运行时异常` 由 4 → 11 条，
  其中 7 条是更靠后的 **ARM native `libwex`**（属新暴露的下一层限制，不是回退）。
- 全量墙钟 **283s**（上轮 284s），3 并发。

## 6. 证据与改动文件

- 代码：
  - [Handler.java](file:///F:/yuedu_PC/packages/sidecar-jvm/assets/stubs/android/os/Handler.java)
  - [SpiderRunner.java](file:///F:/yuedu_PC/packages/sidecar-jvm/assets/SpiderRunner.java)
  - [index.ts](file:///F:/yuedu_PC/packages/sidecar-jvm/src/index.ts)
  - [tvbox-jar-runtime.ts](file:///F:/yuedu_PC/apps/server/src/tvbox-jar-runtime.ts)
- 实测：
  - 18 站：`tmp/chain-941-warm18/results-w*.jsonl`
  - 15 站基线：`tmp/chain-941-base15/results-w*.jsonl`
  - 95 站全量：`tmp/chain-941-warm-full/results-w*.jsonl`
  - 33 源回归：`tmp/reg-941/regress-33.json`
  - 自动预热补充验证：`tmp/chain-941-warm18/verify-music.mts`
- 反编译：`tmp/reg-941/wexf/f.java`、`f.bytecode.txt`、`e.java`、`a0/a.java`、`y0/g.java`

## 7. 未解决 / 下一批

1. **ARM native `libwex`（7 站）**：`com.wexfnw.libso.LoadNiMa` 静态块读取
   `assets/libwex_v7.so|v8.so` 后 `System.load`；dex2jar 产物不含 ARM `.so`，
   Windows x86_64 也无法加载。与 `賤賤` 同因，需 Android 端或换纯 Java 源。
2. **外部解析（SportAiKanqiu）**：详情正常，播放 URL 为空且 spider 明确提示 `parse>0`。
3. **取流失败（WexAiYueYue / MusicAiQingTing）**：地址为站点代理，需再查 header/CDN。
4. **网盘 cookie（15 条）**：仍取决于配置中心登录态，本轮未转存、未写网盘。
