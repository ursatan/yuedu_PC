/**
 * `#209` 桌面端纯逻辑的单测。
 *
 * 跑法：`pnpm --filter @yuedu/desktop test`（= `node --test tests/`）。
 *
 * ⚠️ 这组测试**不能**替代端到端验收：它证明的是「我们的决策对」，
 * 「Windows 真的把托盘画出来了 / 快捷键真的抢到了」只有 selfcheck.mjs 与手工双击能证明。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import lib from '../desktop-lib.js';

const {
  BOOK_EXTS, MAX_BOOK_BYTES, DEFAULT_PREFS, isBookFile, normalizeAccelerator, normalizePrefs,
  bookFilesFromArgv, planFileAssoc, regArgsFor, parseRegQueryValue, trayMenuSpec,
  // `#347`
  IMPORT_SCHEMES, isImportSchemeUrl, schemeUrlsFromArgv, planProtocolAssoc,
} = lib;

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, '..', '..', '..');

/* ---------------- 后缀 ---------------- */

test('isBookFile：认 txt/epub/umd/pdf/mobi/azw3（不分大小写），不认引擎没实现的格式', () => {
  for (const p of [
    'a.txt', 'A.TXT', 'D:\\books\\三体.epub', '/x/y.EPUB',
    'a.umd', 'a.pdf', 'a.mobi', 'a.azw3',
  ]) {
    assert.equal(isBookFile(p), true, `${p} 应被认作本地书`);
  }
  // `#212` Step4 起上列格式引擎都做了；用**真没做**的后缀做对照，别谎报
  for (const p of ['a.azw', 'a.docx', 'a.txt.bak', 'txt', 123, null, undefined]) {
    assert.equal(isBookFile(p), false, `${String(p)} 不应被认作本地书`);
  }
  assert.deepEqual([...BOOK_EXTS], ['txt', 'epub', 'umd', 'pdf', 'mobi', 'azw3']);
});

/* ---------------- 快捷键 ---------------- */

test('normalizeAccelerator：去掉空格、原样保留合法组合，挡掉注定失败的输入', () => {
  assert.equal(normalizeAccelerator('Control+Shift+Y'), 'Control+Shift+Y');
  assert.equal(normalizeAccelerator('  CommandOrControl + Alt + K '), 'CommandOrControl+Alt+K');
  assert.equal(normalizeAccelerator('Ctrl+空格'), null, '非 ASCII 键名不认（Electron 要的是 "Space"）');
  assert.equal(normalizeAccelerator('Y'), null, '单字符键**必然**注册失败（Electron 要求至少一个修饰键）');
  assert.equal(normalizeAccelerator(''), null);
  assert.equal(normalizeAccelerator('   '), null);
  assert.equal(normalizeAccelerator('A'.repeat(70)), null, '超长串直接挡掉');
  assert.equal(normalizeAccelerator(null), null);
  assert.equal(normalizeAccelerator(123), null);
});

/* ---------------- 偏好归一 ---------------- */

test('normalizePrefs：空/垃圾输入 ⇒ 全默认值，且不产生噪音告警', () => {
  for (const bad of [undefined, null, 0, 'x', [], true]) {
    const { prefs, warnings } = normalizePrefs(bad);
    assert.deepEqual(prefs, { ...DEFAULT_PREFS });
    assert.deepEqual(warnings, [], `${JSON.stringify(bad)} 不该报未知键`);
  }
});

test('normalizePrefs：好值原样留，坏值回落 + 说清原因（不静默）', () => {
  const { prefs, warnings } = normalizePrefs({
    closeToTray: false,
    minimizeToTray: 'yes',      // 类型错
    shortcutEnabled: true,
    shortcut: 'Control+Alt+Q',
    nonsense: 1,                // 未知键
  });
  assert.equal(prefs.closeToTray, false, '合法布尔值必须生效');
  assert.equal(prefs.shortcut, 'Control+Alt+Q');
  assert.equal(prefs.minimizeToTray, DEFAULT_PREFS.minimizeToTray);
  assert.equal(warnings.length, 2, `应恰好两条告警，实际：${JSON.stringify(warnings)}`);
  assert.ok(warnings.some((w) => w.includes('minimizeToTray')), '类型错要指名');
  assert.ok(warnings.some((w) => w.includes('nonsense')), '未知键要指名');
  assert.ok(!('nonsense' in prefs), '未知键必须被丢掉，不能回写');
});

test('normalizePrefs：非法快捷键回落默认值并告警', () => {
  const { prefs, warnings } = normalizePrefs({ shortcut: 'Y' });
  assert.equal(prefs.shortcut, DEFAULT_PREFS.shortcut);
  assert.equal(warnings.length, 1);
  assert.ok(warnings[0].includes('快捷键'));
});

test('normalizePrefs：布尔项按 DEFAULT_PREFS 的类型自动覆盖（新加布尔项不会「改了不生效」）', () => {
  // trayHintShown 是逻辑内部用的布尔项：**不在任何界面开关里**，但必须同样受支持
  assert.equal(typeof DEFAULT_PREFS.trayHintShown, 'boolean');
  assert.equal(normalizePrefs({ trayHintShown: true }).prefs.trayHintShown, true);
  // 反证：把布尔项的名字写错（= 未知键）必须被丢掉 + 告警，不能静默变成「设了没用」
  const bad = normalizePrefs({ trayHintShow: true });
  assert.equal('trayHintShow' in bad.prefs, false);
  assert.equal(bad.warnings.length, 1);
});

/* ---------------- 上限常量不许与服务端漂移 ---------------- */

