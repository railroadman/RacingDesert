// Track editor dev API (scripts/editor-api.mjs): list / read / save custom tracks. Run: npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, copyFileSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import http from 'node:http';
import { createEditorApi } from '../scripts/editor-api.mjs';
import { compileModel } from '../src/editor/compile.js';
import { newOvalModel } from '../src/editor/model.js';

function sandbox() {
  const root = mkdtempSync(join(tmpdir(), 'editor-api-'));
  copyFileSync('track.json', join(root, 'track.json'));
  mkdirSync(join(root, 'src/tracks/neon'), { recursive: true });
  copyFileSync('src/tracks/neon/track.json', join(root, 'src/tracks/neon/track.json'));
  return root;
}
const oval = (id, env = 'desert') => { const m = newOvalModel(env); m.id = id; m.name = 'Овал'; return compileModel(m); };

test('list: built-in tracks are read-only, saved tracks appear', () => {
  const root = sandbox();
  const api = createEditorApi({ root });
  assert.deepEqual(api.list().map((t) => [t.id, t.builtin]), [['desert', true], ['neon', true]]);
  api.save('my-oval', oval('my-oval'));
  assert.deepEqual(api.list().map((t) => [t.id, t.builtin, t.env]), [['desert', true, 'desert'], ['neon', true, 'neon'], ['my-oval', false, 'desert']]);
  rmSync(root, { recursive: true });
});

test('save writes CRLF JSON into src/tracks/custom and read returns it', () => {
  const root = sandbox();
  const api = createEditorApi({ root });
  api.save('my-oval', oval('my-oval'));
  const file = join(root, 'src/tracks/custom/my-oval.json');
  const text = readFileSync(file, 'utf8');
  assert.ok(text.endsWith('\r\n') && !/[^\r]\n/.test(text));
  assert.equal(api.read('my-oval').meta.id, 'my-oval');
  assert.equal(api.read('neon').width, 16);
  rmSync(root, { recursive: true });
});

test('save refuses bad / reserved ids, id mismatch, unknown env and tracks with errors', () => {
  const root = sandbox();
  const api = createEditorApi({ root });
  const status = (fn) => { try { fn(); return 200; } catch (e) { return e.status; } };
  assert.equal(status(() => api.save('../evil', oval('../evil'))), 400);
  assert.equal(status(() => api.save('desert', oval('desert'))), 400);
  assert.equal(status(() => api.save('aa', oval('bb'))), 400);
  const moon = oval('moon'); moon.meta.env = 'moon';
  assert.equal(status(() => api.save('moon', moon)), 400);
  const broken = oval('broken'); broken.pickups = [];
  assert.equal(status(() => api.save('broken', broken)), 422);
  assert.equal(status(() => api.read('nope')), 404);
  assert.equal(status(() => api.read('..%2Fx')), 404);
  assert.ok(!existsSync(join(root, 'src/tracks/custom/broken.json')));
  rmSync(root, { recursive: true });
});

test('middleware: GET list, POST save, cross-origin POST refused', async () => {
  const root = sandbox();
  const api = createEditorApi({ root });
  const server = http.createServer((req, res) => api.middleware(req, res, () => { res.statusCode = 404; res.end('next'); }));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  try {
  const base = `http://127.0.0.1:${server.address().port}`;
  const list = await (await fetch(`${base}/__editor/tracks`)).json();
  assert.equal(list.length, 2);
  const body = JSON.stringify(oval('web-oval'));
  const ok = await fetch(`${base}/__editor/track/web-oval`, { method: 'POST', headers: { 'content-type': 'application/json' }, body });
  assert.equal(ok.status, 200);
  const evil = await fetch(`${base}/__editor/track/evil-one`, { method: 'POST', headers: { 'content-type': 'application/json', origin: 'https://evil.example' }, body: JSON.stringify(oval('evil-one')) });
  assert.equal(evil.status, 403);
  const nullOrigin = await fetch(`${base}/__editor/track/null-one`, { method: 'POST', headers: { 'content-type': 'application/json', origin: 'null' }, body: JSON.stringify(oval('null-one')) });
  assert.equal(nullOrigin.status, 403);
  const plain = await fetch(`${base}/__editor/track/plain-one`, { method: 'POST', headers: { 'content-type': 'text/plain' }, body: JSON.stringify(oval('plain-one')) });
  assert.equal(plain.status, 415);
  assert.equal(await (await fetch(`${base}/other`)).text(), 'next');
  } finally {
    server.closeAllConnections();
    server.close();
    rmSync(root, { recursive: true });
  }
});
