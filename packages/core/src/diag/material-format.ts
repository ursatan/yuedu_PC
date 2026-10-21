/**
 * `#558` **物料格式化**：把取回来的页面 / 用户粘贴的内容排成人能读的样子。
 *
 * 用户口径：「取回的物料自动格式化；提供格式化按钮（用户粘贴内容也用）；自动识别 html/json」。
 *
 * ★★ 两条必须守住的：
 *  · **JSON 只是重排缩进**（`JSON.parse` → `stringify(…, 2)`），不删键、不换顺序、不补默认值。
 *    解析失败就**原样返回**并说明 —— 「看着像 JSON 但其实是 JS 字面量」的源很多，猜就是改坏。
 *  · **HTML 要跳过 `<script>` / `<style>` / `<pre>` / `<textarea>` 区块**。
 *    往 `<script>` 里插换行会打断 JS 字符串字面量（`var s = "<div>"` → 换行进字符串），
 *    那是**真损坏**，不是排版。这也是为什么不能简单用 `><` → `>\n<` 那种正则。
 *
 * 格式化只动**标签之间的空白**，不动文本节点内容 ⇒ 对 `@text`（`normalizeWs` 之后）无影响。
 */

export type MaterialKind = 'html' | 'json' | 'text';

export interface FormatResult {
  text: string;
  kind: MaterialKind;
  /** 是否真的改了（没改就说「已经是整齐的」，别假装做了事） */
  changed: boolean;
  /** 跳过的保护区块（有就说明为什么某些地方没动） */
  note?: string;
}

/** 块级标签：只在它们前面断行，行内标签（a/span/b/em…）保持原样，避免把一行文字拆碎 */
const BLOCK_TAGS =
  'html|head|body|div|p|ul|ol|li|dl|dt|dd|table|thead|tbody|tfoot|tr|td|th|h[1-6]|section|article|aside|header|footer|nav|main|form|blockquote|figure|figcaption|meta|link|title|br|hr';
const BLOCK_OPEN_RE = new RegExp(`[ \\t]*(<(?:/)?(?:${BLOCK_TAGS})\\b)`, 'gi');
/** 保护区块：内容原样保留 */
const PROTECT_RE = /(<script\b[\s\S]*?<\/script\s*>|<style\b[\s\S]*?<\/style\s*>|<pre\b[\s\S]*?<\/pre\s*>|<textarea\b[\s\S]*?<\/textarea\s*>)/i;

function formatHtml(text: string): FormatResult {
  /**
   * ⚠️ `split` 用的正则**必须只有一层捕获组**：`PROTECT_RE` 自带 `(…)`，
   * 再包一层 `new RegExp('(' + source + ')')` 就有两个捕获组，
   * `split` 会把两段都塞进结果数组 ⇒ 保护区块被**复制一遍**（实测脚本被输出两次）。
   * 这是「格式化改坏页面」的另一种形态，测试锁死。
   */
  const parts = text.split(PROTECT_RE);
  let protectedCount = 0;
  const out = parts.map((seg) => {
    if (!seg) return seg; // split 会在段间插入 undefined/空串
    if (/^<(script|style|pre|textarea)\b/i.test(seg)) {
      protectedCount++;
      return seg; // 一个字都不动
    }
    return seg
      .replace(/[ \t]*\r?\n[ \t]*/g, '\n') // 规整已有换行
      .replace(BLOCK_OPEN_RE, '\n$1') // 块级标签前断行
      .replace(/\n{3,}/g, '\n\n') // 去掉多余空行
      .replace(/^\n+/, '');
  });
  const joined = out.join('');
  return {
    text: joined,
    kind: 'html',
    changed: joined !== text,
    ...(protectedCount
      ? { note: `${protectedCount} 个 <script>/<style>/<pre> 区块原样保留（往里插换行会改坏页面）` }
      : {}),
  };
}

function formatJson(text: string): FormatResult {
  const t = text.trim();
  try {
    const v = JSON.parse(t) as unknown;
    const pretty = JSON.stringify(v, null, 2);
    return { text: pretty, kind: 'json', changed: pretty !== text };
  } catch {
    // 解析不了就**不要动**：GSON 宽松语法（单引号/裸标识符）不是 JSON，重排一定会改坏
    return { text, kind: 'text', changed: false, note: '看着像 JSON 但解析不了（可能是 JS 字面量），保持原样' };
  }
}

/**
 * 自动识别 + 格式化。
 * `kind` 显式给出时**只按它格式化**（用户可能想强制当 JSON 看），否则自动判定。
 */
export function formatMaterial(text: string, kind?: MaterialKind): FormatResult {
  if (!text.trim()) return { text, kind: kind ?? 'text', changed: false };
  const k = kind ?? detectMaterialKind(text);
  if (k === 'json') return formatJson(text);
  if (k === 'html') return formatHtml(text);
  const collapsed = text.replace(/\r\n/g, '\n').replace(/\n{3,}/g, '\n\n').trimEnd();
  /**
   * 「看着像 JSON 但解析不了」要说一句：用户粘贴 GSON 宽松语法（单引号 / 裸标识符）时，
   * 点格式化什么都不会发生 —— 不说清就成了「按钮没反应」。
   */
  const looksJson = /^[{[]/.test(text.trim());
  return {
    text: collapsed,
    kind: 'text',
    changed: collapsed !== text,
    ...(looksJson ? { note: '看着像 JSON 但解析不了（单引号 / 裸标识符是 GSON 宽松语法，不是 JSON），保持原样' } : {}),
  };
}

/** 内容形态判定（`material-chain` 与本文件的格式化共用这一份判据） */
export function detectMaterialKind(text: string): MaterialKind {
  const t = text.trim();
  if (!t) return 'text';
  if (t.startsWith('<')) return 'html';
  if (t.startsWith('{') || t.startsWith('[')) {
    try {
      JSON.parse(t);
      return 'json';
    } catch {
      return 'text';
    }
  }
  return 'text';
}
