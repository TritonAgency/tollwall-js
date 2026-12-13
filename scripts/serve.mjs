// Local preview of .site/ (run "npm run build" first): node scripts/serve.mjs [port]
// Mirrors the production URL handling (/demo -> demo/index.html, 404 page), not the headers.
import { createServer } from 'node:http';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../.site', import.meta.url));
const port = Number(process.argv[2] || 8788);
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.map': 'application/json', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8', '.ts': 'text/plain; charset=utf-8' };

createServer((req, res) => {
  const path = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)).replace(/^(\.\.[/\\])+/, '');
  const candidates = [join(root, path), join(root, path + '.html'), join(root, path, 'index.html')];
  const file = candidates.find((f) => f.startsWith(root) && existsSync(f) && statSync(f).isFile());
  const send = (status, f) => { res.writeHead(status, { 'Content-Type': TYPES[extname(f)] || 'application/octet-stream', 'Cache-Control': 'no-store' }); res.end(readFileSync(f)); };
  if (file) send(200, file);
  else send(404, join(root, '404.html'));
}).listen(port, '127.0.0.1', () => console.log(`http://localhost:${port}/demo`));
