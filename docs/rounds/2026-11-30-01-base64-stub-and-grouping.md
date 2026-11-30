# 2026-11-30-01 · #892 Base64 桩 + 按线路分组 + 导航页候选可点

> 用户三连反馈：浏览/发现页 jar 报错、TVBox 源全部「未分组」、导航页候选只是文本。
> 本轮把 ① 的根因挖到了底 —— 又一次「缺桩导致的连环伪装」。

---

## 1. ① jar 报错：`name is empty` / `NoClassDefFoundError: AppDrama`

### 症状链（用户看到的）
```
浏览 → jar 源执行失败：java.lang.IllegalArgumentException: name is empty
浏览 → jar 源执行失败：java.lang.NoClassDefFoundError: Could not initialize class AppDrama
发现页 → spider 返回的列表为空
```

### 排查路径
1. **异常因果链展开**：`ExceptionInInitializerError` 的 `toString()` 不含根因 ⇒
   Runner 逐层展开 cause（新增 `exceptionChainOf`）→ 根因是
   `java.nio.charset.IllegalCharsetNameException: ""`。
2. **javap 反汇编** `AppDrama.<clinit>`：
   ```java
   k = Charset.forName(com.github.catvod.utils.Str.d("T_TuNCQD"));
   ```
   字符集名来自**字符串解混淆函数** `Str.d`。
3. `Str.d` 第一步是 `android.util.Base64.decode(s, 11)`，而 **stubs 里没有 Base64**：
   解混淆函数内部 catch 掉 NCDFE 返回**空串** ⇒ `Charset.forName("")` ⇒ 炸。
   （jar 里也没有这个类 —— 不是 jar 自带，是**所有调用它的解混淆函数都静默退化**。）
4. 构造器路径的异常原本被 `catch (Throwable ignore)` **全吞** —— 补上诊断输出。

### 修复
- 新增 `stubs/android/util/Base64.java`（flags 语义对齐 Android：NO_WRAP/NO_PADDING/CRLF/URL_SAFE/NO_CLOSE）
- 新增 `stubs/android/widget/Toast.java`（spider 提示用，sidecar 只留日志）
- `initGlobal()` 提前到 `Class.forName` **之前**（TVBox 语义：先 Init.init 再加载蜘蛛类，
  静态块要读全局状态）

### 效果（同 jar 34 站全量扫描 `tmp/jar-sweep.ts`）

| 指标 | 修复前 | 修复后 |
|---|---|---|
| 有内容 | **0** | **20** |
| 硬错误（ClassNotFound/NotDefFound） | 全数 | **0** |
| 剩余 | — | 14 空（多为「home 只给分类」型或上游空数据）+ 1 超时 + 1 cms 待接 |

> 例：🍂师兄┃影视 20 条、💃糖豆┃舞蹈 16 条 —— 这是**真内容**，不是分类壳。

---

## 2. ② TVBox 源全部「未分组」

按用户口径：**导入时自动按线路生成分组**。

- `warehouse` 在多仓展开时是**线路名**，单仓导入时兜底为配置名（原本就有）
- facade：tvbox 行的 `group = warehouse || groupOf(raw)`
- ★ 顺带修了一个真 bug：`normalizeSite` 不从 `raw['warehouse']` 读回 ——
  而导入链路会对合并后的配置**再次 normalize**，warehouse 被剥掉 ⇒ 分组失效
- 用户显式 `defaultGroup` 让位给线路分组（`warehouse` 优先）

用例 3：单仓=配置名 / 多仓=线路名优先 / defaultGroup 让位。

---

## 3. ③ 导航页候选可点

之前：候选地址埋在一大段错误文本里，用户得手动复制。
现在：server 400 响应带结构化 `navCandidates`，导入对话框渲染成卡片，
**点一下填入并直接抓取**。

---

## 4. 检查

| 包 | 数量 |
|---|---|
| `facade` | **157**（+3 分组） |
| `server` / `engine-tvbox` / `sidecar-jvm` / `core` | 344 / 147 / 16 / 1392 |

`pnpm -r typecheck` 全过。

---

## 5. 下一步

1. **「CMS 运行时」缺口**：tvbox 配置里 type=0/1 且投影失败的站点
   （如 🍀非凡┃资源）报「首页/分类取数尚未接通」—— 这是 C4 的一部分；
2. 14 个空列表站点抽样诊断（区分「上游空」与「解析缺路」）；
3. 剩余主线：drpy detail / E CPython / G 直播。
