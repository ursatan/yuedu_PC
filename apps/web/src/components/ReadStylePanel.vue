<script setup lang="ts">
/**
 * **阅读样式面板**（`#223` 重构）。
 *
 * ## 为什么整体重写而不是接着加分类
 * 用户 2026-10-03 报「部分功能失效、共用布局丢失、预设不生效」。逐条查下来：
 *  · **预设不生效**的真因在**颜色写死在白天槽**（真修复体是 `utils/read-style-presets.ts`，
 *    对齐上游 `ReadBookConfig.kt:1075-1094` 的「按当前模式写对应槽」）；
 *  · 「共用布局丢失」是这个面板的老设计（`shareLayout` 一个开关同时管「改谁的」和「显隐」），
 *    换新 Tab 架构时一并拆开。
 * 继续在旧结构上加 Tab，只会把这两处病根留在里面。
 *
 * ## 七个 Tab（用户 2026-10-03 指定的划分）
 * 排版｜字体｜简繁｜边距｜信息｜动画｜样式预设
 *  · **信息** Tab 是 `#221` 新增页眉/页脚之后的归属地（显隐 + 三段信息位 + 模板 + 字号/颜色/分隔线）。
 *  · 章节标题与下划线归入**排版**（Legado 也把它们当排版项）。
 *  · 移动端硬件专属项（电量图标等）保留占位符但不给默认模板，见契约注释。
 */
import { computed, ref } from 'vue';
import type { ReadStyleKey, ReadStyleOverride } from '@yuedu/core/contract';
import { READ_TIP_OPTIONS, READER_INFO_PLACEHOLDERS, TIP_LINE_STYLE_OPTIONS, tipTextSizeOf } from '@yuedu/core/contract';
import { useReaderStore } from '../stores/reader';
import { UNDERLINE_MODE_OPTIONS } from '../styles/reader-theme';
import { toRrGgBb } from '../styles/ui-theme';
import { CHINESE_CONVERT_OPTIONS } from '../utils/chinese-convert';
import { redirectPresetColors } from '../utils/read-style-presets';

const props = withDefaults(defineProps<{ target?: 'global' | 'book' }>(), { target: 'global' });
const reader = useReaderStore();

/**
 * 「共用布局」开 ⇒ 改全局默认（所有书共用）；关 ⇒ 改当前书的覆盖。
 * 这是本仓对 Legado `shareLayout` 的近似：上游也是一个开关，只是含义更窄。
 */
const effectiveTarget = computed<'global' | 'book'>(() =>
  reader.prefs.shareLayout ? 'global' : props.target,
);

const src = computed<Record<string, unknown>>(() =>
  effectiveTarget.value === 'book'
    ? (reader.readStyle as unknown as Record<string, unknown>)
    : (reader.prefs as unknown as Record<string, unknown>),
);

/** 本书覆盖模式下，书不在书架 ⇒ 没有地方存覆盖 */
const blocked = computed(() => effectiveTarget.value === 'book' && !reader.canOverrideReadStyle);

function commit(patch: ReadStyleOverride): void {
  if (blocked.value) return;
  if (effectiveTarget.value === 'book') reader.patchBookReadStyle(patch);
  else reader.patchReadStyle(patch);
}

const TEXT_BOLD_OPTIONS = [
  { value: '0', label: '正常' },
  { value: '1', label: '粗体' },
  { value: '2', label: '细体' },
] as const;

const INDENT_OPTIONS = [
  { value: '', label: '无缩进' },
  { value: '　', label: '1 个全角空格' },
  { value: '　　', label: '2 个全角空格' },
] as const;

const TITLE_MODE_OPTIONS = [
  { value: '0', label: '居左' },
  { value: '1', label: '居中' },
  { value: '2', label: '隐藏' },
  { value: '3', label: '居右' },
] as const;

const UNDERLINE_OPTIONS = UNDERLINE_MODE_OPTIONS.map((o) => ({ value: String(o.value), label: o.label }));

/** 翻页动画（`PageAnim.kt:9-17`）；`3 滚动` = 本仓当前的滚动模式 */
const PAGE_ANIM_OPTIONS = [
  { value: '3', label: '滚动（连续滚动，滚动条在窗口最右侧）' },
  { value: '0', label: '覆盖' },
  { value: '1', label: '滑动' },
  { value: '2', label: '仿真' },
  { value: '4', label: '无动画' },
] as const;

