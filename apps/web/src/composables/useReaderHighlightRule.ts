import { ref } from 'vue';
import type { Ref } from 'vue';
import { emptyHighlightRule, type HighlightRule } from '@yuedu/core/contract';
import type { useReaderStore } from '../stores/reader';
import { toast as appToast } from '../toast';
import { parseHighlightStyle, serializeHighlightStyle, visibleHighlightStyle } from '../utils/highlight-style';

/**
 * 阅读浮层**第 6 组「高亮规则」**的编辑器草稿（从 `ReaderOverlay.vue` 原样搬出）。
 *
 * 搬出的是「动作栏 →『创建规则』→ 编辑器草稿」这一段：
 *  · `ruleEditDraft` / `ruleEditCreating`：编辑器对话框的入参（`null` = 不显示）；
 *  · `createRuleFromHighlight()`：把当前那条高亮转成规则草稿（上游 `ACTION_HIGHLIGHT_RULE`
 *    → `HighlightRuleEditDialog.create(pattern…)`）。
 *
 * ⚠️ 刻意**没搬**（留在组件里）：
 *  · `hrRulesOpen`（规则管理列表）与 `saveRuleEdit`（编辑器「保存」→ `hr.save` + 提示）——
 *    它们只**读/清**本组草稿，搬过去会把「列表 + 保存 + 草稿」三件事绑在一起；
 *    保存路径的提示文案与失败处理本来就和列表页共用。
 *
 * ★ **调用点在组件里必须排在 `useReaderMarks()` 之后**：本组只从动作栏**读**值
 *   （`hlMenuText` / `hlMenuTime` / `hlMenuOpen`），那几个是 `const`，提前引用会踩 TDZ。
 *   好在它只在用户点「创建规则」时才执行，对运行期没有任何顺序影响。
 *
 * 行为一字未改：预填字段（name 前 20 字 / pattern 字面量 / scope 书名 / 可见样式）、
 * 空文字提示文案、动作栏收起时机都与搬之前逐字相同（DOM 契约见
 * `apps/web/tests/mount/reader-marks.mount.ts` 第 11~13 条）。
 */

export interface ReaderHighlightRuleDeps {
  r: ReturnType<typeof useReaderStore>;
  /** 动作栏当前那条高亮的 **文字**（`pattern` 与 `name` 的来源） */
  hlMenuText: Ref<string>;
  /** 动作栏当前那条高亮的 `time`（主键；用来回查它的样式） */
  hlMenuTime: Ref<number>;
  /** 动作栏开关（创建草稿后要收起，别让两层浮层叠着） */
  hlMenuOpen: Ref<boolean>;
}

export function useReaderHighlightRule(deps: ReaderHighlightRuleDeps) {
  const { r, hlMenuText, hlMenuTime, hlMenuOpen } = deps;

  /** 编辑器草稿（`null` = 对话框不渲染；新建/编辑共用这一份） */
  const ruleEditDraft = ref<HighlightRule | null>(null);
  /** 新建态（只影响对话框标题「新建高亮规则」/「编辑高亮规则」） */
  const ruleEditCreating = ref(false);

  /**
   * 动作栏 →「创建规则」：`#262` 真实现（上游 `ACTION_HIGHLIGHT_RULE` 打开
   * `HighlightRuleEditDialog.create(pattern…)`）。
   * 预填：pattern = 这条高亮的文字（字面量匹配）、样式 = 这条高亮当前的样式、
   * scope = 当前书名（默认只对本书生效 —— 手工划线的语义就是「这本书的这句话」）。
   */
  function createRuleFromHighlight(): void {
    const h = r.currentHighlights.find((x) => x.time === hlMenuTime.value);
    const text = hlMenuText.value;
    hlMenuOpen.value = false;
    if (!text) { appToast('这条高亮没有文字，没法转规则', 'warn'); return; }
    ruleEditDraft.value = {
      ...emptyHighlightRule(Date.now()),
      name: text.slice(0, 20),
      pattern: text,
      isRegex: false,
      scope: r.detail?.title ?? null,
      style: h ? serializeHighlightStyle(visibleHighlightStyle(parseHighlightStyle(h.style))) : '',
    };
    ruleEditCreating.value = true;
  }

  return { ruleEditDraft, ruleEditCreating, createRuleFromHighlight };
}
