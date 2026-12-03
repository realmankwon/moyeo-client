const assert = require('node:assert/strict');
const test = require('node:test');
const { validateTools, resolveToolLink } = require('../electron/external-tools.cjs');

test('matches a registered mail URL exactly and preserves other links', () => {
  const launch = 'https://mattermost.example.org/plugins/io.moyeo.hiworks-sso/inbox';
  const tools = validateTools([{ name: '웹메일', url: launch, source: 'https://mail.example.org' }]);
  assert.equal(resolveToolLink('https://mail.example.org/', tools), launch);
  assert.equal(resolveToolLink('https://mail.example.org/message/1', tools), 'https://mail.example.org/message/1');
  assert.equal(resolveToolLink('https://mail.example.org/', []), 'https://mail.example.org/');
});

test('rejects non-HTTPS, embedded credentials, and ambiguous link mappings', () => {
  for (const url of ['http://example.org', 'https://a:b@example.org', 'file:///test']) {
    assert.throws(() => validateTools([{ name: '도구', url }]));
  }
  const tool = { name: '도구', url: 'https://tool.example.org', source: 'https://mail.example.org' };
  assert.throws(() => validateTools([tool, { ...tool, source: tool.source + '/' }]));
});
