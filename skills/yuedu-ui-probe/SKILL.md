---
name: yuedu-ui-probe
description: 给 yuedu_PC（F:\yuedu_PC）写「真浏览器端到端探针」的固定套路与踩过的坑。当需要验证前端交互（刷新按钮、目录/选集、Tooltip、懒加载、排队耗时、浮层开关、**文字选区/划线圈选**）而不满足于肉眼看截图时使用。核心纪律：探针要给出**可复核的数字/断言**；合成事件前先让页面落定；判「优化有没有效」要用确定性证据而不是 live A/B。关键词：probe、CDP、chrome-headless-shell、端到端验证、Tooltip、hover、pointerover、scrollIntoView、postData、action、懒加载、排队成本、换端口、3401/3402、乐观填充、假加载信号、Fetch 响应阶段、getResponseBody 丢 body、浮层复用读串、选择器作用域加错层、防空转断言、**选区/getSelection/Range/TreeWalker/mouseup 派发**、**局部 const 撞名 TDZ**、**同文档导航/hash 路由不重载/cache-buster 放在 # 之前/脚手架自检断言**、**computed 值规范化（别拿拼串当 expected）/inline 值 vs computed 值分工/探针不要并行跑**、**ref 漏 .value ⇒ 绑定恒真而数字断言全绿的哑弹**、**模板字符串里写反引号 ⇒ 先跑 pnpm check:probes 预检**、**探针数据目录统一 probeTmp（别放仓库 tmp/）**。
agent_created: true
---

# yuedu_PC 前端端到端探针（CDP）写法与坑

用途：**把「用户的主观描述」变成可复核的断言**，再动代码 / 再交付。
项目里已有 10+ 个 `tmp/probe-*.mjs`，本技能是它们的共同骨架与血泪清单。

## 0. 前置（不做这两步，后面全是白测）

```bash
export PATH="/usr/bin:/bin:$PATH"; cd /f/yuedu_PC
# ① 服务必须在**新 bundle** 上：旧进程占着端口时新实例会 EADDRINUSE **静默起不来**
netstat -ano 2>/dev/null | grep LISTENING | grep -E ":3000|:3401|:3402"
# ② **换端口复核**（最省事的自证）：PORT=3402 …
```

- ★ **长驻服务一律用「后台任务」方式启动**，不要用 `( … & )` 子 shell —— 子 shell 起的进程会随工具调用结束被回收，
  表现为「刚 curl 还是 200，一会儿就 connection refused」，而日志里**没有任何报错**（本轮就这样白等两轮）。
- ★ **探针报「站点波动」前先 curl 一下服务还活着没**。否则会把「服务死了」误判成「源站慢」。

## 1. 骨架（复制即用）

```js
import { spawn } from 'node:child_process';
import { homedir } from 'node:os';
import path from 'node:path';

const PORT = 9247;                                   // 每个探针用不同端口，避免互相抢
const APP = process.env.APP ?? 'http://127.0.0.1:3402';
const SHELL = path.join(homedir(),
  'AppData/Local/ms-playwright/chromium_headless_shell-1234/chrome-headless-shell-win64/chrome-headless-shell.exe');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const chrome = spawn(SHELL, [`--remote-debugging-port=${PORT}`, '--headless=old', '--no-sandbox',
  '--disable-gpu', '--window-size=1440,1000', 'about:blank'], { stdio: 'ignore' });

let ws; let msgId = 0; const pending = new Map();
const send = (method, params = {}) => { const id = ++msgId; ws.send(JSON.stringify({ id, method, params }));
  return new Promise((res, rej) => pending.set(id, { res, rej })); };
const evaluate = async (expr) => {
  const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) throw new Error(`${r.exceptionDetails.text} :: ${r.exceptionDetails.exception?.description}`);
  return r.result?.value;
};
// …启动：等 /json/version → PUT /json/new?about:blank → WebSocket → Network/Runtime/Page.enable
```

**断言收口**：`const check = (ok, msg) => { ok ? pass++ : fail++; console.log(ok ? '  ✅' : '  ❌', msg); }`，
脚本末尾 `process.exit(fail ? 1 : 0)`，并把 `pass/fail` 一起打印 —— **探针要能当验收门禁**。

## 2. 四种最常用的测量手法

| 要量什么 | 做法 |
|---|---|
| **某次点击到底发了哪个动作** | `Network.enable` 后监听 `Network.requestWillBeSent`，从 `params.request.postData` 里 `JSON.parse(...).action` —— 这是判「刷新/换源/翻页真的走对了没有」最硬的证据（本轮靠它证明「正文刷新只发 `content`，不再发 `detail`」） |
| **CDP 侧排队/在飞** | 记 `requestWillBeSent`→`loadingFinished` 的 start/end，**先记时刻 t、测完再回算**「t 时刻在飞的 `/api/proxy` 数」。★ 在测量**开始前**统计 ⇒ 永远读 0（那时它们还没结束、不在已完成集合里） |
| **懒加载真的懒了吗** | 除了看 `img.loading === 'lazy'` 的属性计数，还要数**请求数**：Chromium 懒加载阈值约 1250px，**首屏整屏往往全在阈值内** ⇒ 请求数不减，收益在第二页及以下。别把 lazy 当银弹 |
| **造旧行为的洪峰（A/B）** | `Network.setCacheDisabled({cacheDisabled:true})` + `img.loading='eager'` 强推所有图 ⇒ 在同一页面同一条网络上复现「旧形态」；两轮差值才可比 |

## 3. 合成交互的坑（每一条都踩过）

1. **`scrollIntoView` 之后再取 `getBoundingClientRect()`**：不先滚进视口，`y` 可能超出视口（实测 1374 vs 760），
   合成出的「光标」跑到屏幕外 —— 会让「在光标右下角」这类断言假失败，也会让 tooltip 走「翻到上方」分支。
2. **滚动事件是异步派发的**，而 tooltip 一般在 `scroll` 上立即收回 ⇒ 同一 tick 里「滚动 + hover」，
   晚到的 scroll 事件会把刚设的 120ms 计时器清掉 ⇒ **气泡永不出现**。
   固定写法：`scrollIntoView() → await sleep(450) → 派发 pointerover/pointermove`。
3. **HoverTip 走的是 `pointer*` 事件**，派发 `mouseover` 无效（真鼠标会同时产生 pointer 与 mouse 两族，
   合成时要选对）。
4. **点击用 `el.click()`**，不要合成 `mousedown/mouseup` —— Vue 的 `@click` 监听 click 语义。
   ★ **例外：`<label>` 包 `<input>`（复选框 / 开关）的场景必须用真鼠标**（`Input.dispatchMouseEvent`）——
   `el.click()` 只派发一次 click、**不走 label 的转发默认行为** ⇒ 「一次点击触发两遍切换」这类 bug
   **永远测不出来**。详见第 3 节第 12 条。
5. **`window.confirm` 在无头里恒返回 false** ⇒ 需要「两步确认」的删除按钮要**手写**（如 `.sgm-switch`、
   「确定删除」二次点击），不能用原生 confirm，否则测不了。
6. **`.bat`/命令行参数别带非 ASCII 路径**；探针里所有中文都用 `JSON.stringify` 传参，避免转义问题。
7. **切换了「数据来源」之后，必须等到目标内容真的换过来再读 DOM**。
   实测：点左栏源 → 卡片是**异步**换的，立刻读会拿到**上一个源**的那张卡（表现为「第 1 行 ≠ 书名」的假失败）。
   固定写法：先用接口取到该源的条目标题集，再 `waitFor(DOM 里出现其中任意一个标题)`，然后 `sleep(600)` 读。
8. **列表会重渲染 ⇒ 点卡片要重试**：源/分类刚切换时 `v-for` 节点被替换，`element.click()`
   打在已卸载的旧节点上**什么都不会发生**（看起来就是「点了没反应」）。
   固定写法：`for (attempt<4) { 重新 querySelector 后 click; waitFor(目标出现, 20s) }`。
9. **分类条不是 `.cat-chip`**：CMS 源的分类由 `components/CategoryScroller.vue` 渲染（`.cs-chip`，
   超过一定数量还有「全部」弹窗 `.pop-row`）⇒ 按 `.cat-chip` 只找得到工具条上那个「当前分类」。
10. **别锁死具体条目名**：接口刚查到「某分类 →《某片》N 集」，同一分类在浏览器里常是**另一批**内容
   （站点返回轮换/缓存不同）。只在**接口侧挑源**（哪个源当下有内容），具体哪一条由浏览器端**逐个探**。
