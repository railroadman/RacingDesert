// Track editor dev API (used by the Vite dev plugin in vite.config.js; never part of a build).
//   GET  /__editor/tracks      -> [{ id, name, env, builtin }]
//   GET  /__editor/track/<id>  -> track.json data
//   POST /__editor/track/<id>  -> write src/tracks/custom/<id>.json (custom ids only, track must have no errors)
import { readFileSync, writeFileSync, mkdirSync, readdirSync, existsSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';
import { isValidCustomId, ENV_IDS } from '../src/tracks/custom.js';
import { formatTrackJson } from '../src/editor/compile.js';
import { validateTrack } from '../src/editor/validate.js';

const BUILTIN = [
  { id: 'desert', name: 'Пустыня', env: 'desert', file: 'track.json' },
  { id: 'neon', name: 'Ночной город', env: 'neon', file: 'src/tracks/neon/track.json' },
];
const MAX_BODY = 4 * 1024 * 1024;

class ApiError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

export function createEditorApi({ root }) {
  const customDir = resolve(root, 'src/tracks/custom');
  const customFile = (id) => {
    const f = resolve(customDir, `${id}.json`);
    if (!f.startsWith(customDir + sep)) throw new ApiError(400, 'bad path');
    return f;
  };
  const readJson = (f) => JSON.parse(readFileSync(f, 'utf8'));

  function list() {
    const out = BUILTIN.map(({ id, name, env }) => ({ id, name, env, builtin: true }));
    if (!existsSync(customDir)) return out;
    for (const f of readdirSync(customDir).filter((n) => n.endsWith('.json')).sort()) {
      const id = f.slice(0, -5);
      if (!isValidCustomId(id)) continue;
      try {
        const meta = readJson(join(customDir, f)).meta || {};
        out.push({ id, name: meta.name || id, env: meta.env || 'desert', builtin: false });
      } catch { /* unreadable file: not listed */ }
    }
    return out;
  }

  function read(id) {
    const b = BUILTIN.find((t) => t.id === id);
    if (b) return readJson(join(root, b.file));
    if (!isValidCustomId(id)) throw new ApiError(404, 'no such track');
    const f = customFile(id);
    if (!existsSync(f)) throw new ApiError(404, 'no such track');
    return readJson(f);
  }

  function save(id, data) {
    if (!isValidCustomId(id)) throw new ApiError(400, 'id: 2-24 символа a-z, 0-9, «-»; не desert/neon');
    if (!data || typeof data !== 'object' || !data.meta || data.meta.id !== id) throw new ApiError(400, 'meta.id не совпадает с id');
    if (!ENV_IDS.includes(data.meta.env)) throw new ApiError(400, 'неизвестное окружение');
    const errors = validateTrack(data, data.meta.env).filter((i) => i.level === 'error');
    if (errors.length) throw new ApiError(422, errors.map((e) => e.msg).join('; '));
    mkdirSync(customDir, { recursive: true });
    writeFileSync(customFile(id), formatTrackJson(data));
    return { ok: true, id };
  }

  const readBody = (req) => new Promise((ok, fail) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => { size += c.length; if (size > MAX_BODY) { fail(new ApiError(413, 'too large')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => ok(Buffer.concat(chunks).toString('utf8')));
    req.on('error', fail);
  });

  /** Connect-style middleware: handles /__editor/*, passes everything else to next(). */
  async function middleware(req, res, next) {
    const url = new URL(req.url, 'http://x');
    if (!url.pathname.startsWith('/__editor/')) return next();
    const send = (status, body) => { res.statusCode = status; res.setHeader('content-type', 'application/json; charset=utf-8'); res.end(JSON.stringify(body)); };
    try {
      const origin = req.headers.origin;
      if (origin && URL.parse(origin)?.host !== req.headers.host) throw new ApiError(403, 'cross-origin'); // also 'null' origins
      if (url.pathname === '/__editor/tracks' && req.method === 'GET') return send(200, list());
      const m = /^\/__editor\/track\/([^/]+)$/.exec(url.pathname);
      if (!m) throw new ApiError(404, 'not found');
      const id = m[1];
      if (req.method === 'GET') return send(200, read(id));
      if (req.method === 'POST') {
        if (!/^application\/json\b/.test(req.headers['content-type'] || '')) throw new ApiError(415, 'json only');
        let data;
        try { data = JSON.parse(await readBody(req)); } catch (e) { throw e instanceof ApiError ? e : new ApiError(400, 'bad json'); }
        return send(200, save(id, data));
      }
      throw new ApiError(405, 'method');
    } catch (e) {
      send(e.status || 500, { error: e.message });
    }
  }

  return { list, read, save, middleware };
}
