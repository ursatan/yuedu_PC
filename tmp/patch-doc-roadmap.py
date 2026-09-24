# -*- coding: utf-8 -*-
import io
# ── 1) 路线图：39 → 41 类 + 追加第二批记录 ──────────────────────────────
P = 'docs/移植路线图.md'
s = io.open(P, 'rb').read().decode('utf-8')
old = '#### Phase 0 滚动修复记录（2026-09-15 → 09-23，共 39 类）'
assert s.count(old) == 1
s = s.replace(old, '#### Phase 0 滚动修复记录（2026-09-15 → 09-24，共 41 类）', 1)

anchor = '#### Phase 0 滚动修复记录（2026-09-15 → 09-24，共 41 类）'
add = """
#### 2026-09-24 第三批：#93 核查（DOM 解析热点）+ 禁漫天堂图片解密（类AR/类AS）

| # | 需求 / 缺陷 | 落点 | 验证 |
|---|---|---|---|
| **#93** | 「`JSDOM.fragment()` 快 3×，先打点再实施」——**核查结论：不做** | `tmp/probe-93-fragment.mts`（语义+速度）+ `tmp/probe-93-hotspot.mts`（热点占比 + 内容指纹） | ① 解析**是热点**：占进程 CPU **40.7%**（8121ms/19954ms）；② `fragment()` 快 23~43× 但**语义不等价**（无 `documentElement`、文档级 XPath 返 0、head/body 被压平）⇒ 安全子集（`tiny` 桶）只占解析耗时 **1.3%**；③ 真正大头是**重复解析** ⇒ 见类AS |
| **类AS** | 同一份内容被**跨实例反复 parse**（`java.getString(rule, mContent)` 每次 `new AnalyzeRule`） | `analyze.ts`：env 级共享槽 `SHARED_DOM`（LRU 2 条 / 单条 ≤1MB，可配）+ `markDomTouched()` 安全阀（脚本动过 DOM 就退回老行为）；键区分原始串与 `String` 包装 | 24 源 trace：解析 **231 → 193** 次、**重复 42 → 4**、重复字节 **46% → 9%**；40 源采样：解析耗时 **8121ms → 4942ms（−39%）**、占 CPU **40.7% → 30.4%**；回归锁 `dom-shared-cache.test.ts` 7 例 |
| **类AR** | 🎨🔞禁漫天堂**正文图片错乱成横条**（站点按 `num` 条横向切分乱序，靠 `imageDecode` 还原） | 新增 `core/src/selector/android-graphics.ts`：`BitmapFactory.decodeByteArray`（JPEG/PNG）、`Bitmap.createBitmap`（空白/裁剪）、`Canvas.drawBitmap`（SRC_OVER）、`Bitmap.Config/CompressFormat`、`compress(PNG/JPEG,q,ByteArrayOutputStream)`；接入 `androidNs.graphics`；`Bitmap/BitmapFactory/Canvas` 纳入 `JAVA_BRIDGE_RE`（实现在 L1，落 worker 会变静默） | 根因留痕：`BitmapFactory is not defined` ⇒ `decodeImage` 回退原图。修后 `decodeImage` 对合成样本还原的像素与**独立参照实现逐字节一致**（`android-graphics.test.ts` 4 例，含 remainder≠0 错位、往返、早退分支、webp 必须报错） |
| 归因纪律 | `java.ajax` 在**本沙箱恒返回空串**（`execFileSync curl` 起不来） | —— | 禁漫天堂靠 `java.ajax` 取线路 ⇒ 沙箱里必然回落备用线路 ⇒ 搜索得 404。**这不是站点失效**（§7.6），并新增 `tmp/probe-jm-ajax-alive.mts` 做前提校验 |
"""
s = s.replace(anchor, anchor + add, 1)
io.open(P, 'wb').write(s.encode('utf-8'))
print('路线图已更新')

# ── 2) 交接文档 §6.1 探针表追加 ─────────────────────────────────────────
P2 = 'docs/02-交接文档.md'
t = io.open(P2, 'rb').read().decode('utf-8')
row = '| `tmp/probe-yunqi-full.mjs`          |'
i = t.index(row); j = t.index('\n', i)
new = ("\n| `tmp/probe-93-fragment.mts` | **#93 语义+速度对照**：`new JSDOM` vs `JSDOM.fragment`，"
       "同时断言 `documentElement`/`querySelectorAll`/`document.evaluate` 在 fragment 下的真实行为（结论：**不能**当通用快路） |"
       "\n| `tmp/probe-93-hotspot.mts` | **DOM 解析热点占比**：真实源跑一遍，报 `parseHtml 耗时 ÷ 进程 CPU`、长度分桶、每桶均值、单次最长；"
       "配 `YUEDU_TRACE_PARSE_HTML=1` 可拿**每份内容 sha1** 统计重复解析。用法 `pnpm exec tsx tmp/probe-93-hotspot.mts 40 0`（`ONLY=<源名片段>` 单源） |"
       "\n| `tmp/probe-jm-ajax-alive.mts` | **前提校验**：`java.ajax` 在本沙箱是否可用（返回空串 = curl 起不来）。"
       "凡「靠 `java.ajax` 取数据」的源，归因前必须先跑它（§7.6） |"
       "\n| `tmp/probe-jm-decode3.mts` | **图片切条还原端到端**：合成打乱图 → `engine.decodeImage` → 逐像素比对原图 |")
t = t[:j] + new + t[j:]
io.open(P2, 'wb').write(t.encode('utf-8'))
print('探针表已更新')
