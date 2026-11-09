/**
 * 小窗 / 浮条 / 歌词的**唯一**共享定义（`ReaderMiniBar.vue` 两种承载都从这里取）。
 *
 * 三种形态（`read` 正文 / `bar` 条形 / `lyrics` 歌词）× 两种承载（Document PiP / 页内浮窗）
 * 的**外壳 CSS、工具栏按钮表、浮现判定、滚动条让位、字号/字色偏好**全部只在本文件定义一次：
 * 改一处，四处（常规/迷你/条形/歌词）同步。
 *
 * ## 为什么外壳也在这里
 * PiP 文档拿不到应用的 scoped CSS，页内浮窗原来又有一份自己的 `<style scoped>` ——
 * 于是同一条浮条有三份实现（条形 PiP / 页内浮条 / 歌词浮窗）。收敛后：
 * 两种承载都用 `buildShell()` 生成**同一份 DOM**（`yf-*` 类），样式与按钮顺序天然一致。
 *
 * ## 做不到的事（别在样式里假装）
 * PiP 窗口表面不透明（透明背景无效）、标题栏由浏览器绘制（去不掉）、PiP 里无法点击穿透。
 */
import type { DesktopSmallTier } from '../desktop';
import floatGeometry from '../../../desktop/float-geometry.json';

export type FloatMode = 'read' | 'bar' | 'lyrics';
export type FloatSurface = 'pip' | 'page';

/* ------------------------------------------------------------------ *
 * 几何下限（唯一真源：`apps/desktop/float-geometry.json`）
 * ------------------------------------------------------------------ *
 * 桌面主进程 `desktop-lib.js` `require` 的是**同一个文件**（`FLOAT_MIN_SIZE` 由它派生），
 * Web 侧也从这里派生 ⇒ 改下限只改 json，两端同步，不会一端改了另一端不跟。
 * ★ 不要在这里写 180/120 字面量。
 */
export const FLOAT_MIN_W: number = floatGeometry.minWidth;
export const FLOAT_MIN_H: number = floatGeometry.minHeight;

/* ------------------------------------------------------------------ *
 * 偏好：字号 / 字色（两种承载、四种形态共用这一份）
 * ------------------------------------------------------------------ */
export const FLOAT_KEYS = {
  geom: 'yuedu.reader.float.geom.v2',
  speed: 'yuedu.reader.float.barSpeed',
  clickThrough: 'yuedu.reader.float.barClickThrough',
  barSurface: 'yuedu.reader.float.barSurface',
  fontPx: 'yuedu.reader.float.fontPx',
  fontColor: 'yuedu.reader.float.fontColor',
} as const;

export const FONT_SIZES = [13, 15, 17, 19, 21] as const;
export const DEFAULT_FONT_PX = 15;
export const FONT_COLORS: Array<{ v: string; label: string }> = [
  { v: '', label: '跟随主题' },
  { v: '#e8dcc8', label: '米黄' },
  { v: '#a8c7a1', label: '墨绿' },
  { v: '#9ecbff', label: '天蓝' },
  { v: '#f2f2f2', label: '纯白' },
];
export function loadFontPx(): number {
  const n = Number(localStorage.getItem(FLOAT_KEYS.fontPx));
  return (FONT_SIZES as readonly number[]).includes(n) ? n : DEFAULT_FONT_PX;
}
export function saveFontPx(n: number): void {
  try { localStorage.setItem(FLOAT_KEYS.fontPx, String(n)); } catch { /* ignore */ }
}
export function loadFontColor(): string {
  const v = localStorage.getItem(FLOAT_KEYS.fontColor) ?? '';
  return FONT_COLORS.some((c) => c.v === v) ? v : '';
}
export function saveFontColor(v: string): void {
  try { localStorage.setItem(FLOAT_KEYS.fontColor, v); } catch { /* ignore */ }
}

/* 滚动速度（条形档）：毫秒表与文案只此一份 */
export const SPEED_MS: Record<number, number> = { 1: 4200, 2: 2600, 3: 1600 };
export const SPEED_LABEL: Record<number, string> = { 1: '慢', 2: '中', 3: '快' };

