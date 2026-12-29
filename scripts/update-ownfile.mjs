// Copies the package `ownfile` (connection and sync: https://github.com/julcasans/ownfile) into this
// repository, because docs/ is published without a build step:
//
//   node scripts/update-ownfile.mjs ../ownfile        from a folder
//   node scripts/update-ownfile.mjs ownfile@0.1.0     from npm
//
// The browser part goes to docs/ownfile/ and the token broker to vendor/ownfile/. Never edit the
// copies: change the package. tests/storage.test.mjs fails if a copy was edited.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cp, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const source = process.argv[2];
if (!source) throw new Error('Say where from: a folder, or ownfile@<version>');
const work = await mkdtemp(join(tmpdir(), 'ownfile-'));
try {
  const spec = /^ownfile@/.test(source) ? source : resolve(source);
  const [{ filename }] = JSON.parse(execFileSync('npm', ['pack', spec, '--json', '--ignore-scripts', '--pack-destination', work], { cwd: work, encoding: 'utf8' }));
  execFileSync('tar', ['-xzf', join(work, filename), '-C', work]);
  const from = join(work, 'package');
  const { name, version } = JSON.parse(await readFile(join(from, 'package.json'), 'utf8'));
  if (name !== 'ownfile') throw new Error(`This is ${name}, not ownfile`);
  const targets = ['docs/ownfile', 'vendor/ownfile'];
  for (const target of targets) {
    await rm(join(root, target), { recursive: true, force: true });
    await mkdir(join(root, target), { recursive: true });
    await cp(join(from, 'LICENSE'), join(root, target, 'LICENSE'));
  }
  await cp(join(from, 'src'), join(root, targets[0]), { recursive: true, filter: (path) => !path.endsWith('broker.js') });
  await cp(join(from, 'src/broker.js'), join(root, targets[1], 'broker.js'));
  const files = {};
  for (const target of targets) {
    for (const entry of (await readdir(join(root, target), { recursive: true, withFileTypes: true })).filter((e) => e.isFile())) {
      const path = join(entry.parentPath, entry.name);
      files[path.slice(root.length).replaceAll('\\', '/')] = createHash('sha256').update(await readFile(path)).digest('hex');
    }
  }
  const sorted = Object.fromEntries(Object.entries(files).sort(([a], [b]) => (a < b ? -1 : 1)));
  await writeFile(join(root, 'vendor/ownfile/version.json'), `${JSON.stringify({ version, files: sorted }, null, 2)}\n`);
  console.log(`ownfile ${version}: ${Object.keys(files).length} files`);
} finally {
  await rm(work, { recursive: true, force: true });
}
