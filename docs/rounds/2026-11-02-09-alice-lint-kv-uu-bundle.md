# 2026-11-02-09 · #716~#720 爱丽丝 / 残留 lint / kv 孤儿 / uu 目录 / 桌面 bundle

> 本轮写权限：`data/**`、`docs/**`、`scripts/**`、`apps/desktop/**`（仅打包产物与脚本）；
> **未改** `packages/**`、`apps/server/**`、`apps/web/**`。源改动均需**重启服务**后才生效。

## 结论速览

| 编号 | 事项 | 结果 |
|---|---|---|
| `#716` | 爱丽丝 3 处源修复 + 失效 TTF 换源 + `#537` 发现页空 | 3 处已落库；TTF 换成可用同族字体；发现页空＝站点 WAF 验证码 |
| `#717` | 残留 lint 全量 | 11 处任意参数解构修完；零宽删 104、保留 7 个 emoji ZWJ |
| `#718` | kv 孤儿键 + backlog 合并 | 529→500；backlog 删 5 行、更新 5 行 |
| `#719` | uu书库目录换 key/iv | 引擎实测 **210 章**（100+100+10） |
| `#720` | Windows 原生重打桌面 bundle | 成功（19.3MB，含 `countBreaker`/`reapProfileProcesses`） |

---

## 1. `#716` 爱丽丝

### 1.1 `_____`（®️爱丽丝书屋（大侠修））三处修复（已落库）

1. `loginUrl` 的源变量守卫由「条件恒假」改为「缺键就补」：

```js
if (!v || typeof v !== 'object' || Array.isArray(v)) v = {};
let changed = false;
if (typeof v.sourl !== 'string' || !v.sourl) { v.sourl = r.sourl; changed = true; }
if (!Array.isArray(v.urls)) { v.urls = []; changed = true; }
if (typeof v.z !== 'number') { v.z = 0; changed = true; }
if (typeof v.s !== 'number') { v.s = 0; changed = true; }
if (typeof v.co !== 'number') { v.co = 0; changed = true; }
if (changed) {
```

2. `jsLib` 的 `GetUL()` 兜底：

```js
function GetUL() {
	const { source } = this;
	let v = {};
	try { v = JSON.parse(source.getVariable()) || {}; } catch (e) { v = {}; }
	return (v && v.sourl) || 'https://www.alicesw.com';
}
```

3. `loginUrl` 的 `Geturls()` 首行加数组守卫：

```js
function Geturls() {
    if (!Array.isArray(sgv.urls)) sgv.urls = [];
    sgv.urls.length = 0;
```

- 落库：`_____` raw **34261 → 34770** 字节；备份 `data/yuedu.db.bak716-20261102T091416`。
- 仿真（`tmp/probe716-sim.mjs`）：外来变量袋 → 写默认 `{"z":0,"s":0,"co":0,"urls":[],"sourl":"https://www.alicesw.com"}`；
  完整袋 → 原样不变；空串 → `catch` 写默认。`GetUL` 在外部袋/空串时返回 `https://www.alicesw.com`。

### 1.2 失效 TTF：找到同族可用字体并替换

| 项 | 值 |
|---|---|
| 旧 URL | `https://alanskycn.gitee.io/teachme/assets/font/Source Han Sans CN Regular.ttf`（返回 HTML） |
| 新 URL | `https://gitee.com/giserWorld/SourceHansTtf/raw/master/SourceHanSansCN-Regular.ttf` |
| 验证（本次实测） | HTTP **200** · `Content-Type: application/octet-stream` · **10,269,024 B** · 文件头 `00 01 00 00` |
| 字体表 | `family=Source Han Sans CN` · `subfamily=Regular` · `postscript=SourceHanSansCN-Regular` · `numGlyphs=31032 mapped=30441` |

候选 `tmp/716-font-cand1.ttf`（4.7MB，`family=Source Han Sans SC Normal`，`mapped=8085`）字族/字重不一致，已排除；
轮廓对比（新字体 vs 候选）相同 0 / 不同 500，说明比较有效。

### 1.3 `#537` 🔞爱丽丝书屋（`https___m.ailisw.com`）发现页分类卡片空

