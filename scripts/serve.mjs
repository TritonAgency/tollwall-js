// Local preview of .site/ (run "npm run build" first): node scripts/serve.mjs [port]
// Mirrors the production URL handling (/demo -> demo/index.html, 404 page) and the
// Content-Security-Policy headers of .site/_headers, with js.tollwall.com swapped for this origin.
import { createServer } from 'node:http';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../.site', import.meta.url));
const port = Number(process.argv[2] || 8788);
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.map': 'application/json', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8', '.ts': 'text/plain; charset=utf-8' };

// Exact-path blocks of _headers that carry a CSP ("/" and "/demo").
const csp = {};
{
  let current = null;
  for (const line of readFileSync(join(root, '_headers'), 'utf8').split('\n')) {
    if (/^\S/.test(line) && !line.startsWith('#')) current = line.trim();
    const m = /^\s+Content-Security-Policy:\s*(.+)$/.exec(line);
    if (m && current) csp[current] = m[1].replaceAll('https://js.tollwall.com', `http://localhost:${port}`);
  }
}

createServer((req, res) => {
  const path = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)).replace(/^(\.\.[/\\])+/, '');
  const candidates = [join(root, path), join(root, path + '.html'), join(root, path, 'index.html')];
  const file = candidates.find((f) => f.startsWith(root) && existsSync(f) && statSync(f).isFile());
  const send = (status, f) => {
    const headers = { 'Content-Type': TYPES[extname(f)] || 'application/octet-stream', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };
    if (csp[path]) headers['Content-Security-Policy'] = csp[path];
    res.writeHead(status, headers);
    res.end(readFileSync(f));
  };
  if (file) send(200, file);
  else send(404, join(root, '404.html'));
}).listen(port, '127.0.0.1', () => console.log(`http://localhost:${port}/demo`));
