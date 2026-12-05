import assert from 'node:assert/strict';
import test from 'node:test';
import { publicBranding } from './public-branding.mjs';
test('public bootstrap returns only configured display name and safe logo', () => {
  const value = publicBranding({
    appName: '团队选品工作区',
    logo: 'data:image/png;base64,YWJj',
    workspaceName: 'private',
    researchAccessKey: 'secret',
    apiKey: 'private-key',
  });
  assert.deepEqual(value, {
    appName: '团队选品工作区',
    logo: 'data:image/png;base64,YWJj',
  });
  for (const logo of [
    'javascript:alert(1)',
    'data:text/html,secret',
    'https://user:password@example.com/logo.png',
  ])
    assert.equal(publicBranding({ logo }).logo, '/admin/hci-logo.svg');
  assert.equal(publicBranding({ logo: '/hci-logo.svg' }).logo, '/admin/hci-logo.svg');
});

test('former default names and absent branding use the renamed platform', () => {
  for (const appName of [
    undefined,
    '',
    '知衡情报',
    '情报工作区',
    'Luckdate 情报系统',
    'Luckdate情报系统',
    'Luckdate选品情报系统',
  ]) {
    assert.equal(publicBranding({ appName }).appName, '跨境选品监控平台');
  }
});
