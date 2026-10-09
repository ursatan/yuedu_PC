/**
 * 桌面端（Electron 外壳）的**纯逻辑**：不 `require('electron')`、不读盘、不写注册表。
 *
 * ## 为什么要单独一个文件（`#209`）
 * 本机（Agent 沙箱）**起不了 Electron**：清掉 `ELECTRON_RUN_AS_NODE` 后直接运行
 * `electron.exe .` —— 进程秒退、stdout/stderr 全空、无 CDP 端口（2026-10-06 实测三次，
 * 含换 PORT / 换数据目录 / 显式 `--remote-debugging-port`）。
 * ⇒ 「托盘建出来了没 / 快捷键真注册上了没」这类事在开发期**拿不到运行态证据**。
 *
 * 对策：把所有**可判定**的部分（偏好归一 / argv 取书文件 / 注册表计划 / 托盘菜单结构 /
 * `reg query` 输出解析）收进本文件 —— 它只用 node 内置模块，`node --test` 就能真跑。
 *
 * ⚠️ **边界必须说清**：本文件证明的是「**决策**对不对」，**不是**「Windows 真的照做了」。
 * 后者只能由 `selfcheck.mjs`（在**有桌面会话**的机器上真起 Electron）与用户手工双击取证。
 * 别把这里的绿当成端到端通过。
 */
'use strict';

const path = require('node:path');
const { fileURLToPath } = require('node:url');

/* ------------------------------------------------------------------ *
 * 支持的本地书后缀
 * ------------------------------------------------------------------ */

/**
 * ★ 只登记**引擎真支持**的（`#202` 起 txt / epub；`#212` Step4 起补 pdf / mobi / azw3）。
 *
 * 为什么每个格式都要「引擎先做出来」才登记：文件关联是**系统级承诺** —— 把没支持的格式
 * 登记进去，用户双击后会打开阅读、然后拿到一句「暂不支持 X」⇒ 比不登记更糟。
 * `#212` 后续再加格式时，这里同步加（**只有一处**，见 `notes-desktop.md` §6）。
 */
const BOOK_EXTS = Object.freeze(['txt', 'epub', 'umd', 'pdf', 'mobi', 'azw3']);
const BOOK_FILE_RE = /\.(txt|epub|umd|pdf|mobi|azw3)$/i;

/** 这个路径看起来是不是一个「阅读支持的本地书文件」 */
function isBookFile(p) {
  return typeof p === 'string' && BOOK_FILE_RE.test(p);
}

/**
 * 单个本地书的体量上限（**与 `apps/server/src/index.ts` 的 `bodyLimit` 同值**）。
 *
 * 为什么桌面端要自己判一次：双击打开时文件字节要**经 IPC 传到渲染进程**再 POST 上去，
 * 超限的文件等于把几十上百 MB 白搬一趟，最后还是被服务端 413 拒。
 * ⚠️ 这个数字与服务的 `bodyLimit` 是**同一个判据写了两遍**（必然漂移的那种），
 * 所以 `tests/desktop-lib.test.mjs` 有一条测试**直接读服务端源码**断言两者相等 ——
 * 改一处不改另一处会**红**。
 */
const MAX_BOOK_BYTES = 256 * 1024 * 1024;

/* ------------------------------------------------------------------ *
 * 桌面偏好
 * ------------------------------------------------------------------ */

/**
 * 默认值。
 *
 * · `closeToTray: true` —— 「点 X 收进托盘」是阅读器的常见期待（关了窗口还要继续听/继续读），
 *   也是本项的验收口径「最小化到托盘」的一部分。**但 `app.isQuitting` 时必须真退出**（见 main.js）。
 * · `minimizeToTray: false` —— 点最小化时**默认仍进任务栏**：Windows 用户对「最小化」的预期
 *   就是任务栏，把它改成托盘会让「最小化后找不到了」变成新的困惑。想要的人自己开。
 * · `shortcut` 用 `CommandOrControl` 而不是写死 `Ctrl` —— Electron 的跨平台写法，
 *   在 Windows 上等价 `Control+Shift+Y`。
 */