/** 页眉/页脚显示模式（`ReadTipConfig.getHeaderModes` / `getFooterModes`） */
const HEADER_MODE_OPTIONS = [
  { value: '0', label: '自动隐藏（向下滚动时收起）' },
  { value: '1', label: '始终显示' },
  { value: '2', label: '隐藏' },
] as const;
const FOOTER_MODE_OPTIONS = [
  { value: '0', label: '显示' },
  { value: '1', label: '隐藏' },
] as const;

/**
 * 字体候选（`#223` 字体 Tab）。
 *
 * ⚠️ Web 与 Android 的根本差别：Legado 存的是**设备上的字体名**，本仓在浏览器里，
 * 用户机器上**没有**那些字体 ⇒ 直接照搬上游字体名会得到「设了但看不出变化」。
 * 所以这里给的是「Windows/Chromium 上基本都有的字体族 + CSS 通用族」，
 * 并保留**自定义输入**（用户可以粘任何 font-family 串，`cssFontFamily` 会补回退）。
 */
const FONT_OPTIONS: ReadonlyArray<{ value: string; label: string }> = [
  { value: '', label: '系统默认' },
  { value: 'system-ui', label: '系统界面字体' },
  { value: '"Microsoft YaHei"', label: '微软雅黑' },
  { value: '"SimSun"', label: '宋体' },
  { value: '"SimHei"', label: '黑体' },
  { value: '"KaiTi"', label: '楷体' },
  { value: '"FangSong"', label: '仿宋' },
  { value: 'serif', label: '衬线（serif）' },
  { value: 'sans-serif', label: '无衬线（sans-serif）' },
  { value: 'monospace', label: '等宽（monospace）' },
  { value: '"Source Han Serif SC"', label: '思源宋体' },
  { value: '"Noto Serif CJK SC"', label: 'Noto 宋体' },
];

/** 文字颜色和背景预设（照抄上游 `defaultData/readConfig.json` 的 6 套命名样式） */
const READ_STYLE_PRESETS = [
  { key: 'wechat', label: '微信读书', patch: { bgStr: '#c0edc6', textColor: '#0b0b0b', textAccentColor: '#E53935', bgStrNight: '#000000', textColorNight: '#ADADAD', textAccentColorNight: '#FE4D55', bgStrEInk: '#FFFFFF', textColorEInk: '#000000', textAccentColorEInk: '#000000', bgAlpha: 100 } },
  { key: 'p1', label: '预设1', patch: { bgStr: '#FFFFFF', textColor: '#000000', textAccentColor: '#E53935', bgStrNight: '#000000', textColorNight: '#FFFFFF', textAccentColorNight: '#FE4D55', bgStrEInk: '#FFFFFF', textColorEInk: '#000000', textAccentColorEInk: '#000000', bgAlpha: 100 } },
  { key: 'p2', label: '预设2', patch: { bgStr: '#DDC090', textColor: '#3E3422', textAccentColor: '#834E00', bgStrNight: '#3C3F43', textColorNight: '#DCDFE1', textAccentColorNight: '#FE4D55', bgStrEInk: '#FFFFFF', textColorEInk: '#000000', textAccentColorEInk: '#000000', bgAlpha: 100 } },
  { key: 'p3', label: '预设3', patch: { bgStr: '#C2D8AA', textColor: '#596C44', textAccentColor: '#E53935', bgStrNight: '#3C3F43', textColorNight: '#88C16F', textAccentColorNight: '#FE4D55', bgStrEInk: '#FFFFFF', textColorEInk: '#000000', textAccentColorEInk: '#000000', bgAlpha: 100 } },
  { key: 'p4', label: '预设4', patch: { bgStr: '#DBB8E2', textColor: '#68516C', textAccentColor: '#801314', bgStrNight: '#3C3F43', textColorNight: '#F6AEAE', textAccentColorNight: '#90BFF5', bgStrEInk: '#FFFFFF', textColorEInk: '#000000', textAccentColorEInk: '#000000', bgAlpha: 100 } },
  { key: 'p5', label: '预设5', patch: { bgStr: '#ABCEE0', textColor: '#3D4C54', textAccentColor: '#E53935', bgStrNight: '#3C3F43', textColorNight: '#90BFF5', textAccentColorNight: '#FE4D55', bgStrEInk: '#FFFFFF', textColorEInk: '#000000', textAccentColorEInk: '#000000', bgAlpha: 100 } },
] as const;

/**
 * 应用预设：★ **颜色按当前生效的颜色集重定向**（`#223` 的真修复体）。
 * 用户在夜间主题点预设，改白天的槽是**看不见效果**的 —— 上游正是按当前模式写槽
 * （`ReadBookConfig.kt:1075-1094`），这里对齐它。
 */
