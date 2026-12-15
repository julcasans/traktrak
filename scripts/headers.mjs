// Reads a Cloudflare Pages _headers file, so the dev server sends what production sends.
// Covers what our files use: "#" comments, path patterns with "*", and "Name: value" lines.
// Every matching rule applies; a header set twice is joined with a comma, as Pages does.
export function parseHeaders(text) {
  const rules = [];
  for (const line of text.split('\n')) {
    if (!line.trim() || line.trim().startsWith('#')) continue;
    if (/^\S/.test(line)) {
      rules.push({ path: line.trim(), headers: [] });
      continue;
    }
    const at = line.indexOf(':');
    if (at < 0 || !rules.length) throw new Error(`Cannot read this _headers line: ${line}`);
    rules.at(-1).headers.push([line.slice(0, at).trim(), line.slice(at + 1).trim()]);
  }
  return rules;
}

const matches = (pattern, pathname) => new RegExp(
  `^${pattern.split('*').map((part) => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*')}$`,
).test(pathname);

export function headersFor(rules, pathname) {
  const out = {};
  for (const { path, headers } of rules) {
    if (!matches(path, pathname)) continue;
    for (const [name, value] of headers) out[name] = out[name] ? `${out[name]}, ${value}` : value;
  }
  return out;
}