const DEFAULT_PREFS = Object.freeze({
  closeToTray: true,
  minimizeToTray: false,
  shortcutEnabled: true,
  shortcut: 'CommandOrControl+Shift+Y',
  /** 只在**第一次**收起窗口时弹一次托盘气泡（弹第二次就是打扰） */
  trayHintShown: false,
});

const PREF_KEYS = Object.freeze(Object.keys(DEFAULT_PREFS));

/**
 * 快捷键串的**便宜的**语法检查。
 *
 * ⚠️ 这里**不冒充** `globalShortcut.register()`：「这个键能不能真注册上」只有它说了算
 * （返回 `false` 或抛错，且**与当时别的程序占没占用有关**）。本函数只挡两类
 * 「注定白写」的输入：含非法字符的、以及连一个 `+` 都没有的。
 *
 * 关于「单字符键」：Electron 文档明确要求 accelerator 至少含一个修饰键
 * （`A` / `F5` 这类**无法**注册），所以这里直接判不合法 —— 免得把一个注定失败的值写进配置文件。
 */
const ACCEL_RE = /^[A-Za-z0-9+]+$/;
const ACCEL_MAX = 64;
function normalizeAccelerator(raw) {
  if (typeof raw !== 'string') return null;
  const s = raw.trim().replace(/\s+/g, '');
  if (!s || s.length > ACCEL_MAX) return null;
  if (!ACCEL_RE.test(s)) return null;
  if (!s.includes('+')) return null;
  return s;
}

/**
 * 把磁盘上的（可能被手改坏、或被旧版本写过的）偏好归一成**一定能用**的一份。
 *
 * 返回 `{ prefs, warnings }` —— `warnings` 是给用户看的原话，**不吞**（铁律 3）：
 * 一个被忽略的配置项如果不说，用户只会觉得「我明明改了却没用」。
 * 未知键**丢掉**（不原样回写）：手改错一个键名不该让它永久住在文件里。
 */
function normalizePrefs(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const warnings = [];
  const prefs = { ...DEFAULT_PREFS };

  // 布尔项从 DEFAULT_PREFS **按类型推出来**（不是再抄一份名单 —— 加了新布尔项忘了同步名单
  // 就会让新项「改了不生效」且没有任何提示，正是 `#239` 那类静默）
  for (const k of PREF_KEYS) {
    if (typeof DEFAULT_PREFS[k] !== 'boolean' || !(k in src)) continue;
    if (typeof src[k] === 'boolean') prefs[k] = src[k];
    else warnings.push(`${k} 需要 true/false，读到 ${JSON.stringify(src[k])} ⇒ 已用默认值 ${DEFAULT_PREFS[k]}`);
  }

  if ('shortcut' in src) {
    const v = normalizeAccelerator(src.shortcut);
    if (v) prefs.shortcut = v;
    else warnings.push(`快捷键 ${JSON.stringify(src.shortcut)} 不合法（要写成 Control+Shift+Y 这类带修饰键的组合）⇒ 已用默认值 ${DEFAULT_PREFS.shortcut}`);
  }

  for (const k of Object.keys(src)) {
    if (!PREF_KEYS.includes(k)) warnings.push(`忽略无法识别的配置项 ${k}`);
  }
  return { prefs, warnings };
}

/* ------------------------------------------------------------------ *
 * 命令行参数 → 要打开的本地书
 * ------------------------------------------------------------------ */

