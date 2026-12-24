/**
 * `B-12` **`java.createSign`**（Legado `JsExtensions.kt` 的 `createSign(charset, content, privateKey, publicKey?, type?)`）。
 *
 * 语义：
 *  · `type` 是 Java `Signature` 算法名（缺省 `SHA256withRSA`；认 `RSA`=SHA1withRSA / SHA1|224|384|512withRSA / MD5withRSA）；
 *  · 私钥/公钥收 **PEM**（`BEGIN …`）或 **base64 的 DER**（PKCS8/SPKI，PKCS1 自动包一层，与 `createAsymmetricCrypto` 同口径）；
 *  · 返回 **base64** 签名；给了 `publicKey` 时先验签，验不过返回 `''`（对齐上游）；
 *  · **未知 type / charset ⇒ 抛可读错误**（不许静默返回空串 —— 那会把「类型写错」伪装成「签名失败」）。
 *
 * 已知向量用**自造 PEM**（RSA-2048）固定，签名逐字比对；同值在 L1 与 worker 两端各跑一遍。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, verify } from 'node:crypto';

import { createJsEvaluator } from '../selector/js';
import { createWorkerSandboxPool } from '../sandbox/worker-pool';
import { createVariableStore } from '../store';
import { JAVA_WORKER_METHODS, javaImplementedMethodSet } from '../diag/java-surface';
import { summarizeJavaGaps } from '../diag/java-gaps';

/** 固定私钥（PKCS8 PEM，RSA-2048，测试专用；不是任何真实站点的密钥） */
const PRIV_PEM = `-----BEGIN PRIVATE KEY-----
MIIEvAIBADANBgkqhkiG9w0BAQEFAASCBKYwggSiAgEAAoIBAQCaEi5m2fPrfByW
qHx91Y8+NMhqBDhMfJOCnGAzjxDKnhOeWDwEVkHu+tKFB35tbM6TyjwzsqwEbVwp
pCIleMlF89msu+YeWKWO8CDe+UeieI06vpsELLlTxp14sCxul6DGRm8RRus8RsSP
F8BhX8L0HEwz8FUooW7Yd+J8PhN3edwFC/HGWL2w3VQHhC3iB4ZRnenWJWTZqPCC
WkKamolypXvEhkQ+2SGW9dn9ST6yy/41wDYrGU+GbMTH20+pDF2TUWCcSFIgHEkr
7GDuCLNe2zEJlvIWAsQcp/dsEQHpjUe7jygtAawMRmg4H5BpADbSRcr6bVdN6mGZ
BZqSidM5AgMBAAECggEADkyirtwKpe/qbVcs2rbv6PuYIDLNENg9DpG54f8ktVFv
i7Ivu81PqEDyOfOEmd5P2+qYpMmv6mdF9v1rR+QKdioYKU51IJrknrwNqPQk4GDk
5q9bDsuh1bMo2VMshIUhIFXYKBfXbEw7IPa43bC4FNTtg6KKHM/CzGdwB0zxnJR3
Sbtmr1+0uenRIxrW3TNikvcFOoAICGBMVppFm+pR74Mas2z2hS438x9fEphn+YzR
CLtA3AlX8/MnS0Nk9GXhtgMgV0Kb585eXUWw2xGHm2bpzpwQaXVb8pnxA13JPROX
XJ4/aV68q6zSlvv04qXmltsPLC+lTCOqjFslnhE/WwKBgQDXOde1A9ydquuOGnrx
SAtpT+JtJn845HViLMgwZH0qSy/Rmxy9lR5FOOFj8NKZg9X5bYv6HKt/Wo4T7iYm
TmOGdSk9n5VFtGcDlMr+WFqfmb1lsPkwn068i3xMGsjB+aUk81Y5CMoaN9EZXIVG
ogiN1BPwx1rACkpibXONnQB4MwKBgQC3QmkE5bz1FqbKlHaE+FXlel+fN+tB+UUe
Ymx/rJ3Jz+TaJAoCetAWtUXNESLYXT7ZLUmG+1VhrZn+Niq/AbFGPAZoy3VnWvdy
roII4mPeZ8OyPV6k18nrU+UqxJczzPBYej/2Kkri5SAW/oNAInnD2vX7JOAmLtBj
1/nBp53K4wKBgBsKb2mUxKEimlnORegOrzBaEw63qYBSY9Uj3zsFRRyNOcLSBDhl
hdoYnWjbFvqmr7mY499Wvs1PaU5ju3NQofyAt9/ALxcE5XRzu1VdcHVg8YTXSVes
jE3wEHvXWaXVYcRUtl6QFiRZIvJWx3/qV7zKCn9T7Lj4EgRvz/bY5Pg1AoGAVx7n
NkDRl+Jw4JW70nMMws9ubg7zdKXASjWYRwoU6UBAF8RSTeN80Y7T5C1lV17c5fo1
nkoVyR3yu3uczrlLQYx/r4oqAjyorohvoTGfMLg7vJyYRd2gTJPRuodDKokfKbDU
f36To1Ix8zyDwRWitY1+qypYtU5EG3MtdPbueOkCgYBjdUFOVTkRP15C2vl4l4l2
yXhfQiYY9oPB8dl0JEgDBSzAyhs0sCOpMoORHiStK4WCUZxDnDk2BFqRL6cwRBv4
fn0NejerLXz2T4c2+V01m3hmHs1EmSRU3pOM0FywH8nY13ooIjPa/Exv53Oy1rww
OusCL5GiU6zptkg7GnzcRQ==
-----END PRIVATE KEY-----`;

