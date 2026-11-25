# 第一百二十四批：`#626` epub 图片转存 + `#614` 字体三件套（2026-10-25 深夜）

> 主线位置：`ref/roadmap-2026-10-18.md` P3/P4 之间的「补上游能力面」；两项都是 parity 表里
> **最后一个大件**（`#626` 收 `#620` 的已知差异，`#614` 补 `java.*` 面）。做完后 parity 只剩
> `#622`（扫码，端不匹配）与 `#623`（调试 WS，与工坊试跑重叠）——**本批已给出不做的理由**。
>
> 纪律：先读上游再动手（`ExportBookService.kt:1065-1097` / `QueryTTF.java:1055 行`）；
> 每项都留了可离线复核的证据；核心求值路径（`syncHttp`）只做**加法**。

---

## 一、`#626` 导出 epub 的正文图片转存

### 上游依据（逐条读出）

| 上游位置 | 做了什么 | 本仓对应 |
|---|---|---|
| `ExportBookService.kt:1065-1097 fixPic()` | 逐 `<img>`：`getAbsoluteURL(chapter.url, src)` → `Images/<md5Encode16(src)>.<suffix>` → `text.replace(src, "../<href>")` | `core/export/images.ts` + `epub.ts` |
| `BookHelp.kt:573-575 getImageSuffix` | `UrlUtil.getSuffix(src, "jpg")` | `imageSuffixOf()`（≤5 位字母数字，否则 `jpg`） |
| `UrlUtil.kt:154-169 getSuffix` | 先 `CustomUrl(str).getUrl()` 剥 `,{…}` 尾巴，再取最后一段路径的最后一个 `.` | `imageSuffixOf()` 先走 `urlBodyOf()` |
| `ExportBookService.kt:950-990 setCover()` | `epubBook.coverImage = LazyResource(…, "Images/cover.jpg")`，失败 `runCatching` 静默 | `input.cover`（取不到就不生成封面页） |

### 实现

**core（零依赖、浏览器安全）**

- `packages/core/src/export/images.ts`（新）：`imageSuffixOf` / `sniffImageType` / `imageFileNameOf` /
  `imageMediaTypeOf` / `imageFetchUrlOf` / `collectExportImages` / `rewriteImgSrc`。
- `packages/core/src/export/epub.ts`：`EpubBuildInput.images` + `.cover`；图片落 `OEBPS/Images/`、
  章节正文改 `../Images/…`；manifest 出 `media-type`，封面加 `properties="cover-image"` +
  `<meta name="cover">` + `text/cover.xhtml` 且是 spine 第一项。
- `sanitize.ts`：把 `<img>` 正则导出为 `EXPORT_IMG_PATTERN`（**同一只正则**，不复制一份）。

**web（编排 + UI）**

- `utils/book-export.ts`：新增 `fetchImage` / `fetchCover` 依赖、`embedImages` 开关、
  `stats.images = {total, embedded, failed}`、`phase: 'images'` 进度；图片并发 **4**（比正文的 3 低，
  漫画站 6 并发开始返 429）、单张重试 1 次。
- `ExportBookDialog.vue`：新「转存图片」勾选（仅 epub 显示）、图片阶段进度、
  完成行报「转存 N 张 / M 张取不到，保留远程地址」；取图走 `imgSrc()`（`utils/img.ts`）⇒
  自动带上 `sid` / `r`（Referer）/ 内联 `data:` 的源解密规则。
- `ExportChapterSource.url`（新）——从 `payload.chapterUrl` 取，用于把相对图片补成绝对地址。

### 四个「不这么做就错」的判据

1. **净化与转存同源**：`collectExportImages` 内部先跑 `sanitizeExportContent`。
   否则会去抓「导出时注定被剔掉」的段评图（慢源上白等几十秒，且 `stats` 与正文对不上）。
