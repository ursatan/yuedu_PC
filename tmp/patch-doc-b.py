# -*- coding: utf-8 -*-
import io
P = 'docs/02-交接文档.md'
s = io.open(P, 'rb').read().decode('utf-8')
anchor = '| 类别 | 症状判据 | 提交 | 关键文件 |'
assert s.count(anchor) == 1
row = ("\n| **类AW：媒体直链只当「第一个绝对 URL」/ 文本源里的裸直链不升级** | 用户报「🎬🔞麻豆传媒AI **未取到媒体地址**」：正文 `paragraphs=1`、`media=无`（把 m3u8 当正文文本显示） | "
 "两处：① `extractFromRaw` 的 media 分支只认 `<audio|video|source src>` + 「**第一个绝对 URL**」——真实播放页上那通常命中 css/js/图片 CDN，**必然取错**；"
 "② 该源的 `bookSourceType` 是 **0（文本）**，`content` 规则直接产出一个 m3u8 代理直链 ⇒ 按类型分流只会变成**一段文本**，`media` 永远为空。"
 "另有 `inferPlayFormat` 只看 pathname ⇒ `/api/v1/m3u8/proxy?path=x.m3u8` 判成 `unknown` | 本轮 | "
 "`engine.ts` 新增 `collectMediaCandidates()`（**按可信度排序**：标签 src/data-* → 播放器变量/JSON 键（`url_next`/`file`/`player_aaaa`…）→ 规则字面量 → 裸媒体扩展名 URL（含 query 里的 `.m3u8`）→ 任意绝对 URL），"
 "并做**反向转义**（`https://////` → `https://`）；文本分支新增「**整章只有一段且是裸媒体 URL** ⇒ 升级为 media」（与图片源那条救援同一判断：**类型标记不可信，看内容形态**）；`inferPlayFormat` 补「pathname 无扩展名时看整串」。"
 "回归锁 `media-fallback.test.ts` **9 例**。**实测**：麻豆传媒AI `paragraphs=0 media=…/m3u8/proxy?path=… fmt=m3u8` |\n")
s = s.replace(anchor, anchor + row, 1)
io.open(P, 'wb').write(s.encode('utf-8'))
print('交接文档：类AW')

P2 = 'docs/移植路线图.md'
t = io.open(P2, 'rb').read().decode('utf-8')
old = '#### Phase 0 滚动修复记录（2026-09-15 → 09-24，共 43 类）'
assert t.count(old) == 1
t = t.replace(old, '#### Phase 0 滚动修复记录（2026-09-15 → 09-24，共 44 类）', 1)
a2 = '#### Phase 0 滚动修复记录（2026-09-15 → 09-24，共 44 类）'
add = """
#### 2026-09-24 第六批：B 项「媒体直链兜底提取」（类AW）

| 项 | 内容 |
|---|---|
| 症状 | 🎬🔞麻豆传媒AI「未取到媒体地址」：`paragraphs=1`、`media=无`（m3u8 被当正文文本） |
| 根因（两处） | ① 兜底只认「第一个绝对 URL」→ 真实播放页上命中 css/js/图片 CDN；② 该源 `bookSourceType=0`（文本），裸直链按类型分流只成一段文本；另 `inferPlayFormat` 只看 pathname，`/api/v1/m3u8/proxy?path=x.m3u8` 判成 `unknown` |
| 修 | `collectMediaCandidates()` **按可信度排序**（标签 src/data-* → 播放器变量 JSON 键 → 规则字面量 → 裸媒体 URL（含 query 里的 `.m3u8`）→ 任意绝对 URL）+ JSON 反向转义；文本分支「整章仅一段且为裸媒体 URL ⇒ 升级 media」；`inferPlayFormat` 补整串判断 |
| 验证 | 回归锁 `media-fallback.test.ts` 9 例（含「正常多段正文不得误判」反向用例）；**实测麻豆 `media=…m3u8 fmt=m3u8`** |
| 备注 | 这是「播放器 UI（A 项）」的前置：引擎侧先保证 `UnifiedContent.media` 拿得到地址 |
"""
t = t.replace(a2, a2 + add, 1)
io.open(P2, 'wb').write(t.encode('utf-8'))
print('路线图：44 类')
