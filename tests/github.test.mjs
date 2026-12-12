// The real GitHub layer against a stubbed fetch: request shapes, base64, error kinds.
import test from 'node:test';
import assert from 'node:assert/strict';
import { GitHubAPI, toBase64, fromBase64 } from '../js/github.js';

const calls = [];
function stub(responses) {
  globalThis.fetch = async (url, opts) => {
    calls.push({ url, ...opts });
    const r = responses.shift();
    if (r === 'offline') throw new TypeError('Failed to fetch');
    return { status: r.status, ok: r.status < 300, json: async () => r.body };
  };
}

test('base64 round-trips UTF-8', () => {
  const s = '1½ goblet squat · 3 × 8–10';
  assert.equal(fromBase64(toBase64(s)), s);
});

test('get, list, put', async () => {
  const gh = new GitHubAPI({ token: 'T', owner: 'me', repo: 'repo', branch: 'main' });
  stub([
    { status: 200, body: { sha: 'a1', content: toBase64('{"x":1}') } },
    { status: 404, body: {} },
    { status: 200, body: [{ type: 'file', name: 'a.json', path: 'strength/log/a.json', sha: 's' }, { type: 'dir', name: 'd' }] },
    { status: 201, body: { content: { sha: 'b2' } } },
  ]);
  assert.deepEqual(await gh.get('strength/program.json'), { sha: 'a1', text: '{"x":1}' });
  assert.equal(calls[0].url, 'https://api.github.com/repos/me/repo/contents/strength/program.json?ref=main');
  assert.equal(calls[0].headers.Authorization, 'Bearer T');
  assert.equal(await gh.get('strength/missing.json'), null);
  assert.deepEqual(await gh.list('strength/log'), [{ name: 'a.json', path: 'strength/log/a.json', sha: 's' }]);
  assert.deepEqual(await gh.put('strength/log/a.json', 'hi ×', 'msg', 's'), { sha: 'b2' });
  const put = calls[3];
  assert.equal(put.method, 'PUT');
  assert.equal(put.url, 'https://api.github.com/repos/me/repo/contents/strength/log/a.json');
  assert.deepEqual(JSON.parse(put.body), { message: 'msg', content: toBase64('hi ×'), branch: 'main', sha: 's' });
});

test('error kinds', async () => {
  const gh = new GitHubAPI({ token: 'T', owner: 'me', repo: 'repo' });
  stub(['offline', { status: 401, body: {} }, { status: 403, body: {} }, { status: 409, body: {} }]);
  await assert.rejects(gh.get('x'), { kind: 'network' });
  await assert.rejects(gh.get('x'), { kind: 'auth' });
  await assert.rejects(gh.get('x'), { kind: 'auth' });
  await assert.rejects(gh.put('x', 'y', 'm', 'old'), { kind: 'conflict' });
});

test('token problems get clear messages', async () => {
  const gh = new GitHubAPI({ token: 'old', owner: 'me', repo: 'repo' });
  stub([{ status: 401, body: {} }, { status: 404, body: {} }, { status: 200, body: { private: true, default_branch: 'main', permissions: { push: true } } }]);
  await assert.rejects(gh.repoInfo(), /expired or been revoked/);
  await assert.rejects(gh.repoInfo(), /not found, or the token isn't allowed/);
  assert.deepEqual(await gh.repoInfo(), { private: true, defaultBranch: 'main', canPush: true });
  assert.equal(calls.at(-1).url, 'https://api.github.com/repos/me/repo');
});
