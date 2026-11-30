# 2026-11-30 · 05 — 桩签名对齐上游 ABI：Bili 系 7 站复活（#893a~c）

## 用户纠错 → 最大发现

用户实测纠正：「App 端**未登录**也能加载」的 10 个站我们全空——推翻了我此前
「上游失效/需登录态」的判断。真因是**桩签名与上游 ABI 不一致**。

## JVM 方法解析按完整描述符匹配（本日最重要的技术结论）

Spider 基类桩原来写的是：

```java
public void init(Object context, String extend)                       // 桩
public String categoryContent(String, String, boolean, Map)           // 桩
```

而 spider 字节码里 `invokespecial Spider.init` 的描述符是
`(Landroid/content/Context;Ljava/lang/String;)V`，`categoryContent` 要 `HashMap`、
`detailContent` 要 `ArrayList`——**JVM 按完整描述符解析方法**，签名差一个类型
就是 `NoSuchMethodError`，然后被 spider 内部 `catch` 静默吞掉。

桩签名现已字节级对齐上游 ABI（`init(Context,)` / `categoryContent(...,HashMap)` /
`detailContent(ArrayList)` / `playerContent(ArrayList)` / `liveContent` / `proxy`）。

## 诊断方法论（这次剥了 5 层洋葱）

1. `Context.getCacheDir()` 桩**返回 String**——真实签名返回 `java.io.File`
2. 缺 `android.text.TextUtils`（init 判空即炸；`getTrimmedLength` 返回 int 不是 boolean）
3. Spider 基类描述符不匹配（上表）
4. 缺 `Activity` / `Application$ActivityLifecycleCallbacks` / `Intent` / `Uri` 等
5. **每层都被 spider 的 catch 吞掉**——配套给了 `SPIDER_DEBUG` 下 init 路径的
   `exceptionChainOf` 单行输出（`printStackTrace` 在侧车 stderr 只见首行），下次一层就能到位

## 实测（影视仓真 jar 30 站）

| 指标 | 修复前 | 修复后 |
|---|---|---|
| home 全空 | 9 | **3** |
| 分类取到内容 | 16 | **22** |
| home 带筛选 | 19 | **25** |

Bili 系 7 站（哔哩大全/短剧/明星MV/相声小品/国粹戏曲/演唱会/影视解说）**全部复活**。

## 随修的三处（`493c885`）

- **detail msg 透传**：网盘源返回 `{"list":[],"msg":"该资源暂无可用网盘链接（需夸克/UC/百度）"}`——
  msg 此前被丢。现在进 tocError 直达用户（根因=网盘 cookie，即 #893）。
- **分类级筛选**：category 响应也带该分类的 filters（不同分类筛选不同，此前冻结在首页那套）。
- **筛选不再清分类**：`setInput` 在 `active.key==='tid'` 时保留分类（TVBox 两层正交；
  Legado 探索语义不变）。

## 用例

engine-tvbox **158**（+3）；facade 158 / server 344 / sidecar 16 / core 1392；typecheck 全过。

## 遗留（下轮继续）

1. 懂片 30 线路合并成 1 线路——诊断脚本跑 7 分钟无果（csp_DongPian 拉上游极慢），换法再查
2. 瓜子分类下无内容、苹果/大鹅/橘子（AppDrama/AppDramaV5/YunDuo 另一缺口）
3. 库库┃音乐按影视处理（音乐源识别）+ 详情页布局（封面不随简介拉伸、边距统一、影视目录 7→5 列）
4. 音乐播放页：在 legado 音频播放页基础上完善后复用
5. #893 登录态透传（网盘 cookie）——网盘源的「暂无可用网盘链接」就是它的场景