function applyPreset(p: (typeof READ_STYLE_PRESETS)[number]): void {
  commit(redirectPresetColors(p.patch as ReadStyleOverride, reader.readerColorSetName));
}

/* ---------------- 字段定义（数据驱动渲染） ---------------- */

type FieldDef =
  | { kind: 'num'; key: ReadStyleKey | 'chineseConverterType'; label: string; min: number; max: number; step?: number; unit?: string; nullable?: boolean }
  | { kind: 'sel'; key: ReadStyleKey | 'chineseConverterType'; label: string; options: readonly { value: string; label: string }[] }
  | { kind: 'bool'; key: ReadStyleKey | 'chineseConverterType'; label: string }
  | { kind: 'color'; key: ReadStyleKey | 'chineseConverterType'; label: string; nullable?: boolean }
  | { kind: 'text'; key: ReadStyleKey | 'chineseConverterType'; label: string; placeholder?: string };

/** 信息 Tab 的三段（页眉/页脚 × 左中右） */
function tipFields(zone: 'header' | 'footer'): FieldDef[] {
  const z = zone === 'header' ? 'Header' : 'Footer';
  const out: FieldDef[] = [];
  for (const pos of ['Left', 'Middle', 'Right'] as const) {
    out.push({ kind: 'sel', key: `tip${z}${pos}` as ReadStyleKey, label: `${pos === 'Left' ? '左' : pos === 'Middle' ? '中' : '右'}侧内容`, options: READ_TIP_OPTIONS.map((o) => ({ value: String(o.value), label: o.label })) });
    out.push({ kind: 'text', key: `tip${z}${pos}Template` as ReadStyleKey, label: `${pos === 'Left' ? '左' : pos === 'Middle' ? '中' : '右'}侧模板`, placeholder: '留空 = 用上面选的内容的默认模板' });
  }
  return out;
}

type Section = { key: string; label: string; fields: FieldDef[]; note?: string };

