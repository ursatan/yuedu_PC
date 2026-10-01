<!--
  阅读样式浮层（用户 2026-09-30 Add）。

  与上一版「简单堆叠」的区别：
  · 顶部一排分类入口，把 20+ 个控件收进 7 个 tab；
  · 数值型用「− / 滑块 / +」三件套，视觉上更紧凑；
  · 枚举型用按钮组，减少下拉展开；
  · 颜色/开关直接可见；
  · 简繁转换也收进来（它是全局偏好，这里只提供入口）。

   still 区分 target：
    · global → 改 `reader.prefs`（现在只在设置页阅读分区？已移到阅读界面，组件保留能力）；
    · book   → 改当前书的 `ShelfBook.readStyle` 覆盖。
-->
<script setup lang="ts">
import { computed, ref } from 'vue';
import type { ReadStyleKey, ReadStyleOverride } from '@yuedu/core/contract';
import { useReaderStore } from '../stores/reader';
import { UNDERLINE_MODE_OPTIONS } from '../styles/reader-theme';
import { toRrGgBb } from '../styles/ui-theme';
import { CHINESE_CONVERT_OPTIONS } from '../utils/chinese-convert';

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

/** 翻页动画（`PageAnim.kt:9-17`） */
const PAGE_ANIM_OPTIONS = [
  { value: '0', label: '覆盖' },
  { value: '1', label: '滑动' },
  { value: '2', label: '仿真' },
  { value: '3', label: '滚动' },
  { value: '4', label: '无动画' },
] as const;

/** 文字颜色和背景预设（照抄上游 `defaultData/readConfig.json` 的 6 套命名样式） */
const READ_STYLE_PRESETS = [
  { key: 'wechat', label: '微信读书', patch: { bgStr: '#c0edc6', textColor: '#0b0b0b', textAccentColor: '#E53935', bgStrNight: '#000000', textColorNight: '#ADADAD', textAccentColorNight: '#FE4D55', bgStrEInk: '#FFFFFF', textColorEInk: '#000000', textAccentColorEInk: '#000000', bgAlpha: 100 } },
  { key: 'p1', label: '预设1', patch: { bgStr: '#FFFFFF', textColor: '#000000', textAccentColor: '#E53935', bgStrNight: '#000000', textColorNight: '#FFFFFF', textAccentColorNight: '#FE4D55', bgStrEInk: '#FFFFFF', textColorEInk: '#000000', textAccentColorEInk: '#000000', bgAlpha: 100 } },
  { key: 'p2', label: '预设2', patch: { bgStr: '#DDC090', textColor: '#3E3422', textAccentColor: '#834E00', bgStrNight: '#3C3F43', textColorNight: '#DCDFE1', textAccentColorNight: '#FE4D55', bgStrEInk: '#FFFFFF', textColorEInk: '#000000', textAccentColorEInk: '#000000', bgAlpha: 100 } },
  { key: 'p3', label: '预设3', patch: { bgStr: '#C2D8AA', textColor: '#596C44', textAccentColor: '#E53935', bgStrNight: '#3C3F43', textColorNight: '#88C16F', textAccentColorNight: '#FE4D55', bgStrEInk: '#FFFFFF', textColorEInk: '#000000', textAccentColorEInk: '#000000', bgAlpha: 100 } },
  { key: 'p4', label: '预设4', patch: { bgStr: '#DBB8E2', textColor: '#68516C', textAccentColor: '#801314', bgStrNight: '#3C3F43', textColorNight: '#F6AEAE', textAccentColorNight: '#90BFF5', bgStrEInk: '#FFFFFF', textColorEInk: '#000000', textAccentColorEInk: '#000000', bgAlpha: 100 } },
  { key: 'p5', label: '预设5', patch: { bgStr: '#ABCEE0', textColor: '#3D4C54', textAccentColor: '#E53935', bgStrNight: '#3C3F43', textColorNight: '#90BFF5', textAccentColorNight: '#FE4D55', bgStrEInk: '#FFFFFF', textColorEInk: '#000000', textAccentColorEInk: '#000000', bgAlpha: 100 } },
] as const;

