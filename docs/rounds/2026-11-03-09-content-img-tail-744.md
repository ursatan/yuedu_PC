# 2026-11-03-09 · `#744` 哔咔正文图全裂：引擎把图片 URL 的 `,{…Host}` 尾巴丢了

**性质**：`#742` 的缺口（同一源、同一条「IP 直连」链路的第二跳：**正文内容 → 图片渲染**）。
**编号**：`rounds-index --next` 返回 `744`。
**前置**：用户实测登录 → 分类 → 卡片 → 详情 → 目录全通，源「一键诊断」四项全绿
（API 1364ms / 封面 2218ms / **正文图(带IP) ✅ 1312ms**）；**只有正文页内图片全裂**。
⇒ 诊断路径通、渲染路径不通：问题在**内容产出被剥掉 Host 信息**这一跳，不在网络与代理。

---

## 1. 根因（贴证据）

### 1.1 源侧产出形态（只读 `data/yuedu.db`）

`ruleContent` 是 `<js>` 拼串（不经 DOM），每张图：

```js
// picac_img：IP 进 URL + 选项尾巴里的 Host
return "http://" + ip + t.path + ',{"method":"GET","timeout":30000,"headers":{"Host":"' + t.host + '"}}';
// ruleContent：<img src="' + picac_img(...) + '">
```

⇒ 真实一章（40 张）的响应体里，前 3 个 `<img>` 是**裸双引号**形态：

```html
<img src="http://104.21.91.145/static/…/ee9d3f08-….jpg,{"method":"GET","timeout":30000,"headers":{"Host":"storage-b.picacomic.com"}}">
<img src="http://104.21.80.1/static/…/6ddd7898-….jpg,{"method":"GET","timeout":30000,"headers":{"Host":"storage-b.picacomic.com"}}">
<img src="http://104.21.81.1/static/…/a418be4c-….jpg,{"method":"GET","timeout":30000,"headers":{"Host":"storage-b.picacomic.com"}}">
```

### 1.2 两个断点（`packages/engine-legado/src/engine.ts`）

| # | 位置 | 旧行为 | 后果 |
|-|-|-|-|
| ① | `extractImgUrl`（`#583` 属性优先级） | `\ssrc\s*=\s*"([^">]+)"` 在尾部**第一个内引号**处截断 | 只拿到 `http://IP/a.jpg,{`（尾巴残废） |
| ② | `extractFromRaw` 图片源分支 | `urls` 里 `indexOf(',{')` 后**把尾巴整个丢弃** | 段落只剩裸 `http://IP/a.jpg` |

### 1.3 渲染侧因此无法自愈

`apps/web/src/utils/img.ts` 的 `imgSrc` 只在「**URL 主机是 IP 字面量 且** 尾巴里给了
`Host`/`dnsIp`」时才改写成 `https://域名 + dnsIp`。尾巴被丢 ⇒ 该判据不成立 ⇒
把裸 `http://<IP>/…` 直接交给 `/api/proxy`（`Host:` 默认 = IP）⇒ Cloudflare 回
`403 error code: 1003`（**实测 6428ms / 2788ms / 3938ms**，三张全灭）。

> 失败原因分类：**代理缺 Host**（CF 1003），不是源侧 404、也不是浏览器直连被拒
> （漫画正文在阅读器里一律走 `/api/proxy`，没有 iframe/直连分支）。

---

## 2. 修法

| 文件 | 改动 |
|-|-|
| `packages/engine-legado/src/engine.ts` | ① `extractImgUrl`：**仅当 `src` 含 `,{`** 时，取「`src="` 之后到标签内**最后一个** `"`」（与 `#583` `mapImgTags` 同一判据），其余属性优先级不变；② 图片源分支：`head` 只用于补全相对地址，**尾巴原样拼回**（上游同样保留，见 Legado `AnalyzeUrl` / Glide `getGlideUrl`） |
| `apps/web/src/stores/reader.ts` | **旧缓存自愈**：缓存命中若段落是「IP 字面量 URL 且无 `,{`」（= `#744` 之前落盘的坏缓存），当未命中走网络重拉 |
| `apps/web/src/utils/img.ts` | **未改**（`#742` 的改写逻辑本就正确，缺的是上游没把尾巴送过来） |

不改 `data/yuedu.db`、不改 `docs/live/backlog.md`；`packages/core/src/selector/js.ts` 未触碰。

