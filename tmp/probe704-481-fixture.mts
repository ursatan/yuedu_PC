/**
 * `#704` 取证：`#481`/`#518` 那条用例为什么红 —— 是「代码坏了」还是「用例的假页面太小」。
 *
 * 做法：完全照抄 `packages/facade/src/__tests__/hub.test.ts:96` 的结构，
 * 只把「重放返回的 HTML」换成长度像真页面的（>500 字节），看 `calls` 会不会变回 1。
 * 不修改仓库里的测试文件。
 */
import { EngineHub, noopSandbox, type HubOptions } from '../packages/facade/src/index';
import type { EngineContext, RuleEngine, UnifiedListResult, UnifiedRequest } from '@yuedu/core';

const REPLAY_HTML_SHORT = '<html>真页面内容</html>'; // 18 字符 —— 原用例用的
const REPLAY_HTML_LONG = `<html><head><title>真页面</title></head><body>${'<p>正文段落占位</p>'.repeat(40)}</body></html>`;

async function run(replayHtml: string, action: 'home' | 'content'): Promise<{ calls: number; titles: string[] }> {
  const calls: string[] = [];
  const engine: RuleEngine<unknown, unknown> = {
    kind: 'probe481',
    version: '0.0.0',
    capabilities: ['home'],
    detect: (raw: unknown) => (raw as Record<string, unknown>)?.['__kind'] === 'probe481',
    compile: (raw: unknown) => ({ ok: true, rule: raw, issues: [] }),
    async home(_rule: unknown, req: UnifiedRequest, ctx: EngineContext): Promise<UnifiedListResult> {
      const r1 = await ctx.http.request('https://x.test/list/1');
      const r2 = await ctx.http.request('https://x.test/list/1');
      return {
        items: [
          {
            id: 'x',
            kind: 'book',
            title: `b1=${String(r1.body).length} b2=${String(r2.body).length}`,
            layout: 'grid-card',
            payload: {},
          },
        ],
        page: { page: req.page ?? 1, pageCount: 1, total: 0, hasMore: false },
      };
    },
  } as unknown as RuleEngine<unknown, unknown>;

  const hub = new EngineHub({
    sandbox: noopSandbox,
    httpFactory: () => ({
      async request() {
        return {
          status: 403,
          headers: {},
          body: '<!DOCTYPE html><title>Just a moment...</title>cloudflare challenge',
          url: '',
        } as never;
      },
    }),
    antibotReplay: async (url: string, sourceId: string) => {
      calls.push(`${sourceId}|${url}`);
      return { html: replayHtml };
    },
  } as unknown as HubOptions);
  hub.registerEngine(engine);
  hub.importSource({ __kind: 'probe481', name: 'p' }, { id: 'P' });
  const r = (await hub.run(action, 'P', { action, page: 9 })) as UnifiedListResult;
  return { calls: calls.length, titles: r.items.map((i) => String(i.title)) };
}

const short = await run(REPLAY_HTML_SHORT, 'home');
console.log('假页面', REPLAY_HTML_SHORT.length, '字符 ⇒ 重放次数 =', short.calls, '| title =', short.titles[0]);

const long = await run(REPLAY_HTML_LONG, 'home');
console.log('假页面', REPLAY_HTML_LONG.length, '字符 ⇒ 重放次数 =', long.calls, '| title =', long.titles[0]);

console.log(
  short.calls === 2 && long.calls === 1
    ? '结论：#518 成功缓存逻辑本身没问题，红的是用例的 18 字符假页面被 #668 的「<500 = 空壳」判掉'
    : '结论：与预期不符，需要重新查（缓存逻辑可能真有问题）',
);