2. **类型以字节为准**：`sniffImageType` 认 JPEG/PNG/GIF/WEBP/BMP/AVIF/SVG 魔数；
   URL 后缀只作兜底。源站「`.jpg` 实际是 webp」「无后缀」非常常见，缀错阅读器直接不显示。
   文件名仍是 16 位 hex（对齐上游 `md5Encode16` 的**宽度**；core 不能 import `node:crypto`，
   用双路 FNV-1a）。
3. **按补全后的 URL 去重**：同一张图在正文里有 `/i/x.jpg` 与 `https://site/i/x.jpg` 两种写法时
   只下载一次；但**两个 rawSrc 都要改写**（`ExportImageAsset.url` 就是为此存在）。
4. **失败不阻断**：单张图失败/抛错 ⇒ 计数 + 正文保持原地址。用户要的是书，不是完美的书。

### 验收

| 项 | 结果 |
|---|---|
| `packages/core/src/__tests__/export-images-626.test.ts` | **8/8**（含「无图时结构与 `#620` 一致」回归） |
| `apps/web/tests/book-export-626.test.ts` | **8/8**（去重/段评不下载/失败计数/`embedImages:false` 可回退/封面/进度阶段） |
| 真网络端到端（3316 实例 + 真 PNG） | **8/8**：`/api/proxy` 200 `image/png` 15770 字节 → 进 zip `OEBPS/Images/2b4e6602014e9ee1.png` → **与源字节逐字节相同** → 章节改相对路径 → mimetype 仍第一且 STORED → manifest 有 `image/png` |

---

## 二、`#614` 字体反爬三件套（`queryTTF` / `queryBase64TTF` / `replaceFont`）

### 上游依据

`JsExtensions.kt:1052-1166`（三形态入参 + 缓存 + 替换）+ `analyzeRule/QueryTTF.java`（1055 行解析器）。

### 三条必须照抄的细节（想当然就全错）

1. **比较的是「轮廓点串」，不是字形索引** —— 索引在两只字体里含义不同（cmap 被打乱），
   轮廓数据才是同一份。上游把简单字形拼成 `"x0,y0|x1,y1|…"`、复合字形拼成
   `"[{flags:…,glyphIndex:…,…}]"`。
2. **坐标是「相对增量」不是绝对值** —— 上游读 `xCoordinates` 时**没有累加**，直接存 flag 决定的
   delta。本场景这是对的（站点通常只改 cmap、loca/glyf 字节一致）；已在代码注释里写明
   「若遇到重新导出过的字体要改成绝对坐标，两侧统一」。
3. **`glyphId == 0` 一律跳过**（`.notdef` 保留索引）。

### 与上游的差异（显式，写在源码头注）

- 只支持 cmap 格式 **0/4/6**（上游就这三个，格式 12 不解析）⇒ 遇只带格式 12 的字体
  `glyfOf` 恒空，`replaceFont` **原样返回**（不抛）。
- 不支持 CFF（`OTTO`）与 TTC 集合 ⇒ **明确抛错**（"CFF 轮廓不支持" / "TTC 需先解出单只 TTF"），
  而不是返回空映射让调用方「静默改不动字」。
- 缓存键 = **入参**的 sha256（上游 `data.toByteArray()`，String 入参即 URL/​base64 文本本身）
  ⇒ `queryTTF(url)` 第二次**不重新下载**。缓存只在内存，上限 8 只（字体 1~10MB）。
- worker 侧拿的是**句柄** `{__ttfId}`（解析表几万键，逐次回传比解析还贵），
  `replaceFont` 按句柄在宿主取回真对象 —— 与 `#613` 的 `getFile` 退化成路径字符串同一手法。

### 为此新增的一条基础设施：同步 HTTP 的**二进制**通路

`java.queryTTF(url)` 要字节，而既有同步传输只回文本（`body` 是 utf-8 解码后的字符串，
非法字节变 U+FFFD 不可逆）。改动是**纯加法**：

