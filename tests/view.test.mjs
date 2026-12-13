import test from 'node:test';
import assert from 'node:assert/strict';
import { parseRoute, routeHash, pickCategory, countByCategory, narrowingTags, displayTitle, categoryHue, countByTag, tagHue, matchesTags } from '../docs/view.js';

test('routes round-trip, including awkward category names', () => {
  for (const route of [
    { archive: false, category: '' },
    { archive: true, category: '' },
    { archive: false, category: 'Astro & Web Business' },
    { archive: true, category: 'C# = 100% #1+2' },
  ]) assert.deepEqual(parseRoute(routeHash(route)), route);
});

test('other hashes mean the main view with no category', () => {
  for (const hash of ['', '#', '#settings']) assert.deepEqual(parseRoute(hash), { archive: false, category: '' });
});

test('tag routes round-trip, with none or several selected', () => {
  for (const route of [
    { archive: false, category: '', tags: [], all: false },
    { archive: true, category: '', tags: ['C# & more', 'a=b'], all: true },
  ]) assert.deepEqual(parseRoute(routeHash(route)), route);
});

test('counts tags, and a tag named like a category shares its colour', () => {
  assert.equal(countByTag([{ tags: ['a', 'b'] }, { tags: ['a'] }]).get('a'), 2);
  assert.equal(tagHue('ai', ['Inbox', 'AI']), categoryHue(1));
  assert.equal(tagHue('new', []), tagHue('new', ['Inbox']));
});

test('matches links with any or all of the selected tags', () => {
  const link = { tags: ['a', 'b'] };
  assert.equal(matchesTags(link, ['a', 'z'], false), true);
  assert.equal(matchesTags(link, ['a', 'z'], true), false);
  assert.equal(matchesTags(link, ['a', 'b'], true), true);
});

test('picks the first wanted category that has links, else the first with any', () => {
  const counts = countByCategory([{ category: 'B' }, { category: 'C' }, { category: 'C' }]);
  assert.equal(counts.get('C'), 2);
  assert.equal(pickCategory(['A', 'B', 'C'], counts, 'C'), 'C');
  assert.equal(pickCategory(['A', 'B', 'C'], counts, 'A', 'C'), 'C');
  assert.equal(pickCategory(['A', 'B', 'C'], counts, 'gone', ''), 'B');
  assert.equal(pickCategory(['A'], new Map(), 'A'), '');
});

test('offers only tags that narrow the links, plus selected ones', () => {
  const links = [{ tags: ['fit', 'run'] }, { tags: ['fit'] }];
  assert.deepEqual(narrowingTags(links, ['ai', 'fit', 'run'], []), ['run']);
  assert.deepEqual(narrowingTags(links, ['ai', 'fit', 'run'], ['fit']), ['fit', 'run']);
});

const shown = (title, url) => displayTitle({ title, url });
const WATCH = 'https://www.youtube.com/watch?v=abc123';

test('removes notification counts and the YouTube suffix', () => {
  assert.equal(shown('(1085) One drill - YouTube', WATCH), 'One drill');
  assert.equal(shown('(3) Someone on X', 'https://x.com/a/status/1'), 'Someone on X');
});

test('leaves other titles alone', () => {
  assert.equal(shown('(2024) A paper', 'https://example.com/p'), '(2024) A paper');
  assert.equal(shown('How to use - YouTube', 'https://example.com/p'), 'How to use - YouTube');
  assert.equal(shown('Anything', 'not a url'), 'Anything');
});

test('describes the address when the title says nothing', () => {
  for (const title of ['YouTube', '(877) YouTube', '- YouTube', '(12) - YouTube', 'www.youtube.com', '']) {
    assert.equal(shown(title, WATCH), 'YouTube video abc123', title);
  }
  assert.equal(shown('YouTube', 'https://youtu.be/xyz'), 'YouTube video xyz');
  assert.equal(shown('YouTube', 'https://www.youtube.com/shorts/s1'), 'YouTube Short s1');
  assert.equal(shown('YouTube', 'https://www.youtube.com/playlist?list=PL1'), 'YouTube playlist PL1');
  assert.equal(shown('YouTube', 'https://www.youtube.com/results?search_query=p5+noise'), 'YouTube search: p5 noise');
  assert.equal(shown('YouTube', 'https://www.youtube.com/'), 'youtube.com');
  assert.equal(shown('www.example.com', 'https://www.example.com/a/b'), 'example.com/a/b');
  assert.equal(shown('youtube.com/watch?v=abc123&pp=zz%3D', `${WATCH}&pp=zz%3D`), 'YouTube video abc123');
  assert.equal(shown(WATCH, WATCH), 'YouTube video abc123');
});

test('neighbouring categories get clearly different hues', () => {
  const hues = Array.from({ length: 30 }, (_, i) => categoryHue(i));
  assert.equal(new Set(hues).size, 30);
  for (let i = 1; i < 30; i++) {
    const gap = Math.abs(hues[i] - hues[i - 1]);
    assert.ok(Math.min(gap, 360 - gap) > 100);
  }
  assert.equal(categoryHue(-1), categoryHue(0));
});
