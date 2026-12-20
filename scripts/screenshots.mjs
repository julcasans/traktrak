// Makes the Chrome Web Store screenshots in store/ (1280 × 800, chrome-web-store.md §2) and the
// pictures of the public site in site/img/, in each language of the app. Run it again after a change to the look:
//
//   node scripts/screenshots.mjs        needs Google Chrome, and cwebp for the landing pictures
//
// The pages are the real ones, from scripts/dev.mjs, in a headless Chrome with a new profile.
// Dropbox, the token broker and the extension are faked inside the page: no account is used and
// nothing leaves this computer. Only the browser window around the popup (1) is drawn.
import { spawn, execFileSync } from 'node:child_process';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const CHROME = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const APP = 'http://localhost:8797';
const EXTENSION = 'http://localhost:8798';
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

// --- sample data --------------------------------------------------------------------------

// One set per language of the app. The English pictures go to store/ and site/img/, the others to
// a folder inside each, named like the language.
const SAMPLES = {
  en: {
    folder: '',
    locale: 'en-US',
    group: 'Lisbon trip',
    tag: 'travel',
    closeTabs: 'Close saved tabs?',
    share: ['Your reading list,<br>in your own Drive,<br>OneDrive or Dropbox.', 'A free read-it-later app. No account to create.'],
    trip: [
      ['https://en.wikipedia.org/wiki/Trams_in_Lisbon', 'Trams in Lisbon'],
      ['https://en.wikipedia.org/wiki/Bel%C3%A9m_Tower', 'Belém Tower'],
      ['https://en.wikivoyage.org/wiki/Sintra', 'Sintra: travel guide'],
      ['https://en.wikipedia.org/wiki/Pastel_de_nata', 'Pastel de nata'],
      ['https://en.wikivoyage.org/wiki/Lisbon', 'Lisbon: travel guide'],
    ],
    links: [
      ['Design', 'https://www.w3.org/WAI/WCAG22/quickref/', 'How to Meet WCAG: quick reference', ['accessibility'], '2026-12-11'],
      ['Design', 'https://en.wikipedia.org/wiki/Isotype_(picture_language)', 'Isotype: a picture language', ['history'], '2026-12-08'],
      ['Cooking', 'https://en.wikipedia.org/wiki/Sourdough', 'Sourdough', ['bread', 'weekend'], '2026-12-10'],
      ['Cooking', 'https://en.wikibooks.org/wiki/Cookbook:Table_of_Contents', 'Wikibooks Cookbook', ['reference'], '2026-12-02'],
      ['Web', 'https://developer.mozilla.org/en-US/docs/Web/API/View_Transition_API', 'View Transition API', ['css', 'reference'], '2026-12-09'],
      ['Web', 'https://developer.mozilla.org/en-US/docs/Web/CSS/color_value/oklch', 'oklch()', ['css', 'colour'], '2026-12-06'],
      ['Web', 'https://datatracker.ietf.org/doc/html/rfc9110', 'RFC 9110: HTTP Semantics', ['reference'], '2026-11-30'],
    ],
  },
  es: {
    folder: 'es/',
    locale: 'es-ES',
    group: 'Viaje a Lisboa',
    tag: 'viajes',
    closeTabs: '¿Cerrar las pestañas guardadas?',
    share: ['Tu lista de lectura,<br>en tu propio Drive,<br>OneDrive o Dropbox.', 'Una aplicación gratuita para leer después. Sin crear ninguna cuenta.'],
    trip: [
      ['https://es.wikipedia.org/wiki/Tranv%C3%ADa_de_Lisboa', 'Tranvía de Lisboa'],
      ['https://es.wikipedia.org/wiki/Torre_de_Bel%C3%A9m', 'Torre de Belém'],
      ['https://es.wikivoyage.org/wiki/Sintra', 'Sintra: guía de viaje'],
      ['https://es.wikipedia.org/wiki/Pastel_de_nata', 'Pastel de nata'],
      ['https://es.wikivoyage.org/wiki/Lisboa', 'Lisboa: guía de viaje'],
    ],
    links: [
      ['Diseño', 'https://www.w3.org/WAI/WCAG22/quickref/', 'Cómo cumplir las WCAG: referencia rápida', ['accesibilidad'], '2026-12-11'],
      ['Diseño', 'https://es.wikipedia.org/wiki/Isotype', 'Isotype: un lenguaje de imágenes', ['historia'], '2026-12-08'],
      ['Cocina', 'https://es.wikipedia.org/wiki/Masa_madre', 'Masa madre', ['pan', 'finde'], '2026-12-10'],
      ['Cocina', 'https://es.wikibooks.org/wiki/Artes_culinarias', 'Artes culinarias en Wikilibros', ['referencia'], '2026-12-02'],
      ['Web', 'https://developer.mozilla.org/es/docs/Web/CSS/Guides/Flexible_box_layout', 'Diseño con cajas flexibles', ['css', 'referencia'], '2026-12-09'],
      ['Web', 'https://datatracker.ietf.org/doc/html/rfc9110', 'RFC 9110: semántica de HTTP', ['referencia'], '2026-11-30'],
    ],
  },
};
const sampleTabs = ({ trip, group }) => trip.map(([url, title], i) => ({ key: i + 1, url, title, category: group }));
const sampleList = ({ links }) => ({
  version: 1,
  categories: ['Inbox', ...[...new Set(links.map(([category]) => category))].sort()],
  links: links.map(([category, url, title, tags, day], i) => ({
    id: `sample${i}`, url, title, category, tags, note: '', addedAt: `${day}T09:00:00Z`, archivedAt: null,
  })),
});

