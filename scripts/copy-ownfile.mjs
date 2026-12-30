// docs/ is published as it is, without a bundler, and browsers cannot load node_modules. So this puts
// the browser part of the package `ownfile` in docs/ownfile/, which git ignores. It runs after
// `npm install` (also on Cloudflare Pages), and before the tests and the dev server, because npm
// does not run it when it installs or updates one package by name. The token broker imports the package directly.
import { cp, rm } from 'node:fs/promises';

const from = new URL('../node_modules/ownfile/', import.meta.url);
const to = new URL('../docs/ownfile/', import.meta.url);
await rm(to, { recursive: true, force: true });
await cp(new URL('src/', from), to, { recursive: true, filter: (path) => !path.endsWith('broker.js') });
await cp(new URL('LICENSE', from), new URL('LICENSE', to));
