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

/**
 * `#677` 空元素 / 自闭合标签：**不参与缩进层级**（写了 `<img src=x>` 若被算成「开标签」，
 * 后面每一行都会多缩进一层，越排越歪）。
 */
const VOID_TAGS = new Set([
  'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input',
  'link', 'meta', 'param', 'source', 'track', 'wbr',
]);

/** 一行里开了几个标签、闭了几个（跳过自闭合与空元素） */
function tagOpenClose(line: string): { open: number; close: number } {
  let open = 0;
  let close = 0;
  const re = /<(\/?)([a-zA-Z][\w:.-]*)([^>]*)>/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(line))) {
    const isClose = m[1] === '/';
    const name = (m[2] ?? '').toLowerCase();
    const tail = m[3] ?? '';
    if (isClose) {
      close++;
      continue;
    }
    if (/\/\s*$/.test(tail)) continue; // <img ... /> 自闭合
    if (VOID_TAGS.has(name)) continue;
    open++;
  }
  return { open, close };
}

/**
 * `#677` **给断行后的 HTML 加缩进**（用户实测：「格式化后还是没有缩进，看不出来层级关系」）。
 *
 * 旧实现只做「块级标签前断行」，一行都不缩 ⇒ 74~110 行全是顶格，层级完全看不出来。
 * 这里按标签开闭维护深度；以 `</` 开头的行先减一层再输出（对齐 jsoup/Tidy 的常见排版）。
 *
 * ⚠️ 调用方**必须**保证传进来的是「非保护区块」的文本（`<pre>` 里的空白是内容，不能动）。
 */
function indentLines(text: string, depth0: number): { text: string; depth: number } {
  let depth = depth0;
  const out: string[] = [];
  for (const raw of text.split('\n')) {
    if (!raw.trim()) {
      out.push('');
      continue;
    }
    const line = raw.trim();
    const dedent = line.startsWith('</');
    const at = Math.max(0, dedent ? depth - 1 : depth);
    out.push('  '.repeat(at) + line);
    const { open, close } = tagOpenClose(line);
    depth = Math.max(0, depth + open - close);
  }
  return { text: out.join('\n'), depth };
}

function formatHtml(text: string): FormatResult {
  /**
   * ⚠️ `split` 用的正则**必须只有一层捕获组**：`PROTECT_RE` 自带 `(…)`，
   * 再包一层 `new RegExp('(' + source + ')')` 就有两个捕获组，
   * `split` 会把两段都塞进结果数组 ⇒ 保护区块被**复制一遍**（实测脚本被输出两次）。
   * 这是「格式化改坏页面」的另一种形态，测试锁死。
   */
  const parts = text.split(PROTECT_RE);
  let protectedCount = 0;
  /** 缩进深度**跨段累积**：保护区块夹在中间时，前后的层级要接得上 */
  let depth = 0;
  /**
   * 分段拼接（不能直接 `join('')`）：保护区块被「原样保留」时**没有前后换行**，
   * 直接拼会把 `</ul>` 和 `<script>` 挤到同一行、把 `</body>` 粘在 `</pre>` 后面
   * —— 那正是「格式化后还是看不出层级」（`#677` 用户实测）。
   */
  let buf = '';
  const sep = (): void => {
    if (buf && !buf.endsWith('\n')) buf += '\n';
  };
  for (const seg of parts) {
    if (!seg) continue; // split 会在段间插入 undefined/空串
    if (/^<(script|style|pre|textarea)\b/i.test(seg)) {
      protectedCount++;
      sep();
      /**
       * 保护区块**整块原样**（只补一个缩进前缀，绝不做行内重排）：
       * 往里插换行/空格会改坏 JS 字符串字面量或 `<pre>` 的空白语义。
       */
      buf += '  '.repeat(depth) + seg;
      continue;
    }
    const normalized = seg
      .replace(/[ \t]*\r?\n[ \t]*/g, '\n') // 规整已有换行
      .replace(BLOCK_OPEN_RE, '\n$1') // 块级标签前断行
      /**
       * `#677` 合并成**一个**换行（旧实现留 `\n\n`）：源码里每个 `<li>` 本来就独占一行，
       * 再在它前面插一个换行就是「空一行、一行」——缩进后看着像段落，其实全是噪点。
       * HTML 里连续空白本就等价，合并不会改变语义。
       */
      .replace(/\n{2,}/g, '\n')
      .replace(/^\n+/, '');
    if (!normalized.trim()) continue;
    sep();
    const r = indentLines(normalized, depth);
    depth = r.depth;
    buf += r.text;
  }
  const joined = buf;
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
