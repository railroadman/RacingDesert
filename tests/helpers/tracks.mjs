// Track data files for parametrized tests (Node has no Vite JSON import).
import { readFileSync, existsSync } from 'node:fs';

export const TRACK_FILES = { desert: 'track.json', neon: 'src/tracks/neon/track.json', junkyard: 'src/tracks/junk/track.json' };

/** Every track whose data file exists: [{ id, data }]. */
export function loadTracks() {
  const out = [];
  for (const [id, file] of Object.entries(TRACK_FILES)) {
    const url = new URL(`../../${file}`, import.meta.url);
    if (existsSync(url)) out.push({ id, data: JSON.parse(readFileSync(url, 'utf8')) });
  }
  return out;
}
