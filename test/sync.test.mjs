// The Gist connection behind the change alerts (js/sync.js): which Gist a token ends up on.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const mem = new Map();
globalThis.localStorage = { getItem: (k) => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, String(v)), removeItem: (k) => mem.delete(k) };
const { account, gist, ALERT_FILE } = await import('../site/js/sync.js');

// A stand-in for the GitHub API holding `gists`; records what was asked of it.
function github(gists, status = 200) {
  const calls = [];
  globalThis.fetch = async (url, opts = {}) => {
    const path = url.replace('https://api.github.com', '');
    calls.push(`${opts.method || 'GET'} ${path}`);
    const json = (body) => ({ ok: status === 200, status, json: async () => body });
    if (status !== 200) return json({});
    if (path.startsWith('/gists?')) return json(gists);
    if (path === '/gists') { const g = { id: 'new', files: JSON.parse(opts.body).files }; gists.push(g); return json(g); }
    return json(gists.find((g) => '/gists/' + g.id === path));
  };
  return calls;
}

test('a Gist that already holds the alerts is reused, ahead of one from the old checklist', async () => {
  github([{ id: 'old', files: { 'tahoe-run-checklist.json': {} } }, { id: 'al', files: { [ALERT_FILE]: {} } }]);
  await account.connect('tok');
  assert.equal(account.status(), 'ok');
  assert.equal(gist.id(), 'al');
});

test('a Gist made for the old checklist is still recognised, and its file is left alone', async () => {
  const calls = github([{ id: 'other', files: { 'notes.md': {} } }, { id: 'old', files: { 'tahoe-run-checklist.json': { content: '[1]' } } }]);
  await account.connect('tok');
  assert.equal(gist.id(), 'old');
  assert.deepEqual(calls, ['GET /gists?per_page=100']);
});

test('with neither, a private Gist is created, and the alerts file in it reads as empty', async () => {
  const gists = [];
  github(gists);
  await account.connect('tok');
  assert.equal(gist.id(), 'new');
  assert.equal(await gist.read(ALERT_FILE), null);
});

test('a rejected token is reported and no Gist is remembered', async () => {
  github([], 401);
  await account.connect('bad');
  assert.equal(account.status(), 'err');
  assert.match(account.error(), /401/);
  assert.equal(gist.id(), null);
  account.disconnect();
  assert.equal(account.hasToken(), false);
});