/**
 * 从 `process.argv` 里挑出「双击打开」送进来的书文件。
 *
 * 为什么按「**后缀 + 文件存在**」筛，而不是按下标（`argv[1]`）取：
 * · 开发态 `electron . book.txt` ⇒ `argv = [electron.exe, '.', 'book.txt']`；
 * · 打包态（关联启动）⇒ `argv = [YueDu-portable.exe, 'D:\\x\\book.txt']`；
 * · 中间还可能夹着 `--remote-debugging-port=9333` 这类开关。
 * 三种形态的下标都不一样，**指数组位置必错**；按后缀 + 存在性筛则三种通吃。
 *
 * `--` 开头的参数一律跳过（开关）；`file://` 形式先转回路径（Windows 上 Explorer
 * 传的是普通路径，但别把其它入口送进来的 URL 形态静默丢掉）。
 *
 * @param {readonly string[]} argv
 * @param {(p: string) => boolean} exists 注入 fs.existsSync（本文件不读盘，便于单测）
 */
function bookFilesFromArgv(argv, exists) {
  const has = typeof exists === 'function' ? exists : () => true;
  const out = [];
  for (const raw of Array.isArray(argv) ? argv : []) {
    if (typeof raw !== 'string' || !raw) continue;
    let p = raw;
    if (p.startsWith('-')) continue;
    // 少数入口把路径整体带引号传进来（Windows 关联命令用 "%1" 时偶发）
    if (p.length > 1 && p.startsWith('"') && p.endsWith('"')) p = p.slice(1, -1);
    if (/^file:\/\//i.test(p)) {
      try { p = fileURLToPath(p); } catch { continue; }
    }
    if (!isBookFile(p)) continue;
    if (!has(p)) continue;
    if (!out.includes(p)) out.push(p);
  }
  return out;
}

/* ------------------------------------------------------------------ *
 * `yuedu://` / `legado://` 协议注册（唤起导入链接的**桌面端半边**）
 * ------------------------------------------------------------------ */

/**
 * 一键导入链接的两个 scheme。
 *
 * ★ 与上游**等价**（`AndroidManifest.xml:406-407` 双注册，都进 OnLineImportActivity）——
 * 本仓照抄：注册表里两个 scheme 都指向同一个 exe，`main.js` 把 URL **原样**转给渲染进程，
 * 由 `apps/web/src/utils/scheme-import.ts`（`#343` 唯一实现）判型。
 * ⚠️ 不在桌面端判型 —— 否则就是「同一判据写两处」必然漂移。
 */
const IMPORT_SCHEMES = Object.freeze(['yuedu', 'legado']);

/** 这个字符串看起来是不是一条「一键导入」深链 */
function isImportSchemeUrl(s) {
  return typeof s === 'string' && /^(yuedu|legado):\/\//i.test(s.trim());
}

/**
 * 从 `process.argv` 里挑出「点链接唤起」送进来的深链。
 *
 * ## 为什么 argv 里会有它们（Windows 的真实形态）
 * 协议注册的打开命令是 `"<exe>" "%1"` ⇒ 用户点 `yuedu://import/bookSource?src=…` 时，
 * Windows 把整条 URL 当**一个** argv 元素传进来（与 `bookFilesFromArgv` 同一套机制）。
 * Electron 在 Windows 上**不会**触发 `open-url`（那是 macOS 专属）⇒ **只能读 argv**。
 * 这与「双击书文件」共用 `second-instance` 通路，只是筛的东西不同（URL vs 书文件）。
 *
 * ⚠️ 两种入口可能同时出现（理论上不会，但别假设）⇒ 两个都收，各自处理。
 *
 * @param {readonly string[]} argv
 */
function schemeUrlsFromArgv(argv) {
  const out = [];
  for (const raw of Array.isArray(argv) ? argv : []) {
    if (typeof raw !== 'string' || !raw) continue;
    // 有些入口把整条 URL 带引号传进来（Windows `"%1"` 偶发，同 bookFilesFromArgv）
    let p = raw;
    if (p.length > 1 && p.startsWith('"') && p.endsWith('"')) p = p.slice(1, -1);
    if (!isImportSchemeUrl(p)) continue;
    if (!out.includes(p)) out.push(p);
  }
  return out;
}

