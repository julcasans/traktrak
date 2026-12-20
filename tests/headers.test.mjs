import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { parseHeaders, headersFor } from '../scripts/headers.mjs';

const read = (path) => readFile(new URL(`../${path}`, import.meta.url), 'utf8');
const directives = (policy) => new Map(policy.split(';').map((d) => d.trim().split(/\s+/)).map(([name, ...values]) => [name, values]));

for (const folder of ['docs', 'site']) {
  test(`${folder}/_headers: no framing, and within the limits of Cloudflare Pages`, async () => {
    const text = await read(`${folder}/_headers`);
    for (const line of text.split('\n')) assert.ok(line.length <= 2000, line.slice(0, 60));
    const headers = headersFor(parseHeaders(text), '/any/page');
    assert.deepEqual(directives(headers['Content-Security-Policy']).get('frame-ancestors'), ["'none'"]);
    assert.equal(headers['X-Content-Type-Options'], 'nosniff');
    assert.match(headers['Strict-Transport-Security'], /max-age=\d{7,}/);
    assert.ok(headers['Referrer-Policy'] && headers['Permissions-Policy']);
  });
}

test('docs/_headers allows every connection that a page of the app allows', async () => {
  const header = directives(headersFor(parseHeaders(await read('docs/_headers')), '/')['Content-Security-Policy']);
  const pages = (await readdir(new URL('../docs/', import.meta.url))).filter((f) => /^[^.].*\.html$/.test(f));
  assert.ok(pages.length >= 4);
  for (const page of pages) {
    const meta = (await read(`docs/${page}`)).match(/http-equiv="Content-Security-Policy" content="([^"]+)"/)?.[1];
    assert.ok(meta, `${page} has its own policy`);
    for (const source of directives(meta).get('connect-src') ?? []) {
      if (source !== "'none'") assert.ok(header.get('connect-src').includes(source), `${page}: ${source}`);
    }
  }
});

// Graph answers a read of the file with a redirect to one of these (onedrive-spec.md §6.3).
test('every page that reads the list may follow the OneDrive download redirect', async () => {
  for (const page of ['index', 'add', 'import']) {
    const allowed = directives((await read(`docs/${page}.html`)).match(/http-equiv="Content-Security-Policy" content="([^"]+)"/)[1]).get('connect-src');
    for (const host of ['1drv.com', 'microsoftpersonalcontent.com', 'sharepoint.com']) {
      assert.ok(allowed.includes(`https://*.${host}`), `${page}: ${host}`);
    }
  }
});

test('rules that match the same path add up', () => {
  const rules = parseHeaders('# note\n/*\n  A: 1\n/img/*\n  A: 2\n  B: x:y\n');
  assert.deepEqual(headersFor(rules, '/'), { A: '1' });
  assert.deepEqual(headersFor(rules, '/img/a.png'), { A: '1, 2', B: 'x:y' });
});

test('the site and the app link to the same donations page, and share their fonts and base styles', async () => {
  const url = (await read('docs/ui.js')).match(/DONATE_URL = '([^']+)'/)[1];
  assert.ok((await read('site/index.html')).includes(`href="${url}"`));
  for (const file of ['base.css', 'fonts.css']) assert.equal(await read(`site/${file}`), await read(`docs/${file}`), file);
});

test('search engines: the sitemap lists every page of the site with its canonical address, and the app stays out', async () => {
  const pages = (await readdir(new URL('../site/', import.meta.url))).filter((f) => /^[^.].*\.html$/.test(f) && f !== '404.html');
  const listed = [...(await read('site/sitemap.xml')).matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
  const canonical = await Promise.all(pages.map(async (f) => (await read(`site/${f}`)).match(/rel="canonical" href="([^"]+)"/)?.[1]));
  assert.deepEqual(listed.sort(), canonical.sort());
  assert.match(await read('site/robots.txt'), /^Sitemap: https:\/\/traktrak\.link\/sitemap\.xml$/m);
  assert.equal(headersFor(parseHeaders(await read('docs/_headers')), '/')['X-Robots-Tag'], 'noindex');
  assert.equal(headersFor(parseHeaders(await read('site/_headers')), '/')['X-Robots-Tag'], undefined);
});