const SECTIONS: Section[] = [
  {
    key: 'layout',
    label: '排版',
    fields: [
      { kind: 'num', key: 'textSize', label: '字号', min: 8, max: 80, unit: 'px' },
      { kind: 'sel', key: 'textBold', label: '字重', options: TEXT_BOLD_OPTIONS },
      { kind: 'num', key: 'letterSpacing', label: '字距', min: -0.2, max: 2, step: 0.05, unit: 'em' },
      { kind: 'num', key: 'lineSpacingExtra', label: '行距', min: 0, max: 200, unit: 'px' },
      { kind: 'num', key: 'paragraphSpacing', label: '段距', min: 0, max: 200, unit: 'px' },
      { kind: 'sel', key: 'paragraphIndent', label: '首行缩进', options: INDENT_OPTIONS },
    ],
  },
  {
    key: 'font',
    label: '字体',
    note: 'Web 上只能用**本机装了的字体**；不在列表里可以自己粘 font-family 串。',
    fields: [
      { kind: 'sel', key: 'textFont', label: '正文字体', options: FONT_OPTIONS.map((f) => ({ value: f.value, label: f.label })) },
      { kind: 'text', key: 'textFont', label: '正文字体（自定义）', placeholder: '例："Noto Serif SC", serif' },
      { kind: 'sel', key: 'titleFont', label: '标题字体', options: FONT_OPTIONS.map((f) => ({ value: f.value, label: f.label })) },
      { kind: 'text', key: 'titleFont', label: '标题字体（自定义）', placeholder: '留空 = 跟随正文' },
    ],
  },
  { key: 'convert', label: '简繁', fields: [{ kind: 'sel', key: 'chineseConverterType', label: '简繁转换', options: CHINESE_CONVERT_OPTIONS.map((o) => ({ value: String(o.value), label: o.label })) }] },
  {
    key: 'padding',
    label: '边距',
    fields: [
      { kind: 'num', key: 'paddingTop', label: '正文上', min: 0, max: 200, unit: 'px' },
      { kind: 'num', key: 'paddingLeft', label: '正文左', min: 0, max: 200, unit: 'px' },
      { kind: 'num', key: 'paddingRight', label: '正文右', min: 0, max: 200, unit: 'px' },
      { kind: 'num', key: 'paddingBottom', label: '正文下', min: 0, max: 200, unit: 'px' },
    ],
  },
  {
    key: 'info',
    label: '信息',
    note: '页眉 / 页脚（`#221`）。模板里可用：{书名} {章节} {时间} {页码} {总页数} {阅读进度} {章节序号} {章节总数} {电量}。'
      + '（`#235`）页眉与页脚的字号 / 文字色 / 分隔线色**各自独立**；某一侧留空 = 跟随末尾的「两侧共用」值。',
    fields: [
      // ── 页眉（`#235`：字号 / 文字色 / 分隔线色**各自独立**，不再是三者共用一份）
      { kind: 'sel', key: 'headerMode', label: '页眉', options: HEADER_MODE_OPTIONS },
      ...tipFields('header'),
      { kind: 'num', key: 'headerTextSize', label: '页眉字号', min: 5, max: 50, unit: 'px', nullable: true },
      { kind: 'color', key: 'headerTextColor', label: '页眉文字颜色', nullable: true },
      { kind: 'bool', key: 'showHeaderLine', label: '页眉下画线' },
      { kind: 'sel', key: 'headerLineStyle', label: '页眉线型', options: TIP_LINE_STYLE_OPTIONS },
      { kind: 'color', key: 'headerDividerColor', label: '页眉分隔线颜色', nullable: true },
      { kind: 'num', key: 'headerPaddingTop', label: '页眉上边距', min: 0, max: 60, unit: 'px' },
      { kind: 'num', key: 'headerPaddingLeft', label: '页眉左边距', min: 0, max: 200, unit: 'px' },
      { kind: 'num', key: 'headerPaddingRight', label: '页眉右边距', min: 0, max: 200, unit: 'px' },
      { kind: 'num', key: 'headerPaddingBottom', label: '页眉下边距', min: 0, max: 60, unit: 'px' },
      // ── 页脚（同样独立）
      { kind: 'sel', key: 'footerMode', label: '页脚', options: FOOTER_MODE_OPTIONS },
      ...tipFields('footer'),
      { kind: 'num', key: 'footerTextSize', label: '页脚字号', min: 5, max: 50, unit: 'px', nullable: true },
      { kind: 'color', key: 'footerTextColor', label: '页脚文字颜色', nullable: true },
      { kind: 'bool', key: 'showFooterLine', label: '页脚上画线' },
      { kind: 'sel', key: 'footerLineStyle', label: '页脚线型', options: TIP_LINE_STYLE_OPTIONS },
      { kind: 'color', key: 'footerDividerColor', label: '页脚分隔线颜色', nullable: true },
      { kind: 'num', key: 'footerPaddingTop', label: '页脚上边距', min: 0, max: 60, unit: 'px' },
      { kind: 'num', key: 'footerPaddingLeft', label: '页脚左边距', min: 0, max: 200, unit: 'px' },
      { kind: 'num', key: 'footerPaddingRight', label: '页脚右边距', min: 0, max: 200, unit: 'px' },
      { kind: 'num', key: 'footerPaddingBottom', label: '页脚下边距', min: 0, max: 60, unit: 'px' },
      // ── 两侧共用（上游 `ReadBookConfig.kt:944-946` 只有这一份，页眉页脚同值）
      //    ★ `#235`：这三个是**回落源** —— 上面某一侧的独立项留空时就用它们。
      //    保留它们是为了兼容老配置与「我只想两侧一起改」的场景。
      { kind: 'num', key: 'tipTextSize', label: '两侧共用字号（回落）', min: 5, max: 50, unit: 'px' },
      { kind: 'color', key: 'tipColor', label: '两侧共用文字色（回落）', nullable: true },
      { kind: 'color', key: 'tipDividerColor', label: '两侧共用分隔线色（回落）', nullable: true },
    ],
  },
  {
    key: 'anim',
    label: '动画',
    note: '只有「滚动」是已实现的模式（滚动条在窗口最右侧）；其余档位是分页模式，`#224` 起做，**现在选了不会生效**。',
    fields: [{ kind: 'sel', key: 'pageAnim', label: '翻页模式', options: PAGE_ANIM_OPTIONS }],
  },
  { key: 'preset', label: '样式预设', fields: [] },
  {
    key: 'title',
    label: '标题',
    note: '章节标题区（在「信息」页眉之上的那一行标题）。',
    fields: [
      { kind: 'sel', key: 'titleMode', label: '位置', options: TITLE_MODE_OPTIONS },
      { kind: 'num', key: 'titleSize', label: '字号', min: 0, max: 120, unit: 'px' },
      { kind: 'color', key: 'titleColor', label: '颜色', nullable: true },
      { kind: 'num', key: 'titleTopSpacing', label: '上间距', min: 0, max: 200, unit: 'px' },
      { kind: 'num', key: 'titleBottomSpacing', label: '下间距', min: 0, max: 200, unit: 'px' },
      { kind: 'num', key: 'titleLineSpacingExtra', label: '行高偏移', min: -20, max: 30 },
    ],
  },
  {
    key: 'underline',
    label: '下划线',
    fields: [
      { kind: 'sel', key: 'underlineMode', label: '样式', options: UNDERLINE_OPTIONS },
      { kind: 'color', key: 'underlineColor', label: '颜色', nullable: true },
      { kind: 'num', key: 'underlineWidth', label: '粗细', min: 0, max: 8, step: 0.5, unit: 'px' },
      { kind: 'num', key: 'underlineDistance', label: '与基线距离', min: -8, max: 24, step: 0.5, unit: 'px' },
      { kind: 'bool', key: 'underlineBodyEnabled', label: '正文行' },
      { kind: 'bool', key: 'underlineTitleEnabled', label: '标题行' },
    ],
  },
  {
    key: 'color',
    label: '背景与颜色',
    note: '★ 这里是**当前颜色集**（白天 / 夜间 / 墨水屏）对应的那一套；切主题看另一套。',
    fields: [
      { kind: 'color', key: 'bgStr', label: '背景' },
      { kind: 'color', key: 'textColor', label: '正文' },
      { kind: 'color', key: 'textAccentColor', label: '强调色' },
      { kind: 'num', key: 'bgAlpha', label: '背景透明度', min: 0, max: 100, unit: '%' },
    ],
  },
];

