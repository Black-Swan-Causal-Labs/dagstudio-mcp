// Randomized concordance check against the vendored dagitty reference engine.
//
// ci/concordance.mjs compares the 15 canonical cases. This script compares
// thousands of seeded random DAGs, so it also covers shapes nobody thought to
// write down. Three properties are checked:
//
//   1. small    — on DAGs of 3–9 nodes (with latents), the minimal sufficient
//                 adjustment sets equal dagitty's, as a set of sets.
//   2. large    — on DAGs of 18–27 nodes, "does any valid set exist" agrees
//                 with dagitty; when the candidate pool exceeds the engine's
//                 enumeration cap, every set it returns is one of dagitty's
//                 minimal sets; otherwise the full list must match.
//   3. parser   — dagitty.net-style DSL, dagitty's own serialization of it,
//                 and the R-wrapped form all parse to the same graph, with
//                 `<->` turned into a latent common cause, and the resulting
//                 adjustment sets equal dagitty's on the original text.
//
// Deterministic: the generator is seeded, so a failure reproduces exactly.
// Exits non-zero on any disagreement and prints the offending graph.
//
//   node ci/fuzz-concordance.mjs            # default sizes (CI)
//   FUZZ_SCALE=5 node ci/fuzz-concordance.mjs   # 5x as many graphs

import { createRequire } from 'node:module';
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
if (!existsSync(resolve(HERE, 'dagitty-node.cjs'))) await import('./build-dagitty.mjs');
const dagitty = require('./dagitty-node.cjs');
const { computeAdjustmentSets, parseDagitty } = await import(resolve(HERE, '..', 'dag-engine.js'));

const SCALE = Math.max(1, Number(process.env.FUZZ_SCALE) || 1);
const makeRng = seed => () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
const setKey = z => [...z].sort().join(',');
const listKey = sets => sets.map(setKey).sort().join(' | ');
const dagittySets = dsl =>
  dagitty.GraphAnalyzer.listMsasTotalEffect(dagitty.GraphParser.parseGuess(dsl)).map(z => z.map(v => v.id));

const failures = [];
const fail = (suite, dsl, detail) => {
  if (failures.length < 10) failures.push({ suite, dsl: dsl.replace(/\n/g, '; '), ...detail });
  else failures.length++;
};

function randomDag(rnd, V, density, { pickLate = false, latentRate = 0.15 } = {}) {
  const ids = Array.from({ length: V }, (_, i) => `v${i}`);
  const order = [...ids].sort(() => rnd() - 0.5);
  const edges = [];
  for (let i = 0; i < V; i++) for (let j = i + 1; j < V; j++) {
    if (rnd() < density) edges.push({ src: order[i], tgt: order[j] });
  }
  let exp, out;
  if (pickLate) {
    // Exposure and outcome late in the causal order, so they have many ancestors.
    exp = order[V - 2 - Math.floor(rnd() * 4)];
    out = order[V - 1];
  } else {
    const xi = Math.floor(rnd() * V);
    let yi = Math.floor(rnd() * V);
    if (yi === xi) yi = (yi + 1) % V;
    exp = ids[xi]; out = ids[yi];
  }
  const nodes = ids.map(id => ({
    id, label: id,
    type: id !== exp && id !== out && rnd() < latentRate ? 'latent' : 'variable',
  }));
  const dsl = 'dag {\n' +
    nodes.map(n => n.id + (n.id === exp ? ' [exposure]' : n.id === out ? ' [outcome]' : n.type === 'latent' ? ' [latent]' : '')).join('\n') +
    '\n' + edges.map(e => `${e.src} -> ${e.tgt}`).join('\n') + '\n}';
  return { nodes, edges, exp, out, dsl };
}

// ── 1. small DAGs: exact set-of-sets equality ──
let nSmall = 0;
{
  const rnd = makeRng(12345);
  for (let it = 0; it < 3000 * SCALE; it++) {
    const g = randomDag(rnd, 3 + Math.floor(rnd() * 7), 0.15 + rnd() * 0.4);
    const ours = computeAdjustmentSets(g.exp, g.out, g.nodes, g.edges).sets;
    const ref = dagittySets(g.dsl);
    nSmall++;
    if (listKey(ours) !== listKey(ref)) fail('small', g.dsl, { dagitty: listKey(ref), 'dag-studio': listKey(ours) });
  }
}

