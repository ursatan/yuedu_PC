# 2026-12-04-22 · `#958` ARM 包改用「已脱壳产物」+ 文案收尾（含关于页）

> 用户：先上 guard-dex，再修文案（关于页要更新）。

## 1. guard-dex 接进运行时：**不能实时解密，改为「认产物」**

先纠正我上一轮的方案：`wexguard` 的真逻辑在 `assets/wexshinidie.guard`，需要 **ARM `.so` 在 JNI 里解密**。
`#941` 那一份 payload 是**用 JNI 仿真离线跑出来的**（`tmp/guard-941/emu_jni_run*.py`），
PC 运行时既没有 ARM 执行环境、也无法在 TS 里复现 ⇒ **不存在「运行时自动脱壳」**这条捷径。

能做且有用的是：**同一份 payload 覆盖整包所有类**（95 个站点共用 `f33f85af…` 那一份），
所以只要「认出来」就直接用 —— 实现为一张按 jar 哈希登记的清单。

### 实现（`apps/server/src/tvbox-jar-runtime.ts`）

```
下载 jar → isArmOnlyGuardJar(got.path) 命中
  → findGuardPayload(jar, cacheRoot)   读 data/tvbox-assets/guard-dex/packs.json
      · 命中 → 含 classes.dex ⇒ guardDex.prepare（修复）；已是 JVM jar ⇒ 直接用
               → 类名映射 guardRealClassOf(api)（csp_XxxGuard → Xxx）
      · 未命中 → 原来的「ARM 不支持」提示，并说明怎么补产物
```

清单格式（实测登记过一条）：

```json
{ "e6322cdd89b249cb7638": "dex2jar/guard-dex/v2/f33f85af0ba9728b8b12/classes.jar" }
```

键 = `sha256(jar)` 前 20 位；值 = 相对 `data/tvbox-assets` 的 payload 路径。

### 实测（临时实例 3403）

```
[tvbox-jar] [guard-dex] ARM 包命中已脱壳产物：…\guard-dex\v2\f33f85af0ba9728b8b12\classes.jar
→ 下一跳报 javac 不可用（临时实例的环境问题，见下）
```

**踩到的两个坑（都已修/记录）**：
1. 清单路径一开始写错在 `dex2jar/guard-dex/packs.json`，而代码读的是 `<cacheRoot>/guard-dex/packs.json`；
2. payload 有两种形态：`classes.jar`（**已转好的 JVM jar，没有 classes.dex**）与脱壳后的 `classes.dex`。
   直接对前者调 `guardDex.prepare` 会报「脱壳 jar 里没有 classes.dex」⇒ 已按 `isDexJar()` 分流。

### 未验证的部分（如实说）

临时实例（从 bash 起、非 cmd）里 `javac` 探测仍失败，导致后续 stub 编译跑不动 ⇒ **端到端没在本机跑通**。
你机器上的 3000 是从 `start-server.bat` 起的，jar 源一直正常（18:07 那次播放就证明了）。
⇒ 重启后请点一个网盘源，日志里应出现 `[guard-dex] ARM 包命中已脱壳产物`。

## 2. 文案收尾：审计清单 89 → 1（且那 1 条是合理保留）

| 文件 | 修正前 | 修正后 |
|---|---|---|
| DictView | `规则形态与 Legado 的「字典规则」一致…` / `showRule 在响应体上求值` | `规则写法与 Legado 的「字典规则」相同…` / `展示规则在返回内容上求值（…留空则原样展示）` |
| LiveView | `导入时服务端会先抓取一次频道清单` | `导入时会先抓取一次频道清单。不勾选则每次在线拉取` |
| Settings · 直达 | `内置 3 条是上游自带的公用网盘` | `内置 3 条是自带的公用网盘` |
| StatsView | `服务端统计暂不可用…切回服务端口径` | `统计服务暂不可用…切回完整统计` |
| ImportReplaceRulesDialog | `由服务端抓取（绕开浏览器跨域限制）` | `由程序代你抓取（不受浏览器跨域限制）` |
| ReadStylePanel | `阅读样式默认存服务端` | `阅读样式默认保存为全局设置` |
| TtsEnginePanel | `…见 backlog #821` | `双音色目前为测试状态（默认关闭），稳定后再默认开启` |

剩余唯一命中是 DictView 里的「Legado 的『字典规则』」——**这是功能类比，属于应该保留的表述**，
扫描器把它算命中只是关键词匹配，不再改。

## 3. 关于页更新

- **更新日志**补两条最新的（12-04 / 12-03），避免用户看到「最后更新停在 12-01」；
- **技术栈**补上自研引擎：`Vue 3 · Fastify + Node.js · Electron · JVM 侧车 · 自研解析引擎（Legado / MacCMS / RSS / TVBox）`；
- 版本号、源数量、引擎数都是运行时取值（`APP_VERSION` / `st.sources.length`），无需手改。

## 4. 验证

- `web/server typecheck 0` · `apps/web 792/792` · 产物已重建。
- 文案审计：`node tmp/copy-audit.mjs` ⇒ **命中 1 处（合理保留）**，清单见 `docs/live/ui-copy-audit.md`。
- ARM 链路：日志能命中产物、payload 形态分流已修；**端到端待你重启 3000 后验证**。