/** 对应公钥（SPKI PEM） */
const PUB_PEM = `-----BEGIN PUBLIC KEY-----
MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAmhIuZtnz63wclqh8fdWP
PjTIagQ4THyTgpxgM48Qyp4Tnlg8BFZB7vrShQd+bWzOk8o8M7KsBG1cKaQiJXjJ
RfPZrLvmHliljvAg3vlHoniNOr6bBCy5U8adeLAsbpegxkZvEUbrPEbEjxfAYV/C
9BxMM/BVKKFu2HfifD4Td3ncBQvxxli9sN1UB4Qt4geGUZ3p1iVk2ajwglpCmpqJ
cqV7xIZEPtkhlvXZ/Uk+ssv+NcA2KxlPhmzEx9tPqQxdk1FgnEhSIBxJK+xg7giz
XtsxCZbyFgLEHKf3bBEB6Y1Hu48oLQGsDEZoOB+QaQA20kXK+m1XTephmQWakonT
OQIDAQAB
-----END PUBLIC KEY-----`;

/** 同一把私钥的 base64 DER（PKCS8）——Legado 源里常见的传参形态 */
const PRIV_DER_B64 =
  'MIIEvAIBADANBgkqhkiG9w0BAQEFAASCBKYwggSiAgEAAoIBAQCaEi5m2fPrfByWqHx91Y8+NMhqBDhMfJOCnGAzjxDKnhOeWDwEVkHu+tKFB35tbM6TyjwzsqwEbVwppCIleMlF89msu+YeWKWO8CDe+UeieI06vpsELLlTxp14sCxul6DGRm8RRus8RsSPF8BhX8L0HEwz8FUooW7Yd+J8PhN3edwFC/HGWL2w3VQHhC3iB4ZRnenWJWTZqPCCWkKamolypXvEhkQ+2SGW9dn9ST6yy/41wDYrGU+GbMTH20+pDF2TUWCcSFIgHEkr7GDuCLNe2zEJlvIWAsQcp/dsEQHpjUe7jygtAawMRmg4H5BpADbSRcr6bVdN6mGZBZqSidM5AgMBAAECggEADkyirtwKpe/qbVcs2rbv6PuYIDLNENg9DpG54f8ktVFvi7Ivu81PqEDyOfOEmd5P2+qYpMmv6mdF9v1rR+QKdioYKU51IJrknrwNqPQk4GDk5q9bDsuh1bMo2VMshIUhIFXYKBfXbEw7IPa43bC4FNTtg6KKHM/CzGdwB0zxnJR3Sbtmr1+0uenRIxrW3TNikvcFOoAICGBMVppFm+pR74Mas2z2hS438x9fEphn+YzRCLtA3AlX8/MnS0Nk9GXhtgMgV0Kb585eXUWw2xGHm2bpzpwQaXVb8pnxA13JPROXXJ4/aV68q6zSlvv04qXmltsPLC+lTCOqjFslnhE/WwKBgQDXOde1A9ydquuOGnrxSAtpT+JtJn845HViLMgwZH0qSy/Rmxy9lR5FOOFj8NKZg9X5bYv6HKt/Wo4T7iYmTmOGdSk9n5VFtGcDlMr+WFqfmb1lsPkwn068i3xMGsjB+aUk81Y5CMoaN9EZXIVGogiN1BPwx1rACkpibXONnQB4MwKBgQC3QmkE5bz1FqbKlHaE+FXlel+fN+tB+UUeYmx/rJ3Jz+TaJAoCetAWtUXNESLYXT7ZLUmG+1VhrZn+Niq/AbFGPAZoy3VnWvdyroII4mPeZ8OyPV6k18nrU+UqxJczzPBYej/2Kkri5SAW/oNAInnD2vX7JOAmLtBj1/nBp53K4wKBgBsKb2mUxKEimlnORegOrzBaEw63qYBSY9Uj3zsFRRyNOcLSBDhlhdoYnWjbFvqmr7mY499Wvs1PaU5ju3NQofyAt9/ALxcE5XRzu1VdcHVg8YTXSVesjE3wEHvXWaXVYcRUtl6QFiRZIvJWx3/qV7zKCn9T7Lj4EgRvz/bY5Pg1AoGAVx7nNkDRl+Jw4JW70nMMws9ubg7zdKXASjWYRwoU6UBAF8RSTeN80Y7T5C1lV17c5fo1nkoVyR3yu3uczrlLQYx/r4oqAjyorohvoTGfMLg7vJyYRd2gTJPRuodDKokfKbDUf36To1Ix8zyDwRWitY1+qypYtU5EG3MtdPbueOkCgYBjdUFOVTkRP15C2vl4l4l2yXhfQiYY9oPB8dl0JEgDBSzAyhs0sCOpMoORHiStK4WCUZxDnDk2BFqRL6cwRBv4fn0NejerLXz2T4c2+V01m3hmHs1EmSRU3pOM0FywH8nY13ooIjPa/Exv53Oy1rwwOusCL5GiU6zptkg7GnzcRQ==';

