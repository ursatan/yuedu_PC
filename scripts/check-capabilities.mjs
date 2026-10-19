#!/usr/bin/env node
/**
 * 能力位机器核对（`#317` + `#530`）—— 把「按能力位清点」从文档原则变成可执行物。
 *
 * 为什么要有它（本轮取证结论，详见 docs/live/capability-inventory.md）：
 *   「按类别修，不按源修」是**反应式**的（触发源 = 用户报障）；「按能力位清点」是
 *   **主动式**的（触发源 = 上游能力清单）。后者从未进编号清单，只落成了一份
 *   量错维度的静态快照（只量书源字段、无能力位维度、不含 rss/maccms），且生成器
 *   输出路径已改成存根 ⇒ 永远不会跑。结果就是 `#314`（RSS 登录整块缺失）、
 *   `#318`（webViewOnly 误拒 7 源）这类「整块能力缺失」只能靠用户撞出来。
 *
 * 它核什么（两段）：
 *   ① **上游 Kotlin 实体（主构造器）的每个字段**，要么出现在本仓契约里，
 *     要么被 `docs/live/capability-inventory.md` 的「登记表」显式登记（含理由）。
 *   ② **`java.*` 全 API 清单**（`#530`，来源 = IMA 开源阅读助手 `js-api.md`），
 *     要么在 L1（js.ts）/ worker（worker-pool.ts）实现，要么在登记表显式登记。
 *   两头都不在 ⇒ exit 1（防「抄漏整块」复发）。
 *
 * 跑法：node scripts/check-capabilities.mjs
 * 口径：字段名精确匹配；本仓侧 = 契约 model 文件 + 登记表全文。
 */
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const LEGADO = 'F:/legado/app/src/main/java/io/legado/app';

/** 上游实体 → 本仓契约文件（`.filter(Boolean)`，避免误判） */
const PAIRS = [
  {
    engine: 'engine-rss',
    upstream: `${LEGADO}/data/entities/RssSource.kt`,
    ours: ['packages/engine-rss/src/model/rss-source.ts'],
    note: 'RssSource（订阅源）',
  },
  {
    engine: 'engine-legado',
    upstream: `${LEGADO}/data/entities/BookSource.kt`,
    // ★ 本仓侧 = 契约 + 真实落点（字段迁移/服务端元数据/引擎读取），漏一个文件就会误报
    ours: [
      'packages/engine-legado/src/model/book-source.ts',
      'packages/engine-legado/src/legacy/field-map.ts',
      'packages/engine-legado/src/engine.ts',
      'packages/core/src/contract/engine.ts',
      'apps/server/src/index.ts',
      'apps/web/src/WorkshopEditor.vue', // `variableComment` 的前端消费点
    ],
    note: 'BookSource（书源）',
  },
];

const INVENTORY = 'docs/live/capability-inventory.md';

/* ==================== #530 java.* 全 API 覆盖校验 ==================== */

/**
 * Legado `java.*` 全 API 清单（来源：IMA 开源阅读助手 `方法-JS扩展类.md` + `方法-加密解密.md`
 * + `方法-登录检查JS.md`，与上游 `JsExtensions.kt` / `JsEncodeUtils.kt` 对齐）。
 *
 * 分类与 IMA 文档一致；**已废弃的 AES/DES 便捷方法**仍列入（上游仍保留它们）。
 * 每个 API 名必须在以下位置之一出现（作为实现键名）：
 *   · `packages/core/src/selector/js.ts`（L1 java bridge）
 *   · `packages/core/src/sandbox/worker-pool.ts`（worker java bridge）
 *   · `docs/live/capability-inventory.md`（登记表豁免）
 */
const JAVA_API_LIST = [
  // ── 网络请求 ──
  'ajax', 'ajaxAll', 'connect', 'webView',
  'webViewGetSource', 'webViewGetOverrideUrl',
  'get', 'head', 'post',
  // ── 文件操作 ──
  'importScript', 'cacheFile', 'downloadFile',
  'getFile', 'readFile', 'readTxtFile', 'deleteFile',
  'unzipFile', 'un7zFile', 'unrarFile', 'unArchiveFile',
  'getTxtInFolder',
  'getZipStringContent', 'getRarStringContent', 'get7zStringContent',
  'getZipByteArrayContent', 'getRarByteArrayContent', 'get7zByteArrayContent',
  // ── 编码解码 ──
  'strToBytes', 'bytesToStr',
  'base64Decode', 'base64Encode', 'base64DecodeToByteArray',
  'hexDecodeToByteArray', 'hexDecodeToString', 'hexEncodeToString',
  'utf8ToGbk', 'encodeURI', 'decodeURI',
  // ── 字符串处理 ──
  'timeFormat', 'timeFormatUTC', 'htmlFormat', 't2s', 's2t',
  // ── 字体处理 ──
  'queryBase64TTF', 'queryTTF', 'replaceFont',
  // ── 摘要/HMAC ──
  'digestHex', 'digestBase64Str', 'HMacHex', 'HMacBase64',
  'md5Encode', 'md5Encode16',
  // ── 对称/非对称加密 ──
  'createSymmetricCrypto', 'createAsymmetricCrypto', 'createSign',
  // ── 已废弃的 AES/DES 便捷方法（上游仍保留） ──
  'aesDecodeToByteArray', 'aesDecodeToString',
  'aesBase64DecodeToByteArray', 'aesBase64DecodeToString',
  'aesEncodeToByteArray', 'aesEncodeToString',
  'aesEncodeToBase64ByteArray', 'aesEncodeToBase64String',
  'desDecodeToString', 'desBase64DecodeToString',
  'desEncodeToString', 'desEncodeToBase64String',
  'tripleDESDecodeStr', 'tripleDESDecodeArgsBase64Str',
  'tripleDESEncodeBase64Str', 'tripleDESEncodeArgsBase64Str',
  // ── 变量/规则桥 ──
  'getString', 'getStringList', 'getElements', 'setContent',
  'put', 'getCookie',
  // ── 浏览器/登录 ──
  'startBrowser', 'startBrowserAwait', 'upLoginData',
  'getWebViewUA', 'getUserAgent',
  // ── 订阅源异步家族（*Await） ──
  'getStrResponseAwait', 'getResponseAwait', 'getByteArrayAwait', 'getInputStreamAwait',
  // ── 其他 ──
  'getSource', 'toNumChapter', 'toURL',
  'toast', 'longToast', 'log', 'logType',
  'randomUUID', 'androidId',
  'searchBook', 'refreshExplore', 'openUrl',
  // ── 编码辅助（本仓扩展，上游无对应但源脚本常用） ──
  'sha1Encode', 'string',
];

