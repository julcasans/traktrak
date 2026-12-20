// Translation. The English text in the code is the key; another language is a dictionary from that
// text to its own (es.js). No DOM and no dictionaries here, because core.js uses it and the
// extension has a copy of both. locale.js chooses the language; until then everything is English.
let current = 'en';
let texts = {};

export function setLanguage(code, dictionary = {}) {
  current = code;
  texts = dictionary;
}
export const language = () => current;

// One pass, so braces in the user's own data are never taken for a placeholder.
const fill = (text, params) => text.replace(/\{(\w+)\}/g, (all, key) => params[key] ?? all);

// tr('Connected to {name}.', { name })
export const tr = (text, params = {}) => fill(texts[text] ?? text, params);

// trn(n, '{n} link', '{n} links'). The dictionary has both forms, [one, other], under the second.
export function trn(n, one, other, params = {}) {
  const forms = texts[other] ?? [one, other];
  return fill(forms[new Intl.PluralRules(current).select(n) === 'one' ? 0 : 1], { n, ...params });
}

// For sentences with elements inside: returns a list of texts and the given nodes.
export const trParts = (text, nodes) => (texts[text] ?? text).split(/(\{\w+\})/)
  .filter(Boolean).map((part) => nodes[part.slice(1, -1)] ?? part);
