/** 探针：@css: 规则被切成了什么段（怀疑被当 JS 段求值） */
import { splitSourceRule, detectMode } from '../packages/core/src/selector/rule-analyzer';
const r = '@css:.text-content1 .c-en@text||.text-content1@text';
console.log('detectMode →', JSON.stringify(detectMode(r, false)));
console.log('segments →', JSON.stringify(splitSourceRule(r), null, 0).slice(0, 400));
const r2 = '@css:.text-content1@text';
console.log('单段 →', JSON.stringify(splitSourceRule(r2)).slice(0, 200));