11. **`evaluate(\`...\`)` 的模板字符串里，注释中禁用反引号**：`` // 说明 \`.art-controls\` `` 会把模板
   提前截断，解析成裸标识符 ⇒ `ReferenceError: controls is not defined`（Node 侧报错、行号还指向
   模板内部，很容易误判成别的问题）。**用「」或不要引号**。（同一条纪律在 `WORKER_SRC`/
   `URL_PREP_SOURCE` 上早就踩过：模板字符串源码的注释里禁反引号。）
12. ★★ **`<label>` 包 `<input>` 时：一次点击 = 一次 click（+ 冒泡）+ 一次 change；点 label 留白还会有「转发」的第二次 click。**
   若把**同一个切换逻辑**同时绑在 label 的 `@click` 与 input 的 `@change` 上（很常见的写法），
   一次点击就执行**两遍** ⇒ `Set`「先 add 再 delete」⇒ **净效果为零，界面看着像「点了没反应」**。
   本仓 2026-09-28 的书架管理模式复选框就是栽在这里（而左栏「全选」是单个 input、只触发一次，所以正常）。
   可复核计数（`tmp/probe-shelf-manage.mjs` ④，实测）：

   | 命中位置 | label 的 `click` 收到 | input 的 `change` 收到 |
   |---|---|---|
   | 点 **input 本身**（= 用户点复选框） | 1 次（冒泡） | 1 次 |
   | 点 **label 留白** | **2** 次（原始 + 浏览器转发） | 1 次 |

   真鼠标写法（`el.click()` 测不出这一族问题）：

   ```js
   async function mouseClickAt(x, y) {
     await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'none', buttons: 0 });
     await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1 });
     await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', buttons: 0, clickCount: 1 });
   }
   // 坐标：先 scrollIntoView，再 getBoundingClientRect() 取中心（见第 3.1 条）
   ```
13. ★ **「按文本找按钮」必须限定 scope**：`[...document.querySelectorAll('.bs-side button')].find(x => /管理/.test(x.textContent))`
   会命中左栏那个**「⚙ 分组管理」**而不是右栏的「⚙ 管理」⇒ 点开错的浮层、后面 16 项**全假红**（本仓实测）。
   写法：把 scope 做成参数（`clickButton(re, '.bm-head')`），并且**点名断言"进入的是什么状态"**
   （如「出现 `.bs-batch`」），别只断言「按钮被点到了」。
14. ★ **验证「某个 UI 该不该出现 / 该显示成什么」之前，先 grep一遍 `docs/` 与 `tmp/probe-*.mjs`**：
   用户会**改口径**（例：2026-09-28 把「未读 >99 显示 99+」改成「显示完整数字」、把「未开始不画进度条」改成
   「也画一条 0% 空槽」）。旧断言若不一起改，就会把**正确的新行为判成红灯**。
15. ★★ **拖选（mousedown → move → mouseup）必须用真鼠标合成**，并且要知道一条浏览器规则：
   **`click` 派发到 mousedown 与 mouseup 的「最近公共祖先」**。本仓实测后果：在正文里拖选文字、松手落到
   浮层背景（`.se-mask`）上 ⇒ click 的 target 变成 mask **自己** ⇒ 命中 `@click.self="close()"` ⇒
   **整个阅读浮层被关掉**（用户报「选字有时会把界面关掉」）。写探针时**故意把拖选落点选在背景上**，
   把这族 bug 钉住；同时加一条**对照断言**：真的「按在背景上点一下」**仍然要能关**（别把关闭功能改坏）。

   ```js
   async function dragSelect(x1, y1, x2, y2) {
     await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: x1, y: y1, button: 'none', buttons: 0 });
     await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: x1, y: y1, button: 'left', buttons: 1, clickCount: 1 });
     for (let i = 1; i <= 6; i += 1) {  // 分步移动：**移动途中**正好用来断言「此时菜单还不该出现」
       await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: x1 + ((x2 - x1) * i) / 6, y: y2, button: 'left', buttons: 1 });
       await sleep(35);
     }
     await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: x2, y: y2, button: 'left', buttons: 0, clickCount: 1 });
   }
   ```
   ⚠️ 程序性 `range.addRange()` + `dispatchEvent(new Event('selectionchange'))` **测不出**
   「拖动中就弹菜单」这类时序 bug，只适合回归「老路径仍能弹菜单」（见 `probe-reader-ui.mjs`）。
   ★ 同理，「操作时机」类需求（松手才弹、点一个查一个）要用**事件/请求计数**做断言，不能只看最终界面。
16. ★★ **`v-html` 注入的内容没有 scoped 属性** ⇒ 组件 `<style scoped>` 里针对它的**后代选择器整条失效**
   （`.rd-dict-html img { … }` 不生效），必须写 `.rd-dict-html :deep(img) { … }`。
   ★ 抓法：别只看「图好像显示了」，要断言**计算样式** —— 本轮就是靠
   `getComputedStyle(发音按钮).cursor === 'pointer'` 才抓到这条（DOM 改写全对、样式全丢）。
   ★ 同理：给站点 HTML 里的元素补样式（发音按钮/表格/链接）时，站点自己的 CSS **不会加载**，基础样式得我们给。
17. ★★ **外站类探针（字典/第三方页面）：优先「自起本地站点」，别依赖外网站点。**
   本轮第一版字典探针用真汉典，选中的是「她犹」这种**不成词**的两字 ⇒ 站点 404，而
   **本机网络层把 404 响应替换成了 18 字节的 `route snapshot 不存在`** ⇒ 27 项渲染断言全红，
   看起来像代码坏了（其实是环境 + 选词问题，白排查一轮）。
   正确做法（`tmp/probe-dict-html.mjs`）：探针里 `node:http` 起一个假站点（127.0.0.1:9274），提供
   `/dict`（含相对 img、协议相对 a、`button[data-audio]`）+ `/pic.png`（1×1 PNG）+ `/a1.mp3`，
   字典规则指向它 ⇒ **「资源是否真的取到」有硬证据（服务器侧计数）**，且不受站点波动/代理影响。
   ⚠️ 看到「不像站点风格的短文案」（占位符 / 快照 / 代理回话）时，先怀疑**网络层**，别归因到站点或代码。
18. **纯逻辑先在 node 里验，比开浏览器快一个数量级**：需要 DOM 的处理函数用 jsdom 提供
   `globalThis.DOMParser` 就能跑（见 `tmp/probe-dict-html-unit.mts`）⇒ **秒级**定位「改写有没有生效」；
   浏览器探针只用来验**接线**（组件有没有调到、事件有没有触发、样式有没有生效）。
19. **断言「点了按钮有没有用」要看副作用，不看界面**：本轮发音按钮的硬证据是**假站点侧的请求计数 +1**
   （不是「看起来点了」）—— 媒体/下载/写盘这类动作都要落到可计数的外部事实上。
20. ★★ **要让某个区域「尺寸不变」时，限「容器」而不是限它的子元素** —— 否则会跟滚动条抢那 15px。
   实测（阅读浮层最大化）：需求是「面板铺满界面，但正文宽度不变」。第一版给 `.se-body` 的**子元素**限宽
   （884/896px）⇒ 正文从 **867 → 884**，差 17px。真因：非最大化时 `.se-body`（内容宽 882）有
   **15px 竖向滚动条占宽** ⇒ 正文实际 867；限宽子元素后子元素不再撑满 ⇒ 滚动条"让位" ⇒ 变 884。
   正解：**把滚动容器本身限宽并居中**（`max-width: min(918px, 100%)`，918 = 920 − 2×1px 边框）
   ⇒ 滚动条位置、正文、底部浮动条**同时**与原来逐像素一致。★ 别忘了 `panel` 的 1px 边框（920→918）。
   ⇒ 几何类断言要**逐像素比 before/after**（`w/l/rr`），别只比"看起来差不多"。

## 3b. 层级（z-index）问题：断言量不出来，**必须看实拍截图**

本轮两个坑都是「所有断言全绿、看图才发现」：
1. 浮层的 `z-index` **低于播放器库内部层级** ⇒ 播放器控制条**画在浮层之上**（artplayer 内部用到 `z-index:90`）。
   判据：`grep -o "z-index:[^;}]*" node_modules/.pnpm/artplayer@*/node_modules/artplayer/dist/artplayer.js | sort | uniq -c`。
2. 把 z-index 抬高后又**整条盖住控制条**（开着列表点不到全屏/画中画）⇒ 浮层要 `bottom: <padding + --art-control-height>`
   停在控制条上方（artplayer 默认 `--art-control-height: 46px`）。