test('★ MAX_BOOK_BYTES 必须等于服务端 Fastify 的 bodyLimit（同一判据不许写两遍还各写各的）', () => {
  const src = fs.readFileSync(path.join(REPO_ROOT, 'apps/server/src/index.ts'), 'utf8');
  const m = /bodyLimit:\s*(\d+)\s*\*\s*1024\s*\*\s*1024/.exec(src);
  assert.ok(m, '在 apps/server/src/index.ts 里没找到 `bodyLimit: N * 1024 * 1024` —— 若写法变了，请同步改这条测试');
  const serverLimit = Number(m[1]) * 1024 * 1024;
  assert.equal(
    MAX_BOOK_BYTES, serverLimit,
    `桌面端上限 ${MAX_BOOK_BYTES} 与服务端 bodyLimit ${serverLimit} 不一致 ⇒ 会出现「本地拦下/服务端却收得下」或反之`,
  );
});

/* ---------------- argv ---------------- */

test('bookFilesFromArgv：开发态 / 打包态 / 带开关 三种形态通吃', () => {
  const yes = () => true;
  // 开发态：electron . book.txt
  assert.deepEqual(bookFilesFromArgv(['C:\\e\\electron.exe', '.', 'D:\\b\\a.txt'], yes), ['D:\\b\\a.txt']);
  // 打包态（文件关联）：YueDu.exe  D:\b\b.epub
  assert.deepEqual(bookFilesFromArgv(['C:\\app\\YueDu.exe', 'D:\\b\\b.epub'], yes), ['D:\\b\\b.epub']);
  // 中间夹开关（自检/调试常用）
  assert.deepEqual(
    bookFilesFromArgv(['C:\\app\\YueDu.exe', '--remote-debugging-port=9333', 'D:\\b\\c.TXT'], yes),
    ['D:\\b\\c.TXT'],
  );
  // 多个文件 + 去重
  assert.deepEqual(bookFilesFromArgv(['x', 'a.txt', 'a.txt', 'b.epub'], yes), ['a.txt', 'b.epub']);
  // 非书文件 / 不存在 / 空
  assert.deepEqual(bookFilesFromArgv(['x', '.', 'a.docx'], yes), [], 'docx 不是本地书');
  // `#212` Step4：pdf/mobi/azw3 现在也认
  assert.deepEqual(bookFilesFromArgv(['x', '.', 'd.pdf'], yes), ['d.pdf']);
  assert.deepEqual(bookFilesFromArgv(['x', 'a.txt'], () => false), [], '文件不存在时不能假装要打开它');
  assert.deepEqual(bookFilesFromArgv([], yes), []);
  assert.deepEqual(bookFilesFromArgv(null, yes), []);
});

test('bookFilesFromArgv：`file://` 与整体带引号的路径都要认', () => {
  const yes = () => true;
  const fromUrl = bookFilesFromArgv(['x', 'file:///D:/books/%E4%B8%89%E4%BD%93.txt'], yes);
  assert.equal(fromUrl.length, 1);
  assert.ok(fromUrl[0].endsWith('三体.txt'), `URL 形态要解成真实路径，实际 ${fromUrl[0]}`);
  assert.deepEqual(bookFilesFromArgv(['x', '"D:\\b\\q.txt"'], yes), ['D:\\b\\q.txt']);
});

/* ---------------- 文件关联计划 ---------------- */

const PLAN = planFileAssoc({ exePath: 'D:\\soft\\YueDu-portable.exe', appName: '阅读 YueDu' });

test('planFileAssoc：★★ 绝不劫持 .txt/.epub 的默认打开程序', () => {
  const hijack = PLAN.install.filter((o) => /^HKCU\\Software\\Classes\\\.(txt|epub)$/i.test(o.key));
  assert.deepEqual(hijack, [], '不许写 …\\Classes\\.txt 的默认值（那是抢默认程序）');
  // 而且**没有任何** op 落在 …\Classes\.txt 这个键本身的默认值上
  assert.ok(!PLAN.install.some((o) => /Classes\\\.txt$/i.test(o.key) && (o.name === null || o.name === undefined)));
});

test('planFileAssoc：install 覆盖四类键（Applications / SupportedTypes / OpenWithProgids / ProgID）', () => {
  const keys = PLAN.install.map((o) => o.key);
  assert.ok(keys.some((k) => k === 'HKCU\\Software\\Classes\\Applications\\YueDu-portable.exe'));
  assert.ok(keys.some((k) => k.endsWith('\\SupportedTypes')));
  assert.ok(keys.some((k) => k === 'HKCU\\Software\\Classes\\.txt\\OpenWithProgids'));
  assert.ok(keys.some((k) => k === 'HKCU\\Software\\Classes\\.epub\\OpenWithProgids'));
  assert.ok(keys.some((k) => k === 'HKCU\\Software\\Classes\\.pdf\\OpenWithProgids'));
  assert.ok(keys.some((k) => k === 'HKCU\\Software\\Classes\\YueDu.txt\\shell\\open\\command'));
  assert.deepEqual(PLAN.progIds, ['YueDu.txt', 'YueDu.epub', 'YueDu.umd', 'YueDu.pdf', 'YueDu.mobi', 'YueDu.azw3']);
});

test('planFileAssoc：打开命令带引号（路径有空格才不会把参数切碎）', () => {
  assert.equal(PLAN.openCmd, '"D:\\soft\\YueDu-portable.exe" "%1"');
  for (const o of PLAN.install.filter((x) => x.key.endsWith('shell\\open\\command'))) {
    assert.equal(o.data, PLAN.openCmd);
  }
});

