# -*- coding: utf-8 -*-
import io, re
P = 'docs/02-交接文档.md'
b = io.open(P, 'rb').read()
s = b.decode('utf-8')
done = []

# ── 1) §4.2 表格顶部插入 类AR / 类AS（新在上） ──────────────────────────────
anchor = '| 类别 | 症状判据 | 提交 | 关键文件 |'
assert s.count(anchor) == 1, ('表头', s.count(anchor))
rows = (
 "\n| **类AR：`android.graphics` 未实现 ⇒ 图片解密脚本静默失败** | 🎨🔞禁漫天堂**正文图片是错乱的横条**（站点把整页按 `num` 条横向切分乱序存放，靠 `ruleContent.imageDecode` 还原；Android 端正常） | "
 "`Packages.android.graphics` 落到 `nest()` 兜底 ⇒ 脚本第 25 行 `BitmapFactory.decodeByteArray(...)` 抛 **`BitmapFactory is not defined`** ⇒ `decodeImage` 回退**原图**（= 用户看到的乱序横条）。"
 "⚠️ 与类AO 同族：**「兜底成空」与「站点本来就这样」症状完全一样**；本轮顺手把 `decodeImage` 的 `catch` 从**静默 ↓** 改成 `warnOnce`（带首帧调用栈），否则这类问题永远看不见 | 本轮 | "
 "新增 `core/src/selector/android-graphics.ts`：`BitmapFactory.decodeByteArray`（JPEG/PNG）、`Bitmap.createBitmap`（空白/裁剪）、`Canvas.drawBitmap`（SRC_OVER）、`Bitmap.Config`/`CompressFormat`、`compress(PNG/JPEG, q, ByteArrayOutputStream)`；"
 "依赖 `jpeg-js` + `pngjs`（纯 JS，无原生编译）。接入 `java-bridge` 的 `androidNs.graphics`；**只在 L1**（用到 Node 编解码器）⇒ 把 `Bitmap/BitmapFactory/Canvas` 纳入 `JAVA_BRIDGE_RE`，防脚本落 worker 变静默 |\n"
 "| **类AS：同一份内容被跨实例反复 parse** | 与站点无关的**纯 CPU/内存浪费**：一次 `search/detail/content` 里同一份页面被解析多次 | "
 "`nodesOf()` 的 `domCache` 是**实例级**，而 `java.getString(rule, mContent)` 这类带 `mContent` 的调用**每次 `new AnalyzeRule`** ⇒ 解析结果不复用。实测（24 源）：231 次 parseHtml 里 **42 次同一份内容**（sha1 相同，整页为主）⇒ **重复字节占全部解析字节 46%**；"
 "而 DOM 解析占进程 CPU **40.7%**（jsdom 每次 parse 常驻约 1MB，6MB 页面约 530MB —— 见 `#115`） | 本轮 | "
 "`analyze.ts` 新增 **env 级共享槽 `SHARED_DOM`**（LRU 默认 2 条 / 单条 ≤1MB，可配 `YUEDU_DOM_CACHE_MAX`、`YUEDU_DOM_CACHE_MAX_CHARS`；键区分原始串与 `String` 包装）+ **变更安全阀 `markDomTouched()`**："
 "源脚本一旦调 `remove/removeAttr/addClass/removeClass`，**本请求内停用共享**（退回老行为） |\n")
s = s.replace(anchor, anchor + rows, 1)
done.append('§4.2 类AR/类AS')

# ── 2) 挂账表：新增 #117（已结案）+ #116；#93 标注核查结论 ────────────────
a93 = '| `#93`  | DOM 解析 fragment 快路'
i = s.index(a93); j = s.index('\n', i)
row93 = ("| `#93`  | ✅ **已核查并结案（2026-09-24）** —— **不做 `JSDOM.fragment()` 快路** | "
 "核查（`tmp/probe-93-fragment.mts` + `tmp/probe-93-hotspot.mts`，24/40 源两轮）：① DOM 解析**确实是热点**（占进程 CPU **40.7%**、8121ms/19954ms）；"
 "② 但 `JSDOM.fragment()` **语义不等价** —— 无 `documentElement`、文档级 XPath 返 0、`<html>/<head>/<body>` 会被压平 ⇒ 只能覆盖「短串包装且不依赖文档级能力」这一小撮（实测 `tiny` 桶仅占解析耗时 1.3%）；"
 "③ 真正的大头是**同一份内容被重复解析**（重复字节占 46%）⇒ 改为 env 级共享槽（**类AS**）。实测解析次数 **231 → 193**、重复 **42 → 4**、解析耗时 **8121ms → 4942ms（−39%）**、占 CPU **40.7% → 30.4%** |")
s = s[:i] + row93 + s[j:]
done.append('#93 结案')

a95 = '| `#95`  | 把 Java 桥搬进 worker'
i = s.index(a95)
newrows = ("| `#117` | ✅ **已结案（2026-09-24，见 §4.2 类AR）** 原：🎨🔞禁漫天堂正文图片错乱成横条 | "
 "根因**不是站点**：`Packages.android.graphics` 未实现 ⇒ `BitmapFactory is not defined` ⇒ 解密脚本抛错 ⇒ 回退原图。"
 "补齐 `android.graphics`（JPEG/PNG 编解码 + 位图裁剪/搬运）后，`decodeImage` 对合成样本还原出的像素与**独立参照实现逐字节一致**（回归锁 `android-graphics.test.ts` 4 例） |\n"
 "| `#116` | `java.ajax` 在**本沙箱**恒返回空串（`execFileSync curl` 起不来，见 §7） | "
 "**归因陷阱**：禁漫天堂的线路获取全靠 `java.ajax('https://jmcomicui.net')` ⇒ 沙箱里必然回落备用线路 ⇒ 搜索打到落地页得 **404**、items=0。"
 "**这不是站点失效**。查这类源时必须先跑 `tmp/probe-jm-ajax-alive.mts` 确认 `java.ajax` 可用（返回非空），否则一切结论作废 |\n")
s = s[:i] + newrows + s[i:]
done.append('#117/#116')

io.open(P, 'wb').write(s.encode('utf-8'))
print('交接文档更新：', done)
