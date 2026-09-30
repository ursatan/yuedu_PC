<!--
  阅读样式面板（`#164`）—— **设置页与阅读界面共用同一套控件**。

  ## 为什么要共用一个组件（而不是各写一份）
  这一屏有 **20+ 个控件**（颜色 9 / 边距 4 / 标题 5 / 下划线 5 + 排版），写两遍必然漂移：
  同一个「段距」在两处的步子、上下限、提示语会慢慢不一样，而用户看到的却是同一个概念。
  区别只在**写到哪**：
    · `target="global"` → 设置页：写**全局默认**（`prefs`，服务端 `/api/user/prefs`）；
    · `target="book"`   → 阅读界面：写**当前这本书**（`ShelfBook.readStyle`，随书架同步）。
  取值来源也不同：global 读 `prefs`（全局），book 读 `readStyle`（**生效值**，含覆盖）。

  ## 单位与默认值
  一律照抄上游 `ReadBookConfig.Config`（行号写在契约 `GlobalReaderPrefs` 同名字段的注释里）。
  换算成 CSS 的规则在 `apps/web/src/styles/reader-theme.ts`（**唯一实现**）。
-->
<script setup lang="ts">
import { computed } from 'vue';
import type { ReadStyleKey, ReadStyleOverride } from '@yuedu/core/contract';
import { useReaderStore } from '../stores/reader';
import { UNDERLINE_MODE_OPTIONS } from '../styles/reader-theme';
import { toRrGgBb } from '../styles/ui-theme';

const props = withDefaults(defineProps<{ target?: 'global' | 'book' }>(), { target: 'global' });
const reader = useReaderStore();

/**
 * 值的来源。
 * ⚠️ 两个 target **必须**分开取：设置页显示的是「全局默认」，阅读界面显示的是「生效值」
 * （含本书覆盖）。若都取生效值，用户在设置页会看到「我明明改了全局、这里显示的还是本书覆盖的值」。
 * ⚠️ `reader` 是 **Pinia setup store** ⇒ 属性**已经自动解包**，这里**不能**写 `.value`
 * （写了会取到 `undefined`，而界面表现为「控件全是空的」，不报错）。
 */
const src = computed<Record<string, unknown>>(() =>
  props.target === 'book'
    ? (reader.readStyle as unknown as Record<string, unknown>)
    : (reader.prefs as unknown as Record<string, unknown>),
);

/** 本书覆盖模式下，书不在书架 ⇒ 没有地方存覆盖，界面如实说明并禁用（不偷偷把书加进书架） */
const blocked = computed(() => props.target === 'book' && !reader.canOverrideReadStyle);

function commit(patch: ReadStyleOverride): void {
  if (blocked.value) return;
  if (props.target === 'book') reader.patchBookReadStyle(patch);
  else reader.patchReadStyle(patch);
}

const num = (e: Event): number => Number((e.target as HTMLInputElement).value);

/* ---------------- 字段描述表（数据驱动，避免 20 段几乎相同的模板） ---------------- */

type Field =
  | { kind: 'num'; key: ReadStyleKey; label: string; hint: string; min: number; max: number; step?: number }
  | { kind: 'sel'; key: ReadStyleKey; label: string; hint: string; options: readonly { value: string; label: string }[] }
  | { kind: 'bool'; key: ReadStyleKey; label: string; hint: string }
  | { kind: 'color'; key: ReadStyleKey; label: string; hint: string; nullable?: boolean };

const TEXT_BOLD_OPTIONS = [
  { value: '0', label: '正常' },
  { value: '1', label: '粗体' },
  { value: '2', label: '细体' },
] as const;

const INDENT_OPTIONS = [
  { value: '', label: '无缩进' },
  { value: '　', label: '1 个全角空格' },
  { value: '　　', label: '2 个全角空格（默认）' },
] as const;

const TITLE_MODE_OPTIONS = [
  { value: '0', label: '居左' },
  { value: '1', label: '居中' },
  { value: '2', label: '隐藏' },
  { value: '3', label: '居右' },
] as const;

/** 下划线档位的下拉项 —— 取值来自 `styles/reader-theme.ts`（照抄上游常量），**不含 6**（CSS 无对应） */
const UNDERLINE_OPTIONS = UNDERLINE_MODE_OPTIONS.map((o) => ({ value: String(o.value), label: o.label }));