**根因＝站点侧 WAF，不是分类脚本 / 列表规则 / 变量袋。**

- `home` 正常（113ms，1 组 13 个分类项，`exploreUrl` 是 JSON 字面量）；
- `category` 取页拿到 **HTTP 401、1055 B** 的阿里云 WAF 验证页：
  `IP(219.156.235.172)访问频率太高 / 请输入验证码继续访问 / __wafcaptcha`；
- 用源自带移动 UA 直连同一 URL 也复现 401 ⇒ 与引擎规则无关，是站点按 IP 弹验证；
- 列表规则 `li.list-item` 因此 0 命中（页面里根本没有列表），旧版表现为「静默空卡片」。

**源侧修法（已落库）：**`ruleExplore.bookList` 由 `li.list-item` 改为「检测挑战页 → 复用 `ruleSearch` 的 `java.startBrowserAwait` 验证窗」：

```js
<js>
var h = String(result);
if (/wafcaptcha|访问频率太高|请输入验证码/.test(h)) {
    cookie.removeCookie(source.getKey());
    var x = java.get('url') || baseUrl;
    b = java.startBrowserAwait(x, '站点要求验证：加载完成后点返回');
    result = b;
}
result;
</js>
li.list-item
```

- 备份 `data/yuedu.db.bak720-20261102T094104`。
- 临时实例（headless）实测：仍返回 1055B 挑战页（无头无法替用户过验证），但日志已从「静默空」变为
  `列表解出 0 条（页面 1055 字节 …）`；**需在桌面端验证窗人工完成一次验证**，cookie 落库后分类才会出条目。
- 与搜索一致：`ruleSearch.bookList` 本来就走这条验证窗路径，本源此前只给搜索加了、发现页没加。

---

## 2. `#717` 残留 lint 全量

探针：`tmp/probe717-lint-audit.mjs`（临时；`scripts/rule-lint.mts` 由另一路改成读 SQLite，不依赖它）。

| 类型 | 修前 | 修后 |
|---|---|---|
| 任意参数解构（`[a,b,c]`/`[a,b,c,d]`） | 11 处 / 7 源 | **0** |
| 零宽字符 | 111 / 16 源 | 28（21 个有意 `U+3164` + 7 个 emoji ZWJ） |

- 解构 11 处：星空、点众 ×2、西瓜、乐读、书旗（知秋）、纵横 ×2、番茄酱 ×3；统一加括号
  `([a,b,c]) =>`，纵横在同一字段的 2 处做了去重。
- 零宽删除 104 个；**保留** 7 个 emoji 合成序列里的 ZWJ（猫眼 1、剧迷 1、Movieffm 2、袋鼠 1、爱动漫 1、番茄酱 1）。
- 月色书屋删 **75** 个（ZWSP+ZWJ+ZWNJ，汉字可见内容不变）；复核上下文确认均为混淆塞入，不是分隔符。
- 其余 21 个 `U+3164 HANGUL FILLER` 在晋江/大侠修/剧迷/Movieffm/袋鼠/爱动漫/路人源里是**有意缩进/填充**
  （如 `'ㅤ'`、`'\nㅤ'`），按「不要把源有意用作分隔符的字符删掉」**保留**。
- 备份 `data/yuedu.db.bak717-20261102T091720`；单事务 `UPDATE`。

---

## 3. `#718` kv 孤儿键清理

- `data/kv.json`：`source-var:` 键 **529 → 500**（删除 29 个对应源已不在 `sources` 的孤儿键）。
- 备份 `data/kv.json.bak718`；写入方式：临时文件 → 键数校验 → `renameSync` 原子替换。
- 被删键（截断）：`https___www.shudugu.org_`、`sjsw_youke`、`https___nnhm7.org`、`____…2026_5_2_16_30`，
  以及 25 个纯数字 id：`7581,7698,6474,5718,7021,7707,7249,7262,7328,7407,7613,7689,7734,7634,6842,7123,7160,7230,7788,6896,6776,7596,6873,7595,7536`。
