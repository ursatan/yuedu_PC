/**
 * 划线高亮样式的最小 Web 实现（上游 `HighlightStyle.kt` 的子集）。
 *
 * 只保留 Web 里能直接落 CSS 的通道：底色 / 文字色 / 下划线样式 / 删除线 / 粗体 / 斜体。
 * 其余通道（阴影 / 字体 / 盒模型）上游有，但 Web 里没有直接对应 —— 不做假实现。
 */

export interface HighlightStyleView {
  /** 底色。null/undefined = 不画底色 */
  fill?: string | null;
  /** 文字色。null/undefined = 不改文字色 */
  textColor?: string | null;
  /** 下划线样式。null/undefined = 不画 */
  underline?: 'solid' | 'wavy' | 'dashed' | 'dotted' | 'double' | null;
  /** 删除线 */
  strike?: boolean;
  bold?: boolean;
  italic?: boolean;
}

export const HIGHLIGHT_STYLE_EMPTY: HighlightStyleView = {
  fill: null,
  textColor: null,
  underline: null,
  strike: false,
  bold: false,
  italic: false,
};

/** 兜底解析：脏数据一律回落到空样式，别让一条坏 JSON 把整章渲染炸掉 */
export function parseHighlightStyle(json: string | null | undefined): HighlightStyleView {
  if (!json) return { ...HIGHLIGHT_STYLE_EMPTY };
  try {
    const o = JSON.parse(json) as Partial<HighlightStyleView> | null;
    if (!o || typeof o !== 'object') return { ...HIGHLIGHT_STYLE_EMPTY };
    return {
      fill: typeof o.fill === 'string' ? o.fill : null,
      textColor: typeof o.textColor === 'string' ? o.textColor : null,
      underline: typeof o.underline === 'string' ? (o.underline as HighlightStyleView['underline']) : null,
      strike: !!o.strike,
      bold: !!o.bold,
      italic: !!o.italic,
    };
  } catch {
    return { ...HIGHLIGHT_STYLE_EMPTY };
  }
}

export function serializeHighlightStyle(s: HighlightStyleView): string {
  return JSON.stringify(s);
}

/** 样式 → CSS 变量（渲染时绑到 `<span class="rd-hl">` 上） */
export function highlightStyleVars(s: HighlightStyleView | null | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (s?.fill) out['background'] = s.fill;
  if (s?.textColor) out['color'] = s.textColor;
  if (s?.underline) out['text-decoration'] = `underline ${s.underline}`;
  if (s?.strike) out['text-decoration-line'] = 'line-through';
  if (s?.bold) out['font-weight'] = '700';
  if (s?.italic) out['font-style'] = 'italic';
  return out;
}

/** 给 `<span>` 用的额外 class（方便在 CSS 里只写一次特殊形状） */
export function highlightClass(s: HighlightStyleView | null | undefined): string[] {
  const out: string[] = [];
  if (s?.underline) out.push('rd-hl-underline');
  if (s?.strike) out.push('rd-hl-strike');
  if (s?.bold) out.push('rd-hl-bold');
  if (s?.italic) out.push('rd-hl-italic');
  return out;
}

/** 界面里可选的下划线档位 */
export const HIGHLIGHT_UNDERLINE_OPTIONS: ReadonlyArray<{ value: HighlightStyleView['underline']; label: string }> = [
  { value: null, label: '无' },
  { value: 'solid', label: '实线' },
  { value: 'wavy', label: '波浪' },
  { value: 'dashed', label: '虚线' },
  { value: 'dotted', label: '点线' },
  { value: 'double', label: '双线' },
];