/**
 * 注册表**计划**（纯数据，与 `planFileAssoc` 同构 ⇒ 单测能断言「到底写了什么」）。
 *
 * ## 写哪（HKCU，当前用户，**不需要管理员**）
 * ```
 * HKCU\Software\Classes\<scheme>            (默认) = "<应用名> 导入链接"
 * HKCU\Software\Classes\<scheme>            "URL Protocol" = ""     ← ★ 缺它就不是协议处理器
 * HKCU\Software\Classes\<scheme>\DefaultIcon (默认) = "<exe>,0"
 * HKCU\Software\Classes\<scheme>\shell\open\command (默认) = "<exe>" "%1"
 * ```
 * ★ `URL Protocol` 这个**值**是 Windows 判定「这是协议处理器」的唯一依据 ——
 * 少了它，键搭得再全也不会出现在「默认应用」里、点了也不唤起（本项**根因**）。
 *
 * ## 为什么与文件关联分开两个函数
 * 二者写入的键**互不相交**（`Classes\<ext>` vs `Classes\<scheme>`），
 * 卸载也必须**只拆自己搭的**；合成一个函数会让「只想要其中一个」的人拆错东西。
 *
 * @param {{exePath: string, appName?: string, schemes?: readonly string[]}} opt
 */
function planProtocolAssoc(opt) {
  const exePath = String(opt.exePath || '');
  if (!exePath) throw new Error('planProtocolAssoc: exePath 不能为空');
  const appName = String(opt.appName || '阅读 YueDu');
  const schemes = (opt.schemes && opt.schemes.length ? opt.schemes : IMPORT_SCHEMES).map((s) =>
    String(s).replace(/:.*$/, '').replace(/^\/+/, '').toLowerCase(),
  );
  const root = 'HKCU\\Software\\Classes';
  /** `"%1"` 的引号必须有：URL 里可能含 `&`/空格，少了会被切碎（同 planFileAssoc） */
  const openCmd = `"${exePath}" "%1"`;

  const install = schemes.flatMap((scheme) => {
    const key = `${root}\\${scheme}`;
    return [
      { op: 'add', key, name: null, type: 'REG_SZ', data: `${appName} 导入链接` },
      // ★ 判据值：Windows 只认它（空串即可，不能没有）
      { op: 'add', key, name: 'URL Protocol', type: 'REG_SZ', data: '' },
      { op: 'add', key: `${key}\\DefaultIcon`, name: null, type: 'REG_SZ', data: `"${exePath}",0` },
      { op: 'add', key: `${key}\\shell\\open\\command`, name: null, type: 'REG_SZ', data: openCmd },
    ];
  });
  const uninstall = schemes.map((scheme) => ({ op: 'delKey', key: `${root}\\${scheme}` }));

  return { schemes: [...schemes], install, uninstall, openCmd };
}

/* ------------------------------------------------------------------ *
 * 文件关联（HKCU，当前用户，**不劫持默认程序**）
 * ------------------------------------------------------------------ */

/**
 * ## 用的是哪套写法，为什么
 * 走「**Open with**」标准写法，**只写 `HKEY_CURRENT_USER`**（不需要管理员）：
 *
 * | 键 | 值 | 作用 |
 * |---|---|---|
 * | `…\Classes\Applications\<exe>` | `FriendlyAppName` / `DefaultIcon` / `shell\open\command` | 让本程序出现在「打开方式」列表里，并知道怎么打开它 |
 * | `…\Applications\<exe>\SupportedTypes` | `.txt` / `.epub` | 「打开方式」对话框据此把本程序列进**建议** |
 * | `…\.txt\OpenWithProgids` | `YueDu.txt = ""` | 把我们的 ProgID 挂到 .txt 的「候选打开方式」 |
 * | `…\YueDu.txt` | 显示名 + `shell\open\command` | 上面那个 ProgID 的实体 |
 *
 * ★★ **刻意不写 `HKCU\Software\Classes\.txt\(默认)`**。
 * 写它就等于**劫持所有 .txt 的默认打开程序**（用户原本可能是记事本）——
 * 一个便携版应用做这种事是越权的。要让本程序成为默认，用户在 Explorer 的
 * 「打开方式 → 始终使用此应用」里自己勾一次即可。`uninstall` 也只删**我们自己的**值/键。
 *
 * ## 便携版的坑（已核实，非推测）
 * electron-builder 的 `portable` 目标每次启动都把程序自解压到**新的随机 %TEMP% 目录**
 * （`process.execPath` 指向临时目录）。所以注册表里的路径**必须**用
 * `process.env.PORTABLE_EXECUTABLE_FILE`（electron-builder 注入的原始 exe 全路径），
 * 用 `process.execPath` 会写进一个下次就消失的临时路径。
 * 依据：electron-builder issue #8739 里维护者与用户的实测日志
 * （`app.getPath('exe')` = `…\Temp\<随机>\X.exe`）。
 *
 * @param {{exePath: string, appName?: string, exts?: readonly string[]}} opt
 */