// --- fakes, run in the page before its own scripts ------------------------------------------

const fakeApp = (list, items) => {
  if (!localStorage.getItem('fake.file')) localStorage.setItem('fake.file', JSON.stringify(list));
  localStorage.setItem('traktrak.connection', JSON.stringify({ provider: 'dropbox', at: 1 }));
  let rev = 1;
  const json = (body) => new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' } });
  window.fetch = async (url, options) => {
    if (String(url).endsWith('/token')) return json({ access_token: 'fake', expires_in: 3600 });
    if (String(url).endsWith('/files/download')) {
      return new Response(localStorage.getItem('fake.file'), { headers: { 'Dropbox-API-Result': JSON.stringify({ rev: `r${rev}` }) } });
    }
    if (String(url).endsWith('/files/upload')) {
      localStorage.setItem('fake.file', options.body);
      rev += 1;
      return json({ rev: `r${rev}` });
    }
    throw new Error(`No fake for ${url}`);
  };
  window.chrome = { ...window.chrome, runtime: {
    sendMessage: (id, message, reply) => setTimeout(() => reply(message.type === 'batch' ? { items, scope: 'group' } : { ok: true }), 20),
  } };
};
const fakeExtension = (messages, url, locale) => {
  window.chrome = {
    i18n: {
      getUILanguage: () => locale,
      getMessage: (key, values = []) => messages[key].message.replace(/\$\w+\$/, () => values[0]),
    },
    storage: { local: { get: async () => ({}) } },
    tabs: { query: async () => [{ id: 1, groupId: 7, url }] },
    commands: { getAll: async () => [{ name: 'save-page', shortcut: '⌥⇧S' }] },
    tabGroups: { TAB_GROUP_ID_NONE: -1, query: async () => [] },
    runtime: { id: 'a'.repeat(32) },
  };
};