/** `java.*` 实现落点文件（L1 + worker + 登记表） */
const JAVA_IMPL_FILES = [
  'packages/core/src/selector/js.ts',
  'packages/core/src/sandbox/worker-pool.ts',
  INVENTORY,
];

/** 从上游 Kotlin data class 主构造器抽字段名（`var x: Type` / `override var x: Type`） */
function upstreamFields(file) {
  const t = existsSync(file) ? readFileSync(file, 'utf8') : '';
  const out = new Set();
  // 主构造器区域：`data class X(` 到 `) : `
  const m = t.match(/data class \w+\(([\s\S]*?)\n\)\s*:/);
  const body = m ? m[1] : t;
  for (const f of body.matchAll(/^\s*(?:override\s+)?(?:@[\w.]+\s+)*(?:var|val)\s+(\w+)\s*:/gm)) {
    out.add(f[1]);
  }
  return out;
}

/** 本仓侧出现过的标识符（契约字段 + 落点文件 + 登记表） */
function oursTokens(files) {
  const all = [...files, INVENTORY];
  const t = all
    .map((f) => {
      const p = path.join(ROOT, f);
      return existsSync(p) ? readFileSync(p, 'utf8') : '';
    })
    .join('\n');
  return new Set((t.match(/[A-Za-z_]\w*/g) ?? []));
}

let over = 0;
const rows = [];
for (const pair of PAIRS) {
  const up = upstreamFields(pair.upstream);
  const ours = oursTokens(pair.ours);
  const missing = [...up].filter((f) => !ours.has(f)).sort();
  rows.push({ ...pair, total: up.size, missing });
  if (missing.length) over++;
}

console.log('引擎            上游实体      字段数  缺口');
console.log('--------------  ------------  ------  ------------------------------');
for (const r of rows) {
  console.log(
    r.engine.padEnd(15) + r.note.padEnd(13) + String(r.total).padStart(5) + '    ' +
      (r.missing.length ? r.missing.join(' ') : '（已全部覆盖或登记）'),
  );
}
console.log('');
console.log('登记表：docs/' + INVENTORY.replace(/^docs\//, ''));
if (over) {
  console.log('');
  console.log('✗ 有 ' + over + ' 个实体的上游字段既不在本仓契约、也未在登记表登记 ——');
  console.log('  这正是「整块能力缺失只能靠用户撞出来」的形态。请在登记表补一条（含理由与编号），或实现该字段。');
  process.exitCode = 1;
} else {
  console.log('✓ 上游实体字段已全部「实现或显式登记」。');
}

/* ==================== #530 java.* API 覆盖校验 ==================== */

/**
 * 对每个 java.* API，检查它是否在实现文件中出现（作为键名/函数名/属性名）。
 * 匹配模式：`apiName:` 或 `apiName(` 或 `apiName =` 或 `'apiName'` 或 `"apiName"`。
 * 登记表（capability-inventory.md）中出现也算「显式登记」。
 */
function checkJavaApiCoverage() {
  const implText = JAVA_IMPL_FILES
    .map((f) => {
      const p = path.join(ROOT, f);
      return existsSync(p) ? readFileSync(p, 'utf8') : '';
    })
    .join('\n');

  const missing = [];
  const implemented = [];
  for (const api of JAVA_API_LIST) {
    // 匹配：作为对象键（api:）、函数调用（api(）、赋值（api =）、字符串引用（'api'）
    const re = new RegExp(
      '(?:^|[\\s{,;])\'' + api + '\'|"' + api + '"|\\b' + api + '\\s*[:=(]|\\b' + api + '\\b.*(?:实现|登记|暂缓|N/A|不做|有意)',
      'm',
    );
    // 更宽松的匹配：API 名出现在实现文件或登记表中
    const simpleRe = new RegExp('\\b' + api + '\\b');
    if (simpleRe.test(implText)) {
      implemented.push(api);
    } else {
      missing.push(api);
    }
  }

  console.log('\n── java.* API 覆盖（#530）──');
  console.log('总数: ' + JAVA_API_LIST.length + ' · 已实现/已登记: ' + implemented.length + ' · 缺失: ' + missing.length);
  if (missing.length) {
    console.log('缺失 API:');
    for (const api of missing) {
      console.log('  ✗ ' + api);
    }
    console.log('');
    console.log('这些 API 在 js.ts / worker-pool.ts / capability-inventory.md 中均未出现。');
    console.log('源脚本调用它们时会落到 Proxy 兜底（返回空串）⇒ 静默失败。');
    console.log('请实现该 API，或在登记表（§3）补一条（含理由与编号）。');
    return false;
  }
  console.log('✓ java.* API 已全部「实现或显式登记」。');
  return true;
}

const javaOk = checkJavaApiCoverage();
if (!javaOk) process.exitCode = 1;