- `SyncHttpRequest.binary?` / `SyncHttpResponse.bytes?` / `syncHttp` 的 `extra.onBytes`
  （返回值仍是字符串 ⇒ 既有 7 个绑定零改动）；
- worker SAB 路径：`binary` 时 `r.arrayBuffer()` 直写 SAB（不解码）；curl 兜底路径用 `-o` 落文件再读。

### 验收

| 项 | 结果 |
|---|---|
| `font-614.test.ts`（算法） | **5/5**：自造两只字体（glyf 逐字节相同、cmap 互换）⇒ `replaceFont('一丁', 错, 对) === '丁一'`（按索引实现会返回 `'一丁'`，一眼可分） |
| `java-614.test.ts`（接线） | **7/7**：base64/字节/url 三形态、url 走二进制且第二次命中缓存（真实断言 `binary:true` + 只 1 次请求）、坏入参文案、worker 句柄协议（含**真跑 worker 池**，`evals>0`） |
| 本机真字体探针（临时脚本，已删） | `simhei.ttf`：`numGlyphs=28562 mapped=28520`，6 个汉字轮廓**互不相同**、自反查**6/6 一致**；`simsun.ttc`/`msyh.ttc` 给出「TTC 不支持」；`arial/consola` 拉丁字体 CJK 0/6（符合预期，`mapped>0` 说明拉丁 cmap 正常） |
| 真网络探针 | 二进制通路确认可用：拉到 `wOF2`（WOFF2）与 `<htm`（HTML 错误页）都能**识别并说清**，不是静默失败 |

### 一个顺带查出的**源侧**问题（挂 `#627`）

语料里唯一用这三个 API 的源是 `🔞爱丽丝书屋`，它的「正确字体」地址
`https://alanskycn.gitee.io/teachme/assets/font/Source Han Sans CN Regular.ttf`
**已失效**（返回 HTML 页面，不是字体）。也就是说：API 面补齐后，这个源**仍然不会**还原文字，
需要换可用字体地址（或用站点同族字体的本地副本）。已在 `#627` 登记。

---

## 三、护栏

| 包 | 结果 |
|---|---|
| core 默认 / `CHAIN=0` | **1048 / 1048** |
| core `VM=0` / 双关 | 1045 通过 + 3 跳过 + 0 失败（两遍） |
| facade / engine-legado / server / web | 93 / 272 / 175 / **567** |
| 5 包 `tsc --noEmit` + `vue-tsc` | 全干净 |
| `check:docs` | 见提交前最后一次运行 |

## 四、本轮**不做**的两项（理由写在这里，不留「待办幻觉」）

- **`#622` 扫码导入书源**：端不匹配。PC 端「扫码」意味着 `getUserMedia` 摄像头权限 +
  逐帧解码（要引 zxing-wasm 之类），而目标场景（手机上有书源想搬到 PC）用「分享口令 / 剪贴板粘贴」
  已经覆盖（`source-share-passphrase` 早就落地）。收益/成本明显不划算。
- **`#623` 书源调试 WebSocket**：与工坊试跑**重叠**。`#555`~`#559` 的试跑已经给
  「URL 模板真求值 / 物料自动取 / 字段 0 命中分四态诊断 / `[bup]` 之类留痕」；
  上游那条 WS 的价值是「手机端没有调试器，只能把日志推给 PC」。PC 端本来就能看进程日志，
  再开一条 WS 只是把同一份信息换个通道。**若将来要做**，正确形态是「试跑面板里的实时日志流」，
  而不是复刻三个 socket —— 已写进 parity 的备注。

## 五、下一步

- `#627`（爱丽丝书屋字体 URL 失效）—— 小，但需要网络找一个可用镜像；
- `#543`（35 条 lint 补丁）· `#537`（bitmap 桥三优化）仍按用户指示挂账；
- 下一个可用号 = `#628`。
