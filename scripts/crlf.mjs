// Convert given text files to CRLF line endings (idempotent).
// Usage: node scripts/crlf.mjs <file|dir> [...]   (dirs are walked for .js/.mjs/.html/.css/.json/.md)
import { readFileSync, writeFileSync, statSync, readdirSync } from 'node:fs';
import { join, extname } from 'node:path';
const EXT = new Set(['.js', '.mjs', '.html', '.css', '.json', '.md']);
function walk(p, out) {
  const st = statSync(p);
  if (st.isDirectory()) { for (const f of readdirSync(p)) walk(join(p, f), out); }
  else if (EXT.has(extname(p))) out.push(p);
}
const files = [];
for (const a of process.argv.slice(2)) walk(a, files);
let changed = 0;
for (const f of files) {
  const src = readFileSync(f, 'utf8');
  const dst = src.replace(/\r?\n/g, '\r\n');
  if (dst !== src) { writeFileSync(f, dst); changed++; }
}
console.log(`crlf: ${changed}/${files.length} files converted`);
