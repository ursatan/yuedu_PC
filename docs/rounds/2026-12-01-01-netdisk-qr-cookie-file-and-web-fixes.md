# 2026-12-01-01 · #895~#904 网盘扫码登录（PC 等效）+ cookie 文件形态 + 一批 Web/桩修复

> 本轮主线仍是 TVBox 收尾（`#893` 遗留），但**根因基本都不在 TVBox 侧**：
> 三条站点「分类空」是缺桩、封面全空是 URL 尾巴、详情「没有解析到选集」是前端线路索引。
> 交付口径：能自测的都给数字；需要用户扫码/站点侧的如实标注。

---

## 1. 网盘扫码登录：先查参考项目，再决定实现路线

用户口径：App 端对网盘站是「拿存储权限 → 弹二维码 → 扫码 → 得到 cookie」，问 PC 有没有等效实现。

| 项目 | 平台 | 做法 |
|---|---|---|
| TVBox / 影视仓 / FongMi | Android/TV | jar 内 `CookieLoginDialog`：`AlertDialog` + `ImageView` 二维码 → 轮询 → 写存储 |
| **TVBX Win** | Windows 客户端 | 设置 → 网盘 → 百度/夸克/UC → **扫码或粘贴 Cookie** |
| **FlyTV** | Windows（浏览器 UI + 本地服务 + 自带 JRE，与本仓架构最像） | 同样支持扫码登录，`127.0.0.1:9978/web` |
| 小雅 alist-tvbox / alist | 服务端 | 自己调各网盘 Web 登录接口出码 + 轮询 |
| 普通用户 | PC | 浏览器登录 → F12 抄 Cookie |

⇒ **结论：PC 等效实现存在且有两条主流路**。本仓选「真有头 Chromium 登录 + CDP 读 cookie」
（复用 `browser-login.ts`，与「源登录」同一套基建）：不逆向任何网盘接口 ⇒ 平台改版不会失效。

- 新增 `server/tvbox-pan-login.ts`：`start` / `status` / `harvest` / `DELETE`。
- **登录态白名单**：夸克/UC 认 `__puus`/`__pus`，百度认 `BDUSS`/`STOKEN`。
  只看「域名下有 cookie」是坑：未登录访问夸克首页就有 12 条 `ctoken`/`isQuark`/`UP_*` 匿名 cookie。
- 设置 →「播放」→ 网盘扫码登录（夸克 / UC / 百度）+「我已扫码」。
- **UC 的登录页不是 `drive.uc.cn/`**（那是**客户端下载落地页**，用户实测扫码窗口里根本没有二维码），
  网页版入口是 `/account/wxlogin`（落地页里「扫码登录」按钮就指向它）。

实测（用户真扫了夸克）：captured 25 条 cookie，`__puus` 在内；直接用这份 cookie 掉夸克网盘 API：

```
GET https://drive-pc.quark.cn/1/clouddrive/member?...  → {"code":0, data.member_type:"NORMAL"}
```

**cookie 是有效登录态**（这点很重要，它把问题从「登录」推到了「spider 怎么读」）。

---

## 2. 反编译 `CookieLoginDialog`：cookie 的真实存放位置

用一次性 Java 探针（`tmp/jprobe/Probe.java`）把它的静态表打出来：

```
u = {baidu=0, quark=1, uc=2}                                   // 平台 → 下标
v = {baidu=百度网盘, quark=夸克, uc=UC浏览器}                    // 平台 → 显示名
w = {baidu=TVBox/baidu.txt, quark=TVBox/quark_cookie.txt, uc=TVBox/uc_cookie.txt}   // ★ 文件
```

⇒ App 扫码后 cookie 是**写进外部存储的文本文件**，spider 从文件读。
这解释了为什么「把 cookie 塞进 ext 的 `quarkCookie` 字段」对一部分源无效。

已落地：`SpiderRunner.seedPanCookies()` —— 每次调用前把 `byPan` 写到
`Environment.getExternalStorageDirectory()/TVBox/<name>.txt`（内容不变不写盘）。
路径走**反射**（`SpiderRunner` 是脱离桩 jar 单独编译的，直接 import `android.os.Environment` 会 javac 失败）。

### 仍未解决（如实记录）

玩偶（`csp_WoggSite`）/ 至臻 / 快映 / 虎斑（夸克、百度盘）**仍播不出来**，但链条已定位：

```
[spider] GET https://drive-pc.quark.cn/1/clouddrive/share/sharepage/detail => {"code":0,...}  ← 分享页解析成功
[spider] 未找到相关Cookie（请前往…登录）
[spider] 访问失败原因：夸克Cookie已失效，请重新扫码登录
[spider] [扫码登录] 转存失败… quark reason=3 已定位=0
```

