// Checks the questions and texts of every game before anything goes live.
// Most real breakages come from editing content, so this runs on every change.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';

const root = new URL('../', import.meta.url);
const readJson = async p => JSON.parse(await readFile(new URL(p, root), 'utf8'));
const games = (await readdir(new URL('games/', root), { withFileTypes: true })).filter(d => d.isDirectory()).map(d => d.name);
const TYPES = ['mc', 'tf', 'match', 'order', 'listen', 'sound'];

for (const g of games) {
  const dir = `games/${g}/`;
  const content = await readJson(dir + 'content.json');
  const theme = await readJson(dir + 'theme.json');
  const ui = await readJson(dir + 'ui.json');
  const js = await readFile(new URL(dir + 'game.js', root), 'utf8');

  test(`${g}: seasons have valid dates and icons`, () => {
    for (const se of theme.seasons || []) {
      assert.match(se.id, /^[a-z]+$/, 'season id');
      for (const d of [se.from, se.to]) assert.match(d, /^(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/, `${se.id}: date ${d} must be MM-DD`);
      assert.ok(se.currency && se.collect && se.greeting, `${se.id}: currency, collect icon and greeting`);
    }
  });

  test(`${g}: levels are numbered L1..Ln and match the theme`, () => {
    assert.deepEqual(content.levels.map(l => l.id), content.levels.map((_, i) => 'L' + (i + 1)));
    assert.equal(theme.levels.length, content.levels.length, 'theme has one entry per level');
  });

  test(`${g}: every question is complete and has exactly one right answer`, () => {
    for (const L of content.levels) {
      assert.ok(L.items.length >= 3, `${L.id} has at least 3 items`);
      assert.ok(L.intro && L.topic, `${L.id} has topic and intro`);
      L.items.forEach((it, k) => {
        const where = `${L.id}-${k + 1}`;
        assert.ok(TYPES.includes(it.t), `${where}: unknown type ${it.t}`);
        assert.ok(it.ex && it.ex.length > 5, `${where}: missing explanation`);
        if (['mc', 'listen', 'sound'].includes(it.t)) {
          assert.ok(Array.isArray(it.opts) && it.opts.length >= 2, `${where}: needs 2+ options`);
          assert.ok(Number.isInteger(it.a) && it.a >= 0 && it.a < it.opts.length, `${where}: answer index out of range`);
          assert.equal(new Set(it.opts.map(o => o.trim().toLowerCase())).size, it.opts.length, `${where}: duplicate options`);
          it.opts.forEach(o => assert.ok(o.trim(), `${where}: empty option`));
        }
        if (it.t === 'mc') assert.ok(it.q && it.q.trim(), `${where}: empty question`);
        if (it.t === 'listen' || it.t === 'sound') assert.ok(it.say, `${where}: nothing to say`);
        if (it.t === 'tf') { assert.equal(typeof it.a, 'boolean', `${where}: answer must be true/false`); assert.ok(it.q); }
        if (it.t === 'match') {
          assert.ok(it.pairs.length >= 2, `${where}: needs 2+ pairs`);
          assert.equal(new Set(it.pairs.map(p => p[0])).size, it.pairs.length, `${where}: duplicate left side`);
          assert.equal(new Set(it.pairs.map(p => p[1])).size, it.pairs.length, `${where}: duplicate right side`);
        }
        if (it.t === 'order') assert.ok(it.s && it.s.split(' ').length >= 2 && it.q, `${where}: sentence to order`);
      });
    }
  });

  test(`${g}: translations line up with the questions`, () => {
    for (const L of content.levels) L.items.forEach((it, k) => {
      const where = `${L.id}-${k + 1}`;
      if (it.opts_tr) assert.equal(it.opts_tr.length, it.opts.length, `${where}: one translation per option`);
      if (it.pairs_tr) assert.equal(it.pairs_tr.length, it.pairs.length, `${where}: one translation per pair`);
      if (it.q_tr && it.q.includes('___')) assert.ok(it.q_tr.includes('___'), `${where}: translation keeps the gap`);
      if (it.t === 'order') assert.ok(!it.q_tr || !it.q_tr.includes(it.s), `${where}: translation must not give away the answer`);
    });
  });

  test(`${g}: every level has questions the flight and penalties can use`, () => {
    content.levels.forEach(L => assert.ok(L.items.some(it => ['mc', 'tf', 'listen', 'sound'].includes(it.t)), `${L.id}: no flight questions`));
  });

  test(`${g}: every text the game uses exists in ui.json`, () => {
    const used = [...new Set([...js.matchAll(/UI\.([a-zA-Z]+)/g)].map(m => m[1]))];
    const missing = used.filter(k => !(k in ui));
    assert.deepEqual(missing, [], 'missing texts: ' + missing.join(', '));
  });

  test(`${g}: shop prices in the game equal the prices in the database`, async () => {
    const sql = (await Promise.all((await readdir(new URL('supabase/migrations/', root))).sort()
      .map(f => readFile(new URL('supabase/migrations/' + f, root), 'utf8')))).join('\n');
    for (const item of theme.shop) {
      const m = sql.match(new RegExp(`\\('${theme.gameId}', '${item.id}', '${item.kind}', (\\d+)\\)`));
      assert.ok(m, `${item.id} is missing in the database migrations`);
      assert.equal(+m[1], item.price, `${item.id}: price differs`);
    }
  });

  test(`${g}: requested changes stay in`, () => {
    assert.ok(!JSON.stringify(theme).includes('🤡'), 'the clown was removed on request');
    const keeper = js.match(/id="keeper"[^>]*>([^<]*)</);
    assert.ok(keeper, 'penalty goalkeeper element exists');
    assert.ok(!/vemoji|heroEmoji/.test(keeper[1]), 'no villain or hero picture behind the goal (requested)');
    const shooter = js.match(/id="shooter"[^>]*>([^<]*)</);
    assert.ok(shooter && /heroEmoji/.test(shooter[1]), 'the player\'s own hero takes the penalty (requested)');
    assert.ok(/class="popt/.test(js), 'penalty answers are buttons under the goal (requested)');
  });
}

// Graphics: every Kenney picture a game uses exists, and every pack keeps its licence file.
test('graphics: used sprites exist and every pack has its licence', async () => {
  const { existsSync, readdirSync } = await import('node:fs');
  const lib = new URL('assets/kenney/', root);
  for (const pack of readdirSync(lib, { withFileTypes: true }).filter(d => d.isDirectory()))
    assert.ok(readdirSync(new URL(pack.name + '/', lib)).some(f => /^license\.txt$/i.test(f)), `${pack.name}: License.txt`);
  for (const g of games) {
    const js = await readFile(new URL(`games/${g}/game.js`, root), 'utf8');
    const base = (js.match(/const KP = '([^']+)'/) || [])[1];
    if (!base) continue;
    for (const [, f] of js.matchAll(/\['\w+', '([\w-]+\.png)'\]/g))
      assert.ok(existsSync(new URL(`games/${g}/` + base + f, root)), `${g}: missing sprite ${f}`);
  }
});

// Stage 1: content.json turns into a material with one item per question and the old numbers kept.
test('content.json → material: every question once, old numbers kept', async () => {
  const { contentToMaterial } = await import('../shared/materials.js');
  const c = await readJson('games/hero-flight/content.json');
  const m = contentToMaterial(c, 'Unit 3');
  assert.equal(m.items.length, c.levels.reduce((n, L) => n + L.items.length, 0));
  assert.equal(new Set(m.items.map(i => i.legacy_qid)).size, m.items.length);
  assert.equal(m.items[2].legacy_qid, 'L1-3');
  assert.ok(Buffer.byteLength(JSON.stringify(m)) < 1_000_000, 'fits the 1 MB limit of teacher_import_material');
});
