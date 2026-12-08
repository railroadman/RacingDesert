// Track editor client for the dev plugin (scripts/editor-api.mjs, mounted by vite.config.js).
async function call(path, opts) {
  const res = await fetch(path, opts);
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || `HTTP ${res.status}`);
  return body;
}

export const listTracks = () => call('/__editor/tracks');
export const loadTrack = (id) => call(`/__editor/track/${encodeURIComponent(id)}`);
export const saveTrack = (id, data) => call(`/__editor/track/${encodeURIComponent(id)}`, {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(data),
});
