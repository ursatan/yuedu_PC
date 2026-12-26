/** `#943` 网盘直链识别：只认媒体主机，网页地址不许误判（否则代理白跑一跳还带上 Cookie）。 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { panPlatformOfUrl } from './pan-cdn';

test('#943 夸克直链（实测 412→206 的那个 host）', () => {
  assert.equal(
    panPlatformOfUrl('https://dl-c-zb-u.drive.quark.cn/GxZRrr48/44/f84.mkv?auth_key=1&token=2'),
    'quark',
  );
});

test('#943 百度 / UC 直链', () => {
  assert.equal(panPlatformOfUrl('https://d.pcs.baidu.com/file/abc?fid=1'), 'baidu');
  assert.equal(panPlatformOfUrl('https://pcs.baidu.com/rest/2.0/pcs/file?method=download'), 'baidu');
  assert.equal(panPlatformOfUrl('https://dl-abc.drive.uc.cn/x/y'), 'uc');
});

test('★ 对偶：网页地址不误判（pan.quark.cn / www.baidu.com / 普通 CDN）', () => {
  assert.equal(panPlatformOfUrl('https://pan.quark.cn/s/305791ed9507'), '');
  assert.equal(panPlatformOfUrl('https://www.baidu.com/s?wd=1'), '');
  assert.equal(panPlatformOfUrl('https://v.qq.com/a.m3u8'), '');
  assert.equal(panPlatformOfUrl('不是URL'), '');
});