test('planFileAssoc：★ 卸载只拆自己搭的 —— 不删 OpenWithProgids 整键、不动别人的值', () => {
  const delKeys = PLAN.uninstall.filter((o) => o.op === 'delKey').map((o) => o.key);
  assert.ok(!delKeys.some((k) => /OpenWithProgids$/i.test(k)), 'OpenWithProgids 是共享键，只能删自己的值');
  assert.deepEqual(
    PLAN.uninstall.filter((o) => o.op === 'delValue').map((o) => `${o.key}|${o.name}`).sort(),
    [
      'HKCU\\Software\\Classes\\.azw3\\OpenWithProgids|YueDu.azw3',
      'HKCU\\Software\\Classes\\.epub\\OpenWithProgids|YueDu.epub',
      'HKCU\\Software\\Classes\\.mobi\\OpenWithProgids|YueDu.mobi',
      'HKCU\\Software\\Classes\\.pdf\\OpenWithProgids|YueDu.pdf',
      'HKCU\\Software\\Classes\\.txt\\OpenWithProgids|YueDu.txt',
      'HKCU\\Software\\Classes\\.umd\\OpenWithProgids|YueDu.umd',
    ],
  );
  // 对偶：install 写进去的每一个 OpenWithProgids 值，uninstall 都有对应的删除
  for (const add of PLAN.install.filter((o) => o.key.endsWith('OpenWithProgids'))) {
    assert.ok(
      PLAN.uninstall.some((d) => d.op === 'delValue' && d.key === add.key && d.name === add.name),
      `uninstall 漏了 ${add.key}\\${add.name}`,
    );
  }
});

test('planFileAssoc：exePath 为空要抛（宁可报错，也不写一条指向空的关联）', () => {
  assert.throws(() => planFileAssoc({ exePath: '' }), /exePath/);
});

test('regArgsFor：默认值用 /ve、命名值用 /v，且总能拿到可执行 argv', () => {
  assert.deepEqual(
    regArgsFor({ op: 'add', key: 'HKCU\\K', name: null, type: 'REG_SZ', data: 'v' }),
    ['add', 'HKCU\\K', '/ve', '/t', 'REG_SZ', '/d', 'v', '/f'],
  );
  assert.deepEqual(
    regArgsFor({ op: 'add', key: 'HKCU\\K', name: '.txt', type: 'REG_SZ', data: '' }),
    ['add', 'HKCU\\K', '/v', '.txt', '/t', 'REG_SZ', '/d', '', '/f'],
  );
  assert.deepEqual(regArgsFor({ op: 'delValue', key: 'HKCU\\K', name: 'YueDu.txt' }), ['delete', 'HKCU\\K', '/v', 'YueDu.txt', '/f']);
  assert.deepEqual(regArgsFor({ op: 'delKey', key: 'HKCU\\K' }), ['delete', 'HKCU\\K', '/f']);
  assert.throws(() => regArgsFor({ op: 'nope' }), /未知的注册表操作/);
  // 计划里每一条 op 都必须变成得出来的 argv（防空转：防止 op 形状与 regArgsFor 漂移）
  for (const op of [...PLAN.install, ...PLAN.uninstall]) {
    assert.ok(Array.isArray(regArgsFor(op)) && regArgsFor(op).length >= 3);
  }
});

/* ---------------- reg query 解析 ---------------- */

test('parseRegQueryValue：中/英两种报错文案下都不误判，成功时取到数据', () => {
  // 中文 Windows：找不到
  assert.equal(parseRegQueryValue('错误: 系统找不到指定的注册表项或值。\r\n', null), null);
  // 英文 Windows：找不到
  assert.equal(parseRegQueryValue('ERROR: The system was unable to find the specified registry key or value.\r\n', 'FriendlyAppName'), null);
  // 成功：默认值
  assert.equal(parseRegQueryValue('\r\nHKEY_CURRENT_USER\\K\r\n    (默认)    REG_SZ    hello\r\n\r\n', null), 'hello');
  // 成功：命名值（英文系统显示 (Default)）
  assert.equal(parseRegQueryValue('\r\nHKEY_CURRENT_USER\\K\r\n    (Default)    REG_SZ    x\r\n    FriendlyAppName    REG_SZ    阅读 YueDu\r\n\r\n', 'FriendlyAppName'), '阅读 YueDu');
  assert.equal(parseRegQueryValue('    (默认)    REG_SZ    \r\n', null), '', '空数据要返回空串，不能当成「没找到」');
});

/* ---------------- 托盘菜单 ---------------- */

test('trayMenuSpec：文案跟着窗口可见状态变，退出永远在最后', () => {
  const shown = trayMenuSpec({ windowVisible: true });
  const hidden = trayMenuSpec({ windowVisible: false });
  assert.equal(shown[0].label, '隐藏主窗口');
  assert.equal(hidden[0].label, '显示主窗口');
  assert.equal(shown[shown.length - 1].id, 'quit');
  assert.equal(hidden[hidden.length - 1].id, 'quit');
  assert.equal(shown.filter((i) => i.type === 'separator').length, 2);
});

test('trayMenuSpec：快捷键没抢到时，托盘上直接挂一条（不能只写日志）', () => {
  const bad = trayMenuSpec({ windowVisible: true, shortcutEnabled: true, shortcutOk: false, shortcut: 'Control+Shift+Y' });
  const warn = bad.find((i) => i.id === 'shortcut-broken');
  assert.ok(warn, '注册失败必须在托盘菜单里可见');
  assert.match(warn.label, /Control\+Shift\+Y/);
  assert.equal(warn.enabled, false);

  assert.equal(trayMenuSpec({ windowVisible: true, shortcutEnabled: true, shortcutOk: true }).some((i) => i.id === 'shortcut-broken'), false);
  assert.equal(trayMenuSpec({ windowVisible: true, shortcutEnabled: false, shortcutOk: false }).some((i) => i.id === 'shortcut-broken'), false, '用户主动关掉的快捷键不是故障');
});