/** 已知向量（Node `crypto.createSign('RSA-SHA256')` 对上面私钥/内容的签名，base64） */
const CONTENT = 'yuedu-R27-createSign|书源签名向量|2026-12-18';
const EXPECTED_SIGN =
  'JWLQsBAT1cN2aGENcSouAw5dTn0QX6a0LMkS++wwIqB2bxahYskI9Vjm3QT3bC8LkFp/zkWshkA6l6sNy5DBsLu0NS+7Ldj7pW1I4ZgLn8EaBvXrz7xzdK1vcKwt72n1aYSAPUHmUArUqGJFuvx9qeD+FochtibjeAu0EHB07oNLhXXCjfB5SKI954OiskEdJ5LPYdtfjj6EpnRl1lY8McK4wjmBITk5fDyPo+zZeFRxXmaA8nvjrWDqbYXl2n2ItlJdMceysNtU8eDpNsH3JxYuJj4EZ4utbrideSOzan9Q+lQpa7B5vsV/K39XEJOnHwwtNmAfLh5J1MFHxCS9Qw==';

function l1Evaluator() {
  return createJsEvaluator({ variables: createVariableStore() }) as (code: string, b: Record<string, unknown>) => unknown;
}

test('B-12 ① 已知向量逐字相等（PEM 与 base64 DER 两种私钥形态同值）', () => {
  const ev = l1Evaluator();
  const byPem = String(ev(`java.createSign('UTF-8', content, priv)`, { content: CONTENT, priv: PRIV_PEM }));
  assert.equal(byPem, EXPECTED_SIGN, '已知向量（SHA256withRSA）必须逐字相等');
  const byDer = String(ev(`java.createSign('UTF-8', content, priv)`, { content: CONTENT, priv: PRIV_DER_B64 }));
  assert.equal(byDer, EXPECTED_SIGN, 'base64 DER 私钥必须解出同一签名（Legado 常见传参形态）');
});

