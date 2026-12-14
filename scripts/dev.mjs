// Local development without installing anything: serves docs/ and runs the token broker
// (functions/auth) on the same origin, as Cloudflare Pages does.
//
//   node scripts/dev.mjs [port]        (default 8788, at http://localhost:<port>)
//
// Secrets come from .dev.vars (KEY=value lines, not committed; see .dev.vars.example).
// Use "localhost", not 127.0.0.1: browsers accept the broker's Secure cookie on http://localhost.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { handle } from '../functions/auth/[[path]].js';

const root = fileURLToPath(new URL('..', import.meta.url));
const site = resolve(root, 'docs');
const port = Number(process.argv[2] ?? 8788);

async function readVars() {
  let text = '';
  try { text = await readFile(join(root, '.dev.vars'), 'utf8'); } catch { /* none yet */ }
  const vars = {};
  for (const line of text.split('\n')) {
    const match = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (match) vars[match[1]] = match[2].replace(/^"(.*)"$/, '$1');
  }
  return vars;
}

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml',
};

async function serveFile(pathname, res) {
  const relative = decodeURIComponent(pathname).replace(/\/$/, '/index.html');
  const file = resolve(site, `.${relative}`);
  if (file !== site && !file.startsWith(site + sep)) {
    res.writeHead(403).end();
    return;
  }
  try {
    const body = await readFile(file);
    res.writeHead(200, { 'Content-Type': TYPES[extname(file)] ?? 'application/octet-stream', 'Cache-Control': 'no-store' });
    res.end(body);
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain' }).end('Not found');
  }
}

async function serveBroker(req, res) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const request = new Request(`http://${req.headers.host}${req.url}`, {
    method: req.method,
    headers: Object.entries(req.headers).filter(([, v]) => typeof v === 'string'),
    body: chunks.length ? Buffer.concat(chunks) : undefined,
  });
  const response = await handle(request, await readVars());
  const headers = {};
  response.headers.forEach((value, key) => { if (key !== 'set-cookie') headers[key] = value; });
  const cookies = response.headers.getSetCookie();
  if (cookies.length) headers['set-cookie'] = cookies;
  res.writeHead(response.status, headers);
  res.end(Buffer.from(await response.arrayBuffer()));
  console.log(`${req.method} ${req.url.split('?')[0]} → ${response.status}`);
}

createServer((req, res) => {
  const { pathname } = new URL(req.url, 'http://localhost');
  const work = pathname.startsWith('/auth/') ? serveBroker(req, res) : serveFile(pathname, res);
  work.catch((error) => {
    console.error(error);
    if (!res.headersSent) res.writeHead(500);
    res.end();
  });
}).listen(port, 'localhost', () => console.log(`TrakTrak dev server: http://localhost:${port}`));
