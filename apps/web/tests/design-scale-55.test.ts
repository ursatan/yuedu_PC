/**
 * R55 **设计档位**的回归锁（字号 6+3 / 断点 5 / 动效 3 / 按钮 3）。
 *
 * 三件事：
 *  ① `styles/theme.css` 里必须真的有这四组令牌，且取值与守卫脚本的判据一致（改档位要一起改）；
 *  ② 动效与按钮**已经收敛到位**（越档数必须为 0）—— 这两类本轮真改过；
 *  ③ 字号与断点的存量按文件登记在 `design-scale-baseline.json`，**只许减少**：
 *     用例断言「当前越档数 == 基线登记数」，任何新增都会在这里红（而不是等到用户截图）。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const WEB = path.resolve(HERE, '..');
const THEME = fs.readFileSync(path.join(WEB, 'src/styles/theme.css'), 'utf8');
const BASE = JSON.parse(fs.readFileSync(path.join(WEB, 'scripts/design-scale-baseline.json'), 'utf8'));

test('① 令牌在册：字号六档 + 标题三档 + 动效三档 + 按钮三档', () => {
  for (const [k, v] of [
    ['--fs-1', '10.5px'], ['--fs-2', '11px'], ['--fs-3', '11.5px'],
    ['--fs-4', '12px'], ['--fs-5', '12.5px'], ['--fs-6', '13px'],
    ['--fs-title', '15px'], ['--fs-h1', '19px'], ['--fs-display', '26px'],
    ['--dur-1', '120ms'], ['--dur-2', '160ms'], ['--dur-3', '240ms'],
    ['--btn-h-1', '22px'], ['--btn-h-2', '26px'], ['--btn-h-3', '32px'],
  ] as const) {
    assert.match(THEME, new RegExp(`${k}:\\s*${v.replace('.', '\\.')}`), `theme.css 缺 ${k}: ${v}`);
  }
  // 断点五档进不了 @media，只能写成注释口径 —— 至少要在令牌块里声明出来
  for (const bp of ['1280', '1100', '1024', '860', '760']) {
    assert.ok(THEME.includes(bp), `theme.css 的档位注释里要写明断点 ${bp}`);
  }
});

test('② 动效与按钮已收敛：越档数必须为 0', () => {
  const out = execFileSync(process.execPath, [path.join(WEB, 'scripts/check-design-scale.mjs'), '--json'], { encoding: 'utf8' });
  const r = JSON.parse(out);
  assert.equal(r.ok, true, `守卫不通过：${JSON.stringify(r.worse)}`);
  assert.equal(r.total.duration, 0, 'transition 里不许再有裸时长（只许 var(--dur-1|2|3)）');
  assert.equal(r.total.button, 0, '按钮高度只许 22 / 26 / 32（或 var(--btn-h-*)）');
});

test('③ 字号 / 断点的存量基线：当前越档数 == 基线登记数（只许减少）', () => {
  const sum = (obj: Record<string, number> | undefined): number =>
    Object.values(obj ?? {}).reduce((n, v) => n + Number(v), 0);
  const out = execFileSync(process.execPath, [path.join(WEB, 'scripts/check-design-scale.mjs'), '--json'], { encoding: 'utf8' });
  const r = JSON.parse(out);
  assert.equal(r.total.font, sum(BASE.font), '字号越档数变了：减少了就把 baseline 一起改小');
  assert.equal(r.total.breakpoint, sum(BASE.breakpoint), '断点越档数变了：减少了就把 baseline 一起改小');
});
