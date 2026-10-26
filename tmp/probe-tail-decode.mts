/**
 * 取证：`,{options}` 尾巴里的 `decodeURIComponent` 会破坏 body 内部合法转义。
 * 书旗听书 jsLib 里预置的 body 形如 `data=Oy5…%2BN9f…%2FAT…`，实际发出变成 `+`/`/`。
 */
import { prepareUrl } from '../packages/core/src/net/url-prep';

const body = 'data=Oy5Sv6oXIdjwjTsAt2H73m7%2BN9fEVyuETUa8ThZy%2BEYKmnXNt8oQLkVblmmJ5%2FoW648vOQETKTy';
const raw = `https://ocean.shuqireader.com/api/bcq/x?_reqid=1,${JSON.stringify({ method: 'POST', body })}`;
const out = prepareUrl(raw);
console.log('入参 body:', body.slice(0, 60));
console.log('出参 body:', String(out.option?.['body'] ?? '').slice(0, 60));
console.log('一致 =', out.option?.['body'] === body);
console.log('url =', out.url);
