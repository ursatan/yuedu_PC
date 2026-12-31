// @vitest-environment jsdom
/**
 * R49（用户 2026-12-21 点名）：**品牌一致性**的三条锁。
 *
 * 用户原话：「导航文字图标『阅』与 favicon 图标不一致 → 重制图标，简约风『悦』」。
 * 这里把「字形只有一个来源」变成可复算的判据：
 *  ① 侧栏 / 设置「关于」都用 `BrandMark`（不许再各写一个「阅」字 div/span）；
 *  ② `public/favicon.svg` 与组件同字形（「悦」）同圆角比例（0.26），且 `index.html` 以 SVG 为主图标；
 *  ③ 首页统计含 TVBox 一项（旧版只数 MacCMS ⇒ 用户看到的「54 影视源·MacCMS」是漏项的数）。
 */
import { describe, expect, test } from 'vitest';
import { mount } from '@vue/test-utils';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import BrandMark from '../../src/components/BrandMark.vue';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const WEB = path.resolve(HERE, '../..');
const read = (rel: string) => fs.readFileSync(path.join(WEB, rel), 'utf8');

describe('R49 品牌标（简约「悦」）', () => {
  test('BrandMark：字形是「悦」，圆角 = 0.26 × 边长（34 → 9px）', () => {
    const w = mount(BrandMark, { props: { size: 34 } });
    expect(w.text()).toBe('悦');
    const style = w.attributes('style') || '';
    expect(style).toContain('width: 34px');
    expect(style).toContain('height: 34px');
    expect(style).toContain('border-radius: 9px');
    expect(w.attributes('aria-hidden')).toBe('true');
  });

  test('favicon.svg：同字形「悦」+ 同圆角比例（rx=17 / 64）', () => {
    const svg = read('public/favicon.svg');
    expect(svg).toContain('>悦</text>');
    expect(svg, '圆角必须是 0.26 × 64 ≈ 17').toMatch(/rx="17"/);
    expect(svg).toContain('#4f8cff');
    expect(svg).toContain('#a070ff');
  });

  test('index.html：以 SVG favicon 为主，旧 ICO 只作兜底', () => {
    const html = read('index.html');
    expect(html).toMatch(/rel="icon"[^>]*type="image\/svg\+xml"[^>]*href="\/favicon\.svg"/);
    // R94 已删掉 `alternate icon` 那一行（首屏少一笔 30 kB 的 `/favicon.ico` 请求）⇒ 这里锁「不再出现」，
    // 原断言「必须存在」是 R94 之前的口径（R121 / F-28 修公开仓 ci 时一并纠正）。
    // ⚠️ 只认**真正的标签行**：`index.html` 的注释里仍留着这行的历史说明，不能算命中。
    expect(html).not.toMatch(/^\s*<link[^>]*rel="alternate icon"/m);
    expect(html).toContain('悦读 YueDu');
  });

  test('侧栏与「关于」都走 BrandMark（不许再各写一份「阅」）', () => {
    for (const rel of ['src/layouts/MainLayout.vue', 'src/views/SettingsView.vue']) {
      const src = read(rel);
      expect(src, `${rel} 必须用 BrandMark`).toMatch(/<BrandMark\s+:size="/);
      expect(src, `${rel} 不许再出现手写的「阅」标`).not.toMatch(/>阅<\/span>|>阅<\/div>/);
    }
  });

  test('首页统计：影院源一张卡 = MacCMS + TVBox 全部影视源（R50 用户口径）', () => {
    const src = read('src/views/DashboardView.vue');
    expect(src).toMatch(/kind === 'maccms'/);
    expect(src).toMatch(/kind === 'tvbox'/);
    expect(src).toContain("videoCount.value + tvboxCount.value");
    expect(src).toContain('影院源 · MacCMS/TVBox');
    expect(src, 'R49 的独立 TVBox 卡已被用户否掉').not.toContain('站点源 · TVBox');
  });
});