// ── 2. large DAGs: existence, and validity above the enumeration cap ──
let nLarge = 0, nCapped = 0;
{
  const rnd = makeRng(777);
  for (let it = 0; it < 300 * SCALE; it++) {
    const g = randomDag(rnd, 18 + Math.floor(rnd() * 10), 0.08 + rnd() * 0.14, { pickLate: true, latentRate: 0.1 });
    const res = computeAdjustmentSets(g.exp, g.out, g.nodes, g.edges);
    const ref = dagittySets(g.dsl).map(setKey);
    const ours = res.sets.map(setKey);
    nLarge++;
    if ((ref.length > 0) !== (ours.length > 0)) {
      fail('large/existence', g.dsl, { dagitty: ref.length, 'dag-studio': ours.length });
    } else if (res.truncated.candidates) {
      nCapped++;
      const stray = ours.filter(k => !ref.includes(k));
      if (stray.length) fail('large/not-minimal', g.dsl, { stray });
    } else if ([...ref].sort().join(' | ') !== [...ours].sort().join(' | ')) {
      fail('large/exact', g.dsl, { dagitty: ref.length, 'dag-studio': ours.length });
    }
  }
}

// ── 3. parser round-trips, including bidirected edges ──
let nParse = 0;
{
  const rnd = makeRng(99);
  const edgeKey = es => es.map(e => `${e.src}>${e.tgt}`).sort().join(' ');
  for (let it = 0; it < 1000 * SCALE; it++) {
    const V = 3 + Math.floor(rnd() * 8);
    const ids = Array.from({ length: V }, (_, i) => `v${i}`);
    const edges = [], bidirected = [];
    for (let i = 0; i < V; i++) for (let j = i + 1; j < V; j++) {
      if (rnd() < 0.3) edges.push({ src: ids[i], tgt: ids[j] });
      if (rnd() < 0.05) bidirected.push([ids[i], ids[j]]);
    }
    const dsl = 'dag {\nbb="0,0,1,1"\n' +
      ids.map((id, i) => `${id} [${i === 0 ? 'exposure,' : i === V - 1 ? 'outcome,' : rnd() < 0.2 ? 'latent,' : ''}pos="${rnd().toFixed(3)},${(rnd() - 0.5).toFixed(3)}"]`).join('\n') +
      '\n' + edges.map(e => `${e.src} -> ${e.tgt}`).join('\n') +
      '\n' + bidirected.map(b => `${b[0]} <-> ${b[1]}`).join('\n') + '\n}';
    const parsedRef = dagitty.GraphParser.parseGuess(dsl);
    const serialized = parsedRef.toString();
    const ref = listKey(dagitty.GraphAnalyzer.listMsasTotalEffect(parsedRef).map(z => z.map(v => v.id)));
    for (const text of [dsl, serialized, `dagitty('${serialized}')`]) {
      nParse++;
      let p;
      try { p = parseDagitty(text); } catch (err) { fail('parser/throw', text, { error: err.message }); continue; }
      const synthetic = new Set(p.nodes.filter(n => !ids.includes(n.id)).map(n => n.id));
      const directed = p.edges.filter(e => !synthetic.has(e.src));
      const fromLatent = p.edges.filter(e => synthetic.has(e.src));
      if (edgeKey(directed) !== edgeKey(edges) || fromLatent.length !== 2 * bidirected.length ||
          synthetic.size !== bidirected.length || p.exposure !== 'v0' || p.outcome !== ids[V - 1]) {
        fail('parser/graph', text, { edges: edgeKey(p.edges) });
        continue;
      }
      const nodes = p.nodes.map(n => ({ id: n.id, label: n.label, type: n.role === 'latent' ? 'latent' : 'variable' }));
      const ours = listKey(computeAdjustmentSets(p.exposure, p.outcome, nodes, p.edges).sets);
      if (ours !== ref) fail('parser/analysis', text, { dagitty: ref, 'dag-studio': ours });
    }
  }
}

console.log(`Fuzz concordance vs dagitty:`);
console.log(`  small DAGs   ${nSmall} compared (exact minimal-set equality)`);
console.log(`  large DAGs   ${nLarge} compared, ${nCapped} above the enumeration cap`);
console.log(`  parser       ${nParse} inputs round-tripped`);
if (failures.length) {
  console.error(`\n${failures.length} disagreement(s). First ${Math.min(failures.length, 10)}:`);
  for (const f of failures.slice(0, 10)) console.error(JSON.stringify(f, null, 2));
  console.error('\nFuzz concordance FAILED.');
  process.exit(1);
}
console.log('\nNo disagreements.');
