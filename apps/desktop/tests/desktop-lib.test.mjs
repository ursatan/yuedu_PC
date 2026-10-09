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