/* ---------------- `#347` 导入链接协议（唤起 yuedu:// / legado://） ---------------- */

test('isImportSchemeUrl：只认 yuedu:// 与 legado://（大小写不敏感），别把 http 当深链', () => {
  for (const u of [
    'yuedu://import/bookSource?src=https%3A%2F%2Fx.com%2Fa.json',
    'legado://import/rssSource?src=https%3A%2F%2Fx.com%2Fb.json',
    'YUEDU://booksource/importonline?src=u',
    'legado://replace/importonline?src=u',
  ]) {
    assert.equal(isImportSchemeUrl(u), true, `${u} 应被认作深链`);
  }
  for (const u of ['https://x.com/a.json', 'file:///D:/a.txt', 'yuedu:/x', 'x-yuedu://a', '', null, undefined, 42]) {
    assert.equal(isImportSchemeUrl(u), false, `${String(u)} 不应被认作深链`);
  }
});

test('schemeUrlsFromArgv：从 argv 挑出深链（剥离 Windows 偶发包裹的引号），跳过开关', () => {
  const argv = [
    'C://App//YueDu.exe',
    '--remote-debugging-port=9333',
    'yuedu://import/bookSource?src=https%3A%2F%2Fx.com%2Fa.json',
    '"legado://import/rssSource?src=https%3A%2F%2Fx.com%2Fb.json"',
    'D://books//三体.epub',
  ];
  const urls = schemeUrlsFromArgv(argv);
  assert.deepEqual(urls, [
    'yuedu://import/bookSource?src=https%3A%2F%2Fx.com%2Fa.json',
    'legado://import/rssSource?src=https%3A%2F%2Fx.com%2Fb.json',
  ]);
  assert.deepEqual(schemeUrlsFromArgv([]), []);
  assert.deepEqual(schemeUrlsFromArgv(null), []);
  // 去重（同一 URL 出现两次只交一次），顺序按首次出现
  assert.deepEqual(schemeUrlsFromArgv(['yuedu://a', 'yuedu://a', 'yuedu://b']), ['yuedu://a', 'yuedu://b']);
});

test('planProtocolAssoc：两个 scheme 各写 4 条，**必须**含判据值 URL Protocol', () => {
  const plan = planProtocolAssoc({ exePath: 'C://App//YueDu.exe', appName: '阅读 YueDu' });
  assert.deepEqual(plan.schemes, ['yuedu', 'legado'], '两 scheme 等价（Manifest 406-407）');
  assert.equal(plan.install.length, 8, '2 scheme × 4 条');
  assert.equal(plan.uninstall.length, 2);

  for (const scheme of ['yuedu', 'legado']) {
    const key = `HKCU\\Software\\Classes\\${scheme}`;
    const proto = plan.install.find((o) => o.key === key && o.name === 'URL Protocol');
    assert.ok(proto, `缺 URL Protocol ⇒ Windows 不认为这是协议处理器（本项根因）`);
    assert.equal(proto.type, 'REG_SZ');
    assert.equal(proto.data, '', 'URL Protocol 用空串即可，但不能没有');
    const cmd = plan.install.find((o) => o.key === `${key}\\shell\\open\\command`);
    assert.equal(cmd?.data, '"C://App//YueDu.exe" "%1"', '%1 的引号必须有（URL 含 & 会被切碎）');
    assert.ok(plan.install.some((o) => o.key === `${key}\\DefaultIcon`));
    assert.ok(plan.install.some((o) => o.key === key && o.name === null), '键的默认值=友好名');
  }
  // 卸载只拆自己搭的（整棵 scheme 子树）
  assert.deepEqual(plan.uninstall.map((o) => o.key), ['HKCU\\Software\\Classes\\yuedu', 'HKCU\\Software\\Classes\\legado']);
  assert.throws(() => planProtocolAssoc({ exePath: '' }), /exePath/);
});

test('planProtocolAssoc 与 planFileAssoc 写入的键**互不相交**（别把两者合并）', () => {
  const proto = planProtocolAssoc({ exePath: 'C://App//YueDu.exe' });
  const file = planFileAssoc({ exePath: 'C://App//YueDu.exe' });
  const pKeys = new Set(proto.install.map((o) => o.key));
  const fKeys = new Set(file.install.map((o) => o.key));
  for (const k of pKeys) assert.equal(fKeys.has(k), false, `协议键 ${k} 不应出现在文件关联计划里`);
  // scheme 名不能与「扩展名 ProgID」撞：Classes\yuedu 走的是 scheme，Classes\YueDu.txt 走的是 ProgID
  assert.equal([...fKeys].some((k) => /\\yuedu$/.test(k)), false);
});

test('regArgsFor 能吃下协议计划的每一条 op（与文件关联共用同一套 reg.exe argv）', () => {
  const plan = planProtocolAssoc({ exePath: 'C://App//YueDu.exe' });
  for (const op of [...plan.install, ...plan.uninstall]) {
    const a = regArgsFor(op);
    assert.ok(Array.isArray(a) && a.length > 0, `${op.op} ${op.key} 应能转成 argv`);
    assert.equal(a[a.length - 1], '/f');
  }
});

/* ---------------- 桌面朗读歌词（纯判定） ---------------- */

