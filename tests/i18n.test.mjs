import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { setLanguage, tr, trn, trParts } from '../docs/i18n.js';
import { pickLanguage } from '../docs/locale.js';
import es from '../docs/es.js';
import { INBOX, emptyData, addLink, findCategory, categoryLabel, createCategory } from '../docs/core.js';
import { applyChange } from '../docs/changes.js';

const read = (path) => readFile(new URL(`../${path}`, import.meta.url), 'utf8');
const list = async (path, ending) => (await readdir(new URL(`../${path}`, import.meta.url))).filter((f) => !f.startsWith('.') && f.endsWith(ending));
const holes = (text) => [...new Set(text.match(/\{\w+\}/g))].sort();
afterEach(() => setLanguage('en'));

const STRING = String.raw`'((?:[^'\\]|\\.)*)'`;
const unescape = (s) => s.replace(/\\(.)/g, '$1');

// Every text the pages can show: { single: Set, plural: Map other → one }.
async function used() {
  const single = new Set(['Inbox']);
  const plural = new Map();
  for (const file of await list('docs/', '.js')) {
    if (['es.js', 'i18n.js', 'locale.js'].includes(file)) continue;
    const code = await read(`docs/${file}`);
    const found = [...code.matchAll(new RegExp(String.raw`\btr(?:Parts)?\(\s*${STRING}`, 'g'))];
    const pairs = [...code.matchAll(new RegExp(String.raw`\btrn\([^,]+,\s*${STRING},\s*${STRING}`, 'g'))];
    // A call with anything but a plain string would escape this test.
    assert.equal(found.length + pairs.length, [...code.matchAll(/\btr(?:n|Parts)?\(/g)].length, `${file}: a call without a plain text`);
    for (const [, text] of found) single.add(unescape(text));
    for (const [, one, other] of pairs) plural.set(unescape(other), unescape(one));
  }
  // Names that stay the same in every language.
  const names = ['TrakTrak', 'Bookmarklet', 'Chrome / Firefox:', 'Safari:'];
  for (const file of await list('docs/', '.html')) {
    const html = (await read(`docs/${file}`)).replace(/<!doctype[^>]*>/i, '');
    for (const [, key] of html.matchAll(/data-i18n="([^"]+)"/g)) single.add(key);
    for (const [, label] of html.matchAll(/(?:aria-label|placeholder)="([^"]+)"/g)) single.add(label);
    for (const [, attrs, text] of html.matchAll(/<([^>]*)>([^<]+)/g)) {
      if (text.trim() && !attrs.includes('data-i18n') && !names.includes(text.trim())) single.add(text.trim());
    }
  }
  return { single, plural };
}

test('Spanish has every text, no unused ones, and the same placeholders', async () => {
  const { single, plural } = await used();
  assert.deepEqual([...single, ...plural.keys()].filter((text) => !Object.hasOwn(es, text)), [], 'missing');
  assert.deepEqual(Object.keys(es).filter((text) => !single.has(text) && !plural.has(text)), [], 'unused');
  for (const [text, translated] of Object.entries(es)) {
    assert.equal(Array.isArray(translated), plural.has(text), `${text}: one form or two`);
    for (const form of [translated].flat()) {
      // "one" may leave {n} out.
      const optional = (hole) => !(plural.has(text) && hole === '{n}');
      assert.deepEqual(holes(form).filter(optional), holes(text).filter(optional), text);
    }
  }
});

test('texts, plurals and parts; braces in the user\'s data stay as they are', () => {
  assert.equal(trn(1, '{n} link', '{n} links'), '1 link');
  assert.equal(trn(0, '{n} link', '{n} links'), '0 links');
  setLanguage('es', es);
  assert.equal(tr('Archived: {title}', { title: '{title} $& {n}' }), 'Archivado: {title} $& {n}');
  assert.equal(trn(1, '{n} link', '{n} links'), '1 enlace');
  assert.equal(trn(2, '{n} link', '{n} links'), '2 enlaces');
  assert.equal(tr('Not translated'), 'Not translated');
  const link = {};
  assert.deepEqual(trParts('TrakTrak is free. If it is useful to you, you can {link}.', { link }),
    ['TrakTrak es gratis. Si te resulta útil, puedes ', link, '.']);
});

test('the language is the one chosen, else the browser\'s first that we have, else English', () => {
  assert.equal(pickLanguage('', ['es-MX', 'en']), 'es');
  assert.equal(pickLanguage('', ['fr-FR', 'es']), 'es');
  assert.equal(pickLanguage('en', ['es']), 'en');
  assert.equal(pickLanguage('xx', ['de']), 'en');
  assert.equal(pickLanguage('constructor', []), 'en');
});

test('Inbox is translated on screen only, and its translated name is the same category', () => {
  setLanguage('es', es);
  const data = emptyData();
  assert.equal(addLink(data, { url: 'https://a.com', category: 'bandeja de entrada' }).category, INBOX);
  assert.deepEqual(data.categories, [INBOX]);
  assert.equal(categoryLabel(INBOX), 'Bandeja de entrada');
  assert.throws(() => createCategory(data, 'Bandeja de entrada'), /ya existe/);
  data.categories.push('Bandeja de entrada'); // made earlier, in English
  assert.equal(findCategory(data, 'Bandeja de entrada'), 'Bandeja de entrada');
});

test('repairing an undo that is already there works in every language', () => {
  setLanguage('es', es);
  const change = { op: 'revertArchive', items: [{ id: 'gone', from: null, to: 'x' }] };
  assert.equal(applyChange(emptyData(), change, { repair: true }), 0);
  assert.throws(() => applyChange(emptyData(), change), /No hay nada que deshacer/);
});

test('the extension has the same messages in both languages, all used, within the store\'s limits', async () => {
  const en = JSON.parse(await read('extension/_locales/en/messages.json'));
  const other = JSON.parse(await read('extension/_locales/es/messages.json'));
  assert.deepEqual(Object.keys(other), Object.keys(en));
  for (const key of Object.keys(en)) assert.deepEqual(other[key].message.match(/\$\w+\$/g), en[key].message.match(/\$\w+\$/g), key);
  for (const messages of [en, other]) {
    assert.ok(messages.name.message.length <= 75);
    assert.ok(messages.description.message.length <= 132);
  }
  const code = (await Promise.all(['manifest.json', 'popup.html', 'popup.js', 'menus.js'].map((f) => read(`extension/${f}`)))).join('\n');
  const keys = [...code.matchAll(/__MSG_(\w+)__|data-i18n="(\w+)"|\btext\('(\w+)'/g)].map((m) => m[1] ?? m[2] ?? m[3]);
  assert.deepEqual([...new Set(keys)].sort(), Object.keys(en).sort());
});
