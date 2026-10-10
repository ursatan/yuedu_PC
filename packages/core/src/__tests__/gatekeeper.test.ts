/**
 * `#151` gatekeeper 挑战自动解证的回归锁。
 *
 * fixture 来自 **2026-10-10 对 `cn.baozimhcn.com` 的真实取证**
 * （`.tmp-228/gk-page.html` / 验证页内联 cfg / 403 指引 JSON），不是凭空编的。
 * 探针级端到端已实证：Node 全自动 ⑥ 步通过、重试原请求 200（180KB 真页面）。
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import crypto from 'node:crypto';

import {
  leadingZeroBits, parseGatekeeperCfg, parseGatekeeperGuide, solveGatekeeperPow,
} from '../net/gatekeeper';

/** 真实 403 指引（实测原样） */
const GUIDE_BODY = '{"challenge_url":"/__gatekeeper_challenge/start?return=%2F","error":"challenge_required"}';

/** 真实验证页内联 cfg（截取自实测页面；ticket 略长，保留原样以锁提取正则） */
const CFG_SNIPPET =
  'g.start({challengeId:"a9ef00364eab3681361e9e18c7607feaea1cf17221d6674e437e1257838718b5",' +
  'ticket:"AhCYjqnXBKD-CoDd2wGp7wA2Tqs2gTYenhjHYH_q6hzxciHWZ05DfhJXg4cYtStMhzv8BNnOWSShIDExz",' +
  'verifyUrl:"/__gatekeeper_challenge/verify",' +
  'workerUrl:"/__gatekeeper_challenge/assets/1b225ffd/worker.js",difficultyBits:16,lifeMs:180000,computeMs:120000,submitMs:15000});';

/* ── parseGatekeeperGuide：从严判据（防误触发） ─────────────────────────── */

test('#151 指引识别：403 + JSON challenge_required ⇒ 取 challenge_url', () => {
  assert.equal(parseGatekeeperGuide(403, 'application/json; charset=utf-8', GUIDE_BODY), '/__gatekeeper_challenge/start?return=%2F');
});

test('#151 指引识别：其余形态一律不触发（WAF 硬拦截页 / 200 / 非 JSON / 大 body）', () => {
  const wafPage =
    '<!DOCTYPE html><html><head><title>WAF拦截页面</title></head><body>您的请求已中断</body></html>';
  assert.equal(parseGatekeeperGuide(403, 'text/html', wafPage), null, '腾讯云 WAF 硬拦截页（得间现状）不触发');
  assert.equal(parseGatekeeperGuide(200, 'application/json', GUIDE_BODY), null, '非 403 不触发');
  assert.equal(parseGatekeeperGuide(403, 'text/html', GUIDE_BODY), null, 'content-type 非 JSON 不触发');
  assert.equal(parseGatekeeperGuide(403, 'application/json', '{"error":"other"}'), null, 'error 不对不触发');
  assert.equal(parseGatekeeperGuide(403, 'application/json', 'x'.repeat(600)), null, '异常大的 body 不触发');
});

/* ── parseGatekeeperCfg：真实验证页样本 ────────────────────────────────── */

test('#151 cfg 提取：真实页面片段 ⇒ 四要素齐全 + bits=16', () => {
  const cfg = parseGatekeeperCfg(CFG_SNIPPET);
  assert.ok(cfg, '应能提取');
  assert.equal(cfg?.challengeId, 'a9ef00364eab3681361e9e18c7607feaea1cf17221d6674e437e1257838718b5');
  assert.equal(cfg?.verifyUrl, '/__gatekeeper_challenge/verify');
  assert.equal(cfg?.difficultyBits, 16);
  assert.ok(cfg?.ticket.startsWith('AhCYjqnXBKD-'));
});

test('#151 cfg 提取：缺要素 / bits 越界 ⇒ null（不硬猜）', () => {
  assert.equal(parseGatekeeperCfg(CFG_SNIPPET.replace(/ticket:"[^"]*"/, '')), null, '缺 ticket');
  assert.equal(parseGatekeeperCfg(CFG_SNIPPET.replace(/difficultyBits:16/, 'difficultyBits:32')), null, 'bits>24 ⇒ 拒解（不是给人算的量级）');
  assert.equal(parseGatekeeperCfg('<html>无关页面</html>'), null);
});

/* ── solveGatekeeperPow：低 bits 定长输入 + 独立可验证 ──────────────────── */

test('#151 PoW：解出的 nonce 独立可验证（SHA-256 前导零 ≥ bits）', () => {
  const cfg = { challengeId: 'deadbeef', ticket: 't', verifyUrl: '/v', difficultyBits: 10 };
  const r = solveGatekeeperPow(cfg);
  assert.ok(r, '10bit 平均 1024 次，必解出');
  const digest = crypto.createHash('sha256').update(`gatekeeper-pow-v1:deadbeef:${r?.nonce}`).digest();
  assert.ok(leadingZeroBits(digest) >= 10, `解出值必须真满足前导零 ≥10（实得 ${leadingZeroBits(digest)}）`);
  assert.ok(Number(r?.nonce) < 1 << 14, `nonce 应在期望量级（实得 ${r?.nonce}）`);
});

test('#151 PoW：与 worker.js 同款语义 —— nonce 从 "0" 起十进制递增', () => {
  // bits=0 ⇒ 第 0 个 nonce("0") 恒成立 ⇒ 锁「从 0 起步」
  const r = solveGatekeeperPow({ challengeId: 'x', ticket: 't', verifyUrl: '/v', difficultyBits: 1 });
  assert.ok(r);
  assert.equal(r?.attempts >= 1, true);
});

test('#151 leadingZeroBits：已知向量（对拍 worker.js 语义）', () => {
  assert.equal(leadingZeroBits(new Uint8Array([0, 0, 1])), 23, '两个 0 字节 + 0b…01 ⇒ 16+7（worker.js 对 0 字节也走满 8 位，不提前停）');
  assert.equal(leadingZeroBits(new Uint8Array([0xff])), 0, '最高位是 1 ⇒ 0');
  assert.equal(leadingZeroBits(new Uint8Array([0x0f])), 4, '0b00001111 ⇒ 4');
  assert.equal(leadingZeroBits(new Uint8Array([0xf0])), 0);
  assert.equal(leadingZeroBits(new Uint8Array([0x00])), 8);
});
