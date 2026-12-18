// Editor-made tracks (src/tracks/custom/<id>.json with a "meta" block). Pure: runs in Node tests and in the dev plugin.
export const BUILTIN_IDS = ['desert', 'neon', 'junkyard'];
export const ENV_IDS = ['desert', 'neon'];

/** Custom track id: 2-24 chars of a-z, 0-9, '-'; never a built-in id. */
export function isValidCustomId(id) {
  return typeof id === 'string' && /^[a-z0-9-]{2,24}$/.test(id) && !BUILTIN_IDS.includes(id);
}

/**
 * Registry entries from an import.meta.glob result ({ './custom/<id>.json': { default: data } } or plain data).
 * Skips files without meta, with a bad / reserved id, an id that does not match the file name, or an unknown env.
 * @returns {{ id: string, name: string, subtitle: string[], env: string, data: object }[]} sorted by id
 */
export function customTracks(modules) {
  const out = [];
  for (const [path, mod] of Object.entries(modules || {})) {
    const data = mod && mod.default ? mod.default : mod;
    const meta = data && data.meta;
    const file = path.replace(/^.*\//, '').replace(/\.json$/, '');
    if (!meta || meta.id !== file || !isValidCustomId(meta.id) || !ENV_IDS.includes(meta.env)) continue;
    out.push({
      id: meta.id,
      name: typeof meta.name === 'string' && meta.name ? meta.name : meta.id,
      subtitle: Array.isArray(meta.subtitle) ? meta.subtitle : [],
      env: meta.env,
      data,
    });
  }
  return out.sort((a, b) => (a.id < b.id ? -1 : 1));
}