/** 面板里露出来的 Tab 顺序（用户指定的七个在前面，标题/下划线/背景作为补充在后面） */
const TAB_ORDER = ['layout', 'font', 'convert', 'padding', 'info', 'anim', 'preset', 'title', 'underline', 'color'];
const SECTIONS_BY_KEY = new Map(SECTIONS.map((s) => [s.key, s]));
const TABS = TAB_ORDER.map((k) => SECTIONS_BY_KEY.get(k)).filter((s): s is Section => !!s);

const activeSection = ref<string>('layout');
const activeDef = computed(() => TABS.find((s) => s.key === activeSection.value) ?? TABS[0]!);
const activeFields = computed(() => activeDef.value.fields);

function valueOf(k: string): unknown {
  if (k === 'chineseConverterType') return reader.prefs.chineseConverterType;
  return src.value[k];
}

/**
 * `#235` `nullable` 的数字项（页眉/页脚字号）：**显示真正生效的那个值**。
 *
 * ## 为什么不能直接显示 `valueOf`
 * `headerTextSize` 默认是 `null`（= 跟随「两侧共用字号」），
 * 而滑块 `:value="valueOf(...)"` 遇到 `null` 会走 `Number(null) = 0` ⇒ 界面显示「0px」，
 * 用户会以为「字号被改成 0 了」，而实际生效的是共用的 12。**显示不生效的值 = 骗人。**
 * ⇒ 滑块显示回落后的真值，另给一个「跟随共用」勾选框来写回 `null`。
 */
const FOLLOW_KEYS: Record<string, { zone: 'header' | 'footer' }> = {
  headerTextSize: { zone: 'header' },
  footerTextSize: { zone: 'footer' },
};

function isFollowing(k: string): boolean {
  return FOLLOW_KEYS[k] !== undefined && valueOf(k) === null;
}

/** 生效值：`nullable` 项走契约的回落函数（独立值 → 共用值 → 12） */
function effectiveNum(k: string): number {
  const meta = FOLLOW_KEYS[k];
  if (meta) {
    const s = effectiveTarget.value === 'book' ? reader.readStyle : reader.prefs;
    return tipTextSizeOf(s, meta.zone);
  }
  return Number(valueOf(k)) || 0;
}

/** 勾选「跟随共用」⇒ 写 `null`；取消 ⇒ 写**当前生效值**（把现状固化下来，不是回到 0） */
function toggleFollow(k: string, on: boolean): void {
  if (on) {
    applyValue(k, null);
    return;
  }
  const cur = effectiveNum(k);
  applyValue(k, cur);
}

function applyValue(k: string, v: unknown): void {
  if (k === 'chineseConverterType') {
    reader.patchPrefs({ chineseConverterType: Number(v) });
    return;
  }
  if (k === 'textBold' || k === 'titleMode' || k === 'underlineMode' || k === 'pageAnim'
    || k === 'headerMode' || k === 'footerMode'
    || k.startsWith('tipHeader') || k.startsWith('tipFooter')) {
    // ★ 信息位是**枚举**，模板是字符串：两者都以前缀 `tip` 开头，必须分开判，
    //   否则模板输入会被 Number() 变成 NaN —— 那是「输入模板没反应」的直接原因。
    if (k.endsWith('Template')) commit({ [k]: String(v) } as ReadStyleOverride);
    else commit({ [k]: Number(v) } as ReadStyleOverride);
    return;
  }
  commit({ [k]: v } as ReadStyleOverride);
}

