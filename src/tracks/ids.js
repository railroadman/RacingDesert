// Track ids and selection rules. Pure (runs in Node tests).
export const TRACK_IDS = ['desert', 'neon'];
export const DEFAULT_TRACK = 'desert';

const valid = (id) => typeof id === 'string' && TRACK_IDS.includes(id);

/** URL request wins if valid, else the stored choice if valid, else the default track. */
export function resolveTrackId(requested, stored) {
  if (valid(requested)) return requested;
  if (valid(stored)) return stored;
  return DEFAULT_TRACK;
}

/** Query string with track=<id> set in place (or appended); other flags kept verbatim (e.g. bare "?autostart"). */
export function withTrackParam(search, id) {
  const parts = (search || '').replace(/^\?/, '').split('&').filter(Boolean);
  const i = parts.findIndex((p) => p === 'track' || p.startsWith('track='));
  const kv = `track=${encodeURIComponent(id)}`;
  if (i >= 0) parts[i] = kv; else parts.push(kv);
  return `?${parts.join('&')}`;
}
