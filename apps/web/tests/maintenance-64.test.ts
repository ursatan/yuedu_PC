/**
 * R64（B4 数据与日志治理）**数据与保留期**面板的静态契约锁。
 *
 * 为什么能静态锁：这块的价值全在「数字来自服务端、口径只有一处」——
 *  · 前端不许自己算保留期（7/90 必须来自 `/api/maintenance/data` 的 `retention`）；
 *  · 「立即清理过期」必须调 `POST /api/maintenance/sweep`（与服务端定时那轮同一实现），
 *    不许在前端拼「按日期删文件」之类第二套判据。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SRC = path.resolve(HERE, '../src');
const read = (rel: string): string => fs.readFileSync(path.join(SRC, rel), 'utf8');

const SETTINGS = read('views/SettingsView.vue');
const PANEL = read('components/MaintenancePanel.vue');
const API = read('utils/maintenance.ts');

test('① 设置页有「数据与保留期」分区，并渲染 MaintenancePanel', () => {
  assert.match(SETTINGS, /\{ id: 'data', name: '数据与保留期' \}/, '导航里要有这一项');
  assert.match(SETTINGS, /section === 'data'[\s\S]{0,120}<MaintenancePanel \/>/, '该分区必须渲染面板');
  assert.match(SETTINGS, /import MaintenancePanel from '\.\.\/components\/MaintenancePanel\.vue'/, '组件要真的引入');
});

test('② 两个端点只此一处：盘点 GET + 清扫 POST', () => {
  assert.match(API, /fetch\('\/api\/maintenance\/data'\)/, '盘点走 GET /api/maintenance/data');
  assert.match(API, /fetch\('\/api\/maintenance\/sweep', \{ method: 'POST' \}\)/, '清扫走 POST /api/maintenance/sweep');
  // 面板只能经 utils 调，不许自己写 fetch('/api/...')
  assert.doesNotMatch(PANEL, /fetch\('\/api\//, '面板不许直接发请求（口径要收在 utils 一处）');
});

test('③ 保留期只显示、不自己算：模板里不出现硬编码天数', () => {
  assert.match(PANEL, /\{\{ retention\.logDays \}\}/, '日志天数必须来自接口');
  assert.match(PANEL, /\{\{ retention\.cacheDays \}\}/, '缓存天数必须来自接口');
  const tpl = PANEL.slice(PANEL.indexOf('<template>'), PANEL.indexOf('</template>'));
  assert.ok(tpl.length > 200, '模板截取失败');
  // 硬编码「7 天 / 90 天」是这块最容易漂的地方（服务端已经支持 env 覆盖）
  assert.doesNotMatch(tpl, /(7|90)\s*天/, '模板里不许硬编码 7 天 / 90 天（必须用 retention.*）');
  assert.match(PANEL, /data-maint-sweep/, '清扫按钮要有稳定的选择器（挂载/探针用）');
});
