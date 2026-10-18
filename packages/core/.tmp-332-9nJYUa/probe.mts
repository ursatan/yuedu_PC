
import { getGlobalDispatcher } from 'undici';
import { installHardenedDispatcher } from '../src/net/net-agent.ts';
const before = getGlobalDispatcher();
const d = installHardenedDispatcher();
// 对照模式下 install 返回的是「当前 dispatcher 原样」（不是新建 agent）⇒ 身份相同
console.log(JSON.stringify({ same: d === before, name: d.constructor.name }));