test('歌词默认关：首次不弹置顶窗；外观字段有安全默认值', () => {
  const { prefs } = normalizePrefs({});
  assert.equal(prefs.lyricsEnabled, false, '默认必须是关（系统级置顶窗的打扰更大）');
  assert.equal(prefs.lyricsFontSize, 22);
  assert.equal(prefs.lyricsTextColor, '#F2F2F2');
  assert.equal(prefs.lyricsReadColor, '#5B8DEF');
  assert.equal(prefs.lyricsBgOpacity, 0.72);
  assert.equal(prefs.lyricsShowNeighbors, true);
  assert.equal(prefs.lyricsX, null);
  assert.equal(prefs.lyricsY, null);
});

test('歌词外观归一：字号超出 14~40 回落默认、颜色只收 #RRGGBB、透明度只收 0~1、坐标取整/null', () => {
  const { prefs, warnings } = normalizePrefs({
    lyricsFontSize: 99,
    lyricsTextColor: 'red',
    lyricsReadColor: '#5b8def',
    lyricsBgOpacity: 2,
    lyricsX: 12.6,
    lyricsY: 'oops',
  });
  assert.equal(prefs.lyricsFontSize, 22, '超出范围回落默认并告警（与其它坏值同一口径）');
  assert.equal(prefs.lyricsTextColor, '#F2F2F2', '非法颜色回落默认');
  assert.equal(prefs.lyricsReadColor, '#5B8DEF', '合法颜色统一大写');
  assert.equal(prefs.lyricsBgOpacity, 0.72, '超出 0~1 回落默认');
  assert.equal(prefs.lyricsX, 13, '坐标取整');
  assert.equal(prefs.lyricsY, null);
  assert.ok(warnings.length >= 4, `非法值必须留告警，不静默：${JSON.stringify(warnings)}`);
  // 边界内的合法值要原样留下（12.6 已经是合法数字；再验一个正常值）
  const ok = normalizePrefs({ lyricsFontSize: 30, lyricsBgOpacity: 0.35 }).prefs;
  assert.equal(ok.lyricsFontSize, 30);
  assert.equal(ok.lyricsBgOpacity, 0.35);
  assert.equal(ok.lyricsTextColor, '#F2F2F2');
});

test('★ 2026-11-08 浮条外观/拖动：背景色只收 #RRGGBB、拖动锁定只收 boolean、下限与 Web 共用一份', () => {
  const { prefs } = normalizePrefs({});
  assert.equal(prefs.lyricsBgColor, '#0C0E12', '背景色有安全默认值');
  assert.equal(prefs.lyricsDragLocked, false, '默认不锁定拖动');
  assert.deepEqual(lib.FLOAT_MIN_SIZE, { width: 180, height: 120 }, '与 apps/desktop/float-geometry.json 一致（Web 端小窗同值）');
  // 浮条设置面板写入：合法值留、非法值回落
  const ok = normalizePrefs({ lyricsBgColor: '#1b1b1f', lyricsDragLocked: true }).prefs;
  assert.equal(ok.lyricsBgColor, '#1B1B1F', '合法颜色统一大写');
  assert.equal(ok.lyricsDragLocked, true);
  const bad = normalizePrefs({ lyricsBgColor: '#fff', lyricsDragLocked: 'yes' }).prefs;
  assert.equal(bad.lyricsBgColor, '#0C0E12');
  assert.equal(bad.lyricsDragLocked, false);
});