function nudge(k: string, delta: number): void {
  const f = activeFields.value.find((x) => x.key === k);
  if (!f || f.kind !== 'num') return;
  const step = f.step ?? 1;
  let cur = effectiveNum(k);
  if (!Number.isFinite(cur)) cur = 0;
  let next = Math.round((cur + delta * step) / step) * step;
  next = Math.max(f.min, Math.min(f.max, next));
  // 避免浮点显示一长串
  next = Number(next.toFixed(step < 1 ? 2 : 0));
  applyValue(k, next);
}

function onNumInput(k: string, e: Event): void {
  const f = activeFields.value.find((x) => x.key === k) as Extract<FieldDef, { kind: 'num' }> | undefined;
  const raw = Number((e.target as HTMLInputElement).value);
  if (!Number.isFinite(raw)) return;
  const v = f ? Math.max(f.min, Math.min(f.max, raw)) : raw;
  applyValue(k, v);
}

function onColorInput(k: string, e: Event): void {
  applyValue(k, (e.target as HTMLInputElement).value);
}
</script>

<template>
  <div class="rsp" data-read-style-panel :class="{ 'rsp-blocked': blocked }">
    <div v-if="blocked" class="rsp-hint err-text">
      这本书不在书架里 —— 单独样式存在书架条目上，<b>加入书架后</b>才能为它单独设置。
      （设置页里的改动是<b>全局默认</b>，对所有书生效。）
    </div>

    <label v-if="!blocked && effectiveTarget === 'book'" class="rsp-share">
      <input
        type="checkbox" :checked="reader.prefs.shareLayout"
        @change="reader.patchPrefs({ shareLayout: !reader.prefs.shareLayout })"
      />
      <span>共用布局（改全局默认，所有书生效）</span>
    </label>

    <div class="rsp-cats">
      <button
        v-for="s in TABS" :key="s.key"
        class="rsp-cat" :class="{ on: activeSection === s.key }"
        :data-tab="s.key"
        :disabled="blocked" @click="activeSection = s.key"
      >{{ s.label }}</button>
    </div>

    <div v-if="activeDef.note" class="rsp-note-in">{{ activeDef.note }}</div>

    <div v-if="!blocked" class="rsp-body">
      <!-- 预设：单击应用（★ 颜色按当前颜色集重定向） -->
      <div v-if="activeSection === 'preset'" class="rsp-presets">
        <button
          v-for="p in READ_STYLE_PRESETS" :key="p.key"
          class="rsp-preset" :title="p.label" :data-preset="p.key"
          @click="applyPreset(p)"
        >
          <span
            class="rsp-preset-swatch"
            :style="{ background: p.patch.bgStr, color: p.patch.textColor }"
          >文</span>
          <span class="rsp-preset-label">{{ p.label }}</span>
        </button>
      </div>

      <div v-for="f in activeFields" :key="`${activeSection}-${f.kind}-${f.label}`" class="rsp-row">
        <label class="rsp-label">{{ f.label }}</label>

        <!-- 数值：− 滑块 + -->
        <template v-if="f.kind === 'num'">
          <div class="rsp-num">
            <button class="rsp-nudge" :disabled="effectiveNum(f.key) <= f.min" @click="nudge(f.key, -1)">−</button>
            <input
              type="range" class="rsp-range" :min="f.min" :max="f.max" :step="f.step ?? 1"
              :value="effectiveNum(f.key)" :disabled="blocked || (f.nullable && isFollowing(f.key))"
              @input="onNumInput(f.key, $event)"
            />
            <button class="rsp-nudge" :disabled="effectiveNum(f.key) >= f.max" @click="nudge(f.key, 1)">+</button>
            <span class="rsp-value">{{ effectiveNum(f.key) }}<small v-if="f.unit">{{ f.unit }}</small></span>
            <!-- `#235` 「跟随共用」：勾上 = 写回 `null`（跟随两侧共用那份），滑块锁定 -->
            <label v-if="f.nullable" class="rsp-follow" title="勾上＝跟随末尾的「两侧共用字号」">
              <input
                type="checkbox" :checked="isFollowing(f.key)" :disabled="blocked"
                @change="toggleFollow(f.key, ($event.target as HTMLInputElement).checked)"
              />
              <span>跟随共用</span>
            </label>
          </div>
        </template>

        <!-- 枚举：按钮组 -->
        <template v-else-if="f.kind === 'sel'">
          <div class="rsp-btns">
            <button
              v-for="o in f.options" :key="o.value"
              class="rsp-btn" :class="{ on: String(valueOf(f.key)) === o.value }"
              :disabled="blocked" @click="applyValue(f.key, o.value)"
            >{{ o.label }}</button>
          </div>
        </template>

        <!-- 开关 -->
        <template v-else-if="f.kind === 'bool'">
          <button
            class="rsp-toggle" :class="{ on: valueOf(f.key) !== false }"
            :disabled="blocked" @click="applyValue(f.key, valueOf(f.key) === false)"
          >{{ valueOf(f.key) !== false ? '开' : '关' }}</button>
        </template>

        <!-- 颜色 -->
        <template v-else-if="f.kind === 'color'">
          <div class="rsp-color">
            <input
              type="color" :value="toRrGgBb(valueOf(f.key) as string | null)"
              :disabled="blocked || (f.nullable && valueOf(f.key) == null)"
              @input="onColorInput(f.key, $event)"
            />
            <label v-if="f.nullable" class="rsp-bool">
              <input
                type="checkbox" :checked="valueOf(f.key) == null"
                :disabled="blocked"
                @change="applyValue(f.key, ($event.target as HTMLInputElement).checked ? null : toRrGgBb(valueOf(f.key) as string | null))"
              />
              <span>跟随正文</span>
            </label>
          </div>
        </template>

        <!-- 文本（模板 / 自定义字体） -->
        <template v-else-if="f.kind === 'text'">
          <input
            class="rsp-text" type="text" :value="(valueOf(f.key) as string) ?? ''"
            :placeholder="f.placeholder" :disabled="blocked"
            @change="applyValue(f.key, ($event.target as HTMLInputElement).value)"
          />
        </template>
      </div>

      <!-- 模板占位符速查（只在该 Tab 显示，避免到处重复） -->
      <div v-if="activeSection === 'info'" class="rsp-ph">
        <span>可用占位符：</span>
        <code v-for="(v, k) in READER_INFO_PLACEHOLDERS" :key="k">{{ v }}</code>
      </div>
    </div>

    <div class="rsp-note">
      阅读样式默认存服务端；当前 tab 为「本书覆盖」时只影响当前这本书。
    </div>
  </div>