function applyPreset(p: (typeof READ_STYLE_PRESETS)[number]): void {
  commit(p.patch as ReadStyleOverride);
}

type FieldDef =
  | { kind: 'num'; key: ReadStyleKey | 'chineseConverterType'; label: string; min: number; max: number; step?: number; unit?: string }
  | { kind: 'sel'; key: ReadStyleKey | 'chineseConverterType'; label: string; options: readonly { value: string; label: string }[] }
  | { kind: 'bool'; key: ReadStyleKey | 'chineseConverterType'; label: string }
  | { kind: 'color'; key: ReadStyleKey | 'chineseConverterType'; label: string; nullable?: boolean };

type Section = { key: string; label: string; fields: FieldDef[] };

const SECTIONS: Section[] = [
  { key: 'preset', label: '预设', fields: [] },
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
    key: 'bg',
    label: '背景',
    fields: [
      { kind: 'color', key: 'bgStr', label: '白天背景' },
      { kind: 'color', key: 'bgStrNight', label: '夜间背景' },
      { kind: 'color', key: 'bgStrEInk', label: '墨水屏背景' },
      { kind: 'num', key: 'bgAlpha', label: '背景透明度', min: 0, max: 100, unit: '%' },
    ],
  },
  {
    key: 'color',
    label: '文字',
    fields: [
      { kind: 'color', key: 'textColor', label: '白天正文' },
      { kind: 'color', key: 'textColorNight', label: '夜间正文' },
      { kind: 'color', key: 'textColorEInk', label: '墨水屏正文' },
      { kind: 'color', key: 'textAccentColor', label: '白天强调' },
      { kind: 'color', key: 'textAccentColorNight', label: '夜间强调' },
      { kind: 'color', key: 'textAccentColorEInk', label: '墨水屏强调' },
    ],
  },
  {
    key: 'padding',
    label: '边距',
    fields: [
      { kind: 'num', key: 'paddingTop', label: '上', min: 0, max: 200, unit: 'px' },
      { kind: 'num', key: 'paddingLeft', label: '左', min: 0, max: 200, unit: 'px' },
      { kind: 'num', key: 'paddingRight', label: '右', min: 0, max: 200, unit: 'px' },
      { kind: 'num', key: 'paddingBottom', label: '下', min: 0, max: 200, unit: 'px' },
    ],
  },
  {
    key: 'title',
    label: '标题',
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
    key: 'convert',
    label: '简繁',
    fields: [
      { kind: 'sel', key: 'chineseConverterType', label: '简繁转换', options: CHINESE_CONVERT_OPTIONS.map((o) => ({ value: String(o.value), label: o.label })) },
    ],
  },
  {
    key: 'anim',
    label: '动画',
    fields: [
      { kind: 'sel', key: 'pageAnim', label: '翻页动画', options: PAGE_ANIM_OPTIONS },
    ],
  },
];

const activeSection = ref<string>('layout');
const activeFields = computed(() => SECTIONS.find((s) => s.key === activeSection.value)?.fields ?? []);

function valueOf(k: string): unknown {
  if (k === 'chineseConverterType') return reader.prefs.chineseConverterType;
  return src.value[k];
}

function applyValue(k: string, v: unknown): void {
  if (k === 'chineseConverterType') {
    reader.patchPrefs({ chineseConverterType: Number(v) });
    return;
  }
  if (k === 'textBold' || k === 'titleMode' || k === 'underlineMode' || k === 'pageAnim') {
    commit({ [k]: Number(v) } as ReadStyleOverride);
    return;
  }
  commit({ [k]: v } as ReadStyleOverride);
}

