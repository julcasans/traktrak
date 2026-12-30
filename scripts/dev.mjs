// Local development, after `npm install`: serves docs/ and runs the token broker
// (functions/auth) on the same origin, as Cloudflare Pages does.
//
//   node scripts/dev.mjs [port] [folder]   (default 8788 and docs, at http://localhost:<port>)
//   node scripts/dev.mjs 8789 site         the public site (traktrak.link), without the broker
//
// Like Pages, it sends the folder's _headers and serves /add for add.html (but it does not apply _redirects).
//
// Secrets come from .dev.vars (KEY=value lines, not committed; see .dev.vars.example).
// Use "localhost", not 127.0.0.1: browsers accept the broker's Secure cookie on http://localhost.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { dirname, extname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import './copy-ownfile.mjs';
import { parseHeaders, headersFor } from './headers.mjs';
import { handle } from '../functions/auth/[[path]].js';

const root = fileURLToPath(new URL('..', import.meta.url));
const folder = process.argv[3] ?? 'docs';
const site = resolve(root, folder);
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
  '.xml': 'application/xml',
  '.txt': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webp': 'image/webp',
};

async function serveFile({ pathname, search }, res) {
  // Read every time, so an edit to _headers shows on reload.
  const rules = parseHeaders(await readFile(join(site, '_headers'), 'utf8').catch(() => ''));
  const headers = { ...headersFor(rules, pathname), 'Cache-Control': 'no-store' };
  const path = decodeURIComponent(pathname);
  if (path.endsWith('.html')) { // Pages redirects to the address without ".html"
    res.writeHead(308, { ...headers, Location: pathname.replace(/(index)?\.html$/, '') + search }).end();
    return;
  }
  const relative = path.endsWith('/') ? `${path}index.html` : extname(path) ? path : `${path}.html`;
  const file = resolve(site, `.${relative}`);
  if (!file.startsWith(site + sep) || relative === '/_headers') {
    res.writeHead(404, { ...headers, 'Content-Type': 'text/plain' }).end('Not found');
    return;
  }
  try {
    const body = await readFile(file);
    res.writeHead(200, { ...headers, 'Content-Type': TYPES[extname(file)] ?? 'application/octet-stream' });
    res.end(body);
  } catch {
    // Like Pages: the 404.html of the nearest folder, so /es/… answers in Spanish.
    let page = null;
    for (let dir = dirname(file); !page && `${dir}${sep}`.startsWith(site + sep); dir = dirname(dir)) page = await readFile(join(dir, '404.html')).catch(() => null);
    res.writeHead(404, { ...headers, 'Content-Type': page ? TYPES['.html'] : 'text/plain' }).end(page ?? 'Not found');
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
  const url = new URL(req.url, 'http://localhost');
  const work = folder === 'docs' && url.pathname.startsWith('/auth/') ? serveBroker(req, res) : serveFile(url, res);
  work.catch((error) => {
    console.error(error);
    if (!res.headersSent) res.writeHead(500);
    res.end();
  });
}).listen(port, 'localhost', () => console.log(`TrakTrak dev server (${folder}): http://localhost:${port}`));