</template>

<style scoped>
.rsp { min-height: 0; }
.rsp-blocked { opacity: 0.55; }
.rsp-share {
  display: inline-flex; align-items: center; gap: 6px;
  margin-bottom: 8px; font-size: 12px; color: var(--text-0); cursor: pointer;
}
.rsp-note-in {
  flex: none;
  margin: 0 0 10px; padding: 7px 10px; border-radius: 6px;
  background: var(--bg-2); border: 1px solid var(--border);
  font-size: 12px; line-height: 1.6; color: var(--muted);
}
.rsp-presets {
  flex: none; display: grid; grid-template-columns: repeat(auto-fill, minmax(88px, 1fr)); gap: 8px; }
.rsp-preset {
  display: flex; flex-direction: column; align-items: center; gap: 6px;
  border: 1px solid var(--border); background: var(--bg-2); color: var(--text-0);
  border-radius: 8px; padding: 8px 6px; cursor: pointer;
}
.rsp-preset:hover { background: var(--bg-3); }
.rsp-preset-swatch {
  width: 48px; height: 64px; border-radius: 6px;
  display: flex; align-items: center; justify-content: center;
  font-size: 14px; font-weight: 700;
  box-shadow: 0 1px 4px rgba(0, 0, 0, 0.18);
}
.rsp-preset-label { font-size: 11.5px; color: var(--muted); }
.rsp-hint {
  flex: none;
  margin: 4px 0 10px; padding: 8px 10px; border-radius: 6px;
  background: var(--bg-2); font-size: 12.5px; line-height: 1.6;
}
.rsp-cats {
  flex: none;
  display: flex; gap: 6px; flex-wrap: wrap;
  padding-bottom: 10px; border-bottom: 1px solid var(--border);
  margin-bottom: 10px;
}
.rsp-cat {
  border: 1px solid var(--border); background: var(--bg-2); color: var(--text-0);
  border-radius: 6px; padding: 5px 12px; font-size: 12.5px; cursor: pointer;
  transition: background 0.12s, border-color 0.12s;
}
.rsp-cat:hover:not(:disabled) { background: var(--bg-3); }
.rsp-cat.on { background: var(--brand-soft); border-color: var(--brand); color: var(--brand); font-weight: 700; }
.rsp-cat:disabled { opacity: 0.5; cursor: not-allowed; }

