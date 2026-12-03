// Local development server: static files from public/, SPA routes, /api/* via the same router Vercel runs,
// and the same security headers as vercel.json. Usage: npm run dev
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { extname, join, normalize } from 'node:path';
import { projectRoot } from './env.js'; // loads .env.local before the API reads process.env

const { default: handler } = await import('../api/router.js');
const vercel = JSON.parse(readFileSync(join(projectRoot, 'vercel.json'), 'utf8'));
const globalHeaders = vercel.headers.find((h) => h.source === '/(.*)').headers;

const publicDir = join(projectRoot, 'public');
const SPA = [/^\/$/, /^\/play$/, /^\/collection$/, /^\/leaderboard$/, /^\/privacy$/, /^\/impressum$/, /^\/admin$/, /^\/b\/[^/]+$/, /^\/u\/[^/]+$/, /^\/room\/[^/]+$/];
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon',
  '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8', '.webmanifest': 'application/manifest+json', '.jpg': 'image/jpeg', '.xml': 'application/xml',
};

const port = Number(process.env.PORT || 3000);
http.createServer(async (req, res) => {
  for (const h of globalHeaders) res.setHeader(h.key, h.value);
  const url = new URL(req.url, 'http://localhost');
  if (url.pathname.startsWith('/api/')) return handler(req, res);
  let path = decodeURIComponent(url.pathname);
  if (SPA.some((r) => r.test(path))) path = '/index.html';
  if (/^\/stream\/[^/]+$/.test(path)) path = '/stream.html'; // the stream overlay (see vercel.json)
  const file = normalize(join(publicDir, path));
  if (!file.startsWith(publicDir)) { res.statusCode = 403; return res.end(); }
  try {
    const data = await readFile(file);
    res.setHeader('Content-Type', TYPES[extname(file)] || 'application/octet-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.end(data);
  } catch {
    // Like Vercel: an address that leads nowhere is answered with public/404.html (status 404). That file is a copy
    // of the page itself, which then says that there is nothing here (see routeOf in public/js/app.js).
    res.statusCode = 404;
    try {
      const page = await readFile(join(publicDir, '404.html'));
      res.setHeader('Content-Type', TYPES['.html']);
      res.end(page);
    } catch { res.end('Not found'); }
  }
}).listen(port, () => console.log(`LeagueSlots dev server → http://localhost:${port}  (APP_ENV=${process.env.APP_ENV || 'development'})`));
