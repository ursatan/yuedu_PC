import { createHybridJsEvaluator } from '../packages/core/src/selector/js';
import { createVariableStore } from '../packages/core/src/store';

const code = `var cid='7621226646028160024';var cmd5='a1b2c3d4e5f6a7b8';
'data:;base64,'+java.base64Encode(cid+'/'+cmd5)+',{"type":"qm"}';`;

// ① 纯 L1（无 pool）：看快路入口在不在
const l1Only = createHybridJsEvaluator({ variables: createVariableStore() });
console.log('① 无 pool → __yueduFastExpr =', typeof (l1Only as any).__yueduFastExpr);

// ② 有 pool（生产形态）：一个假池子，只为让 createHybrid 走 worker 分支
const fakePool = {
  __yueduWorkerPool: true,
  eval: async () => ({ ok: true, value: 'WORKER' }),
  stats: () => ({ size: 1, busy: 0, queued: 0 }),
} as unknown as never;
const hyb = createHybridJsEvaluator({ variables: createVariableStore(), pool: fakePool });
console.log('② 有 pool → __yueduFastExpr =', typeof (hyb as any).__yueduFastExpr);

await hyb(code, {});
console.log('③ routeStats =', JSON.stringify((hyb as any).__yueduRouteStats));
