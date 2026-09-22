#!/usr/bin/env node
/**
 * 生成 `packages/core/src/selector/html-entities.generated.ts`。
 *
 * ## 为什么必须程序化生成（不许手抄）
 *
 * 源规则的简介/正文里 `&nbsp;` `&emsp;` `&lrm;` `&#8230;` 之类的实体极多，
 * 而 Legado 的实体解码是**权威表**：`AnalyzeRule.kt` 调
 * `StringEscapeUtils.unescapeHtml4`（Apache commons-text），其定义（`StringEscapeUtils.java`）是
 *
 * ```java
 * UNESCAPE_HTML4 = new AggregateTranslator(
 *     new LookupTranslator(EntityArrays.BASIC_UNESCAPE),
 *     new LookupTranslator(EntityArrays.ISO8859_1_UNESCAPE),
 *     new LookupTranslator(EntityArrays.HTML40_EXTENDED_UNESCAPE),
 *     new NumericEntityUnescaper());   // DEFAULT_OPTIONS = { semiColonRequired }
 * ```
 *
 * 手抄这张表一定会漏条目/抄错码点（此前我们只有 6 个实体，`&lrm;`/`&emsp;` 全漏）。
 * 这里直接从 **Maven Central 的 commons-text sources jar** 解析 Apache 自己的
 * `EntityArrays.java`，把三张表原样导出 —— 可复现、可审计。
 *
 * 用法：node scripts/gen-html-entities.mjs
 *   （jar 缺失时自动下载到 tmp/entities/；可用 `CT_SRC_JAR` 指定已有路径）
 */
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';

const CT_VERSION = '1.11.0';
const JAR = process.env['CT_SRC_JAR'] ?? `tmp/entities/commons-text-${CT_VERSION}-sources.jar`;
const OUT = 'packages/core/src/selector/html-entities.generated.ts';
const ENTRY = 'org/apache/commons/text/translate/EntityArrays.java';

function ensureJar() {
  if (existsSync(JAR)) return;
  mkdirSync('tmp/entities', { recursive: true });
  const url = `https://repo1.maven.org/maven2/org/apache/commons/commons-text/${CT_VERSION}/commons-text-${CT_VERSION}-sources.jar`;
  console.log(`下载 ${url}`);
  execFileSync('curl', ['-sSL', '-o', JAR, url], { stdio: 'inherit' });
}

/** 用 unzip 取出 EntityArrays.java（缺少 unzip 时给出可执行指引） */
function readEntry() {
  try {
    return execFileSync('unzip', ['-p', JAR, ENTRY], { maxBuffer: 32 * 1024 * 1024 });
  } catch (e) {
    console.error(
      `读取 ${JAR} 内的 ${ENTRY} 失败：${e.message}\n` +
        `请确认已安装 unzip；或手工解包后把该文件放到 tmp/entities/EntityArrays.java 并设置 CT_SRC_JAR 指向 jar。`,
    );
    process.exit(1);
  }
}

/** Java 字符串字面量 → 实际字符（处理 \\uXXXX、\\'、\\"、\\n、\\\\） */
function javaUnescape(lit) {
  return lit.replace(/\\(?:u([0-9a-fA-F]{4})|(.))/g, (_, u, c) => {
    if (u) return String.fromCharCode(parseInt(u, 16));
    switch (c) {
      case 'n':
        return '\n';
      case 't':
        return '\t';
      case 'r':
        return '\r';
      case 'b':
        return '\b';
      case 'f':
        return '\f';
      default:
        return c;
    }
  });
}

ensureJar();
const src = readEntry().toString('latin1'); // 该文件为 ISO-8859-1：latin1 解码对 U+0000–U+00FF 恰好正确

// `X.put("<a>", "<b>")` —— 三张表里有的是 (原文→实体)、有的是 (实体→原文)，靠内容判别方向
const pairs = [...src.matchAll(/\.(?:put|putAll)\(\s*"((?:[^"\\]|\\.)*)"\s*,\s*"((?:[^"\\]|\\.)*)"\s*\)/g)].map((m) => [
  javaUnescape(m[1]),
  javaUnescape(m[2]),
]);

const ENTITY_RE = /^&[A-Za-z][A-Za-z0-9]*;$/;
const table = new Map();
for (const [a, b] of pairs) {
  if (ENTITY_RE.test(a)) table.set(a, b);
  else if (ENTITY_RE.test(b)) table.set(b, a);
}
if (table.size < 200) {
  console.error(`表条目只有 ${table.size} 条（预期 250 左右）——解析规则可能失效，已中止`);
  process.exit(1);
}
// 抽样自检：这三个是 Legado HTML4 表里的代表（U+00A0 空格、U+2003 em 空格、U+200E LRM）
for (const [k, v] of [
  ['&nbsp;', '\u00A0'],
  ['&emsp;', '\u2003'],
  ['&Aacute;', '\u00C1'],
  ['&lrm;', '\u200E'],
]) {
  const got = table.get(k);
  if (got !== v) {
    console.error(`自检失败：${k} 期望 U+${v.codePointAt(0).toString(16).toUpperCase()}，实得 ${JSON.stringify(got)}`);
    process.exit(1);
  }
}

const entries = [...table.entries()].sort(([a], [b]) => (a < b ? -1 : 1));
const lines = entries.map(([k, v]) => {
  const cp = [...v].map((c) => '\\u{' + c.codePointAt(0).toString(16).toUpperCase() + '}').join('');
  return `  ['${k}', '${cp}'],`;
});

const out = `/* eslint-disable */
/**
 * ⚠️ **本文件由脚本生成，请勿手工编辑**：\`node scripts/gen-html-entities.mjs\`
 *
 * 数据来源：Apache commons-text ${CT_VERSION} sources jar 的
 *   \`org/apache/commons/text/translate/EntityArrays.java\`
 *   （即 Legado \`StringEscapeUtils.unescapeHtml4\` 所用的
 *    BASIC_UNESCAPE + ISO8859_1_UNESCAPE + HTML40_EXTENDED_UNESCAPE 三表并集；
 *    数字实体 \`&#123;\`/\`&#x1F;\` 由 \`NumericEntityUnescaper\` 处理，见 html-format.ts）。
 *
 * 共 ${entries.length} 条。
 */
export const HTML4_ENTITIES: ReadonlyArray<readonly [string, string]> = [
${lines.join('\n')}
];

/** 实体名 → 字符（运行时用；含多码点实体，如 \`&NotEqualTilde;\`） */
export const HTML4_ENTITY_MAP: ReadonlyMap<string, string> = new Map(HTML4_ENTITIES);
`;

writeFileSync(OUT, out, 'utf-8');
console.log(`已生成 ${OUT}：${entries.length} 条实体（含数字实体处理见 html-format.ts）`);
