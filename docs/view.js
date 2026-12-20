// What the directory page shows: one category at a time, or search results from all of them.
// Pure logic, no DOM.
import { tr } from './i18n.js';

// "#c=Name", "#archive", "#archive&c=Name". Browsing by tag uses "t=", once for each
// selected tag ("#t=" while none is), plus "all" to want links that have every one.
export function parseRoute(hash) {
  const params = new URLSearchParams(hash.replace(/^#/, ''));
  const route = { archive: params.has('archive'), category: params.get('c') ?? '' };
  if (params.has('t')) {
    route.tags = params.getAll('t').filter(Boolean);
    route.all = params.has('all');
  }
  return route;
}

export function routeHash({ archive = false, category = '', tags, all = false }) {
  const parts = [];
  if (archive) parts.push('archive');
  if (tags) {
    parts.push(...(tags.length ? tags : ['']).map((t) => `t=${encodeURIComponent(t)}`));
    if (all) parts.push('all');
  } else if (category) parts.push(`c=${encodeURIComponent(category)}`);
  return `#${parts.join('&')}`;
}

// The first wanted category that has links, else the first that has any.
export function pickCategory(names, counts, ...wanted) {
  return wanted.find((name) => counts.get(name)) ?? names.find((name) => counts.get(name)) ?? '';
}

export function countByCategory(links) {
  const counts = new Map();
  for (const link of links) counts.set(link.category, (counts.get(link.category) ?? 0) + 1);
  return counts;
}

export function countByTag(links) {
  const counts = new Map();
  for (const link of links) for (const tag of link.tags) counts.set(tag, (counts.get(tag) ?? 0) + 1);
  return counts;
}

export function matchesTags(link, selected, all) {
  const has = (tag) => link.tags.includes(tag);
  return all ? selected.every(has) : selected.some(has);
}

// Tags that can narrow these links: a tag on every one of them (often the category's
// own name) filters nothing. Selected tags stay, so they can be turned off.
export function narrowingTags(links, allTags, selected) {
  return allTags.filter((tag) => {
    if (selected.includes(tag)) return true;
    const n = links.filter((link) => link.tags.includes(tag)).length;
    return n > 0 && n < links.length;
  });
}

const hostOf = (url) => url.hostname.replace(/^(www|m)\./, '');
// Sites that put an unread-notification count in front of the tab title.
const COUNTING_HOSTS = new Set(['youtube.com', 'x.com', 'instagram.com']);

function youTubeLabel(url) {
  const [first = '', second = ''] = url.pathname.split('/').filter(Boolean);
  const q = url.searchParams;
  if (hostOf(url) === 'youtu.be' && first) return tr('YouTube video {id}', { id: first });
  if (first === 'watch' && q.get('v')) return tr('YouTube video {id}', { id: q.get('v') });
  if (first === 'shorts' && second) return tr('YouTube Short {id}', { id: second });
  if (first === 'playlist' && q.get('list')) return tr('YouTube playlist {id}', { id: q.get('list') });
  if (first === 'results' && q.get('search_query')) return tr('YouTube search: {query}', { query: q.get('search_query') });
  return '';
}

// The title to show. Saved data is never changed: this removes tab-title noise, and
// when a title says nothing (only the site's name) it describes the address instead.
export function displayTitle({ title, url: address }) {
  let url;
  try { url = new URL(address); } catch { return title; }
  const host = hostOf(url);
  const isYouTube = host === 'youtube.com' || host === 'youtu.be';
  let text = title.trim();
  if (COUNTING_HOSTS.has(host)) text = text.replace(/^\(\d+\+?\)\s*/, '');
  if (isYouTube) text = text.replace(/(^|\s+)-\s*YouTube$/, '').trim();

  // An address standing in for a title, with or without "https://" and "www.".
  const bare = text.replace(/^(https?:\/\/)?(www\.|m\.)?/, '');
  const isAddress = !/\s/.test(text) && bare.startsWith(`${host}/`);
  const generic = !text || isAddress || text === url.hostname || text === host || (isYouTube && text === 'YouTube');
  if (!generic) return text;
  return (isYouTube && youTubeLabel(url))
    || `${host}${url.pathname === '/' ? '' : url.pathname}`;
}

// A colour for each category. The golden angle keeps categories created one after
// another far apart; new ones go last, so the others keep their colour.
export const categoryHue = (index) => Math.round(25 + Math.max(index, 0) * 137.508) % 360;

// A tag named like a category shares its colour. Others get a hue from their name,
// so adding a tag never recolours the rest.
export function tagHue(tag, categories) {
  const name = tag.toLocaleLowerCase();
  const at = categories.findIndex((c) => c.toLocaleLowerCase() === name);
  if (at >= 0) return categoryHue(at);
  return [...name].reduce((hash, c) => (hash * 31 + c.codePointAt(0)) % 360, 7);
}
