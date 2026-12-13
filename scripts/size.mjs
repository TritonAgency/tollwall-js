// Bundle-size gate: the script-tag build must stay under 12 kB gzipped.
import { readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';

const LIMIT = 12 * 1024;
const raw = readFileSync(new URL('../dist/tollwall.js', import.meta.url));
const gz = gzipSync(raw, { level: 9 }).length;
console.log(`dist/tollwall.js: ${raw.length} B raw, ${gz} B gzip (limit ${LIMIT} B)`);
if (gz > LIMIT) { console.error('Bundle is over the size limit.'); process.exit(1); }