// The popup as it opens from the toolbar, over a drawn browser window.
const stage = (group, trip, popup, icon) => `<!doctype html><meta charset="utf-8"><style>
  * { box-sizing: border-box; }
  body { margin: 0; height: 800px; overflow: hidden; background: #dfe1ea; font: 15px/1.3 Figtree, system-ui, sans-serif; color: #23243a; }
  .tabs { display: flex; align-items: flex-end; gap: 4px; height: 56px; padding: 0 20px 0 96px; position: relative; }
  .tabs::before { content: ""; position: absolute; left: 22px; top: 22px; width: 13px; height: 13px; border-radius: 50%; background: #b4b7c6; box-shadow: 21px 0 #b4b7c6, 42px 0 #b4b7c6; }
  .group { display: flex; align-items: center; gap: 4px; border-bottom: 3px solid #b3165f; padding-bottom: 3px; }
  .name { background: #b3165f; color: #fff; font-weight: 600; border-radius: 8px; padding: 6px 12px; margin-right: 4px; }
  .tab { width: 168px; padding: 10px 14px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; border-radius: 10px 10px 0 0; }
  .tab.on { background: #fff; font-weight: 600; }
  .bar { display: flex; align-items: center; gap: 16px; height: 58px; padding: 0 20px; background: #fff; border-bottom: 1px solid #e3e4ec; }
  .address { flex: 1; background: #eef0f6; border-radius: 99px; padding: 9px 20px; color: #55576e; }
  .bar img { width: 28px; height: 28px; }
  .page { height: 686px; background: #fff; padding: 56px 72px; }
  .page h1 { font: 700 46px/1.1 Georgia, serif; margin: 0 0 28px; }
  .page i { display: block; height: 15px; border-radius: 8px; background: #eceef4; margin: 0 0 17px; }
  .popup { position: absolute; right: 18px; top: 122px; width: 528px; border-radius: 14px; box-shadow: 0 18px 50px rgb(25 25 60 / .32); }
</style><div class="tabs"><div class="group"><span class="name">${group}</span>${trip.map((t, i) => `<span class="tab${i ? '' : ' on'}">${t.title}</span>`).join('')}</div></div>
<div class="bar"><div class="address">${decodeURI(trip[0].url).replace('https://', '')}</div><img src="data:image/png;base64,${icon}" alt=""></div>
<div class="page"><h1>${trip[0].title}</h1>${[88, 94, 91, 60, 0, 90, 93, 86, 92, 41, 0, 89, 94, 72].map((w) => `<i style="width:${w}%"></i>`).join('')}</div>
<img class="popup" src="data:image/png;base64,${popup}" alt="">`;

// The picture that other sites show next to a link to ours (1200 × 630).
const sharePicture = ([title, text], logo, display, body) => `<!doctype html><meta charset="utf-8"><style>
  @font-face { font-family: Display; src: url(data:font/woff2;base64,${display}); font-weight: 100 900; }
  @font-face { font-family: Body; src: url(data:font/woff2;base64,${body}); font-weight: 100 900; }
  body { margin: 0; padding: 74px 72px 0; background: #f5f5fa; color: #17172e; font: 32px/1.3 Body; }
  body::before { content: ""; position: absolute; inset: 0 0 auto; height: 12px; background: linear-gradient(90deg in oklch, #ff5f9e, #ffc21a 25%, #00dba8 55%, #00c3f5 72%, #9d6bff); }
  div { display: flex; align-items: center; gap: 22px; font: 700 46px/1 Display; letter-spacing: -0.02em; }
  h1 { margin: 60px 0 46px; font: 800 80px/83px Display; letter-spacing: -0.03em; }
  p { margin: 0; color: #5a5a75; }
</style><div><img src="data:image/svg+xml;base64,${logo}" width="68" height="68" alt="">TrakTrak</div><h1>${title}</h1><p>${text}</p>`;

// --- a small client for Chrome's debugging protocol -----------------------------------------

const children = [];
const start = (command, args) => {
  const child = spawn(command, args, { cwd: root, stdio: ['ignore', 'ignore', 'inherit'] });
  children.push(child);
  return child;
};
const until = async (what, probe) => {
  for (let i = 0; i < 100; i++) {
    const found = await probe().catch(() => null);
    if (found) return found;
    await sleep(100);
  }
  throw new Error(`Waited too long for ${what}`);
};

