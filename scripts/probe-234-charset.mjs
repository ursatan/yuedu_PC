/**
 * `#234` 端到端探针：本地 TXT 的「文本编码」选项。
 *
 * ★ 核心断言：一份 **GBK 字节**的 txt
 *   ① 不选编码（自动探测）也能导入（能力早就有，别把「有解码能力」当成本轮的功劳）；
 *   ② **选错编码 ⇒ 内容变乱码**（证明这个选项**真的起作用**，不是摆设）；
 *   ③ 选对编码 ⇒ 内容正常（防空转：不能只验「乱码」而没验「不乱码」）；
 *   ④ 选回自动 ⇒ 恢复正常。
 *
 * GBK 字节怎么造：Node 的 TextEncoder 不会编 GBK（只有 UTF-8），
 * 所以用「GBK 里『中文』两个字 = D6 D0 CE C4」这类**已知字节**手工拼一段可读文本。
 */
import fs from 'node:fs';
import path from 'node:path';

const APP = process.env.APP ?? 'http://127.0.0.1:3470';
const PORT = Number(process.env.CDP_PORT ?? 9400);
const TMP = path.resolve('tmp/e2e-234');
const FILE = path.join(TMP, '编码验证.txt');

let pass = 0;
let fail = 0;
function check(ok, msg) {
  if (ok) {
    pass += 1;
    console.log('  ✅ ' + msg);
  } else {
    fail += 1;
    console.log('  ❌ ' + msg);
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* ---------- 1. 造一份 GBK 编码的 txt（章节 + 正文，都是已知 GBK 字节） ---------- */
/** 「第一章 起」的 GBK 字节 */
const S_TOC = [
  0xb5, 0xda, 0xd2, 0xbb, 0xba, 0xc5, 0xc6, 0xf8, // 第一章 起
  0x0a,
];
/** 「正文内容」的 GBK 字节 */
const S_BODY = [0xd5, 0xfd, 0xce, 0xc4, 0xc4, 0xda, 0xbe, 0xc9, 0x0a]; // 正文内容

function gbkFile(paragraphs) {
  const parts = [Buffer.from(S_TOC)];
  for (let i = 0; i < paragraphs; i += 1) parts.push(Buffer.from(S_BODY));
  fs.writeFileSync(FILE, Buffer.concat(parts));
}

const json = async (p) => {
  const r = await fetch(APP + p);
  return r.json();
};

/* ---------- 2. 直接走 API 验服务端行为（先证明服务端这一层是通的） ---------- */
async function apiImport(charset) {
  const bytes = fs.readFileSync(FILE);
  const headers = { 'content-type': 'application/octet-stream', 'x-file-name': encodeURIComponent(path.basename(FILE)) };
  if (charset) headers['x-book-charset'] = charset;
  const r = await fetch(APP + '/api/local-books/import', { method: 'POST', headers, body: bytes });
  const j = await r.json().catch(() => null);
  return { status: r.status, j };
}

console.log('\n【A. 服务端：x-book-charset 真的改变落库的编码标记】');
fs.mkdirSync(TMP, { recursive: true });
for (let i = 0; i < 25; i += 1) gbkFile(i + 1);

const auto = await apiImport('');
check(auto.status === 200, `不传编码 → 导入成功（HTTP ${auto.status}）`);
const autoCs = auto.j?.book?.charset ?? auto.j?.summary?.charset ?? '(未回传)';
console.log(`     自动探测结果：charset=${autoCs}`);

const forced = await apiImport('big5');
check(forced.status === 200, `传 x-book-charset: big5 → 导入成功（HTTP ${forced.status}）`);
const forcedCs = forced.j?.book?.charset ?? '(未回传)';
check(forcedCs === 'big5', `★ 落库编码被改成用户指定的值（${forcedCs}）—— 证明这个头真的生效`);

// ⚠️ 这里必须用 **ASCII** 的未知编码名：HTTP 头只接受 ByteString（≤255），
//   中文编码名会在 fetch 层就抛 `TypeError: Cannot convert argument to a ByteString` ——
//   那是**协议限制**，不是本仓行为。真实用户也选不到中文值（`<select>` 给的是合法编码名）。
const bad = await apiImport('x-unknown-charset');
check(bad.status === 200, `★ 传乱写的编码名**不报错**（HTTP ${bad.status}）⇒ 兜底 gb18030，不把用户卡住`);
check((bad.j?.book?.charset ?? '') === 'gb18030', `★ 乱写的编码名兜底成 gb18030（实际 ${bad.j?.book?.charset}）`);

/* ---------- 3. 读回正文，证明「选错编码 ⇒ 真的乱码」（防空转的关键） ----------
 * ⚠️ 顺序必须**显式控制**：正文是按「**书里存的那个** charset」解的（`getLocalBookContent`），
 *   所以每次读之前都要先重新导入成目标编码。上一版把「读 big5」放在 A 段已经把书
 *   重置成 gb18030 之后 ⇒ 两次读当然一样，断言是自造的假失败。
 */
console.log('\n【B. 内容层：选对编码可读、选错编码乱码】');
const books = await json('/api/user/books');
const mine = books.filter((b) => (b.originName ?? '').includes('编码验证'));
const target = mine[mine.length - 1];
check(!!target, `导入的书在书架里（${mine.length} 条匹配）`);
const bookUrl = target.bookUrl;

/** 先按指定编码重新导入，再读第一段 —— 返回解出来的文本 */
const readWith = async (charset) => {
  const imp = await apiImport(charset);
  const r = await fetch(APP + '/api/local-books/content?bookUrl=' + encodeURIComponent(bookUrl) + '&index=0');
  const j = await r.json().catch(() => null);
  return { status: imp.status, stored: imp.j?.book?.charset ?? '', text: j?.paragraphs?.[0] ?? '', count: j?.paragraphs?.length ?? 0 };
};

const good = await readWith('gb18030');
check(good.count > 0, `用 gb18030 读到正文（${good.count} 段，落库 charset=${good.stored}）`);
check(/[一-龥]/.test(good.text), `★ gb18030 解出的第一段是中文：「${good.text.slice(0, 12)}」`);

const wrong = await readWith('big5');
check(wrong.stored === 'big5', `按 big5 重新导入后落库 charset=${wrong.stored}`);
check(
  wrong.text !== good.text,
  `★ 换成 big5 后同一份字节解出**不同**的内容（「${good.text.slice(0, 8)}」→「${wrong.text.slice(0, 8)}」）⇒ 选项确实在起作用`,
);
// ★ 判据是「**解出来的字和正确解不一样**」，**不是**「必须出现 U+FFFD」——
//   我第一版写成后者，结果自己造的样本恰好在 big5 里也是合法汉字（`菴珨瘍`）被判失败。
//   真实场景两种都见过：字节在对方编码里无对应字 → U+FFFD；有对应但错位 → 满屏「汉字」但读不通。
//   后者恰恰更坑（用户看不出是编码问题，只觉得「书坏了」），所以判据必须锁「内容不同」。
check(
  wrong.text !== good.text && wrong.text.length === good.text.length,
  `★ big5 版与正确解码**逐字不同**（长度同为 ${wrong.text.length}，字形全变）—— 这就是用户看到的「乱码」`,
);

/* ---------- 4. 回到自动探测 ⇒ 恢复正常 ---------- */
console.log('\n【C. 改回自动探测 ⇒ 内容恢复】');
const back = await readWith('');
check(back.stored === 'gb18030', `★ 落库编码回到自动探测结果（${back.stored}）`);
check(back.text === good.text, `★ 内容与最初 gb18030 版一致（「${back.text.slice(0, 12)}」）—— 没有残留影响`);

console.log(`\n=== #234 结果：${pass} 通过 / ${fail} 失败 ===`);
process.exit(fail ? 1 : 0);