/* 歌词窗高度：两行当前句（22 + 13×1.5×2 + 2×22×1.5 ≈ 127）+ 余量 */
export const LYRICS_H = 136;
/** 控制区浮现热区（两种承载同一个判定） */
export const DOCK_REVEAL_H = 48;

/* ------------------------------------------------------------------ *
 * 工具栏按钮表（图标 / 顺序 / 标题 / 归属形态，只此一份）
 * ------------------------------------------------------------------ */
export type FloatToolId =
  | 'toc' | 'chapterPrev' | 'chapterNext' | 'fontDown' | 'fontUp' | 'color'
  | 'speed' | 'lock' | 'surface' | 'tier' | 'playPause' | 'sentencePrev' | 'sentenceNext' | 'close';

export interface FloatTool {
  id: FloatToolId;
  /** 基础图标（动态项在 `presentTool` 里按状态换） */
  icon: string;
  title: string;
  /** 哪些形态显示 */
  modes: FloatMode[];
  /** 只在页内浮窗出现（PiP 做不到/不需要） */
  pageOnly?: boolean;
}

export const FLOAT_TOOLS: FloatTool[] = [
  { id: 'toc', icon: '☰', title: '目录', modes: ['read', 'bar', 'lyrics'] },
  { id: 'chapterPrev', icon: '‹', title: '上一章', modes: ['read', 'bar', 'lyrics'] },
  { id: 'chapterNext', icon: '›', title: '下一章', modes: ['read', 'bar', 'lyrics'] },
  { id: 'fontDown', icon: 'A−', title: '字号 -', modes: ['read', 'bar', 'lyrics'] },
  { id: 'fontUp', icon: 'A+', title: '字号 +', modes: ['read', 'bar', 'lyrics'] },
  { id: 'color', icon: '🎨', title: '切换字体颜色', modes: ['read', 'bar', 'lyrics'] },
  /* 条形档特有：速度 / 锁定（穿透只对页内条形档生效）/ 承载切换 / 档位 */
  { id: 'speed', icon: '⏱', title: '切换滚动速度（慢 / 中 / 快）', modes: ['bar'] },
  { id: 'lock', icon: '🔒', title: '点击穿透', modes: ['bar'], pageOnly: true },
  { id: 'surface', icon: '▭', title: '切换承载形态', modes: ['bar'] },
  /* 阅读档特有：档位切换（条形档退回常规也走它） */
  { id: 'tier', icon: '⤢', title: '切换档位', modes: ['read', 'bar'] },
  /* 歌词档特有：朗读控制（歌词窗 = 朗读控制条的第二种形态） */
  { id: 'playPause', icon: '⏸', title: '播放 / 暂停', modes: ['lyrics'] },
  { id: 'sentencePrev', icon: '⏮', title: '上一句', modes: ['lyrics'] },
  { id: 'sentenceNext', icon: '⏭', title: '下一句', modes: ['lyrics'] },
  /* 关闭：只给页内浮窗（PiP 右上角自带关闭，避免重复） */
  { id: 'close', icon: '✕', title: '关闭小窗阅读', modes: ['read', 'bar', 'lyrics'], pageOnly: true },
];

export interface FloatToolState {
  mode: FloatMode;
  tier: DesktopSmallTier;
  clickThrough: boolean;
  barSurface: FloatSurface;
  playing: boolean;
  paused: boolean;
}

/** 图标/标题的动态部分也只在这里算 */
export function presentTool(tool: FloatTool, s: FloatToolState): { icon: string; title: string } {
  switch (tool.id) {
    case 'lock':
      return s.clickThrough
        ? { icon: '🔒', title: '点击穿透：开（正文点击直达背后的阅读页）' }
        : { icon: '🔓', title: '点击穿透：关（浮条接管鼠标）' };
    case 'surface':
      return s.barSurface === 'pip'
        ? { icon: '▭', title: '切到页内浮条（可点击穿透）' }
        : { icon: '▣', title: '切到浏览器小窗（小窗内不能点击穿透）' };
    case 'tier':
      if (s.tier === 'mini') return { icon: '▤', title: '切到条形档' };
      if (s.tier === 'bar') return { icon: '↩', title: '切回常规 420×320' };
      return { icon: '⤢', title: '切到迷你 240×180' };
    case 'playPause':
      return s.playing ? { icon: '⏸', title: '暂停朗读' } : { icon: '▶', title: s.paused ? '继续朗读' : '开始朗读' };
    default:
      return { icon: tool.icon, title: tool.title };
  }
}