test('B-12 ② 验签往返：公钥验签通过；传 publicKey 参数时验不过返回空串', () => {
  const ev = l1Evaluator();
  assert.equal(
    verify('RSA-SHA256', Buffer.from(CONTENT, 'utf-8'), PUB_PEM, Buffer.from(EXPECTED_SIGN, 'base64')),
    true,
    'Node 侧验签必须通过（证明签名确实是该私钥/该内容）',
  );
  // 传 publicKey ⇒ 内部先验签，通过返回同一签名
  const withPub = String(
    ev(`java.createSign('UTF-8', content, priv, pub)`, { content: CONTENT, priv: PRIV_PEM, pub: PUB_PEM }),
  );
  assert.equal(withPub, EXPECTED_SIGN);
  // 不匹配的公钥 ⇒ 返回空串（对齐上游：验不过等于没签成）
  const { publicKey: otherPub } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const wrong = String(
    ev(`java.createSign('UTF-8', content, priv, pub)`, {
      content: CONTENT,
      priv: PRIV_PEM,
      pub: otherPub.export({ type: 'spki', format: 'pem' }),
    }),
  );
  assert.equal(wrong, '', '公钥不匹配时不得返回签名');
});

test('B-12 ③ 未知类型 ⇒ 抛可读错误（不静默返回空串）', () => {
  const ev = l1Evaluator();
  assert.throws(
    () => ev(`java.createSign('UTF-8', content, priv, null, 'SHA256withECDSA')`, { content: CONTENT, priv: PRIV_PEM }),
    /不支持的签名类型.*SHA256withECDSA/,
  );
  assert.throws(
    () => ev(`java.createSign('GBK', content, priv)`, { content: CONTENT, priv: PRIV_PEM }),
    /不支持的 charset/,
  );
});

test('B-12 ④ 四段一致性：同一 fixture 在 L1 / worker 两端结果逐字相同', async () => {
  const pool = createWorkerSandboxPool({ size: 1, defaultTimeoutMs: 10_000 });
  const code = `java.createSign('UTF-8', content, priv)`;
  const bindings = { content: CONTENT, priv: PRIV_PEM };
  const l1 = String(l1Evaluator()(code, bindings));
  const worker = String(await pool.eval<string>({ code, bindings }));
  assert.equal(l1, EXPECTED_SIGN, 'L1 端结果不对');
  assert.equal(worker, l1, 'worker 与 L1 结果必须逐字相同');
  // worker 端的错误路径同样可读（不是静默空串）
  await assert.rejects(
    () => pool.eval<string>({ code: `java.createSign('UTF-8', content, priv, null, 'NOPE')`, bindings }),
    /不支持的签名类型/,
  );
});

test('B-12 ⑤ 注册面：java-surface 31 个 worker 方法含 createSign，java-gaps 不再报缺口', () => {
  assert.equal(JAVA_WORKER_METHODS.length, 31, `JAVA_WORKER_METHODS 应为 31 个，实得 ${JAVA_WORKER_METHODS.length}`);
  assert.ok(JAVA_WORKER_METHODS.includes('createSign'), 'JAVA_WORKER_METHODS 缺 createSign');
  assert.ok(javaImplementedMethodSet().has('createSign'), 'javaImplementedMethodSet 缺 createSign（L131 会误报）');
  const gaps = summarizeJavaGaps([
    {
      id: 'demo',
      name: '演示源',
      raw: {
        bookSourceUrl: 'https://demo.test',
        bookSourceName: '演示源',
        ruleContent: { content: `@js: java.createSign('SHA256withRSA')` },
      },
    },
  ]);
  assert.deepEqual(
    gaps.methods.filter((m) => m.method === 'createSign'),
    [],
    'createSign 已实现 ⇒ 不得再出现在能力缺口清单里',
  );
});
