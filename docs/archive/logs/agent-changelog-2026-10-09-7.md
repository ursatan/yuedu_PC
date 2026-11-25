# Agent 变更日志 · 2026-10-09（第十九批）

> 同日多批，本文件为**第十九批**（前批见 `-6`）。只追加，不修改历史。

## 第十九批：`#217` 本地书 `bookUrl` 与 `originName` 一致性校验 ⇒ ✅ 结案

### 一句话

`originName` 会被任何前端写库冲成空串；旧代码有**两处**在兜底前就用了它 ⇒ 真 epub 会**静默返回 zip 二进制当正文**（`content`）/ **400 拒绝取资源**（`asset`）。本轮把判据收敛成**唯一实现**，并让「拿不到判据」**明确报错**而非瞎试。

### 取证（临时实例 3217 + **raw SQL 直改**制造最脏数据）

1. `POST /api/user/books/batch` 用 `emptyShelfBook()` 起底 ⇒ `originName` 落库 `""`（实测确认）。
2. `content` / `file` 端点有读时兜底（`originName || fileNameFromLocalBookUrl(bookUrl)`）⇒ **挡得住**。
3. **`asset` 端点挡不住**：它**先** `extOf(book.originName ?? '')` 判 epub、**后**才兜底 ⇒ 真 epub 回 **400 `NOT_EPUB`**（修复前实测）。
4. **`content` 端点更隐蔽**：把原样 `book` 传给 `readLocalBookContent`，后者凭 `originName` 判格式 ⇒ `ext === ''` ⇒ 落进「先 txt 后 epub」试探 ⇒ **zip 二进制当正文**（`PK\x03\x04…mimetype application/epub+zip`），且 `paragraphs.length > 0` 把下面那条报错也绕过了。

### 改动

| 文件 | 改动 |
|-|-|
| `packages/core/src/local-book/index.ts` | 新增 `normalizeLocalBookOriginName(book)`（**写时归一唯一实现**：空 ⇒ 由 `bookUrl` 反推；非空不动；非本地书不碰；返回新对象）。`readLocalBookContent` **删除**「先 txt 后 epub」试探分支 ⇒ 未知后缀**明确抛错**。 |
| `apps/server/src/index.ts` | 引入 `normalizeLocalBookOriginName`；`PUT /api/user/books`、`POST /api/user/books/batch`、cover 三端点、`saveBook` 全部过归一；`asset` 端点把「是不是 epub」判据挪到兜底**之后**（`fileName` 只算一次）；`content` 端点传 `{ ...book, originName: fileName }`；报错文案统一改用 `fileName`（原先读 `book.originName` 会显示空白）。 |

### 验证（全部真跑）

- **core 单测 620/620**（新增 `#217` 归一 3 条 + `originName` 空时 epub 不许拿乱码 1 条）。
- **server 单测 101/102** —— 唯一 fail = `login-window.test.ts`（Electron `Preferences` Crashed vs Normal，**已在 HEAD 隔离复现**，与本次改动无关）。
- typecheck `@yuedu/core` / `@yuedu/server` 双 **0 错**。
- **端到端（临时实例 3217，raw SQL 直改 `originName=''` ⇒ 任何写入端点都没参与）**：
  · epub `content` 修复前 **zip 乱码** → 修复后 **200 正常正文**；
  · epub `asset` 修复前 **400 NOT_EPUB** → 修复后 **正常返回 `OEBPS/ch1.xhtml`**；
  · txt `asset` 对偶仍 **400 NOT_EPUB**（不误放行）；
  · 网络书打三个端点 → 404/400/410（不崩）；
  · `batch` 写入本地书 → `originName` 落库 **`probe217.txt`**（修复前 `""`）；
  · 网络书 `batch` 写入 → `originName` **保持空 / 显式源名保留**（不被 `bookUrl` 污染，对偶）。
- **server bundle 重建**（18.2MB，patch 3/3）；grep 验：新符号 8 处、旧试探分支 0 处。

### 结论与纪律

- **`#312` 又一例**：有兜底的函数不能反推判据。`asTxt()` 对任意字节都不抛 ⇒「试探成功」其实是把二进制当文本切。
- **`#247` 又一例**：同一判据写两处必然漂移（`originName` 的判据曾在 `asset`、`content`、`readLocalBookContent` 各写一遍）。
- 修法落点是**入参自洽**（调用方补 `fileName`）+ **无兜底的诚实报错**，而不是在 `readLocalBookContent` 里再加一层反推。

**`#217` 改 `apps/server` ⇒ 需重启 3000。回主线：`#212` ✅ → 下一步 `#228`。**