/** 该承载上存在哪些按钮（形态相关显隐由 `applyView` 再做一次） */
export function toolsForSurface(surface: FloatSurface): FloatTool[] {
  return FLOAT_TOOLS.filter((t) => (t.pageOnly ? surface === 'page' : true));
}

/** 控制区浮现判定（两种承载共用；调用方把坐标换成「距内容顶部的 y」） */
export function shouldRevealDock(offsetY: number): boolean {
  return offsetY <= DOCK_REVEAL_H;
}

/* ------------------------------------------------------------------ *
 * 统一外壳 CSS（PiP 注入 document.head；页内浮窗注入主文档一次）
 * ------------------------------------------------------------------ *
 * · `--yf-sbw` 滚动条 15px、`--yf-gap` 间距 5px：正文与目录都按它让位，控制区右缘 = 15+5。
 * · 字号只由 `--yf-fs` 派生（条形与歌词同一条规则）：前后行 ffs−2、当前行 ffs+7。
 * · 条形与歌词共用 `.yf-lines` 三行视口；推进 = 换内容 + `yfLineUp` 整行上移动画（无中间态）。
 */
export const FLOAT_CSS = `
  .yf-root { position: fixed; z-index: 71; box-sizing: border-box; display: flex; flex-direction: column;
    overflow: hidden; border-radius: 12px; border: 1px solid var(--border-strong, #3a3a3a);
    background: var(--bg-1, #16161a); color: var(--text-0, #eaeaea); box-shadow: 0 10px 32px rgba(0, 0, 0, .5); }
  .yf-root.yf-page-through { pointer-events: none; }
  .yf-wrap { position: relative; height: 100%; overflow: hidden; --yf-sbw: 15px; --yf-gap: 5px; }
  .yf-root .yf-wrap { flex: 1; height: auto; min-height: 0; }
  .yf-view { display: none; height: 100%; box-sizing: border-box; }
  .yf-wrap.yf-read .yf-view.yf-readview { display: block; overflow-y: auto;
    padding: 22px var(--yf-gap) 16px; scrollbar-gutter: stable; overscroll-behavior: contain; }
  .yf-wrap.yf-bar .yf-view.yf-linesview,
  .yf-wrap.yf-lyrics .yf-view.yf-linesview { display: flex; flex-direction: column; justify-content: safe center; }
  /* 滚动容器必须是有确定高度的 view（body 高度 auto 会撑开后被 wrap 裁掉 ⇒ 无滚动条） */
  .yf-body { font-size: var(--yf-fs, 15px); line-height: 1.9; }
  .yf-chap { margin-bottom: 8px; font-size: 12px; color: var(--muted, #9a9aa2);
    overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .yf-text p { margin: 0 0 .7em; font-size: var(--yf-fs, 15px); line-height: 1.9; text-align: justify;
    word-break: break-word; color: var(--yf-fg, var(--text-0, #eaeaea)); }
  .yf-empty { color: var(--muted, #9a9aa2); text-align: left; }
  /* 条形 / 歌词共用：三行视口（当前行居中放大、前后行缩小；换行只增加行数，不裁字） */
  .yf-linesview { overflow-y: hidden; scrollbar-gutter: stable; padding: 6px 12px 6px var(--yf-gap); }
  .yf-wrap.yf-lyrics .yf-linesview { overflow-y: auto; padding: 10px 14px 12px; }
  .yf-lines { display: flex; flex-direction: column; flex: 0 0 auto; gap: 2px; }
  .yf-lines p { margin: 0; flex: 0 0 auto; text-align: left; white-space: normal;
    word-break: break-word; overflow-wrap: anywhere; }
  .yf-line-prev, .yf-line-next { font-size: calc(var(--yf-fs, 15px) - 2px); line-height: 1.5;
    color: var(--muted, #9a9aa2); }
  .yf-line-cur { font-size: calc(var(--yf-fs, 15px) + 7px); line-height: 1.5; font-weight: 650;
    color: var(--yf-fg, var(--accent, #6aa8ff)); }
  .yf-wrap.yf-lyrics .yf-lines p { text-align: center; }
  .yf-wrap.yf-lyrics .yf-line-cur { color: var(--yf-fg, var(--text-0, #eaeaea)); }
  /* 推进动画：整体从下往上移一行（当前行由下方进入正中，旧行上移缩小） */
  .yf-lines.yf-line-swap { animation: yfLineUp 280ms cubic-bezier(.33, .05, .24, 1); }
  @keyframes yfLineUp {
    from { transform: translateY(calc((var(--yf-fs, 15px) + 7px) * 1.5)); opacity: .55; }
    to { transform: translateY(0); opacity: 1; }
  }
  .yf-dock { position: absolute; right: calc(var(--yf-sbw) + var(--yf-gap)); top: 6px; z-index: 3;
    display: flex; flex-wrap: wrap; align-items: center; justify-content: flex-end; gap: 4px;
    max-width: calc(100% - (var(--yf-sbw) + var(--yf-gap) * 2)); padding: 3px; border-radius: 9px;
    background: rgba(10, 12, 16, .72); -webkit-backdrop-filter: blur(10px); backdrop-filter: blur(10px);
    opacity: 0; pointer-events: none; transition: opacity .18s ease; }
  .yf-wrap.yf-bar .yf-dock, .yf-wrap.yf-lyrics .yf-dock { right: var(--yf-gap);
    max-width: calc(100% - var(--yf-gap) * 2); }
  .yf-root .yf-dock { pointer-events: auto; }
  .yf-wrap.yf-dock-on .yf-dock, .yf-dock:hover { opacity: 1; pointer-events: auto; }
  .yf-dock button { min-width: 22px; height: 24px; padding: 0 3px; border: 0; border-radius: 7px;
    cursor: pointer; background: var(--bg-2, #222228); color: var(--text-0, #eaeaea);
    font-size: 13px; line-height: 1; }
  .yf-dock button:hover { background: var(--border-strong, #3a3a3a); }
  .yf-speed { font-size: 11px; color: var(--muted, #9a9aa2); padding: 0 2px; display: none; }
  .yf-wrap.yf-bar .yf-speed { display: inline; }
  .yf-toc { position: absolute; inset: 0; display: none; overflow-y: auto; padding: 8px var(--yf-gap);
    background: var(--bg-1, #16161a); z-index: 2; scrollbar-gutter: stable; }
  .yf-toc.on { display: block; }
  .yf-toc button { display: block; width: 100%; margin: 0; padding: 7px 10px; border: 0; border-radius: 6px;
    text-align: left; font-size: 13px; line-height: 1.4; color: var(--text-0, #eaeaea);
    background: transparent; cursor: pointer; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .yf-toc button:hover { background: var(--bg-2, #222228); }
  .yf-toc button.cur { color: var(--accent, #6aa8ff); font-weight: 600; }
  .yf-toc-empty { padding: 12px 10px; font-size: 12px; color: var(--muted, #9a9aa2); }
  /* 页内浮窗专属：降级标识 / 顶部拖动热区 / 右下角改尺寸把手 */
  .yf-fallback { position: absolute; left: 8px; top: 6px; font-size: 11px; color: var(--muted, #9a9aa2);
    opacity: .75; pointer-events: none; }
  .yf-drag { position: absolute; left: 0; right: 0; top: 0; height: 22px; cursor: grab; z-index: 1; }
  .yf-grip { position: absolute; right: 0; bottom: 0; width: 16px; height: 16px; cursor: nwse-resize;
    background: linear-gradient(135deg, transparent 50%, var(--border-strong, #3a3a3a) 50%); z-index: 2; }
`;

/** 主文档只注入一次（页内浮窗用；PiP 是独立文档，各注入一次） */
export function ensureFloatCss(doc: Document = document): void {
  if (doc.getElementById('yf-float-css')) return;
  const st = doc.createElement('style');
  st.id = 'yf-float-css';
  st.textContent = FLOAT_CSS;
  doc.head.appendChild(st);
}