const GROUPS: ReadonlyArray<{ title: string; note: string; fields: readonly Field[] }> = [
  {
    title: '排版',
    note: '与上一节重复的项已合并到这里；单位换算见 reader-theme.ts',
    fields: [
      { kind: 'num', key: 'textSize', label: '正文字号', hint: '上游 textSize（px），默认 20', min: 8, max: 80 },
      { kind: 'num', key: 'lineSpacingExtra', label: '行间距', hint: '上游 lineSpacingExtra：**行高之外的增量**', min: 0, max: 200 },
      { kind: 'num', key: 'paragraphSpacing', label: '段间距', hint: '上游 paragraphSpacing（px）', min: 0, max: 200 },
      { kind: 'num', key: 'letterSpacing', label: '字间距', hint: '上游 letterSpacing（em）', min: -0.2, max: 2, step: 0.05 },
      { kind: 'sel', key: 'paragraphIndent', label: '首行缩进', hint: '上游是**字符串**（默认两个全角空格）', options: INDENT_OPTIONS },
      { kind: 'sel', key: 'textBold', label: '字重', hint: '上游 textBold：0 正常 / 1 粗体 / 2 细体', options: TEXT_BOLD_OPTIONS },
    ],
  },
  {
    title: '背景',
    note: '三套配色各一个背景色（白/夜/墨水屏）；透明度只作用于背景，不影响文字',
    fields: [
      { kind: 'color', key: 'bgStr', label: '白天背景', hint: '上游 bgStr，默认 #EEEEEE' },
      { kind: 'color', key: 'bgStrNight', label: '夜间背景', hint: '上游 bgStrNight，默认 #000000' },
      { kind: 'color', key: 'bgStrEInk', label: '墨水屏背景', hint: '上游 bgStrEInk，默认 #FFFFFF' },
      { kind: 'num', key: 'bgAlpha', label: '背景透明度', hint: '上游 bgAlpha，**百分比 0–100**（100 = 不透明）', min: 0, max: 100 },
    ],
  },
  {
    title: '文字颜色',
    note: '正文与强调（链接 / 关键词）各三套，按当前主题档位自动取用',
    fields: [
      { kind: 'color', key: 'textColor', label: '白天正文', hint: '上游 textColor，默认 #3E3D3B' },
      { kind: 'color', key: 'textColorNight', label: '夜间正文', hint: '上游 textColorNight，默认 #ADADAD' },
      { kind: 'color', key: 'textColorEInk', label: '墨水屏正文', hint: '上游 textColorEInk，默认 #000000' },
      { kind: 'color', key: 'textAccentColor', label: '白天强调', hint: '上游 textAccentColor，默认 #E53935' },
      { kind: 'color', key: 'textAccentColorNight', label: '夜间强调', hint: '上游 textAccentColorNight，默认 #FE4D55' },
      { kind: 'color', key: 'textAccentColorEInk', label: '墨水屏强调', hint: '上游 textAccentColorEInk，默认 #000000' },
    ],
  },
  {
    title: '正文边距',
    note: '正文与外边距之间的距离（px）—— 上游 Config.padding*，默认 上6 / 左16 / 右16 / 下6',
    fields: [
      { kind: 'num', key: 'paddingTop', label: '上', hint: '上游 paddingTop，默认 6', min: 0, max: 200 },
      { kind: 'num', key: 'paddingLeft', label: '左', hint: '上游 paddingLeft，默认 16', min: 0, max: 200 },
      { kind: 'num', key: 'paddingRight', label: '右', hint: '上游 paddingRight，默认 16', min: 0, max: 200 },
      { kind: 'num', key: 'paddingBottom', label: '下', hint: '上游 paddingBottom，默认 6', min: 0, max: 200 },
    ],
  },
  {
    title: '章节标题',
    note: '标题是正文之外的独立元素，这一组只影响它',
    fields: [
      { kind: 'sel', key: 'titleMode', label: '位置', hint: '上游 titleMode：0 居左 / 1 居中 / 2 隐藏 / 3 居右', options: TITLE_MODE_OPTIONS },
      { kind: 'color', key: 'titleColor', label: '标题颜色', hint: '上游 titleColor；**不勾选「跟随正文色」时**才用这个颜色', nullable: true },
      { kind: 'num', key: 'titleSize', label: '标题字号', hint: '上游 titleSize，**0 = 跟随正文**（哨兵值）', min: 0, max: 120 },
      { kind: 'num', key: 'titleTopSpacing', label: '上间距', hint: '上游 titleTopSpacing，默认 0', min: 0, max: 200 },
      { kind: 'num', key: 'titleBottomSpacing', label: '下间距', hint: '上游 titleBottomSpacing，默认 0', min: 0, max: 200 },
      { kind: 'num', key: 'titleLineSpacingExtra', label: '行高偏移', hint: '上游 titleLineSpacingExtra：**乘数**，(100+v)/100，v ∈ −20~30', min: -20, max: 30 },
    ],
  },
  {
    title: '下划线',
    note: '上游是「给正文每一行画线」（TextLine.kt），所以用 text-decoration 而不是 border-bottom',
    fields: [
      { kind: 'sel', key: 'underlineMode', label: '样式', hint: '上游 underlineMode，取值照抄 ReadBookConfig.kt:41-47', options: UNDERLINE_OPTIONS },
      { kind: 'color', key: 'underlineColor', label: '颜色', hint: '上游是 underlineColor + underlineColorSet 两个字段；这里用「跟随正文色」表达', nullable: true },
      { kind: 'num', key: 'underlineWidth', label: '粗细', hint: '上游 underlineWidth，默认 1；**≤ 0 表示不画**', min: 0, max: 8, step: 0.5 },
      { kind: 'num', key: 'underlineDistance', label: '与基线距离', hint: '上游 underlineDistance，默认 4', min: -8, max: 24, step: 0.5 },
      { kind: 'bool', key: 'underlineBodyEnabled', label: '正文行', hint: '上游 underlineBodyEnabled，默认开' },
      { kind: 'bool', key: 'underlineTitleEnabled', label: '标题行', hint: '上游 underlineTitleEnabled，默认开' },
    ],
  },
];