function planFileAssoc(opt) {
  const exePath = String(opt.exePath || '');
  if (!exePath) throw new Error('planFileAssoc: exePath 不能为空');
  const appName = String(opt.appName || '阅读 YueDu');
  const exts = (opt.exts && opt.exts.length ? opt.exts : BOOK_EXTS).map((e) => String(e).replace(/^\./, '').toLowerCase());
  const exeName = path.basename(exePath);
  const root = 'HKCU\\Software\\Classes';
  const appKey = `${root}\\Applications\\${exeName}`;
  /** `"%1"` 的引号必须有：路径带空格时（Windows 常见）少了就把参数切碎 */
  const openCmd = `"${exePath}" "%1"`;

  const progIdOf = (ext) => `YueDu.${ext}`;
  const descOf = (ext) => (ext === 'epub' ? `${appName} 电子书（.epub）` : `${appName} 文本（.${ext}）`);

  const install = [
    { op: 'add', key: appKey, name: null, type: 'REG_SZ', data: appName },
    { op: 'add', key: appKey, name: 'FriendlyAppName', type: 'REG_SZ', data: appName },
    { op: 'add', key: appKey, name: 'DefaultIcon', type: 'REG_SZ', data: `"${exePath}",0` },
    { op: 'add', key: `${appKey}\\shell\\open\\command`, name: null, type: 'REG_SZ', data: openCmd },
  ];
  for (const ext of exts) {
    install.push({ op: 'add', key: `${appKey}\\SupportedTypes`, name: `.${ext}`, type: 'REG_SZ', data: '' });
    /**
     * `OpenWithProgids` 的取值习惯上是 `REG_NONE`；这里用 `REG_SZ` 空串 ——
     * 原因是 `reg.exe` 对「`REG_NONE` + 零长度数据」在不同 Windows 版本上行为不一致
     * （可能报错），而 Windows 认定「候选打开方式」**只看该值存不存在**（不看类型）。
     * 选一定写得进去的那种，宁可类型与系统自带写法有差异。
     */
    install.push({ op: 'add', key: `${root}\\.${ext}\\OpenWithProgids`, name: progIdOf(ext), type: 'REG_SZ', data: '' });
    install.push({ op: 'add', key: `${root}\\${progIdOf(ext)}`, name: null, type: 'REG_SZ', data: descOf(ext) });
    install.push({ op: 'add', key: `${root}\\${progIdOf(ext)}\\shell\\open\\command`, name: null, type: 'REG_SZ', data: openCmd });
  }

  /**
   * 卸载 = **只拆自己搭的**：
   * · 删 `Applications\<exe>`（整棵子树，都是我们建的）；
   * · 删 `OpenWithProgids` 下**我们那个值**（不是整个键 —— 别的程序也往里挂东西）；
   * · 删我们的两个 ProgID 键。
   */
  const uninstall = [
    { op: 'delKey', key: appKey },
    ...exts.flatMap((ext) => [
      { op: 'delValue', key: `${root}\\.${ext}\\OpenWithProgids`, name: progIdOf(ext) },
      { op: 'delKey', key: `${root}\\${progIdOf(ext)}` },
    ]),
  ];

  return { appKey, exts: [...exts], progIds: exts.map(progIdOf), install, uninstall, openCmd };
}

