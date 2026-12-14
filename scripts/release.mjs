// Released builds are committed under releases/<semver>/ and served forever, unchanged, from
// /v/<semver>/ (that is what makes the SRI hashes in the README stable).
//   node scripts/release.mjs           copy dist/ to releases/<version>/ (refuses to overwrite a tagged release)
//   node scripts/release.mjs --check   fail when releases/<version>/ differs from the fresh build,
//                                      or when the README lacks the current SRI hash
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { FILES, sri } from './build.mjs';

const url = (p) => new URL('../' + p, import.meta.url);
const version = JSON.parse(readFileSync(url('package.json'), 'utf8')).version;
const dir = `releases/${version}`;
const check = process.argv.includes('--check');

if (check) {
  if (!existsSync(url(dir))) { console.error(`${dir}/ is missing: run "npm run build && npm run release".`); process.exit(1); }
  const differs = FILES.filter((f) => !existsSync(url(`${dir}/${f}`)) || !readFileSync(url(`dist/${f}`)).equals(readFileSync(url(`${dir}/${f}`))));
  if (differs.length) {
    console.error(`${dir}/ differs from the build (${differs.join(', ')}). A published version is immutable: bump the version in package.json, then "npm run build && npm run release".`);
    process.exit(1);
  }
  const readme = readFileSync(url('README.md'), 'utf8');
  const missing = ['tollwall.js', 'tollwall.esm.js', 'server.esm.js'].map((f) => sri(readFileSync(url(`${dir}/${f}`)))).filter((h) => !readme.includes(h));
  if (missing.length) { console.error(`README.md lacks the SRI hash(es) of v${version}: ${missing.join(' ')}`); process.exit(1); }
  console.log(`${dir}/ matches the build and the README hashes.`);
} else {
  let tagged = false;
  try { tagged = execFileSync('git', ['tag', '-l', `v${version}`], { encoding: 'utf8' }).trim() !== ''; } catch { /* not a git checkout */ }
  if (tagged) { console.error(`v${version} is tagged and immutable. Bump the version first.`); process.exit(1); }
  mkdirSync(url(dir), { recursive: true });
  for (const f of FILES) cpSync(url(`dist/${f}`), url(`${dir}/${f}`));
  for (const f of ['tollwall.js', 'tollwall.esm.js', 'server.esm.js']) console.log(`/v/${version}/${f}  ${sri(readFileSync(url(`${dir}/${f}`)))}`);
}