/* ★ `#231`：内容区自己滚动。`flex:1 + min-height:0` 是关键 ——
   父级（`.rd-dlg-style`）有 `max-height`，不这样写的话 flex 子项会按内容高度撑开、**溢出浮层**。
   `padding-right` 给滚动条留位置，免得压住滑块。 */
.rsp-body {
  display: flex; flex-direction: column; gap: 10px;
  flex: 1; min-height: 0; overflow-y: auto; overscroll-behavior: contain;
  padding-right: 4px;
}
/* ★ `#232`：`flex: none` 不能少 —— `#231` 给 `.rsp-body` 加了 `flex:1 + overflow-y:auto`，
   而 flex column 的子项默认 `flex-shrink:1` ⇒ 高度不够时**每一行都被压扁**，
   按钮组与输入框挤在一起（用户 2026-10-03 截图红框：按钮/输入框堆叠）。
   ⇒ 行本身不参与收缩，滚动交给容器。 */
/* `#235` 「跟随共用」勾选 */
.rsp-follow {
  flex: none; display: inline-flex; align-items: center; gap: 4px;
  font-size: 11px; color: var(--muted); cursor: pointer; user-select: none;
  white-space: nowrap;
}
.rsp-follow input { margin: 0; cursor: pointer; }

.rsp-row {
  flex: none;
  display: flex; align-items: center; gap: 10px; justify-content: space-between;
  min-height: 32px;
}
.rsp-label { font-size: 12.5px; color: var(--text-0); min-width: 96px; }

.rsp-num { display: flex; align-items: center; gap: 8px; flex: 1; justify-content: flex-end; }
.rsp-nudge {
  width: 26px; height: 26px; border-radius: 4px; border: 1px solid var(--border);
  background: var(--bg-2); color: var(--text-0); font-size: 15px; line-height: 1;
  cursor: pointer; display: flex; align-items: center; justify-content: center;
}
.rsp-nudge:hover:not(:disabled) { background: var(--bg-3); }
.rsp-nudge:disabled { opacity: 0.35; cursor: not-allowed; }
.rsp-range { width: 140px; accent-color: var(--brand); }
.rsp-value {
  min-width: 52px; text-align: right; font-size: 12px; color: var(--text-0); font-variant-numeric: tabular-nums;
  font-family: var(--mono);
}
.rsp-value small { margin-left: 2px; color: var(--muted); font-size: 10px; }

.rsp-btns { display: flex; gap: 6px; flex-wrap: wrap; justify-content: flex-end; }
.rsp-btn {
  border: 1px solid var(--border); background: var(--bg-2); color: var(--text-0);
  border-radius: 6px; padding: 4px 10px; font-size: 12px; cursor: pointer;
}
.rsp-btn:hover:not(:disabled) { background: var(--bg-3); }
.rsp-btn.on { background: var(--brand-soft); border-color: var(--brand); color: var(--brand); font-weight: 700; }
.rsp-btn:disabled { opacity: 0.5; }

.rsp-toggle {
  border: 1px solid var(--border); background: var(--bg-2); color: var(--text-0);
  border-radius: 6px; padding: 4px 12px; font-size: 12px; cursor: pointer;
}
.rsp-toggle.on { background: var(--brand-soft); border-color: var(--brand); color: var(--brand); font-weight: 700; }

.rsp-color { display: flex; align-items: center; gap: 8px; }
.rsp-color input[type="color"] {
  width: 32px; height: 32px; padding: 0; border: 1px solid var(--border); border-radius: 6px;
  background: none; cursor: pointer;
}
.rsp-bool { display: inline-flex; align-items: center; gap: 5px; font-size: 11.5px; color: var(--muted); }

.rsp-text {
  flex: 1; min-width: 0; max-width: 260px;
  border: 1px solid var(--border); border-radius: 6px;
  background: var(--bg-2); color: var(--text-0);
  padding: 5px 8px; font-size: 12px; font-family: var(--font);
}
.rsp-text:focus { outline: none; border-color: var(--brand); }

.rsp-ph {
  flex: none;
  display: flex; flex-wrap: wrap; gap: 6px; align-items: center;
  margin-top: 6px; font-size: 11.5px; color: var(--muted);
}
.rsp-ph code {
  background: var(--bg-2); border: 1px solid var(--border); border-radius: 4px;
  padding: 1px 5px; font-family: var(--mono); font-size: 11px; color: var(--text-0);
}

.rsp-note {
  flex: none;
  margin-top: 12px; padding-top: 10px; border-top: 1px solid var(--border);
  font-size: 11px; color: var(--muted); line-height: 1.5;
}
</style>
