# 2026-10-10（第二十批）：`#228` 本地书「重开后取正文 500」—— 补回归锁 + 判据收敛唯一实现

## 结论先行

`#228` 的**代码早在 2026-10-03 `bb79d78` 就修好了**，但 backlog 一直挂着「⬜ 待办（只登记）」——
是**登记债**。本轮做的是：① 坐实根因链（与 `#217` 同源）；② 补**回归锁**（此前完全没锁）；
③ 顺手把三端点复制粘贴的判据收敛成唯一实现；④ 连带修构建脚本的一个整类缺陷。

## 根因链（当初的疑点是误判）

登记原文写「疑 `it0`/`bookUrl` 在重开路径上算错」—— **不成立**。真实链条：

1. 本地书主键由**前端**算（`loc_book` + NUL + `{"fileName":"x.txt"}`），文件名**只在 payload 里**；
2. **前端契约里没有 `originName`** ⇒ 任何一次 `PUT /api/user/books`（**关浮层时同步进度就是它**）
   都把它**覆盖成 `''`** —— 正好解释「**读缓存能绕过**」（缓存根本不走 content 端点）；
3. 旧代码 `localBookPath(book.originName ?? '')` 抛「文件名越界」，而**那行在 try 之外**
   ⇒ Fastify 兜成**裸 500**（无 JSON 信封 ⇒ 前端 `j?.detail` 取不到，只剩 `Internal Server Error`）。

## 为什么此前「无锁」

`apps/server/src/index.ts` **不导出任何东西**（单体入口，单测 import 不到），而 content/asset/file
三个端点各自内联了同一段「反推 → 拼路径 → 越界 → 存在性」—— 10-03 那次只手工验了一遍，
自动化测试**一条都没有**。症状消失但没锁 ⇒ 下次动这条链路还会 silently 复发。

## 改法

- **新增 `apps/server/src/local-book-file.ts`**：`resolveLocalBookFile`（读取侧唯一入口，
  **契约：对任何输入都不抛**，失败一律 `ok:false` + **410 + 说清原因**）· `localBookFileName`
  （只做反推，供 `asset` **先判格式再取文件**用）· `safeLocalBookName` / `localBookPath`（一并入住）。
  content/asset/file 三端点改为调用它 —— 之前三处复制粘贴，`asset` 的注释还自称「复用同一套逻辑」。
- **新增 `apps/server/src/__tests__/local-book-file.test.ts`（12 条）**：核心是
  「★ 任一组脏输入都不抛」穷举（7 种 book × 12 种 url）+ **A/B 实证**（把反推去掉 ⇒ 5 条 fail，方向正确）。
- **`apps/desktop/patch-bundle.mjs`**：`fs\d?` / `path\d?` / `require\d?` 只认**个位**编号 ——
  新增一个 `import fs from 'node:fs'` 的模块就让 esbuild 编号涨到两位（`fs10.readFileSync`）
  ⇒ 构建以「命中 2/3」失败。已全部改 `\d*`（**对整类生效**，不是给本次打补丁）。

## 验证（全部真跑）

| 项 | 结果 |
|-|-|
| 新回归锁 | **12/12**（A/B：去掉反推 ⇒ **5 fail**） |
| server 全量 | **114/114**（本次无 fail） |
| typecheck @yuedu/server | **0 错** |
| bundle | 重建成功 **3/3**，18.2MB；grep 验新符号 `resolveLocalBookFile` 4 处 / `localBookFileName` 3 处 |
| ★ 端到端（临时实例 3229，**真 bundle** + raw SQL 直改制造最脏数据） | **9/9 PASS** |

端到端明细（raw SQL 把 `originName` 改脏 ⇒ 任何写入端点都没参与）：

| 场景 | 结果 |
|-|-|
| 正常 `originName` | content **200** · file **200** · asset(txt) **400 NOT_EPUB**（对偶不变） |
| ★ `originName=''`（`#228` 症状场景） | content **200** 正常正文（**修复前 = 裸 500**）· file **200** |
| `originName='../evil.txt'` | **410 `LOCAL_FILE_NAME_INVALID` + 原因**（不是 500） |
| `originName='被删掉了.txt'` | **410 `FILE_MISSING`** + 带文件名的 detail |
| 恢复 | **200** |

## 纪律收录

- **修了代码要同步状态** —— 否则 backlog 挂着已修的条目，后人还得重新定位一遍（`#228` 就白花了一轮取证）。
- **`#247` 又一例**：同一判据写三处（content/asset/file），且注释里还自称「复用」。
- **`#312` 延伸**：这次的「锁」不是断言某个返回值，而是断言**契约**（不抛）—— 因为 bug 形态是
  「try 之外的 throw」，只测返回值测不到它。
- **构建脚本的正则别写死编号位数**：esbuild 的重命名编号随 bundle 内容浮动。

改 `apps/server` ⇒ **需重启 3000**。**回主线：`#212` ✅ → `#217` ✅ → `#228` ✅ → 下一步 `#151`。**