function valueOf(k: ReadStyleKey): unknown {
  return src.value[k as string];
}
</script>

<template>
  <div class="rsp" data-read-style-panel :class="{ 'rsp-blocked': blocked }">
    <div v-if="blocked" class="rsp-hint err-text">
      这本书不在书架里 —— 单独样式存在书架条目上，**加入书架后**才能为它单独设置。
      （设置页里的改动是**全局默认**，对所有书生效。）
    </div>
    <div v-else-if="target === 'book'" class="rsp-hint">
      这里改的只影响**当前这本书**；想改所有书的默认值，去「设置 → 阅读」。
      <button v-if="reader.hasBookReadStyle" class="btn mini" @click="reader.clearBookReadStyle()">
        ↺ 恢复跟随全局
      </button>
    </div>

    <div v-for="g in GROUPS" :key="g.title" class="rsp-group">
      <h4 class="rsp-title">{{ g.title }}</h4>
      <div class="rsp-note">{{ g.note }}</div>

      <div v-for="f in g.fields" :key="f.key" class="setting-row">
        <div class="setting-info">
          <b>{{ f.label }}</b><span>{{ f.hint }}</span>
        </div>
        <div class="setting-input">
          <!-- 数字 -->
          <input
            v-if="f.kind === 'num'"
            type="number" :min="f.min" :max="f.max" :step="f.step ?? 1"
            :disabled="blocked" :value="valueOf(f.key) as number"
            @change="commit({ [f.key]: num($event) } as ReadStyleOverride)"
          />
          <!-- 下拉 -->
          <select
            v-else-if="f.kind === 'sel'"
            :disabled="blocked" :value="String(valueOf(f.key))"
            @change="commit({ [f.key]: f.key === 'textBold' || f.key === 'titleMode' || f.key === 'underlineMode' ? Number(($event.target as HTMLSelectElement).value) : ($event.target as HTMLSelectElement).value } as ReadStyleOverride)"
          >
            <option v-for="o in f.options" :key="o.value" :value="o.value">{{ o.label }}</option>
          </select>
          <!-- 开关 -->
          <label v-else-if="f.kind === 'bool'" class="rsp-bool">
            <input
              type="checkbox" :disabled="blocked" :checked="valueOf(f.key) !== false"
              @change="commit({ [f.key]: ($event.target as HTMLInputElement).checked } as ReadStyleOverride)"
            />
            <span>{{ valueOf(f.key) !== false ? '开' : '关' }}</span>
          </label>
          <!-- 颜色（可选「跟随正文色」） -->
          <template v-else>
            <input
              type="color" :disabled="blocked" :value="toRrGgBb(valueOf(f.key) as string | null)"
              @input="commit({ [f.key]: ($event.target as HTMLInputElement).value } as ReadStyleOverride)"
            />
            <label v-if="f.nullable" class="rsp-bool">
              <input
                type="checkbox" :disabled="blocked" :checked="valueOf(f.key) == null"
                @change="commit({ [f.key]: ($event.target as HTMLInputElement).checked ? null : toRrGgBb(valueOf(f.key) as string | null) } as ReadStyleOverride)"
              />
              <span>跟随正文色</span>
            </label>
          </template>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.rsp-blocked { opacity: 0.55; }
.rsp-hint {
  margin: 4px 0 10px; padding: 8px 10px; border-radius: 6px;
  background: var(--bg-2); font-size: 12.5px; line-height: 1.6;
}
.rsp-group { margin: 14px 0 6px; }
.rsp-title { margin: 0 0 2px; font-size: 13px; color: var(--text-0); }
.rsp-note { font-size: 11.5px; color: var(--faint); margin-bottom: 6px; }
.rsp-bool { display: inline-flex; align-items: center; gap: 6px; font-size: 12.5px; }
</style>