// A new profile for each language: the browser's language decides the app's, and nothing saved stays.
async function shootAll(code, { folder, locale, group, tag, closeTabs, share, ...sample }) {
  const trip = sampleTabs({ group, ...sample });
  const list = sampleList(sample);
  const profile = await mkdtemp(join(tmpdir(), 'traktrak-shots-'));
  const chrome = start(CHROME, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run',
    `--accept-lang=${locale}`, // whatever this computer speaks
    '--hide-scrollbars', '--log-level=3', 'about:blank']);
  const port = await until('Chrome', async () => (await readFile(join(profile, 'DevToolsActivePort'), 'utf8')).split('\n')[0]);

  async function open(url, { width = 1280, height = 800, scale = 1, dark = false, fake, args = [] }) {
    const { webSocketDebuggerUrl, id } = await (await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: 'PUT' })).json();
    const socket = new WebSocket(webSocketDebuggerUrl);
    await new Promise((done, failed) => { socket.onopen = done; socket.onerror = failed; });
    const waiting = new Map();
    let last = 0;
    socket.onmessage = ({ data }) => {
      const { id: reply, result, error } = JSON.parse(data);
      if (!waiting.has(reply)) return;
      const { done, failed } = waiting.get(reply);
      waiting.delete(reply);
      if (error) failed(new Error(error.message)); else done(result);
    };
    const send = (method, params = {}) => new Promise((done, failed) => {
      waiting.set(++last, { done, failed });
      socket.send(JSON.stringify({ id: last, method, params }));
    });
    const run = async (expression) => {
      const { result, exceptionDetails } = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
      if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
      return result.value;
    };
    await send('Page.enable');
    await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: scale, mobile: false });
    await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: dark ? 'dark' : 'light' }, { name: 'prefers-reduced-motion', value: 'reduce' }] });
    if (fake) await send('Page.addScriptToEvaluateOnNewDocument', { source: `(${fake})(${args.map((a) => JSON.stringify(a)).join(',')})` });
    await send('Page.navigate', { url });
    return {
      run,
      wait: (expression) => until(expression, () => run(expression)),
      content: async (html) => run(`document.open(); document.write(${JSON.stringify(html)}); document.close(); Promise.all([...document.images].map((i) => i.decode())).then(() => true)`),
      async shoot(selector) {
        await run('document.fonts.ready.then(() => true)');
        await sleep(400);
        const clip = selector && await run(`(() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height, scale: 1 }; })()`);
        return (await send('Page.captureScreenshot', { format: 'png', ...(clip && { clip }) })).data;
      },
      close: async () => { socket.close(); await fetch(`http://127.0.0.1:${port}/json/close/${id}`); },
    };
  }
  const save = async (file, base64) => {
    await writeFile(join(root, file), Buffer.from(base64, 'base64'));
    console.log(file);
  };
  await mkdir(join(root, 'store', folder), { recursive: true });
  await mkdir(join(root, 'site/img', folder), { recursive: true });
  const asWebp = async (name, base64) => {
    const png = join(profile, `${name}.png`);
    await writeFile(png, Buffer.from(base64, 'base64'));
    execFileSync('cwebp', ['-quiet', '-q', '86', png, '-o', join(root, `site/img/${folder}${name}.webp`)]);
    console.log(`site/img/${folder}${name}.webp`);
  };

  // 1. The popup over a window with a tab group.
  const messages = JSON.parse(await readFile(join(root, `extension/_locales/${code}/messages.json`), 'utf8'));
  const popups = {};
  for (const dark of [false, true]) {
    const page = await open(`${EXTENSION}/popup`, { width: 352, height: 420, scale: 2, dark, fake: fakeExtension, args: [messages, trip[0].url, locale] });
    await page.wait(`document.getElementById('page-hint')?.hidden === false`);
    popups[dark] = await page.shoot('html');
    await asWebp(dark ? 'popup-dark' : 'popup', popups[dark]);
    await page.close();
  }
  const window1 = await open('about:blank', {});
  await window1.content(stage(group, trip, popups.false, await readFile(join(root, 'extension/icons/128.png'), 'base64')));
  await save(`store/${folder}1-popup.png`, await window1.shoot());
  await window1.close();

  // 2 and 3. The page that saves the tabs, before and after saving.
  const query = `ext=${'a'.repeat(32)}&batch=00000000-0000-4000-8000-000000000000`;
  const tabs = await open(`${APP}/import.html?${query}`, { scale: 1, fake: fakeApp, args: [list, trip] });
  await tabs.wait(`Boolean(document.querySelector('details.tabs'))`);
  await tabs.run(`(() => {
    document.documentElement.style.zoom = 1.5;
    document.querySelector('details.tabs').open = true;
    const input = document.querySelector('form input');
    input.focus(); input.value = ${JSON.stringify(tag)};
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    input.blur();
  })()`);
  await save(`store/${folder}2-choose-tags.png`, await tabs.shoot());
  await tabs.run(`document.querySelector('form').requestSubmit()`);
  await tabs.wait(`document.body.innerText.includes(${JSON.stringify(closeTabs)})`);
  await save(`store/${folder}3-close-tabs.png`, await tabs.shoot());

  // 4. The list, with the group as a category. Same profile, so it reads what 3 saved.
  const reading = await open(`${APP}/`, { fake: fakeApp, args: [list, trip] });
  await reading.wait(`Boolean(document.querySelector('.rail-item'))`);
  await reading.run(`[...document.querySelectorAll('.rail-item')].find((e) => e.textContent.includes(${JSON.stringify(group)})).click()`);
  await reading.wait(`document.querySelector('section.category h2')?.textContent.includes(${JSON.stringify(group)})`);
  await save(`store/${folder}4-reading-list.png`, await reading.shoot());
  await reading.close();

  // The list for the landing page, light and dark, without the header around it.
  for (const dark of [false, true]) {
    const page = await open(`${APP}/`, { width: 980, height: 900, scale: 2, dark, fake: fakeApp, args: [list, trip] });
    await page.wait(`Boolean(document.querySelector('.rail-item'))`);
    await page.run(`[...document.querySelectorAll('.rail-item')].find((e) => e.textContent.includes(${JSON.stringify(group)})).click()`);
    await page.wait(`document.querySelector('section.category h2')?.textContent.includes(${JSON.stringify(group)})`);
    await page.run(`document.activeElement.blur()`);
    await asWebp(dark ? 'list-dark' : 'list', await page.shoot('#browse'));
    await page.close();
  }

  // The share picture.
  const file = (path) => readFile(join(root, path), 'base64');
  const picture = await open('about:blank', { width: 1200, height: 630 });
  await picture.content(sharePicture(share, await file('site/logo/traktrak.svg'), await file('docs/fonts/funnel-display-latin.woff2'), await file('docs/fonts/figtree-latin.woff2')));
  await save(`site/img/${folder}share.png`, await picture.shoot());
  await picture.close();

  chrome.kill();
  await new Promise((done) => chrome.once('exit', done));
  await rm(profile, { recursive: true, force: true, maxRetries: 5 });
}

try {
  start('node', ['scripts/dev.mjs', '8797']);
  start('node', ['scripts/dev.mjs', '8798', 'extension']);
  await until('the dev servers', async () => (await fetch(APP)).ok && (await fetch(`${EXTENSION}/popup`)).ok);
  for (const [code, sample] of Object.entries(SAMPLES)) await shootAll(code, sample);
} finally {
  for (const child of children) child.kill();
}
process.exit(0);
