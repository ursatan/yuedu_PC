# 2026-11-28-10 · #891 D-S3：可行性评估 + 失败原因重新归类

> 用户调整决策：**Android Runtime 由「不做」改为「暂时搁置，待可行性评估」**；
> native 方法类 / WebView 类源**不再硬拒绝**。本轮按新口径执行，并补上评估所需的硬数据。

---

## 1. 决策文档已改

| 文件 | 改动 |
|---|---|
| `docs/ref/tvbox-sidecar-design-2026-11-28.md` | 结论、表格行、代价说明统一改为「暂时搁置（待评估）」；明确 native/WebView 类**不硬拒绝** |
| `docs/ref/tvbox-ecosystem-research-2026-11-28.md` | 决策 1 / 5.4 边界表 / 能力表 / 明确不做清单，共 5 处同步 |

当前实现仍遵守四条不变量（不模拟 Dalvik / WebView / `.so` / 二级动态 DEX），
但这是**现状约束**，不是永久禁令。

---

## 2. native 可行性评估：有硬数据，建议继续搁置

扫描 25 个原始 jar 与 23 个转换产物：

| 项 | 结果 |
|---|---|
| 内含 `.so` 的 jar | **5 / 25** |
| 转换产物出现 native/loadLibrary 迹象 | **5 / 23**（与上表一一对应） |
| `.so` ELF 头 | `e_type=3`（ET_DYN 共享对象）、**`e_machine=40`（EM_ARM）** |
| 转换产物含 `android/webkit` 类引用 | **0 / 23**（类层面；但运行时有 WebViewClient 需求，见下） |

**结论**：5 个 native jar 的 `.so` 是 **Android ARM 共享库**，Windows x64 JVM 的 JNI 无法 `System.loadLibrary` 加载它们。
要支持就得引入 ARM 用户态模拟或 Android Runtime —— 工程量与 Win-box 那 5715 行同量级，且仍不能保证覆盖。
⇒ **维持搁置**，但按新口径在源上标「搁置·待评估」，不硬拒绝；失败原因如实上屏。

---

## 3. 失败原因重新归类（修正上一轮的错误诊断）

上一轮把 3 个 AmuDouYu 的失败写成「Gson null」。加了 `SPIDER_DEBUG=1` 的完整栈输出后，真因是：

```
Caused by: NullPointerException: Cannot invoke "Object.getClass()" because "o" is null
  at np.protect.?????.????(Unknown Source)     ← 加固壳
  at com.github.catvod.spider.AmuDouYu.homeContent
```

⇒ 是**加固壳 `np.protect` 对 null 接收者做反射调用**，不是我们的桩返回 null。
这类源要靠逆向壳逻辑，属于 S3 之后的独立工作，不能靠补桩解决。

最终 23 个唯一产物的失败归类：

| 原因 | 数量 | 处置 |
|---|---|---|
| `DexNative` 初始化失败（ARM `.so`） | 5 | **搁置·待评估**（不硬拒绝） |
| 加固壳 `np.protect` 反射空接收者 | 3 | 逆向壳逻辑，另排 |
| WebView（`android/webkit/WebViewClient`） | 1 | **搁置·待评估**（不硬拒绝） |
| 站点返回非 JSON | 1 | 源侧问题（反爬），不是运行时故障 |
| 空返回 / 待查 | 3 | 需要逐个看栈 |

---

## 4. 本轮代码改动

- `SpiderRunner.java`：`SPIDER_DEBUG=1` 时把异常完整栈打到 stderr。
  这一步直接纠正了错误诊断——只看 `String.valueOf(cause)` 会把加固壳故障误判成桩问题；
- `NanoHTTPD 2.3.1` 真包按需下载加入 classpath：`AliShare` 从「缺 NanoHTTPD」推进到「缺 WebView」，
  证明依赖补齐路径有效，也把 WebView 需求暴露出来。

覆盖率**仍是 10/23** —— 本轮的价值不在数字，而在**把剩余失败从"未知"变成"有名字、有证据"**。

---

## 5. 下一步

1. **WebView 单独评估**：`android/webkit/WebViewClient` 只 1 个 jar 触发，先确认它是否真的要渲染页面，
   还是只做类链接（若是后者，一个空桩就能多解锁 1 个）；
2. 3 个空返回逐个抓栈（现已具备 `SPIDER_DEBUG`）；
3. 加固壳 `np.protect` 的 3 个：查是否只是缺某个 Android API 桩；
4. 把失败分类固化进覆盖率表（S5），输出「每修一类解锁多少站点」的优先级。
