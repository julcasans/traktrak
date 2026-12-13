// The spike's checks (user-storage-spec.md §12, question 1, and §3.2.1).
// Every check works on one test file it creates and trashes at the end.

const RACE_ROUNDS = 10;
const RACE_WRITERS = 3;
const CONSISTENCY_ROUNDS = 10;

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const randomId = () => crypto.randomUUID().replaceAll('-', '').slice(0, 16);
const docText = (doc) => `${JSON.stringify(doc, null, 2)}\n`;
const emptyDoc = () => ({ version: 1, categories: ['Inbox'], links: [], writes: [] });

// Version first, then content (§3.2 rule; harmless for the other providers).
async function read(p, id) {
  const version = await p.version(id);
  const text = await p.content(id);
  return { version, text };
}

export async function runAll(p, log) {
  const checks = [];
  const check = (name, pass, detail = '') => {
    checks.push({ name, pass, detail });
    log(`${pass ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
  };

  log(`\n=== ${p.name} ===`);
  const id = await p.create(docText(emptyDoc()));
  log(`test file: ${id}`);
  try {
    // 1. A conditional write with the current version succeeds.
    const v1 = (await read(p, id)).version;
    const t2 = docText({ ...emptyDoc(), note: 'write 2' });
    const w2 = await p.write(id, t2, v1);
    check('conditional write with current version succeeds', w2.ok, `HTTP ${w2.status}${w2.detail ? ` ${w2.detail}` : ''}`);

    // 2. A conditional write with an old version is rejected and changes nothing.
    const w3 = await p.write(id, docText({ ...emptyDoc(), note: 'stale write' }), v1);
    check(`stale write rejected with ${p.conflictStatus}`, w3.conflict, `HTTP ${w3.status}${w3.status === 0 ? ` ${w3.detail}` : ''}`);
    const after = await read(p, id);
    check('content unchanged after the rejected write', after.text === t2);

    // 3. Races: several writers with the same version at once; exactly one may win.
    let exactlyOne = 0;
    const outcomes = [];
    for (let round = 1; round <= RACE_ROUNDS; round++) {
      const { version } = await read(p, id);
      const texts = Array.from({ length: RACE_WRITERS }, (_, i) => docText({ ...emptyDoc(), note: `race ${round} writer ${i}` }));
      const results = await Promise.all(texts.map((t) => p.write(id, t, version)));
      const winners = results.map((r, i) => (r.ok ? i : -1)).filter((i) => i >= 0);
      const final = (await read(p, id)).text;
      const consistent = winners.length === 1 && final === texts[winners[0]];
      if (consistent) exactlyOne++;
      outcomes.push(results.map((r) => r.status).join('/'));
      await wait(300);
    }
    check(`races: exactly one winner, and its content is the file (${RACE_WRITERS} writers × ${RACE_ROUNDS} rounds)`,
      exactlyOne === RACE_ROUNDS, `${exactlyOne}/${RACE_ROUNDS} rounds; statuses ${outcomes.join(', ')}`);

    // 4. Read after write: the next read returns what was just written.
    let fresh = 0;
    let sameVersion = 0;
    let { version } = await read(p, id);
    for (let round = 1; round <= CONSISTENCY_ROUNDS; round++) {
      const text = docText({ ...emptyDoc(), note: `consistency ${round}` });
      const w = await p.write(id, text, version);
      if (!w.ok) { log(`  consistency round ${round}: write HTTP ${w.status} ${w.detail}`); break; }
      const r = await read(p, id);
      if (r.text === text) fresh++;
      if (r.version === w.version) sameVersion++;
      version = r.version;
    }
    check('read right after write returns the new content', fresh === CONSISTENCY_ROUNDS, `${fresh}/${CONSISTENCY_ROUNDS}`);
    log(`INFO  version from the write response equals the next read's version: ${sameVersion}/${CONSISTENCY_ROUNDS}`);

    // 5. Plan B (§3.2.1): an overwritten change is detected through the write log and applied again.
    await planB(p, id, check, log);

    // 6. Drive only: the two traps from markyard ADR 0002.
    if (p.writeV3IfMatch) {
      const { version: v } = await read(p, id);
      const stale = await p.write(id, docText({ ...emptyDoc(), note: 'move etag' }), v);
      const v3 = await p.writeV3IfMatch(id, docText({ ...emptyDoc(), note: 'v3 with stale If-Match' }), v);
      log(`INFO  v3 upload with a stale If-Match answered HTTP ${v3.status} (expected 200: v3 ignores it)${stale.ok ? '' : ' [setup write failed]'}`);
      const star = await p.write(id, docText({ ...emptyDoc(), note: 'If-Match *' }), '*');
      log(`INFO  v2 upload with If-Match: * answered HTTP ${star.status} (expected 200: never send *)`);
    }
    if (p.contentRoute) log(`INFO  OneDrive content read through: ${p.contentRoute}`);
  } catch (error) {
    check('unexpected error', false, error.message);
  } finally {
    await p.remove(id);
    log('test file moved to the trash');
  }
  return checks;
}

// Two browsers read the same version. A writes conditionally; B overwrites without a condition
// (what happens if a provider stopped honouring If-Match). A then checks and repairs.
async function planB(p, id, check, log) {
  const base = await read(p, id);
  const baseDoc = JSON.parse(base.text);
  const idA = randomId();
  const idB = randomId();
  const addLink = (doc, linkId) => {
    if (!doc.links.some((l) => l.id === linkId)) doc.links.push({ id: linkId, url: `https://example.com/${linkId}` });
  };
  const opA = (doc) => addLink(doc, 'link-a');

  const docA = structuredClone(baseDoc);
  opA(docA);
  docA.writes = [...docA.writes, idA].slice(-100);
  const docB = structuredClone(baseDoc);
  addLink(docB, 'link-b');
  docB.writes = [...docB.writes, idB].slice(-100);

  const wa = await p.write(id, docText(docA), base.version);
  const wb = await p.overwrite(id, docText(docB));
  if (!wa.ok || !wb.ok) {
    check('plan B setup', false, `A HTTP ${wa.status}, B HTTP ${wb.status}`);
    return;
  }

  // A's check after writing.
  const seen = JSON.parse((await read(p, id)).text);
  const lost = !seen.writes.includes(idA);
  check('plan B: the overwritten change is detected (its write ID is missing)', lost);

  // A's repair: a normal commit loop that applies the change again and keeps the original ID.
  for (let attempt = 1; attempt <= 5; attempt++) {
    const cur = await read(p, id);
    const doc = JSON.parse(cur.text);
    opA(doc);
    if (!doc.writes.includes(idA)) doc.writes = [...doc.writes, idA].slice(-100);
    const w = await p.write(id, docText(doc), cur.version);
    if (w.ok) break;
    if (!w.conflict) { log(`  repair write HTTP ${w.status} ${w.detail}`); break; }
    await wait(attempt * 300);
  }
  const final = JSON.parse((await read(p, id)).text);
  const both = final.links.some((l) => l.id === 'link-a') && final.links.some((l) => l.id === 'link-b');
  check('plan B: after the repair the file has both changes and both write IDs',
    both && final.writes.includes(idA) && final.writes.includes(idB));
}
