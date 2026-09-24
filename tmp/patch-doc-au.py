# -*- coding: utf-8 -*-
import io
P = 'docs/02-交接文档.md'
s = io.open(P, 'rb').read().decode('utf-8')
done = []

anchor = '| 类别 | 症状判据 | 提交 | 关键文件 |'
assert s.count(anchor) == 1, ('表头', s.count(anchor))
row = ("\n| **类AU：`book.tocUrl` 未回填** | 🔊书音M「**未取到媒体地址**」：详情/目录都正常（3580 章），正文 `media` 为空 | "
 "章节 `chapterUrl` 脚本要读 **`book.tocUrl`** 才能拼出真 URL："
 "`var u=String(book.tocUrl||''); var m=u.match(/id=(\\d+)/); var wid=m?m[1]:''; …'act=wapseries&id='+wid+…`。"
 "我们只在「需要抓目录页」时**局部**算过 tocUrl，**从未写回 `env.bookData`** ⇒ `wid=''` ⇒ 请求 `…&id=&…` ⇒ 站点回 "
 "`{\"code\":0,\"data\":[],\"message\":\"参数错误\"}` ⇒ 正文 0 段。"
 "**Legado 权威语义**：`BookInfo.kt:157-158` —— `book.tocUrl = 求值(infoRule.tocUrl)`，空则回落 `baseUrl` | 本轮 | "
 "`engine-legado/src/engine.ts` 目录页抓取**之后**回填 `env.bookData.tocUrl`。"
 "⚠️ 必须回填「**实际使用的 URL**」而不是规则原文：当 `tocUrl` 是 `…&id={{$.data.detail.id}}&…` 模板时，"
 "原文里的 `{{}}` 尚未展开，拿它正则取数字一个都取不到（**本修复第一版就踩了这个坑**，`id=` 仍为空）。"
 "回归锁 `book-tocurl.test.ts` 2 例（含回落 baseUrl） |\n")
row += ("| **类AV：前端源类型文案漏「4视频」** | 源编辑页显示「源类型：0文本 1音频 2图片 3文件」——看起来只有 4 类，"
 "用户据此以为视频源不被支持 | **Legado 权威定义**（`app/src/main/java/io/legado/app/constant/BookSourceType.kt`）实为 **5 类**："
 "`0 文本 / 1 音频 / 2 图片 / 3 只提供下载服务的网站（文件）/ 4 视频`。"
 "引擎侧 `mapKind()` 与 `content()` 的 `isImageKind/isMediaKind` **5 类都已接线**（0→book，1/3/4→media，2→image），"
 "只有前端文案漏了一类 | 本轮 | `apps/web/src/WorkshopEditor.vue` 的 label 补「4视频(下载站)」并注明出处 |\n")
s = s.replace(anchor, anchor + row, 1)
done.append('§4.2 类AU/类AV')

io.open(P, 'wb').write(s.encode('utf-8'))
print('交接文档：', done)

P2 = 'docs/移植路线图.md'
t = io.open(P2, 'rb').read().decode('utf-8')
old = '#### Phase 0 滚动修复记录（2026-09-15 → 09-24，共 42 类）'
assert t.count(old) == 1
t = t.replace(old, '#### Phase 0 滚动修复记录（2026-09-15 → 09-24，共 43 类）', 1)
anchor2 = '#### Phase 0 滚动修复记录（2026-09-15 → 09-24，共 43 类）'
add2 = """
#### 2026-09-24 第五批：用户实测 7 项（音频/视频/漫画）—— 类AU / 类AV

| # | 症状 | 归因（证据） | 落点 |
|---|---|---|---|
| **类AU** | 🔊书音M「未取到媒体地址」 | 章节规则读 `book.tocUrl` 拼 URL，我们**从未回填**该字段 ⇒ `id=` 空 ⇒ 站点回 `{"code":0,"message":"参数错误"}`。Legado `BookInfo.kt:157-158` 明确要回填（空则回落 baseUrl） | `engine.ts` 在目录页抓取**之后**回填（必须用「实际使用的 URL」，模板形态才有真 id）；回归锁 `book-tocurl.test.ts` 2 例。**实测**：`id=116759` → 站点返回 `SeriesUrl` → **media 拿到** |
| **类AV** | 源编辑页只有 4 种源类型 | Legado `BookSourceType.kt` 是 **5 类**（含 `4 视频`）；引擎 `mapKind` 5 类都已接线，仅前端文案漏一类 | `WorkshopEditor.vue` 文案补齐 |
| 站点侧（不做源级 hack） | 🎬GScenes短剧 21 个分类全空 | hint = **「站点返回：Not Found」**（换 3 个分类都一样） | 记录，等站点恢复 |
| 已复现待继续 | 🔊听友M（45 分类全 0、无 hint）· 🎬盗随动漫（3 分类全 0、无 hint）· 番茄听书（目录 0）· 🎨禁漫天堂（目录 1 章） | 需**单源探针**看分类 URL 与响应体（不能用 search 路径判断 —— 用户点的是**分类**） | 新增 `tmp/probe-category-empty.mjs`（按分类路径复现） |
| 源设计（非缺陷） | 🎬茶杯狐狸正文「请刷新查看内容」 | 源脚本刻意如此：首次进缓存 miss → put 后返回该文案；第二次进才走 `java.startBrowserAwait(url, title)`（Legado 的浏览器验证流程，`JsExtensions.kt:364` 会 refetch） | 需真服务端（有渲染层）复验第二次进入 |
"""
t = t.replace(anchor2, anchor2 + add2, 1)
io.open(P2, 'wb').write(t.encode('utf-8'))
print('路线图：43 类 + 第五批记录')