/** 把一条 op 变成 `reg.exe` 的 argv（纯数据，便于单测断言「到底写了什么」） */
function regArgsFor(op) {
  if (op.op === 'add') {
    const a = ['add', op.key];
    a.push(op.name === null || op.name === undefined ? '/ve' : '/v', ...(op.name === null || op.name === undefined ? [] : [op.name]));
    a.push('/t', op.type || 'REG_SZ', '/d', op.data === undefined || op.data === null ? '' : String(op.data), '/f');
    return a;
  }
  if (op.op === 'delValue') return ['delete', op.key, '/v', op.name, '/f'];
  if (op.op === 'delKey') return ['delete', op.key, '/f'];
  throw new Error(`未知的注册表操作：${op.op}`);
}

/**
 * 解析 `reg query` 的输出，取某个值的**数据**；取不到返回 `null`。
 *
 * ★ 为什么按 `REG_*` 列去解析、而不是抓 `ERROR` 关键字：
 * `reg.exe` 的报错文案**随系统语言变**（英文 `ERROR: The system was unable to find…`、
 * 中文 `错误: 系统找不到指定的注册表项或值。`）—— 抓关键字换个语言的机器就失灵。
 * 成功时的格式是稳定的：`    (默认)    REG_SZ    <数据>`（多列，空白分隔）。
 */
function parseRegQueryValue(stdout, name) {
  const want = name === null || name === undefined ? null : String(name);
  for (const line of String(stdout || '').split(/\r?\n/)) {
    const m = /^\s{2,}(\S.*?)\s{2,}(REG_[A-Z_]+)\s*(.*)$/.exec(line);
    if (!m) continue;
    const key = m[1].trim();
    const isDefault = key === '(默认)' || key === '(Default)';
    if (want === null ? isDefault : key === want) return m[3];
  }
  return null;
}

/* ------------------------------------------------------------------ *
 * 托盘菜单（结构可断言，点击回调由 main.js 挂）
 * ------------------------------------------------------------------ */

/**
 * 托盘菜单的**结构**（纯数据）。
 *
 * `toggle` 的文案跟着窗口当前可见状态走 —— 菜单是用户唯一的「窗口去哪了」答案，
 * 写成固定的「显示主窗口」在窗口已经显示时就是错的。
 */
function trayMenuSpec(state) {
  const visible = !!(state && state.windowVisible);
  const items = [
    { id: 'toggle', label: visible ? '隐藏主窗口' : '显示主窗口' },
    { id: 'open-local', label: '打开本地书籍（txt / epub）…' },
    { type: 'separator' },
  ];
  if (state && state.shortcutEnabled && !state.shortcutOk) {
    // ★ 注册失败必须**在托盘上就说**：托盘是常驻入口，用户多半看不到日志
    items.push({ id: 'shortcut-broken', label: `⚠ 全局快捷键未生效（${state.shortcut || ''}）`, enabled: false });
  }
  items.push(
    { id: 'settings', label: '桌面端设置…' },
    { type: 'separator' },
    { id: 'quit', label: '退出阅读' },
  );
  return items;
}

module.exports = {
  BOOK_EXTS,
  MAX_BOOK_BYTES,
  DEFAULT_PREFS,
  PREF_KEYS,
  isBookFile,
  normalizeAccelerator,
  normalizePrefs,
  bookFilesFromArgv,
  planFileAssoc,
  // `#347` 唤起导入链接的桌面端半边（协议注册 + argv 取深链）
  IMPORT_SCHEMES,
  isImportSchemeUrl,
  schemeUrlsFromArgv,
  planProtocolAssoc,
  regArgsFor,
  parseRegQueryValue,
  trayMenuSpec,
};