- 保留 `source-var:_____`（其 id 仍在库；内容是外来袋，源侧已改为「缺键就补」，不再依赖它）。
- 可重复执行：`node scripts/kv-prune-orphans.mjs`（默认只报告）· `node scripts/kv-prune-orphans.mjs --write`（备份+原子写）。
- ⚠️ 3000 端口服务（PID 28100）会回写内存里的 kv：**先停服务再清理**才能稳定；本次清理后
  `kv.json` mtime 未再变化（17:21:28），但若服务稍后回写，需按上面命令在停机状态重跑。

### backlog 合并（`#632` 规则：完成删行、未完成留行）

- 删除 5 行：`#543`（33+11 条补丁已应用）、`#627`（`#713` 已交付）、`#635`（`#714` 已交付）、
  `#640`（结案：同 identity 0 组、唯一索引在、无 `____.json`）、`#686`（用户拍板结案）。
- `#477`：改为「11-02 仍有 stall（`curl` 外链 JS 20s 同步取数 + `l1-eval` 等它，与 `#708` 同族）；连续 3 天 0 stall 才结案」。
- `#639`：番茄聚合结案（源已删）；爱丽丝登录已修（`#716`）；剩 `#1`/`#15` 复核 + `#9` 第二层。
- `#643`：七猫用户确认已解决（删子项）；uu 目录按本轮实测更新；Aff 已修（`#710`）**待用户实机确认**。
- `#634`：按 `-11-02-06` 评估结论改为「推荐 A，待用户拍板」。
- `#715`（rule-lint 恒 0 源）：**另一路已交付**（`faee487` + `rounds/2026-11-02-08`），因此未新增未结项行。
- 表头「下一个可用号」更新为 `#721`。

---

## 4. `#719` uu书库 `ruleToc.chapterList` 换新

- 按 `rounds/2026-11-02-05` §3.5 整条替换；旧 key/iv 保留作兜底：
  `I6bWc9iRWbpZsxaWrAqah8XLy7N4Lv4W` / `1337325401748205`。
- 页面动态脚本 `/templates/js/snJNoddEEANp51Pbua0uCM2wiHpxyjX3.js`（1018 B）提取出
  key `N7qXcqP0eUs49eiEd4ESc8IhjxFprlR7`、iv `6664230370647024`。
- 直连接口实测：page1 **100** 章 / page2 **100** 章 / page3 **10** 章（`code=0`）。
- 引擎链路实测（临时实例 3581，移动 UA，读库副本）：`detail` **3907ms**、`chapters=210`、`tocError=""`；
  第 1 章「死于三年前」、第 100 章「失落村」、第 101 章「麻木绝望」、第 201 章「手艺人」、
  第 210 章「要说再见了」；`meta.最新章节` 同为第 210 章。
- 备份 `data/yuedu.db.bak719-*`；源改动无热更新，需重启。

---

## 5. `#720` Windows 原生 node 重打桌面 bundle

- `build-server.sh` 是 sh 语法（`sed`/`cp`），Windows 原生不能直接跑 ⇒ 新增等价入口
  `apps/desktop/build-server.mjs` + `package.json` 脚本 `build:server`。
- 执行：`node apps/desktop/build-server.mjs`（Windows node v22.23.2，esbuild 0.28.2），
  产物 `apps/desktop/server-bundle.mjs`：**19.3MB / 20,234,367 B / 2026-11-02 17:43:22**；
  `patch-bundle.mjs` **3/3** 命中。
- 符号核对：`countBreaker` ×4、`reapProfileProcesses` ×4（`#708`/`#710` 已在产物内）。
- 启动冒烟（临时端口 3582 + 独立数据副本）：`server listening`，装载 763 源，正常。
- ⚠️ 未重启用户的 3000 进程（PID 28100）；桌面端要拿到新 bundle 需用户自行重启。

---

## 6. 需用户确认 / 重启

1. **重启服务**（PID 28100）后：爱丽丝 3 处、`#537` 发现页、uu书库目录、`#717` 全部补丁才生效。
2. `#537` 🔞爱丽丝书屋：分类页现在是站点 WAF 验证；请在桌面端验证窗人工过一次，再看分类是否出条目。
3. Aff 验证窗（`#710`）：代码已修，需实机确认「启动失败/会话已结束」不再出现。
4. `data/kv.json` 若被运行中的服务回写，需按 §3 的 `--write` 命令在停机状态重跑。