function nudge(k: string, delta: number): void {
  const f = activeFields.value.find((x) => x.key === k);
  if (!f || f.kind !== 'num') return;
  const step = f.step ?? 1;
  let cur = Number(valueOf(k));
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
        v-for="s in SECTIONS" :key="s.key"
        class="rsp-cat" :class="{ on: activeSection === s.key }"
        :disabled="blocked" @click="activeSection = s.key"
      >{{ s.label }}</button>
    </div>

    <div v-if="!blocked" class="rsp-body">
      <!-- 预设：文字颜色和背景 -->
      <div v-if="activeSection === 'preset'" class="rsp-presets">
        <button
          v-for="p in READ_STYLE_PRESETS" :key="p.key"
          class="rsp-preset" :title="p.label"
          @click="applyPreset(p)"
        >
          <span
            class="rsp-preset-swatch"
            :style="{ background: p.patch.bgStr, color: p.patch.textColor }"
          >文</span>
          <span class="rsp-preset-label">{{ p.label }}</span>
        </button>
      </div>

      <div v-for="f in activeFields" :key="f.key" class="rsp-row">
        <label class="rsp-label">{{ f.label }}</label>

        <!-- 数值：− 滑块 + -->
        <template v-if="f.kind === 'num'">
          <div class="rsp-num">
            <button class="rsp-nudge" :disabled="Number(valueOf(f.key)) <= f.min" @click="nudge(f.key, -1)">−</button>
            <input
              type="range" class="rsp-range" :min="f.min" :max="f.max" :step="f.step ?? 1"
              :value="valueOf(f.key)" :disabled="blocked"
              @input="onNumInput(f.key, $event)"
            />
            <button class="rsp-nudge" :disabled="Number(valueOf(f.key)) >= f.max" @click="nudge(f.key, 1)">+</button>
            <span class="rsp-value">{{ valueOf(f.key) }}<small v-if="f.unit">{{ f.unit }}</small></span>
          </div>
        </template>

        <!-- 下拉 / 按钮组 -->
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
      </div>
    </div>

    <div class="rsp-note">
      阅读样式默认存服务端；当前 tab 为「本书覆盖」时只影响当前这本书。
    </div>
  </div>
</template>

<style scoped>
.rsp-blocked { opacity: 0.55; }
.rsp-share {
  display: inline-flex; align-items: center; gap: 6px;
  margin-bottom: 8px; font-size: 12px; color: var(--text-0); cursor: pointer;
}
.rsp-presets { display: grid; grid-template-columns: repeat(auto-fill, minmax(88px, 1fr)); gap: 8px; }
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
  margin: 4px 0 10px; padding: 8px 10px; border-radius: 6px;
  background: var(--bg-2); font-size: 12.5px; line-height: 1.6;
}
.rsp-cats {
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

.rsp-body { display: flex; flex-direction: column; gap: 10px; }
.rsp-row {
  display: flex; align-items: center; gap: 10px; justify-content: space-between;
  min-height: 32px;
}
.rsp-label { font-size: 12.5px; color: var(--text-0); min-width: 72px; }

.rsp-num { display: flex; align-items: center; gap: 8px; flex: 1; justify-content: flex-end; }
.rsp-nudge {
  width: 26px; height: 26px; border-radius: 4px; border: 1px solid var(--border);
  background: var(--bg-2); color: var(--text-0); font-size: 15px; line-height: 1;
  cursor: pointer; display: flex; align-items: center; justify-content: center;
}
.rsp-nudge:hover:not(:disabled) { background: var(--bg-3); }
.rsp-nudge:disabled { opacity: 0.35; cursor: not-allowed; }
.rsp-range {
  width: 140px; accent-color: var(--brand);
}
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

.rsp-note {
  margin-top: 12px; padding-top: 10px; border-top: 1px solid var(--border);
  font-size: 11px; color: var(--muted); line-height: 1.5;
}
</style>