⇒ **纪律**：改浮层/播放器的层级与几何时，除了断言，**一定 `Page.captureScreenshot` 自己看一眼**再交付。

21. ★★ **写「用户数据上服务端」类探针（阶段 1.4）时：必须用临时 `YUEDU_DATA_DIR`，并在开头 `wipeServer()`。**
   这类探针会**往服务端写数据**，而用户日常那个 3000 实例用的是他自己那份 `data/` ⇒ 直接打就是改用户数据。
   固定起法（**一次调用里起服务+探针+杀进程**，见第 0 节）：

   ```bash
   D="tmp/e2e-xxx-$(date +%s)"
   PORT=3407 YUEDU_DATA_DIR="$D" YUEDU_SERVER_DIR=apps/desktop YUEDU_BOOK_DIR=data/sources/book-482 \
     YUEDU_CMS_DIR=apps/server/sources/cms YUEDU_WEB_DIST=apps/web/dist YUEDU_COOKIES_FILE=data/cookies.json \
     node --max-old-space-size=4096 apps/desktop/server-bundle.mjs > tmp/e2e-server.log 2>&1 &
   # 轮询 / 再 APP=http://127.0.0.1:3407 node scripts/probe-xxx.mjs / 最后 kill
   ```
   另：探针里要有一个 `wipeServer()`（按主键逐条 `DELETE`）把两份数据清空 —— 否则上一段的残留会让
   「服务端应为 1 条」这类断言假红（实测踩过）。**注意 DELETE 的 query 参数必须用应用实际存的形态**
   （见第 23 条）。

22. ★ **「页面里的写入」也能端到端验，而且只有这样才能验到 `saveXxx()` 那条路**：
   启动对齐（hydrate）与「页面写入 → 推服务端」是两条独立路径，前者靠 reload，后者得**真的点一下**。
   本项目现成的最省事入口：书架 `管理模式 → 全选 → ⛔ 禁止更新`（改 `canUpdate`，**纯本地改动、不依赖网络**），
   然后轮询服务端断言 `canUpdate === false`。写点击时注意：
   ```js
   const step = async (fn) => { const r = await evaluate(fn); await sleep(400); return r; };  // Vue 异步渲染 DOM
   // ① .bm-btn 进管理 ② .bs-all input[type=checkbox] 全选 ③ 按文本找「禁止更新」
   // ★ 按文本找按钮要限定 scope（第 13 条）
   ```
   ★ **`el.click()` 对 Vue 的 `@click` 与复选框的 `@change` 都是有效的**（第 4 条）——
   所以这条路径**不需要**真鼠标合成（真鼠标只对 `<label>` 包 `<input>` 的双触发族必需，见第 12 条）。

23. ★★ **首轮失败若成簇，先找「一个共同根因」，别逐条修。**
   本轮 26 项里有 **7 项失败落在 3 个段落**，看着像三个 bug；先做「失败项的共同点」分析 ⇒ 全是
   **同一个**根因：契约主键里的 `\u0000` 过不了持久层（`node:sqlite` 读回在 NUL 处截断）。
   改一处（转义）7 项全绿。**判据**：失败项是否都涉及同一个字段/同一条链路？是 ⇒ 先写一个最小复现
   （哪怕 10 行 node 脚本），再改。★ 顺带：这类「探针立刻报红」正是**探针的价值所在** ——
   它比用户报 bug 早了一小时，而且给出了精确的字符数（52 → 22）。

24. ★ **探针与服务端对话时，要用「应用实际会发的形态」**：本仓书架主键是 `encodeItemKey(itemKey(...))`
   后的 `%00` 形态 ⇒ 探针 PUT/find 都必须用**转义后**的串。用「本仓内存里的原值」去 PUT 会:
   ① 与服务端读回的形态不一致（断言假红）② 因为 NUL 截断而根本不是同一条（`wipeServer` 也删不掉它，
   于是残留到下一段）。**判断标准：探针写下的东西，必须等于应用自己会写的东西。**