---

## 3. 实机结果（真实源一章，40 张图）

`search → detail → content`（临时端口 3642，未碰 3000）：`content 1618ms · paragraphs=40 · imageStyle=FULL`

前 3 张按**阅读器同一条 `imgSrc` 输出**去打 `/api/proxy`：

| # | 代理取图 URL（`u` / `dnsIp`） | 状态 | 字节 | 耗时 |
|-|-|-|-|-|
| 1 | `https://storage-b.picacomic.com/static/sub_storage_1/ee/9d/ee9d3f08-4714-4ed2-9f33-ee97e591b94f.jpg` / `104.21.91.145` | **200 image/jpeg** | **269525** | **1439ms** |
| 2 | `https://storage-b.picacomic.com/static/sub_storage_1/6d/dd/6ddd7898-a40a-4ee2-bea3-a25ae3a4265f.jpg` / `104.21.80.1` | **200 image/jpeg** | **251754** | **1207ms** |
| 3 | `https://storage-b.picacomic.com/static/sub_storage_1/a4/18/a418be4c-47c2-4af2-a4f9-6f381a4d28b7.jpg` / `104.21.81.1` | **200 image/jpeg** | **250525** | **1381ms** |

对照（修复前同 3 张，段落丢尾巴 ⇒ 裸 IP 直连）：`403 error code: 1003`，6428 / 2788 / 3938ms。

---

## 4. 回归锁

| 文件 | 条数 | 覆盖 |
|-|-|-|
| `packages/engine-legado/src/__tests__/content-img-tail-744.test.ts`（新） | **5/5** | 裸引号尾巴完整保留（2 张）；无尾巴 ⇒ 段落纯 URL 不变；懒加载 `data-src` 优先级不变；相对地址 + 尾巴（只补全 head）；`{"dnsIp":…}` 尾巴同样保留 |
| `apps/web/tests/img-tail-405.test.ts`（+4） | **17/17** | 正文内联 img 带 Host ⇒ `https://域名 + dnsIp`、不传 `h`；`http://IP` 无尾巴 ⇒ 原样（行为不变）；域名 + `dnsIp` ⇒ 域名/协议不动；`data:image` 原样 |

`engine-legado` 全量：**307 pass / 1 fail**。唯一失败是 `huangjinwu-explore-563`
（真 worker 池 + 网络镜像，79s 超时后 1/30 项）——与图片尾巴无关，且其依赖的
`packages/core/src/selector/js.ts` 正被另一会话（`#743` DOM worker）改动中。
本轮改动文件 typecheck：`engine-legado` 0 错、`web` 0 错。

---

## 5. 产物

- `apps/desktop/server-bundle.mjs`：**20,302,231 字节 / 2026-11-03 17:07:09**（19.3MiB）
- `apps/desktop/dom-worker.mjs`：**12,696,424 字节 / 2026-11-03 17:07:13**（构建脚本顺带重打）
- `apps/web/dist` 重建并 `robocopy /MIR` 同步到 `apps/desktop/web-dist`（`index.html` 407 字节 / 17:06:14）
- 三者均在 `.gitignore` 内，不提交

---

## 6. 用户要做什么

1. **重启 3000 端口服务**（`server-bundle` 换了）；桌面端退出重开。
2. **Ctrl+F5 硬刷新**（web-dist 换了：`imgSrc` 未改，但阅读器加了旧缓存自愈）。
3. 打开**之前裂图的那一章**：旧缓存会被自动判为过期并重拉；若仍裂，设置页「清理缓存与 Cookie」清一次。
4. 若换成**同一本书的未读章节**仍裂，把该章 `ruleContent` 产出的 `<img>` 原文贴来（可能是另一套图片形态）。

## 7. backlog 建议（不改 `docs/live/backlog.md`）

- `图片 URL 选项尾巴的「产出端」保真`：引擎不得在图片源分支删 `,{…}`（本 round 已修），
  后续给其它「图片源」加规则时用 `content-img-tail-744` 锁住。
- `不适用`：不改代理、不改 `dnsIp` 语义——`#742` 的三条出口在正文图这条路上已验证可用。

## 8. 提交

仅提交本轮 5 个文件（显式 `git add`，不 amend、不 push）；`js.ts` / `hub.ts` / desktop 构建脚本等属另一会话在途改动，未纳入。