即：**读 cookie 没问题、调 API 没问题**，卡在「转存到自己网盘」这一步（`reason=3`），
之后回退到内置扫码登录分支，那里要 `android.app.ActivityThread`（已补桩，再往下要
`mActivities`，补了会 StackOverflow）。这条支线属于「逆向混淆类」范畴，本轮时间盒内停止，
下一轮若要推，入口就是 `reason=3` 的语义 + `CookieLoginDialog` 的内存态（`p` 列表）。

---

## 3. 封面全空（瓜子）：TVBox 的 `url@Header=Value` 形态

spider 给的 `vod_pic`：

```
https://images.67c6c7a.com/upload/vod/2026-08/p2934935046.webp@User-Agent=Dalvik/2.1.0
```

整串当 `<img src>` ⇒ 请求不存在的路径。实测：带尾巴 `curl` **000**（超时无响应），
去掉尾巴 **200 / 39336B / 3~4.4s**。

- `splitImageUrlTail` 先拆 `@K=V&K2=V2`（只认「`@` 后是 `K=V`」，用户名/路径里的 `@` 不受影响），
  再拆既有的 Legado `,{...}`（两种尾巴可叠加），返回 `ua`。
- `/api/proxy` 新增 `ua` 参数（≤200 字）—— 源站把 UA 当图片防盗链时才有救。

---

## 4. 「没有解析到选集」：前端线路索引越界（不是引擎）

用户报：玩偶详情显示「线路 夸克网盘 2集 / 百度网盘 1集」两张 chip，下面却是
「没有解析到选集——该源可能未返回播放列表」。

真因：`activeLine` 是**组件级**状态，浮层常驻、只换 `session`。上一部片有 5 条线路时焦点停在 4，
新片只有 2 条 ⇒ `curLine` 为 null ⇒ 选集区走「空」分支；而 chip 用的是 `ln.episodes.length`（有值）。
看起来就是「有线路却没选集」，且 `tocError` 为空 ⇒ 显示的是那句硬编码兜底文案。

- 换片/session 变化时 `activeLine = 0`；
- `curLine` 兜底 `lines[activeLine] ?? lines[0]`，索引越界不再变成空视图。

同一条 bug 也解释了剧透、B站「0 集」的一部分（换片后线路数变少）。

---

## 5. 其余修复

| 问题 | 真因 | 修法 |
|---|---|---|
| B站「影视解说/短剧」详情获取失败 | 分类第一条是直播位 `vod_id:""`，旧实现用标题兜底 id，点进去必失败 | `toUnifiedItems` 丢弃无 `vod_id` 的条目（TVBox 以 vod_id 为主键） |
| 热播默认线路播不了 | 站点把占位线路排第一（`线路二 (点击换线)` 178ms 本地失败），后两条才正常 | `orderPlayGroups()` 把带「换线/失效/无效/不可用」的线路稳定排末尾 |
| 网页全屏按 Esc：浮层关了、播放器还铺满黑屏 | 两套 Esc 语义撞车：浏览器=退全屏，`esc-layer`=关浮层 | `MediaPlayer.exitFullscreen()` 先退全屏并返回 true，Esc 栈据此不关浮层；`destroy()` 也先退全屏 |
| 虎斑百度盘 `NoClassDefFoundError: android/widget/LinearLayout` | 缺 UI 桩（jar 的方法签名带 UI 类型，JVM 校验即失败） | 补 `ViewGroup`/`LinearLayout`/`TextView`/`ImageView`/`Button`/`ScrollView`/`AlertDialog`/`Dialog`/`DialogInterface`/`Paint`/`Color`/`BitmapFactory`/`GradientDrawable`/`KeyEvent`/`ViewTreeObserver`/`SystemClock`/`DisplayMetrics` 等 18 个桩 |

---

## 6. 数字

- 全量 33 源播放回测：**OK 21**（上一轮 17 → 本轮先 21，随后网盘类仍卡在转存）。
- 苹果/橘子/大鹅/瓜子：分类 → 卡片 → 详情 → 播放（m3u8）全通。
- 用例：`sidecar-jvm` 16、`engine-tvbox` 164（+3）、`apps/server` tvbox 22（+4）、`apps/web` 图片 21（+5）。
- 桩编译：59 个 java 文件（`javac` 一次性通过）。

## 7. 站点侧（按用户口径跳过）

- 影侠/咕噜：分类接口返回 0 条（各分类同一组空数字），spider 解析不出内容。
- 简搜：ext 指向的 `118.89.172.248:8000` 返回 **502**。
- 橘子：部分条目 `vod_play_url` 就是空（引擎已如实显示「详情里没有可播放线路」）。
- 剧透：`vod_pic` 根本没给（无封面），`xg` 分类接口返回空。
- 虎斑/玩偶/至臻/快映/多多/师兄：见 §2 末尾。