25. ★★ **验「切走再回来，状态还在吗」必须用「应用内跳转」，不能用 `Page.navigate`。**
   `Page.navigate` 是**整页重载** ⇒ **Pinia store 全部重建** ⇒ 命题被偷换成「刷新后还在吗」，
   测的根本不是同一件事。2026-09-28 就是这么白排查一轮：规则工坊筛选框的 4 条断言全红，
   而代码是对的（状态早就在 store 里了）。

   ```js
   // ✅ 同文档跳转：hash 路由下改 location.hash 会触发 hashchange ⇒ vue-router 换页、不重载
   const goto = async (hash, ms = 2500) => {
     await evaluate(`(() => { location.hash = ${JSON.stringify(hash.replace(/^#/, ''))}; return location.hash; })()`);
     await sleep(ms);
   };
   await goto('/discovery/books');
   // ★ 防空转断言：必须确认**中间那一步真的换了页**，否则「回来还在」会因为压根没离开而白过
   check(await evaluate(`!!document.querySelector('.left-panel')`), '中间步骤：确实切到了书院');
   await goto('/workshop');
   // 这时再断言筛选词/选中分组还在
   ```
   ⚠️ 别把两件事混起来：**「刷新后还在吗」用 `Page.navigate`**（那是在测持久化），
   **「切走再回来还在吗」用 `goto`**（测的是 store 存活）。要哪个就选哪个，并在断言文案里写清楚是哪个。
   ★ 顺带：`?t=${Date.now()}` 这类**缓存破坏参数写在 hash 之前**会让每次 `Page.navigate` 都变成整页重载
   —— 那正是它该有的行为，别指望它悄悄变成同文档跳转。

## 4. 断言写法


- **判「文字被截断」要看真正裁剪的那一层**：`.rd-ch` 是外层 `button`（`overflow:hidden`）在裁剪，
  内层 `.t` span 永远不会截断 ⇒ 探针查 `.t` 会得到「2170 项一个都没截断」的错误结论。
- **气泡内容要跟 `data-tip` 比，不是跟 `textContent` 比**（后者还含 VIP/付费 角标）。
- **正例 + 反例都要**：截断的要弹、**没截断的不许弹**（否则短名满屏气泡）。
- **站点波动要能优雅退出**：发现页卡片等不到就重试一次，两次都空则打印「站点波动」并退出，
  不要把 `null.querySelector` 抛成异常（会掩盖真实结论）。
- **期望值要按「权威公式」算，不要写死**：验证书架进度条时我写 `width !== '0%'`，
  而 Legado 口径是 `round(100*durChapterIndex/(total-1))` —— 2170 章的书读第 6 章**本来就该是 0%**
  ⇒ 断言把正确实现判成失败。正确写法：在探针里按公式算出期望值再比。
- **验证一个 UI 特性前，先确认「这个前提下它应该出现吗」**：进度条在「未开始阅读」时按 Legado
  `readProgress()` 口径返回 `null`。⚠️ 但**本仓 UI 口径已被用户改过**（2026-09-28：「未开始也画一条 0% 空槽」）
  ⇒ 这类"设计上就该缺席"的判断要先读**源码 + 最新需求/交接文档**，不要照 Legado 想当然。

## 4b. UI 看起来正常 ≠ 数据真的落盘：**直读 IndexedDB / localStorage 交叉验证**

本仓的「本地化/缓存」类需求（书架详情目录本地化、正文预缓存窗口）**不能只看界面**：
界面读的是内存里的 store，落盘失败时界面完全正常，而"下次打开又要重拉"要等下一轮才暴露。
探针固定做法（`tmp/probe-shelf-local.mjs`）：

```js
// 页面上下文里直接开 IndexedDB 取原始记录
const idb = (expr) => evaluate(`(async () => {
  const db = await new Promise((res, rej) => { const r = indexedDB.open('yuedu-offline'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  const tx = (s) => db.transaction(s, 'readonly').objectStore(s);
  const all   = (s) => new Promise((res) => { const r = tx(s).getAll();     r.onsuccess = () => res(r.result); r.onerror = () => res([]); });
  const keysOf= (s) => new Promise((res) => { const r = tx(s).getAllKeys(); r.onsuccess = () => res(r.result); r.onerror = () => res([]); });
  return (${expr});
})()`);
```

★ **这一招直接定位了一个隐蔽 bug**：`books` 仓**空**、而 `localStorage` 里书架条目**有**
`totalChapterNum` ⇒ 立刻收窄到"写入路径失败"（真因：`indexedDB.put()` 存的是 Vue reactive Proxy，
structuredClone 抛 `DataCloneError`，而 `catch {}` 把它吞了）。**只读 UI 永远看不出来**。

配套纪律：**凡是"写盘失败也不该中断主流程"的兜底，必须 `console.warn` 留痕** ——
否则这类 bug 只能靠猜。

## 5. 别用 live A/B 当验收

同一条源自身就能在 **2.8s~5.2s** 之间抖（实测），A/B 差值常被噪声吞掉（同一探针能测出 +1400ms 也能测出 -450ms）。
**确定性证据**优先级：① 单元测试（如 `packages/core/src/__tests__/net-priority.test.ts` 直接锁队列出队顺序）
② 结构性事实（请求数 / `postData.action` / DOM 属性计数）③ 才轮到 live 耗时，且只报量级。

## 5b. ★★ 改了 DOM，**先 grep 探针里的选择器**（2026-09-29 踩过，最危险的一种）

把源管理的分组筛选从原生 `<select>` 换成共用组件后，探针里那句
`document.querySelectorAll('.toolbar select')[0]` **取到的变成了「排序」下拉** ——
**探针照样跑出结果、断言的是无关控件**（不是报错，是静默测错对象）。

⇒ 换控件/改 class 结构前，**先 `grep -n "选择器\|querySelector" scripts/ tmp/*.mjs`**；
改完在探针里**按容器作用域限定**（新例：`.src-group-filter .sg-btn` / `.src-group-filter .sg-menu li`），
别依赖「第 n 个同类元素」这种位置选择器。

★ **同一个坑的第二种形态：作用域「加错了一层」**（2026-09-30 踩）。
搜索页的分组下拉 `.grp-sel` 看起来在工具条里，实际在**紧邻的另一个容器** `.catbar` 里：
```js
document.querySelector('.toolbar.searchbar .grp-sel')   // ⇒ null（no-sel），静默没筛选
document.querySelector('.grp-sel')                      // ✅
```
后果同样是**静默**：探针继续跑，只是「范围收窄」根本没生效 ⇒ 卡片来自**别的源**，
断言的是无关数据（那轮把 `demo` 源的书当成 Linpx 的书来对照）。
⇒ **凡「设值 / 点选某控件」，都要断言「设置真的生效了」**，用页面上那个**本该跟着变的可见文本**：
```js
const tag = await evaluate(`document.querySelector('.catbar .tag.acc')?.textContent.trim() ?? ''`);
check(/1\s*源/.test(tag), `搜索范围已收窄（${tag}）`);   // ← 这条断言就是防空转
```

## 5c. ★★ 「等元素出现」可能是**假信号** —— 乐观填充（2026-09-30 踩，最费时的一个）

阅读浮层有两个「看起来能当加载完成信号」的东西，**都不可靠**：
```js
// ReaderOverlay 的标题 = {{ r.detail.title }}，看着像「详情到了」
// 但 stores/reader.ts:1180 的 openDetail() 会**乐观填充**：
detail.value = { title: it.title, cover: it.cover };   // ← 立刻就是目标书名
void loadDetail(it);                                   // ← 真正的请求还在飞
```
所以「等 `.rd-title` 变成目标书」与「等 `.rd-chapter` 出现」（「目录（0 章）」立刻就有）
**都在点击后瞬间为真** ⇒ 读到的是**中间态**：目录空态显示「未取到目录（源没有产出章节）」。
对「验 `tocError` 是否显示成『目录解析失败』」这类探针，这会把**本该通过的书判成失败**，
而且**时对时错，全看响应快慢**（我为此白跑两轮）。

**正解：用 CDP `Fetch` 域在「响应阶段」截获，把「客户端那次响应到了」当锚点。**
```js
await send('Fetch.enable', { patterns: [{ urlPattern: '*/api/run*', requestStage: 'Response' }] });
// onmessage:
if (m.method === 'Fetch.requestPaused') {
  const { requestId, request } = m.params;
  void (async () => {
    try {
      const r = await send('Fetch.getResponseBody', { requestId });
      const text = r.base64Encoded ? Buffer.from(r.body, 'base64').toString('utf8') : r.body;
      if (JSON.parse(request.postData ?? '{}')?.action === 'detail') { lastDetail = JSON.parse(text); detailSeq += 1; }
    } catch { /* 取不到也别卡住请求 */ }
    try { await send('Fetch.continueResponse', { requestId }); }
    catch { await send('Fetch.continueRequest', { requestId }); }
  })();
}
```
⇒ 探针只需「点卡片 → 等 `detailSeq` 增加 → sleep 1.2s 后读 DOM」。
★ **别用 `Network.loadingFinished` + `Network.getResponseBody`**：对 Linpx 这种**串行打十几次
`java.ajax` 的长请求，body 在取回时已被丢弃**，`getResponseBody` 抛错被 catch 吞掉 ⇒
「DOM 读到了、响应抓不到」，全部判成 `没抓到 detail 响应`（也踩过）。
★ **同一个浮层会被复用**：换书时 `.se-mask` 里仍是**上一本**的 DOM ⇒ 不锚定新响应就会读串。
★ 这类「引擎真值 vs DOM」的对照，**引擎真值可以让探针自己 `POST /api/run` 拿**
（同一条服务端链路、完全可控）；CDP 抓包只用来当**「客户端那次到了」的锚点**。

## 5d. 模拟「服务端不可达」不必杀进程 —— 用 CDP 挡请求

```js
await send('Network.enable');
await send('Network.setBlockedURLs', { urls: ['*api/user*'] });  // 只挡页面里的请求
// …做一段会产生写入的 UI 操作…
await send('Network.setBlockedURLs', { urls: [] });              // 恢复
```
好处：**服务端进程照常跑**，探针自己（Node 侧）仍能读写它 ⇒ 不用管端口占用与启动等待，
失败时状态也干净（`kill` 服务端再重启很容易撞 `EADDRINUSE` 或等错时间）。

★ 配套的**防空转**：验「自动重传」时，只断言「指示器消失」不够（清个标记就能过）——
必须再断言**服务端真的收到了离线期间那次改动**（探针自己 `fetch('/api/user/...')` 去查）。
见 `scripts/probe-offline-resync.mjs`（`#143`，16/16）。

## 5e. ★★ 造「选区」时三个坑（2026-09-30 踩，写选区类探针必看）

**① 不能假设 `p.firstChild` 是文本节点。** 段落一旦被渲染成 `<span>` 包着的片段（本项目划线高亮就是），
`p.firstChild.nodeValue` 是 `null` ⇒ 算出长度 0 ⇒ 报 `too-long(0)`，看起来像「页面文字没了」。
正解：`TreeWalker` 汇总段内**所有**文本节点、按累计字符数定位：

```js
const w = document.createTreeWalker(p, NodeFilter.SHOW_TEXT);
const ns = []; let t = 0;
while (w.nextNode()) { const n = w.currentNode; ns.push({ n, s: t, len: (n.nodeValue || '').length }); t += (n.nodeValue || '').length; }
const at = (o) => { for (const it of ns) if (o <= it.s + it.len) return [it.n, o - it.s]; const l = ns[ns.length - 1]; return [l.n, l.len]; };
```

**② 选完必须自己派发 `mouseup`。** 本项目的选区菜单只在 `mouseup`（或键盘选完）之后弹 ——
`range.addRange()` 只触发 `selectionchange`，菜单**不会**出现。
`document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }))` 即可
（注意：派发到 `document` 上时 `e.target` 是 document，`closest` 不存在 ⇒ 不会被「点在按钮上就不弹」那条守卫挡掉）。

**③ 点菜单里的按钮会清空 DOM 选区。** 按钮取得焦点后选区消失，于是 `selectionchange` 的兜底
会把整个浮动面板收掉 —— 表现是「点『笔记』，输入框闪一下没了」。
★ 由此得出一条**实现侧**的判据：**面板里的动作必须用「已经存下来的值」，不要在执行时再读 DOM 选区**；
凡是「点了之后还要继续输入/多步操作」的，实现里要显式豁免这条兜底。
★ 探针侧的判据：**别在点完按钮后过久才去读面板**（我那次等了 400ms，面板早没了）；
要读就立刻读，或者先确认面板还在。

## 5f. ★ 探针里的模块级变量别被局部 `const` 撞名（TDZ 报错会指向无关的行）

`syntax`：模块级 `let ws;`（CDP 的 WebSocket），函数里顺手写了 `const ws = []`（比如收集空白字符下标）
⇒ 局部 `const` 的 **TDZ 从函数开头就生效** ⇒ 报
`ReferenceError: Cannot access 'ws' before initialization`，而 **V8 报的行号指向
`ws = new WebSocket(...)`**（与该局部变量毫不相干），排查时会一直盯着错误的那一行。
判据：**报 TDZ 但那一行的声明看起来在更前面** ⇒ 全文 grep 该名字，找同名的局部 `const`/`let`。
命名上避开通用短名（`ws` / `sel` / `text` / `p`）能省一次这样的排查。

## 5g. ★ 「有效路径可用」必须配「无效路径不可用」才算验到

`#146` 的划线探针里，我一开始只断言「正文选区 ⇒ 『划线』按钮可用」——
但**按钮永远可点**也能通过，等于没测「选区校验」。配一条反向的才有意义：
「折叠成空选区 ⇒ **菜单不弹**」（或「选区落在不可划的位置 ⇒ 按钮 disabled」）。
同理，「重载后数据还在」必须**先清掉本地缓存**再断言 —— 只断言「还在」是假通过，
本地缓存本来就有一份；清掉还出现，才证明「服务端 → 本地」这条链真的走通了。

## 5h. ★★ 断言失败时**先怀疑自己的预期**（2026-09-30 踩，否则会去「修」一个正常行为）

`#146` 书内搜索的探针里，我断言「打开第 1 章后 IndexedDB 就该有本章正文」—— 失败。
差点当成「缓存没写进去」的缺陷去改代码，实际是**本仓刻意如此**：
`openChapter` 的 `mode` 注释写明「只有显式点『离线缓存』才会写盘 —— 不在阅读时偷偷攒缓存
（对源站不礼貌、也占用户磁盘）」。而上游 Legado **阅读时即写盘**，所以我按上游的习惯写了预期。

⇒ **判据**：断言失败后，先做三件事再动代码：
1. **查设计文档/注释**：这个行为是不是被**刻意**设计成这样的？（`grep` 关键字 + 看有没有「刻意/不照抄」类注释）
2. **问「上游也是这样吗」**：如果上游不一样，那多半是**移植时的分歧**，不是 bug —— 要记档，别偷偷对齐。
3. **把这次的发现变成断言**：例如「没入书架的书翻过一章也**不该**有缓存」——
   它把「分歧」钉成了**现场证据**，下次谁想改就得先看到这条断言。

## 5i. ★ `.vue` 模板语法错，**`vue-tsc` 不拦，只有 build 拦**

`#146` 书内搜索的模板里少写一个 `</template>`：`pnpm -r typecheck`（含 `vue-tsc`）**全绿**，
但 `vite build` 立刻报 `[plugin vite:vue] Element is missing end tag`。
⇒ **改完 `.vue` 模板必须跑一次 `pnpm --filter @yuedu/web build`**（本项目另有 `CODEBUDDY_SAFE_DELETE_ENABLED=0`
的前置，见环境硬约束），typecheck 通过**不能**作为模板正确的证据。

## 5j. ★★★ 「静默空 / 静默默认值」类 bug：**先做 A/B 对照取证，别一轮只验一个假设**

`#220` 追「本地书正文一片空白」（`detailErr = "正文为空"`，**不报错**）走了 **5 步弯路**：
编码？→ 服务端？→ 缓存？→ payload？→ 路径？每轮只验一个假设，每轮都自证清白，于是继续猜。
真正的转折点是一句话做完的对照：

```js
// 同一页面、同一个 URL：裸 fetch vs 走封装
const raw = await fetch(url).then(r => r.json());   // → paragraphs.length = 11  ✅ 服务端没问题
const via = await getLocalBookContent(bu, idx);    // → paragraphs.length = 0   ❌ 封装层吞了
```

一次对照就把搜索空间从「服务端 / 编码 / 解析 / 缓存」缩到「**封装层**」，而真因正是
`getLocalBookContent` 用了 `req()`（BASE = `/api/user`）⇒ 打到 `/api/user/local-books/content`，
服务端路由却是 `/api/local-books/content` ⇒ **404 被兜底成「正文为空」**。

⇒ **纪律（遇到「不报错的空 / 不动的地方 / 兜底出来的值」）**：
1. **同页 A/B 对照**：裸 `fetch` 同一 URL vs 走封装层。**这一步做在第 2 轮之前**，不要放到第 5 轮。
2. **看服务是真没收到，还是收到了被吞**：用 CDP `Network.enable` 抓 `requestWillBeSent`
   （别只看服务端日志 —— Fastify 未必开访问日志，「服务端没收到」可能是**它根本没发**）。
3. **临时取证写 `window.__x`，不要 `console.log`** —— 页面导航后 `Runtime.consoleAPICalled` 抓不到，
   白绕一圈。写 `window.__x` 用 `Runtime.evaluate` 直接读。
4. **诊断代码用完立刻删**，别留在 `.vue` 里进 dist。

⇒ **探针自己也要能被证伪**：如果某条断言在「功能完全没跑」时也会通过，它是永真。
每条关键断言配一条**防空转**断言（例：「位置确实在推进」配「高亮段 == 朗读段」，
「恢复后是 playing」配「位置**没回退到段 0**」—— 否则「继续」其实被实现成「从头重念」也会绿）。

## 5k. ★★ 端到端要「下载/抓取整本」时：**用 CDP `Fetch` 域就地补全 `/api/run`**（`#207`）

「下载整本」这类功能本质要打真实站点 ⇒ **非确定性**（源站抖一下用例就红、还费流量）。
`probe-207-downloads.mjs` 的做法是把 `POST /api/run` **在浏览器侧就地补全**，
于是「目录几章 / 哪一章失败 / 每章多慢」完全可控，且**服务端里不需要真装这个源**
（`sourceId` 随便填 —— 请求根本没发出去）。与 §5d（用 CDP 挡请求模拟不可达）是同一族手段。

```js
await send('Fetch.enable', { patterns: [{ urlPattern: '*api/run*', requestStage: 'Request' }] });
// ws.onmessage：m.method === 'Fetch.requestPaused' ⇒ onRequestPaused(m)
async function onRequestPaused(m) {
  const { requestId, request } = m.params;
  const finish = (code, payload) => send('Fetch.fulfillRequest', { requestId, responseCode: code,
    responseHeaders: [{ name: 'content-type', value: 'application/json' }],
    body: Buffer.from(JSON.stringify(payload), 'utf8').toString('base64') });  // ⚠️ body 必须 base64
  const body = JSON.parse(request.postData || '{}');            // { sourceId, action, id, ... }
  if (body.action === 'detail')  return finish(200, { title: '…', chapters: CHS });
  if (body.action === 'content') return finish(200, { title: '…', paragraphs: ['…'] });
}
```

**三件必须注意的事**（都是实测踩出来的）：
1. **造多本书时，章节 payload 必须带「书键命名空间」**。缓存键是
   `chapterKey(sourceId, payload) = ${sourceId}|${JSON.stringify(payload)}`，
   两本书的章号都是 0..11、payload 都是 `{i}` ⇒ **撞车** ⇒ 第二本全被判「已缓存跳过」，
   暂停/进度之类的断言**根本验不到**（表现为秒完成、`skipped = total`）。
   ⇒ 假源 detail 里给 `{ i, b: bookUrl }`。
2. **暂停不掐断已发出的请求**（在途那几章会照常落地）⇒ 「暂停后停住」的断言要
   **先等它们落地再取基线**，否则 `pending` 正在收敛（4→1）会被误判成 bug。
3. **想要「下载中」这个可观察窗口，就给每章加延迟**（`FAKE.delayMs = 600`；10 章 / 并发 3 ≈ 2s）。
   没有延迟的任务会在一次 `sleep` 里跑完，暂停按钮点不到。

⇒ 这套同样适用于「搜索/发现/目录」任何依赖 `/api/run` 的端到端场景。

## 6. 复用清单（本项目已有的探针，别重写）

`probe-147-ui-toc-error.mjs`（**`#147` 收尾 · 目录失败在界面上可见否**：驱动搜索页 → 把源分组收窄到 Linpx
→ 逐本打开阅读浮层，把「`/api/run` 的 detail 响应」与「目录区 DOM」逐本对照 ——
验 `#161` 的三分空态：「目录解析失败：…」带 `err-text` / 渲染出章节 / 「未取到目录」；
含**防空转**（必须有 `chapters>0` 的样本）与**反向锁**（卡片标题要在引擎结果里对得上）。19/19）·
`probe-146-highlight.mjs`（**`#146` 划线高亮/笔记**：走**内置演示源**（确定性、12 段稳定正文）⇒
可以「逐字」断言划的是哪几个字；七段：基线 0 条 → 防空转三连（`data-p` 连续 / 有效选区可划线 /
**空选区不弹菜单**）→ 划线（DOM 文字 + **服务端** `chapterPos` 与探针**独立重算**的偏移一致）→
**先清 localStorage 再整页重载**（才证明从服务端读回）→ 笔记（内联输入 + `note` 落库）→ 点删除（双向少 1 条）→
锁「选区首尾空白必须被裁」。43/43）·
`probe-discover-toc.mjs`（卡片三行+目录/选集控件）· `probe-refresh-tip.mjs`（刷新隔离 + Tooltip）·
`probe-ui-foundation.mjs`（左栏筛选/滚动/分组、我的库）· `probe-shelf-groups.mjs`（书架分组）·
`probe-loadmode-browser.mjs`（封面洪峰 + 懒加载 + 点卡片→浮层的感知时延）· `probe-audio-220.mjs`（媒体播放分诊）·
`probe-reader-side.mjs`（目录浮层是**阅读浮层的子浮层**：严格按 `parentElement === .se-panel` 与几何断言；
支持 `SRC=源名` 换验证源）· `probe-pl-list.mjs`（播放页选集浮层：**先接口探源、再浏览器逐分类逐卡片探多集剧**，
断言「打开选集前后播放区宽度不变」+ 不盖控制条）· `probe-card-lines.mjs`（卡片三行 ↔ 接口字段逐项对照，
源侧缺字段时如实跳过）· `find-series.mjs`（找出「有多集剧」的 CMS 源 + 分类，供上层探针定向）·
`probe-toc-short.mjs`（**短目录被撑高 / 长目录被压扁**：不找"只有 1 章的书"，而是在真实页面上做**受控实验**
—— 把目录项除前 2 个全部 `display:none` 再量高度）·
`probe-shelf-local.mjs`（**书架 5-1~5-5**：请求级断言 + IndexedDB/localStorage 交叉验证 + 管理模式全流程）·
`probe-shelf-manage.mjs`（**书架勾选类回归**：不依赖网络 —— 直接往 `localStorage` 注入**按真实契约字段**的
书架条目（读到一半 `153/3000` / 未开始 / 已读完 `99/100`），期望值全部可手算；复选框用**真鼠标**点；
覆盖「一次点击只切换一次」「全选↔反选互逆」「未开始也有空槽」「角标完整数字」+ 根因旁证）·
`probe-selmenu-dict.mjs`（**选中菜单时机 + 字典 tab**：真鼠标拖选（拖拽中菜单必须不在 → 松开后出现且
`菜单底边 ≤ 选区顶边`）、拖选落背景不误关（+ 对照：点背景仍能关）、字典窗尺寸减半、
以及用 **CDP 网络事件数 `/api/dict/query`** 证明「打开只发 1 个 / 逐个 tab 各 +1 / 切回不重复发 / ↻ 再 +1」）·
`probe-dict-html.mjs`（**字典结果渲染**，**自起本地假字典站** ⇒ 完全确定性：图片补全+代理+`naturalWidth>0`、
链接补全+新标签+点击后 URL 不变、发音按钮补全+点击后**站点侧计数 +1**、短文本走提示块、无 iframe、无页面报错）·
`probe-dict-html-unit.mts`（上面那条的 **jsdom 纯逻辑版**，秒级：拿真汉典页面跑 `decorateDictHtml`）·
`scripts/probe-shelf-bm-sync.mjs`（**阶段 1.4 同步策略**，已在 `scripts/` 受 git 跟踪：**用临时
`YUEDU_DATA_DIR`** + `wipeServer()`；覆盖 ① 书架/书签一次性搬迁 ② 服务端为准**且契约里没有的字段被回填**
③「未对齐前不许推送」的闸门拦下启动瞬间的写入 ④ 书签 `sourceId` 回填 ⑤ **页面写入**（管理模式
「⛔ 禁止更新」→ 服务端 `canUpdate=false`）。**要验阶段 1.4 的其它实体，直接抄它**）·
`scripts/probe-workshop-src-filter.mjs`（**源筛选**：规则工坊筛选框/分组**跨视图保持**（用第 25 条的
`goto` + 防空转断言）· 源管理「切源分类后分组清单要跟着换」——期望值由探针自己
`fetch('/api/sources?kind=…')` **独立算出**，不拿界面自己比自己。★ 2026-09-29 源管理改用共用组件后，
**该探针的选择器必须跟着改**（原来按 `.toolbar select[0]`，那已变成「排序」下拉 ⇒ 静默测错对象），
现在按 `.src-group-filter` 作用域限定，断言 27 条）·
`scripts/probe-workshop-login.mjs`（**规则工坊的登录按钮**：断言点「登录」真的打开 `.lg-panel`
+ 标题含源名 + 有提交按钮 + 能关闭；`loginKind=none` 的源**不许**有按钮。
★ **不会在你桌面上弹真窗口**：服务端用 `YUEDU_CHROMIUM_PATH_FULL` 指到一个存在但非浏览器的文件
⇒ `spawnBrowser` 必然失败，断言的正是「确实去拉了窗口」）·
`scripts/probe-offline-resync.mjs`（**断网可用**：① 正常无指示器 ② `Network.setBlockedURLs` 挡住
`/api/user/*` 后写入 ⇒ 指示器出现「离线 · 待同步 N 项」+ 本地留 `pendingSync` + 服务端仍是旧值
③ 恢复网络 ⇒ **不用刷新页面**指示器自己消失 ④ ★ 服务端**真的收到**那次改动。见第 5c 条）。

> 写新探针时优先**抄一个最近的同类**（骨架 + `check/waitFor/mouseClickAt` 都在里面），别从零写。
> ★★ 抄 `evaluate(\`...\`)` 里的注释时**别写反引号**（会截断模板串 ⇒ `ReferenceError: xxx is not defined`，
> 2026-09-28 就这么被自己坑了一次）。

## 2026-10-04 追加两条（`#251` 实测教训）

1. **验「能不能点 / 会不会被盖住」必须用真实 CDP 鼠标事件**（`Input.dispatchMouseEvent`
   `mouseMoved` → `mousePressed` → `mouseReleased`，坐标取目标元素 rect 中心）。
   `el.click()` / `dispatchEvent` **绕过命中测试**：元素被别的层（z-index/DOM 顺序）盖住时
   照样「点得动」⇒ 遮挡类 bug 全是假通过。配套断言：`document.elementFromPoint(中心点)`
   必须命中目标元素或其子孙；再加一条**防空转**——证明目标确实悬垂进冲突区
   （例：菜单 bottom > 标题栏 bottom ⇒ 旧 bug 的遮挡路径真实存在，而不是菜单根本没悬出去）。

2. **验滚动 / 溢出 / 「内容透上来」类行为，必须把视口压小**：
   `Emulation.setDeviceMetricsOverride { width: 900, height: 560 }`（挂页后立刻设）。
   demo 源章节不长，1440x1000 下正文一屏装下（`scrollHeight/clientHeight ≈ 1`）⇒
   「文字滚到页眉/页脚底下」根本没机会发生，几何与命中断言全是假通过。
   防空转断言照写：`scrollRatio > 1.5` 且 `scrollTop > 0`，证明「该现象本来会发生」。

## 2026-10-04 追加第三条 —— ★★ `Page.navigate` 到「只有 hash 不同」的 URL **不会重载文档**（`#253` 踩）

**症状**：探针要验证「设置页里服务端下发的数据渲染出来了」，于是
① 先 `Page.navigate` 到 `http://host/#/`；② 往服务端 PUT 几条数据；
③ 再 `Page.navigate` 到 `http://host/#/`（想靠这次导航**重载页面**让 `main.ts` 的 `hydrate()` 重跑）；
④ 结果面板**恒空**。

**真因**：SPA 的 hash 路由下，两次导航的 URL **只有 fragment 不同**（甚至完全相同）⇒ 浏览器视为
**同文档导航（same-document navigation）** —— 文档**不重新加载**、`<script>` 不重新执行、
`main.ts` 里 `mount` 前那次 `hydrate()` **根本不会重跑**。而面板 `onMounted` 只 `ensureLoaded()`
（读 localStorage 缓存）⇒ 缓存里是空的，面板当然空。

**为什么极具迷惑性**：`localStorage` 里**还留着上一轮**写下的 `[]` —— 看起来「像」hydrate 确实跑过
并且从服务端拿到了 0 条。于是很自然地去查 store 的 `pull` 分支、去查接口响应形状、去查信封字段名……
**全是白跑**（本轮就这么浪费了好几轮）。判据：从页面里 `fetch` 同一接口能拿到 N 条，
但 store 恒 0 ⇒ 那不是「接口/逻辑」问题，是**页面压根没重跑**。

**正确做法**：cache-buster 必须放在 `#` **之前**（放在后面等于只改了 fragment）：

```js
await send('Page.navigate', { url: APP + '/?r=' + Date.now() + '#/' }, sessionId); // ✅ 真正重载
await send('Page.navigate', { url: APP + '/#/?r=' + Date.now() }, sessionId);      // ❌ 同文档导航
```

**配套纪律（必须补）——「脚手架自检」断言**：重载之后、用被测 UI 断言之前，先断言
**被测数据确实到位**了（如 `store.rules.length >= N`）。否则后面所有 UI 断言都会在「0 条 / 空态」
上**虚假通过**（探针变成空转，还全绿）。

**同类兄弟坑**：`location.hash = '#/settings'` 这种**只改 hash** 的跳转同理不重载 ——
所以「先改 hash 进设置页」那一步没问题（本来就不需要重载），但别指望它顺手把页面刷新一遍；
要刷新必须换**非 hash 部分**（path/query），或改用 `Page.reload`。

**另加的两条防空转（本轮顺手补的）**：
① 往服务端 PUT 之后**立刻 GET 回读** —— `res.ok` 只代表请求成功，不代表真存进去了；
② 开关类改动（写 prefs）翻面后**回读 `/api/user/prefs`**，证明真的落盘，而不是只改了界面上的字。

---

## 2026-10-04 追加（`#258` 高亮高级样式，探针连报三次「功能坏了」而三次都是探针错）

### A. ★★ 别拿「我拼进去的字符串」当 `expected` —— `getComputedStyle` 会**规范化**

`#258` 断的是 `background-image` / `border` 这些我刚刚拼进去的 CSS，结果连续三次误报：

| 我拼进去的 | computed 实际值 | 教训 |
|---|---|---|
| `linear-gradient(to bottom, transparent 0 30%, c 30%)` | `linear-gradient(rgba(0, 0, 0, 0) 0px, rgba(0, 0, 0, 0) 30%, rgb(…) 30%)` | 方向关键字被**展开成显式停靠点**、`transparent` → `rgba(0,0,0,0)` |
| 双位置语法 `c 82% 96%` | `… 82%, c 82%, c 96%, …` | 双位置被**拆成两个停靠点** |
| `border: 1.5px solid #1e88e5` | computed `1px solid rgb(30, 136, 229)` | subpixel 边框在 **DPR=1 被取整**；用它证明「等于 1.5px」不成立 |

⇒ **规矩**：断言写**语义**而不是字面量 ——
「**第一个停靠点是全透明** + **N% 处出现某个不透明色**」这种形式（不要写死颜色，
否则预设一换底色就误报）；宽度/颜色这类「我写进去的值」用 **inline `style`** 断言，
computed 只用来证明「浏览器真的消费了」（两者分工：inline = 我写了什么，computed = 生效了什么）。

**同类**：debug 快照字段要留够长度 —— 我把 `inline` 截到 120 字符，`border` 声明落在截断之外，
于是「读不到 border」被误读成「border 没写进去」（`slice(0, 400)` 起步，或按需单独取字段）。

### B. ★ 探针**不要并行跑**

同时跑 `probe-258` 与 `probe-256`：后者**输出为空 / 失败**；单独重跑 **36/36 全绿**。
每个探针都会自己起「临时实例 + `chrome-headless-shell`」，**端口不同也互抢** CPU/内存与磁盘 IO。
⇒ 一次一个；跑之前确认上一轮的实例真的退了（`finally` 里 `kill()` 不够，直接查端口 + `chrome-profile`
目录是否还被占）。

### C. 交付一条「新通道」类功能的探针模板（`#258` 用，可直接抄）

`probe-258-highlight-advanced.mjs` 的形状值得复用：
1. **UI 清单**：先断言对话框里的项数与文案（形状 6 chips / 预设 7 条 / 各通道开关都在）；
2. **每个通道一组「开 ⇒ 属性出现」+「关/换回 ⇒ 属性消失」**（后者是防空转，缺它就可能
   「怎么点都绿」）；
3. **交叉场景**：两个通道**同时**开时互不干扰（`#258` 的是「灰删除线 + 红波浪下划线两色不串」，
   顺带查一次**服务端 JSON 里两条通道并存**）；
4. **数值真的被消费**：改一个数字（模糊 3 → 8）后 computed 跟着变；
5. **落库**：`waitFor` 轮询服务端那条记录，断言新字段在 JSON 里（而不是只改了前端）。

## 2026-10-05 追加（`#292`~`#295`）—— 三条新坑 + 两条「造数据」硬约束 + 一条机械护栏

### A. ★★★ 把模板里的表达式搬进 `<script setup>` 的函数 ⇒ **ref 必须写 `.value`**（本轮最贵的哑弹）

原始（写在模板里，ref **自动解包**）：

```html
:class="{ 'is-cur': isAudio ? (playingThis && audio.index === …) : r.chapterIdx === i }"
```

重构时原样搬进脚本（脚本里 ref **不解包**，`isAudio` / `playingThis` 是 ComputedRef **对象** ⇒ 恒真）：

```ts
function isCurChapter(i: number): boolean {
  if (isAudio) return playingThis && audio.index === readableIdxOf(…, i);  // ← 恒真！
  return (r.chapter ? r.chapterIdx : r.lastReadIdx) === i;                 // ← 永远走不到
}
```

⇒ **一章都不高亮**（连原本正常的音频模式也一起坏）。为什么最贵：

- `vue-tsc` **不报错**（「条件恒真」是合法 TS，同 5i）；
- 断言「上次读到哪章」的数字（`lastReadIdx === 25`）**全绿通过** —— 数据层完全正确，坏的只有渲染。
  **只验数字会让哑弹过关。**

★ 对抗手法：**静默改值验活性** —— 把 `lastReadIdx` 改成 28、再还原 25，两拍后各查一次 `.is-cur`
的文本，必须分别是「第29章」「第26章」。这一条同时证明「高亮由该字段驱动」+「绑定是活的」。

★ 通用规律：**模板 / 脚本的语义差异**是一整类哑弹源（另例：模板 `v-if="items.length"` 没问题，
搬进脚本要写 `items.value.length`）。搬迁表达式时**逐个 ref 核 `.value`**。

### B. ★★ 内层 JS（模板字符串里的注释）写反引号 ⇒ 整个探针文件 SyntaxError

```js
const r = await evalJs(`(async () => {
  // 用了 `#294` 这种写法   ← 反引号把外层模板字符串提前终止
})()`);
```

报错是 `SyntaxError: missing ) after argument list`，且**指向模板字符串开头那一行**
（`const b5 = await evalJs(\`(async () => {`），而不是真正写了反引号的那一行 ⇒ 极易去怀疑一整段逻辑。
本轮同一文件炸了 3 次（本仓累计 7 次）。

**机械护栏**（本轮新增，比自律可靠）：`pnpm check:probes`
（= `node scripts/check-script-syntax.mjs`，扫 `scripts/*.mjs` 跑 `node --check`，约 50ms）。
改完探针**先跑它**再跑探针 —— 把「跑 30 秒后炸」变成「改完立刻炸」。

⚠️ 该脚本里**不能**用 `execFileSync`：本机（Windows + 沙箱）同步 spawn 子进程直接 `EBUSY`
（`spawnSync … EBUSY`，stdout/stderr 全空 ⇒ 看起来像「111 个文件全有语法错」）。必须用**异步 `spawn`**。

### C. ★ 探针自带 fetch 桩时：只数**第 1 页**的请求

`/api/aggregate/search` 有两个调用方：用户点搜索（第 1 页）+ 不足一屏自动续载 / 触底翻页（第 2 页起）。
桩若只 push 关键词，`["AAA","BBB"]` 会变成 `["AAA","BBB","BBB"]` ⇒「用户点了几次搜索」判错。
桩里记 `{kw, page: body.page || 1}`，断言只取 `page === 1` 的**最后两条**。

### D. ★★ 用 API 造的数据，前端 store **不会自动知道**

探针常用 `POST /api/sources/import` 造一个「无搜索规则的源」。前端源 store 是应用启动时
`loadMeta()` 拉的那一份（已缓存）⇒ 界面与 store 里都**没有**这条新源 ⇒ 后面一整套断言
「找不到目标行」而**假失败**（表现为 `no-row`）。

做法：造完数据立刻 `await window.__pinia._s.get('sources').loadMeta(true)`；
并且**永不要**直接写 `arr[0].id` —— 用 `arr[0] ? arr[0].id : ''` + 一条显式 FAIL，
否则一个 `undefined` 会把后面所有段落的断言全炸掉（本轮就这么丢掉了整个 D 段）。

### E. ★ 造「缺某种能力的源」要过**引擎校验**，否则 `inserted: 0`

想造「合法但没有搜索能力的 legado 源」，桩里只写 `bookSourceName + bookSourceUrl + bookSourceGroup`
会被判「不是 Legado 书源」：`detectBookSource`（`engine-legado/src/model/book-source.ts:116`）要求
`bookSourceUrl` 是字符串 **且** `searchUrl`/`ruleSearch`/`ruleBookInfo`/`ruleToc` 至少一个是 object。
⇒ 加一个 `ruleBookInfo: {…}`（且**不给** `searchUrl`/`ruleSearch`）：编译通过 + `hasSearch=false`，正是要的形态。

★ 定位手法：**别猜**，直接打 `/api/sources/import-preview` —— 它把
`"探针无搜索源：不是 Legado 书源"` 这种原因原样返回（`import` 侧只给 `RULE_PARSE@validate`）。

### F. ★ 临时实例的数据目录**别放仓库 `tmp/`**（`#295` 统一修）

Windows 上在 `F:\yuedu_PC\tmp\` 下**新建** SQLite 库会**永久卡死**在
`core/src/user-store/sqlite.ts` 的 `migrate()` 第一句 `PRAGMA user_version`
（V8 inspector `Debugger.pause` 抓到的栈；事件循环被同步阻塞 ⇒ 连 `app.listen` 都不返回、
日志停在「已加载源」）。同一 bundle 换到 `%TEMP%` 后 3 秒 listening。
⇒ **28 个老探针**都是 `path.resolve('tmp/probe-XXX-' + Date.now())`，回归时**全部**报「实例没起来」
而日志无错（看起来像探针逻辑坏了，其实一行都没跑到）。现已统一改走
`scripts/_probe-env.mjs` 的 `probeTmp('probe-XXX')`（默认系统临时目录，`PROBE_TMP_ROOT` 可覆盖）。
既有语料 `data/yuedu.db` 不受影响。

### G. ★ 加了/挪了 UI 元素，**先 grep 探针里的数量断言**（`#287`→`#293` 又一次）

源管理操作列数量这一轮里变了两次：`#287` 加 🔍（3→4）、`#293` 把 🔍 收进 ⋯（4→3）。
第一次改完没同步探针 ⇒ 回归里 2 个探针报「按钮数不对」+ 1 个探针**崩在 `null.click()`**
（旧探针按 `td.src-ops > button[title*="搜索这个源"]` 找按钮，找不到 → `btn` 为 null，
但代码写了 `if (btn)` ⇒ **静默不点**，后一段就变成「浮层没开」的假失败）。
⇒ 改操作列 / 工具栏 / chip 组时，先 `grep -n "length === \|querySelector" scripts/probe-*.mjs`。


---

## 2026-10-06 追加（`D8`=B 页面片段外置 + `#297` 四个新坑）

### H. ★★★ 页面片段现在**外置**了（`D8`=B）—— 新探针一律照这个写法

旧写法（内联模板字符串）已**退役**，`scripts/check-script-syntax.mjs` 会拦下
`evalJs(\`...\`)` 这种第一实参是模板字符串的写法。**新写法**：

```
// scripts/pages/probe-xxx.mjs
export function fragOpsOpen(a0) {
  return ((() => { /* 真 JS：反引号/注释随便用 */ })());
}

// scripts/probe-xxx.mjs
import * as PG from './pages/probe-xxx.mjs';
import { pageSrc } from './_page.mjs';
await evalJs(pageSrc(PG.fragOpsOpen, '分享源甲'));
```

三条**语义级**纪律（抄错不报错、只是结果不对）：

1. **实参必须是裸值**：`pageSrc` 内部做 `JSON.stringify(实参)` ⇒ 别再自己 `JSON.stringify` 一次
   （双重编码，页面会收到 `"\\"demo\\""`）。反过来**裸插值的数字直接传数字** ——
   对**字符串**会多一对引号、对**数字**不会。
2. **必须用 cooked 文本**（`a0.head.text` / `sp.literal.text`，不是原文）：旧写法的模板串是
   **先求值**再发给页面的（源码 `\\n` ⇒ 页面拿到 `\n`）；新写法是真 JS 源码、
   `fn.toString()` **原样取回** ⇒ 照抄「原文」会让页面拿到 `split('\\n')`。
3. **辅助函数/常量必须内联进函数体**：`pageSrc` 只序列化**被调用的那一个函数**，
   模块级的东西**不会**跟着进页面（`ReferenceError`）。

### I. ★★★ `window.scrollBy` 在本仓**恒 no-op**（要真实鼠标点视口外的元素时必看）

本仓 `theme.css` 有 `body { overflow: hidden }`（`#190` 文档层禁滚），页面滚动**全部**由
`MainLayout.vue` 的 `el-main.omni-content`（`overflow:auto; height:calc(100vh-52px)`）承担。
⇒ 502 行源表里靠后的行 `getBoundingClientRect().top` 可以是 **9000+**（视口坐标），
而 CDP `Input.dispatchMouseEvent` 用的也是视口坐标 ⇒ **点在视口外等于没点**。

❌ `window.scrollBy(0, r.top - innerHeight/2)` —— **什么都不发生**（实测滚完 `top` 依旧是 9313，
   看着极像「修复没生效」，其实是滚动容器选错）。
✅ `el.scrollIntoView({ block: 'center', inline: 'center' })` —— 会把**所有可滚祖先**一起滚到位。

写法：片段先 `scrollIntoView` 再 `getBoundingClientRect()`，**并断言滚后矩形在视口内**
（不在就返回 `'offscreen'` 让探针继续轮询/打印现场）。

### J. ★★ 前端 store **有缓存短路**：直接打服务端造的数据，界面里没有

探针用 `/api/sources/import` **直接打服务端**导入后，界面表格里**没有**这条新源
（服务端 502 条 / DOM 里 501 行、整页 `bodyText:false`）⇒ 症状极像「⋯ 菜单/某按钮坏了」。
⇒ `await window.__pinia._s.get('sources').loadMeta(true)`，**且必须放在导航之后**
（导航自身会 `loadMeta`，顺序反了会被覆盖回去）。

### K. ★★ 能力生效后 **UI 会自己收摊** —— 连续验多件事必须重开

口令导入成功后 `onImported` 把 `ppOpen = false`（**正确 UX**：导完就收）⇒ 后续所有
`fragSetTextarea` 返回 `no-el`、状态快照全空 ⇒ **看着像「解码分类全坏了」**（本轮白查 4 条）。
⇒ 每条链路用完要么**重开对话框**、要么为它单开一轮；顺带把「导入成功后对话框自动关闭 +
列表页给结果条」**当成一条断言**钉住（它本身就是交付面）。

### L. ★ 一个 mock 进程演**多个**外部系统（`#297` 的做法，值得复用）

同一个 `http.createServer` 既当「假网盘」（POST 收文件回下载地址）又当「假 WebDAV」
（PROPFIND→207 / PUT 把字节**原样吐回** / GET 原样返回）⇒ 「备份 → 列出 → 恢复」用的是
**刚真上传的那份 zip**：「备份」若是假成功这里**必然**失败（比断言「fetch 被调过」强得多）。
配对的防空转断言：`lastUploadName`（这次传的是源文件、不是 `test.json`）+ `lastUploadBytes > 100`（不是空传）。

### M. ★ 写断言前**先读模板确认 DOM 嵌套**，别按「互斥分支」的想象写

`data-pp-unsupported` **嵌在** `data-pp-decoded` 里（解码**成功**、只是类型没有导入通道）
⇒ 第一版断言写 `decoded === ''` **必红**。纠正这条后浮出的正是真缺陷 `#298c`
（`disabled` 没把能力门控算进去）—— **假失败修对了才会露出真缺陷**。

## 6. 收尾：清掉当轮 probe 现场（每次写完探针跑完就做）

CDP 探针每跑一轮都会在 `tmp/` 留下 `probe-<编号>-<随机>/`（快照 HTML、截图、profile 副本，
**每个约 16 MB / 560 文件**）。不清的话三周就是 3.5 GB（2026-10-21 实测 `tmp/` 97,911 文件）。

```bash
pnpm clean:probes              # 默认 dry-run，先看清单
pnpm clean:probes --force      # 确认后删
```

只删目录（`^probe-?\d+`）与 `probe-*.log`；`tmp/probe-*.mjs` / `.mts` **是脚本，不会被删**。
⚠️ 别 `rm -rf tmp/*` —— 同层还躺着 239 个入库探针脚本（10-21 误删过一次，`git restore -- tmp/` 才救回）。