test('★ 2026-11-09 小窗顶部热区：高度唯一真源 float-geometry.json（Web/桌面不再各写 44 与 48）', () => {
  const geo = JSON.parse(fs.readFileSync(path.join(HERE, '..', 'float-geometry.json'), 'utf8'));
  assert.equal(lib.FLOAT_HEAD_ZONE_H, geo.headZoneHeight, '桌面主进程从 json 读热区高度');
  const shared = fs.readFileSync(path.join(REPO_ROOT, 'apps/web/src/components/reader-float-shared.ts'), 'utf8');
  assert.match(shared, /DOCK_REVEAL_H[^=]*=\s*floatGeometry\.headZoneHeight/, 'Web 阈值也从同一 json 派生');
  const overlay = fs.readFileSync(path.join(REPO_ROOT, 'apps/web/src/components/ReaderOverlay.vue'), 'utf8');
  assert.match(overlay, /smallHeadHover\.value = e\.clientY <= DOCK_REVEAL_H/, '小窗热区按 Y 判定要用共享常量');
  assert.ok(!/clientY <= 44/.test(overlay), '不能残留写死的 44');
  const main = fs.readFileSync(path.join(HERE, '..', 'main.js'), 'utf8');
  assert.match(main, /min-height: \$\{lib\.FLOAT_HEAD_ZONE_H\}px/, '桌面注入的标题栏最小高度 = 热区高度');
  assert.ok(!/padding-top: 8px/.test(main), '不再靠 8px padding 迁就 44，避免三处数字漂移');
  // 按钮高度带必须整条落在热区里：标题栏上下 padding 12 + 按钮 24 = 48 ≤ 热区高度
  assert.match(overlay, /\.se-head \{[\s\S]*?padding: 12px 16px;/, '标题栏上下 padding 仍是 12px');
  const navRule = overlay.match(/\.se-mask\.rd-small \.rd-small-navbtn \{[\s\S]*?\}/)?.[0] || '';
  assert.match(navRule, /height: 24px;/, '小窗导航按钮高 24px');
  const btnBand = 12 * 2 + 24;
  assert.ok(btnBand <= lib.FLOAT_HEAD_ZONE_H, `按钮高度带 ${btnBand}px 必须 ≤ 热区 ${lib.FLOAT_HEAD_ZONE_H}px`);
  // 拖动区会吞鼠标事件 ⇒ 所有按钮/输入必须显式 no-drag（否则又会出现「点不到」）
  assert.match(main, /rd-head-dock button,[\s\S]*?-webkit-app-region: no-drag;/);
});

test('★ 2026-11-09 桌面歌词窗：长句换行 / 同色系前后句 / 章节按钮 / 首帧可点', () => {
  const html = fs.readFileSync(path.join(HERE, '..', 'lyrics.html'), 'utf8');
  const js = fs.readFileSync(path.join(HERE, '..', 'lyrics.js'), 'utf8');
  // ① 长句按容器宽换行（对齐 Web：white-space normal + overflow-wrap）
  const lyLineRule = html.match(/\.ly-line\s*\{[\s\S]*?\}/)?.[0] || '';
  assert.match(lyLineRule, /white-space: normal;/);
  assert.match(lyLineRule, /overflow-wrap: anywhere;/);
  assert.ok(!/text-overflow: ellipsis/.test(lyLineRule), '歌词行不能再靠省略号截断（条形档的 .bar-row 不受影响）');
  // ② 前后句颜色由 --ly-text 现算的同色系降透明度（不再写死深灰）
  assert.match(html, /\.ly-prev, \.ly-next\s*\{[\s\S]*?color: var\(--ly-dim\);/);
  assert.match(js, /setProperty\('--ly-dim', textRgba\(prefs\.textColor, 0\.55\)\)/);
  // ③ 控制条有上一章 / 下一章
  assert.match(html, /data-cmd="chapterPrev"/);
  assert.match(html, /data-cmd="chapterNext"/);
  // ④ 首帧即可点：不再等 hover 才打开 pointer-events
  assert.match(html, /\.ly-actions\s*\{[\s\S]*?pointer-events: auto;/);
  // 换行后按真实内容高度请求改窗
  assert.match(js, /window\.yueduLyrics\.fitHeight\(/);
});

test('normalizeLyricsState：IPC 另一头是网页上下文 ⇒ 字段逐个白名单，进度夹进当前句长度', () => {
  const s = lib.normalizeLyricsState({
    active: true, playing: true, paused: false, index: 3.4, innerPos: 999,
    prev: '上', current: '当前句', next: '下', extra: 'ignored',
  });
  assert.equal(s.index, 3);
  assert.equal(s.innerPos, '当前句'.length, 'innerPos 不许超过当前句长度');
  assert.equal(s.hasContent, true);
  assert.deepEqual(Object.keys(s).sort(), ['active', 'current', 'hasContent', 'index', 'innerPos', 'next', 'paused', 'playing', 'prev']);
  assert.equal(s.extra, undefined);
  // 垃圾输入 ⇒ 全零结构，不抛
  const empty = lib.normalizeLyricsState(null);
  assert.equal(empty.hasContent, false);
  assert.equal(empty.current, '');
  assert.equal(empty.active, false);
});

test('★ lyricsShouldShow：单一出口——开关 / 朗读中 / 非暂停 / 有内容 / 未锁屏，缺一不可（不再要求主窗失焦）', () => {
  const base = { enabled: true, active: true, playing: true, hasContent: true, screenLocked: false };
  assert.equal(lib.lyricsShouldShow(base), true);
  for (const key of ['enabled', 'active', 'playing', 'hasContent']) {
    assert.equal(lib.lyricsShouldShow({ ...base, [key]: false }), false, `${key}=false 必须隐藏`);
  }
  // 用户 2026-11-08 拍板：歌词窗是浮条的一种模式，用户主动开启 ⇒ 主窗有焦点也显示
  assert.equal(lib.lyricsShouldShow({ ...base, focused: true }), true, '主窗有焦点仍显示（开关是用户主动开的）');
  assert.equal(lib.lyricsShouldShow({ ...base, screenLocked: true }), false, '锁屏/休眠必须隐藏');
  // B18：小窗模式（两档都算）也不弹（同一内容有两份投影）
  assert.equal(lib.lyricsShouldShow({ ...base, small: true }), false, '小窗模式必须隐藏桌面歌词');
  assert.equal(lib.lyricsShouldShow({ ...base, small: false }), true);
  assert.equal(lib.lyricsShouldShow(null), false);
});

test('★ lyricsWindowHeight：高度 = 三行文字 + 上下 padding，随字号变化（删掉固定 180 的过高窗）', () => {
  // F=22 默认字号：ceil(0.84×22)=19(前) + ceil(1.35×22)=30(当) + 19(后) + 18(padding) + 2(亚像素) = 88
  assert.equal(lib.lyricsWindowHeight(22, true), 88);
  // 字号变大 ⇒ 高度变大（能装下三行）
  assert.equal(lib.lyricsWindowHeight(30, true), Math.ceil(30 * 0.84) * 2 + Math.ceil(30 * 1.35) + 20);
  // 字号变小 ⇒ 高度变小
  assert.ok(lib.lyricsWindowHeight(14, true) < lib.lyricsWindowHeight(22, true));
  // 不要前后句时只有当前行
  assert.equal(lib.lyricsWindowHeight(22, false), Math.ceil(22 * 1.35) + 20);
  // 任何字号都必须容得下三行（ceil 保证不截字）
  for (const f of [14, 18, 22, 26, 30, 36, 40]) {
    const h = lib.lyricsWindowHeight(f, true);
    assert.ok(h >= Math.ceil(f * 1.35) + Math.ceil(f * 0.84) * 2 + 18, `字号 ${f} 高度不足`);
  }
});

test('lyricsBoundsFromPrefs：默认底部居中留 72px；高度按字号自动算；多显示器/分辨率变化时夹回工作区', () => {
  const wa = { x: 100, y: 50, width: 1280, height: 800 };
  const d = lib.lyricsBoundsFromPrefs({ lyricsX: null, lyricsY: null }, wa);
  assert.deepEqual(d, { x: 100 + 280, y: 50 + 800 - 88 - 72, width: 720, height: 88 });
  // 字号 30 ⇒ 同一位置但更高
  const big = lib.lyricsBoundsFromPrefs({ lyricsX: null, lyricsY: null, lyricsFontSize: 30 }, wa);
  assert.equal(big.height, lib.lyricsWindowHeight(30, true));
  // 坐标落在副屏（已拔掉）⇒ 夹回主屏内，不许整窗跑到屏幕外
  const off = lib.lyricsBoundsFromPrefs({ lyricsX: 5000, lyricsY: -300 }, wa);
  assert.equal(off.x, 100 + (1280 - 720));
  assert.equal(off.y, 50);
  assert.deepEqual(lib.clampLyricsBounds({ x: 0, y: 0, width: 720, height: 180 }, wa), { x: 100, y: 50, width: 720, height: 180 });
});

test('★ B18 smallBoundsFromPrefs：两档默认尺寸分别居中（小窗常规 420×320 / 迷你 240×180），记录互不串档', () => {
  const wa = { x: 100, y: 50, width: 1280, height: 800 };
  // 常规档：取 smallX/Y/W/H，默认 420×320
  assert.deepEqual(lib.smallBoundsFromPrefs({}, wa, 'regular'), {
    x: 100 + (1280 - 420) / 2, y: 50 + (800 - 320) / 2, width: 420, height: 320,
  });
  // 迷你档：取 miniX/Y/W/H，默认 240×180
  assert.deepEqual(lib.smallBoundsFromPrefs({}, wa, 'mini'), {
    x: 100 + (1280 - 240) / 2, y: 50 + (800 - 180) / 2, width: 240, height: 180,
  });
  // 各档记录值生效且不串档
  assert.deepEqual(lib.smallBoundsFromPrefs({ smallX: 300, smallY: 200, smallW: 460, smallH: 340, miniX: 900, miniY: 500 }, wa, 'regular'), {
    x: 300, y: 200, width: 460, height: 340,
  });
  assert.deepEqual(lib.smallBoundsFromPrefs({ smallX: 300, smallY: 200, miniX: 700, miniY: 400, miniW: 300, miniH: 200 }, wa, 'mini'), {
    x: 700, y: 400, width: 300, height: 200,
  });
  // 越界坐标夹回；小于下限（FLOAT_MIN_SIZE 180×120）的尺寸被抬回下限
  // ★ 2026-11-08：下限不再等于该档默认尺寸 —— 常规档记录 300×200 原样保留（旧实现会抬回 420×320）
  assert.deepEqual(lib.smallBoundsFromPrefs({ smallX: 5000, smallY: -500, smallW: 300, smallH: 200 }, wa, 'regular'), {
    x: 100 + 1280 - 300, y: 50, width: 300, height: 200,
  });
  assert.deepEqual(lib.smallBoundsFromPrefs({ miniX: 5000, miniY: -500, miniW: 120, miniH: 90 }, wa, 'mini'), {
    x: 100 + 1280 - 180, y: 50, width: 180, height: 120,
  });
});

test('normalizePrefs：两档小窗几何只收合法数字，坏值回落 null 并告警', () => {
  const ok = normalizePrefs({ smallX: 12.6, smallY: null, smallW: 460, smallH: 340, miniX: 13.4, miniW: 320, miniH: 240 });
  assert.equal(ok.prefs.smallX, 13);
  assert.equal(ok.prefs.smallY, null);
  assert.equal(ok.prefs.smallW, 460);
  assert.equal(ok.prefs.smallH, 340);
  assert.equal(ok.prefs.miniX, 13);
  assert.equal(ok.prefs.miniW, 320);
  assert.equal(ok.prefs.miniH, 240);
  assert.equal(ok.warnings.length, 0);

  // 两档下限统一为 FLOAT_MIN_SIZE（180×120，见 apps/desktop/float-geometry.json）
  // ★ 2026-11-08：400×320 不再算非法 —— 用户可以把小窗手动缩到 180×120
  const bad = normalizePrefs({ smallW: 170, smallH: 'x', miniW: 100, miniH: 'x' });
  assert.equal(bad.prefs.smallW, null);
  assert.equal(bad.prefs.smallH, null);
  assert.equal(bad.prefs.miniW, null);
  assert.equal(bad.prefs.miniH, null);
  assert.equal(bad.warnings.length, 4);
  assert.ok(bad.warnings.some((w) => w.includes('smallW')));
  assert.ok(bad.warnings.some((w) => w.includes('smallH')));
  assert.ok(bad.warnings.some((w) => w.includes('miniW')));
  assert.ok(bad.warnings.some((w) => w.includes('miniH')));
});

test('★ B18 条形档：默认宽 920（与阅读面板同宽）高 140、底部居中；记录值优先且夹回工作区', () => {
  const wa = { x: 100, y: 50, width: 1280, height: 800 };
  const d = lib.barBoundsFromPrefs({}, wa, 920);
  assert.deepEqual(d, {
    x: 100 + (1280 - 920) / 2,
    y: 50 + 800 - 140 - 72,
    width: 920,
    height: 140,
  });
  // 主窗更窄时按主窗内容宽度（不超过 920）
  assert.equal(lib.barBoundsFromPrefs({}, wa, 700).width, 700);
  // 用户记录值优先
  assert.deepEqual(lib.barBoundsFromPrefs({ barX: 300, barY: 200, barW: 1000, barH: 160 }, wa, 920), {
    x: 300, y: 200, width: 1000, height: 160,
  });
  // 越界夹回；小于条形档下限被抬回
  const clamped = lib.barBoundsFromPrefs({ barX: 5000, barY: -500, barW: 200, barH: 60 }, wa, 920);
  assert.equal(clamped.width, 320);
  assert.equal(clamped.height, 100);
  assert.equal(clamped.x, 100 + 1280 - 320);
  assert.equal(clamped.y, 50);
  assert.equal(lib.smallSizeForTier('bar').width, lib.SMALL_BAR_SIZE.width);
});

test('★ normalizeBarReadingState：正文行去空/截断/夹取，坏值不抛错', () => {
  const s = lib.normalizeBarReadingState({
    title: '第一章', chapterLabel: '1/10',
    lines: ['  第一行  ', '', 42, 'x'.repeat(400), '第二行'],
    index: 99,
  });
  assert.deepEqual(s.lines, ['  第一行  ', 'x'.repeat(300), '第二行']);
  assert.equal(s.index, 2, '越界 index 夹到最后一行');
  assert.equal(s.total, 3);
  const empty = lib.normalizeBarReadingState(null);
  assert.deepEqual(empty.lines, []);
  assert.equal(empty.index, 0);
});

test('normalizePrefs：条形档速度 / 穿透 / 几何归一', () => {
  const ok = normalizePrefs({ barSpeed: 3, barClickThrough: false, barX: 10.4, barW: 1000, barH: 150 });
  assert.equal(ok.prefs.barSpeed, 3);
  assert.equal(ok.prefs.barClickThrough, false);
  assert.equal(ok.prefs.barX, 10);
  assert.equal(ok.prefs.barW, 1000);
  assert.equal(ok.prefs.barH, 150);
  const bad = normalizePrefs({ barSpeed: 9, barClickThrough: 'yes', barW: 100, barH: 'x' });
  assert.equal(bad.prefs.barSpeed, lib.DEFAULT_PREFS.barSpeed);
  assert.equal(bad.prefs.barClickThrough, lib.DEFAULT_PREFS.barClickThrough);
  assert.equal(bad.prefs.barW, null);
  assert.equal(bad.prefs.barH, null);
  assert.ok(bad.warnings.some((w) => w.includes('barSpeed')));
  assert.ok(bad.warnings.some((w) => w.includes('barClickThrough')));
});

/* ---------------- 桌面歌词开关优先级链（env > 旗标 > 偏好 > 默认） ---------------- */

test('★ 歌词优先级①：环境变量最高——0 压过 lyrics-on.txt 与偏好开，1 压过 lyrics-off.txt', () => {
  const on = lib.resolveLyricsEnabled({ envRaw: '1', flagOn: false, flagOff: true, prefsEnabled: false });
  assert.equal(on.enabled, true);
  assert.equal(on.source, 'env');
  assert.equal(on.forced, true);
  const off = lib.resolveLyricsEnabled({ envRaw: '0', flagOn: true, flagOff: false, prefsEnabled: true });
  assert.equal(off.enabled, false);
  assert.equal(off.source, 'env');
  // 大小写/同义词也认；拼错/空串视为未设置，不猜
  assert.equal(lib.parseLyricsEnv(' OFF '), false);
  assert.equal(lib.parseLyricsEnv('Enabled'), true);
  assert.equal(lib.parseLyricsEnv(''), null);
  assert.equal(lib.parseLyricsEnv('yyds'), null);
});

test('★ 歌词优先级②：没有环境变量时，旗标文件压过偏好；两个旗标同时存在按关闭', () => {
  const flagOff = lib.resolveLyricsEnabled({ envRaw: '', flagOff: true, flagOn: false, prefsEnabled: true });
  assert.equal(flagOff.enabled, false, 'lyrics-off.txt 必须压过设置页的「开」');
  assert.equal(flagOff.source, 'flag');
  assert.equal(flagOff.forced, true);
  const flagOn = lib.resolveLyricsEnabled({ envRaw: undefined, flagOff: false, flagOn: true, prefsEnabled: false });
  assert.equal(flagOn.enabled, true, 'lyrics-on.txt 必须压过设置页的「关」');
  assert.equal(flagOn.source, 'flag');
  const both = lib.resolveLyricsEnabled({ flagOff: true, flagOn: true, prefsEnabled: true });
  assert.equal(both.enabled, false, '冲突时按关闭');
  assert.equal(both.conflict, true);
});

test('★ 歌词优先级③④：无外部配置时才看偏好；偏好也没有（或关）⇒ 默认 false', () => {
  const prefsOn = lib.resolveLyricsEnabled({ flagOff: false, flagOn: false, prefsEnabled: true });
  assert.equal(prefsOn.enabled, true);
  assert.equal(prefsOn.source, 'prefs');
  assert.equal(prefsOn.forced, false);
  const dflt = lib.resolveLyricsEnabled({});
  assert.equal(dflt.enabled, false);
  assert.equal(dflt.source, 'default');
  assert.equal(dflt.forced, false);
  // 文件名的约定要稳定（便携启动器与文档都按这两个名字）
  assert.equal(lib.LYRICS_FLAG_FILES.off, 'lyrics-off.txt');
  assert.equal(lib.LYRICS_FLAG_FILES.on, 'lyrics-on.txt');
});


