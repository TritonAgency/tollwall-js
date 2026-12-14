// Builds the SDK into dist/ and the js.tollwall.com site into .site/.
//   dist/tollwall.js       IIFE, global `Tollwall`, minified (the script-tag build)
//   dist/tollwall.esm.js   ES module
//   dist/tollwall.d.ts     types (one file)
//   dist/server.esm.js     server-side helpers (`@tollwall/js/server`: verifyWebhook), ES module
//   dist/server.d.ts       its types
//   .site/v1/*             the latest build          (short cache)
//   .site/v/<semver>/*     every release in releases/ (immutable)
import { build } from 'esbuild';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const at = (...p) => join(root, ...p);
const pkg = JSON.parse(readFileSync(at('package.json'), 'utf8'));
const version = pkg.version;
export const FILES = ['tollwall.js', 'tollwall.js.map', 'tollwall.esm.js', 'tollwall.esm.js.map', 'tollwall.d.ts', 'server.esm.js', 'server.esm.js.map', 'server.d.ts'];
export const sri = (buf) => 'sha384-' + createHash('sha384').update(buf).digest('base64');

const common = {
  bundle: true,
  target: ['es2019'],
  sourcemap: 'linked',
  sourcesContent: true,
  define: { __VERSION__: JSON.stringify(version) },
  banner: { js: `/*! TollWall web SDK v${version} | MIT License | https://tollwall.com */` },
  legalComments: 'none',
  logLevel: 'warning',
};

/** One .d.ts from the per-module declarations: types first, then the public functions. */
function bundleTypes() {
  const tmp = at('dist', '.types');
  execFileSync(process.execPath, [at('node_modules', 'typescript', 'bin', 'tsc'), '-p', at('tsconfig.json'), '--noEmit', 'false',
    '--declaration', '--emitDeclarationOnly', '--rootDir', at('.'), '--outDir', tmp], { stdio: 'inherit' });
  const strip = (name) => readFileSync(join(tmp, 'src', name + '.d.ts'), 'utf8')
    .split('\n')
    .filter((l) => !/^\s*(import|export)\b[^;]*\bfrom\s+'\.\//.test(l) && !/^export \{\};?$/.test(l))
    .join('\n')
    .replace(/^import [\s\S]*?from '\.\/[^']+';\n/gm, '')
    .trim();
  const out = [
    `// TollWall web SDK v${version}: type declarations. https://tollwall.com/docs`,
    strip('types'), strip('analytics'), strip('evaluate'), strip('core'), strip('index'),
    'export as namespace Tollwall;', '',
  ].join('\n\n');
  const server = [`// TollWall server helpers v${version} (@tollwall/js/server): type declarations. https://tollwall.com/docs/webhooks`, strip('server'), ''].join('\n\n');
  rmSync(tmp, { recursive: true, force: true });
  writeFileSync(at('dist', 'tollwall.d.ts'), out);
  writeFileSync(at('dist', 'server.d.ts'), server);
  execFileSync(process.execPath, [at('node_modules', 'typescript', 'bin', 'tsc'), '--noEmit', '--strict', '--target', 'ES2019', '--lib', 'ES2020,DOM', at('dist', 'server.d.ts')], { stdio: 'inherit' });
  // The bundled file must stand on its own.
  execFileSync(process.execPath, [at('node_modules', 'typescript', 'bin', 'tsc'), '--noEmit', '--strict', '--target', 'ES2019', '--lib', 'ES2020,DOM', at('dist', 'tollwall.d.ts')], { stdio: 'inherit' });
}

export async function buildSdk() {
  rmSync(at('dist'), { recursive: true, force: true });
  mkdirSync(at('dist'), { recursive: true });
  await build({ ...common, entryPoints: [at('src', 'global.ts')], outfile: at('dist', 'tollwall.js'), format: 'iife', minify: true });
  await build({ ...common, entryPoints: [at('src', 'index.ts')], outfile: at('dist', 'tollwall.esm.js'), format: 'esm', minify: true });
  // Not minified: merchants read what verifies their webhooks.
  await build({ ...common, banner: { js: `/*! TollWall server helpers v${version} | MIT License | https://tollwall.com/docs/webhooks */` }, entryPoints: [at('src', 'server.ts')], outfile: at('dist', 'server.esm.js'), format: 'esm', target: ['es2020'] });
  bundleTypes();
}

function buildSite() {
  const out = at('.site');
  rmSync(out, { recursive: true, force: true });
  cpSync(at('site'), out, { recursive: true });
  mkdirSync(join(out, 'v1'), { recursive: true });
  for (const f of FILES) cpSync(at('dist', f), join(out, 'v1', f));
  const releases = existsSync(at('releases')) ? readdirSync(at('releases')).filter((d) => /^\d+\.\d+\.\d+/.test(d)) : [];
  for (const v of releases) cpSync(at('releases', v), join(out, 'v', v), { recursive: true });
  // The version being built is always reachable under /v/<semver>/, released or not.
  if (!releases.includes(version)) for (const f of FILES) { mkdirSync(join(out, 'v', version), { recursive: true }); cpSync(at('dist', f), join(out, 'v', version, f)); }
  const hash = sri(readFileSync(join(out, 'v', version, 'tollwall.js')));
  for (const page of ['index.html', join('demo', 'index.html'), '404.html']) {
    const file = join(out, page);
    writeFileSync(file, readFileSync(file, 'utf8').replaceAll('__VERSION__', version).replaceAll('__SRI__', hash));
  }
  return { releases, hash };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await buildSdk();
  const { releases, hash } = buildSite();
  console.log(`built v${version} -> dist/, .site/ (releases: ${releases.join(', ') || 'none'})`);
  console.log(`/v/${version}/tollwall.js ${hash}`);
}
