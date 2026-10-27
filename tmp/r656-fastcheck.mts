import { createHybridJsEvaluator, createJsEvaluator } from '../packages/core/src/selector/js';
import { createVariableStore } from '../packages/core/src/store';

const code = `var cid='7621226646028160024';var cmd5='a1b2c3d4e5f6a7b8';
'data:;base64,'+java.base64Encode(cid+'/'+cmd5)+',{"type":"qm"}';`;
const expect = 'data:;base64,' + Buffer.from('7621226646028160024/a1b2c3d4e5f6a7b8').toString('base64') + ',{"type":"qm"}';

const fakePool = { __yueduWorkerPool: true, eval: async () => ({ ok: true, value: 'WORKER' }), stats: () => ({ size: 1, busy: 0, queued: 0 }) } as unknown as never;
const hyb = createHybridJsEvaluator({ variables: createVariableStore(), pool: fakePool });
const got = await hyb(code, {});
console.log('快路结果与期望一致:', got === expect, '| 值=', JSON.stringify(got).slice(0, 60));

// 老路（L1 单独）对照，确认两者同值
const l1 = createJsEvaluator({ variables: createVariableStore() });
const old = await l1(code, {});
console.log('L1 同值:', old === expect);
