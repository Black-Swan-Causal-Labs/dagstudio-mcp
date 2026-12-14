// Run with: npm run test:tools

import test from 'node:test';
import assert from 'node:assert/strict';

import { handler } from '../src/tools/check_overadjustment.js';
import type { DAG } from '../src/schemas.js';

const T02_CONFOUNDING: DAG = {
  nodes: [
    { id: 'C', label: 'C', type: 'confounder' },
    { id: 'X', label: 'X', type: 'exposure' },
    { id: 'Y', label: 'Y', type: 'outcome' },
  ],
  edges: [
    { src: 'C', tgt: 'X' },
    { src: 'C', tgt: 'Y' },
    { src: 'X', tgt: 'Y' },
  ],
  exposure: 'X',
  outcome: 'Y',
};

const T11_OVERADJ: DAG = {
  nodes: [
    { id: 'X', label: 'X', type: 'exposure' },
    { id: 'B', label: 'B' },
    { id: 'C', label: 'C', type: 'confounder' },
    { id: 'Y', label: 'Y', type: 'outcome' },
  ],
  edges: [
    { src: 'X', tgt: 'B' },
    { src: 'B', tgt: 'Y' },
    { src: 'X', tgt: 'Y' },
    { src: 'C', tgt: 'X' },
    { src: 'C', tgt: 'Y' },
  ],
  exposure: 'X',
  outcome: 'Y',
};

const T05_MBIAS: DAG = {
  nodes: [
    { id: 'U1', label: 'U1', type: 'latent' },
    { id: 'U2', label: 'U2', type: 'latent' },
    { id: 'M', label: 'M' },
    { id: 'X', label: 'X', type: 'exposure' },
    { id: 'Y', label: 'Y', type: 'outcome' },
  ],
  edges: [
    { src: 'U1', tgt: 'X' }, { src: 'U1', tgt: 'M' },
    { src: 'U2', tgt: 'M' }, { src: 'U2', tgt: 'Y' },
    { src: 'X', tgt: 'Y' },
  ],
  exposure: 'X',
  outcome: 'Y',
};

test('check_overadjustment: sound set on T02 (condition on C) → ok=true, no flags', () => {
  const result = handler({ dag: T02_CONFOUNDING, adjustment_set: ['C'] });
  assert.equal(result.ok, true);
  assert.deepEqual(result.problematic_variables, []);
  assert.equal(result.diagnostics.overadjustment_detected, false);
  assert.equal(result.diagnostics.identifiability, 'identifiable');
  assert.deepEqual(result.diagnostics.flags, []);
  // Only pearl_backdoor cited (no overadjustment-specific citations).
  assert.deepEqual(result.citations.map(c => c.source), ['Pearl 2009']);
});

test('check_overadjustment: empty set on a confounded DAG → not sufficient, ok=false', () => {
  // Regression: this used to return ok=true / 'identifiable' because only
  // overadjustment was checked, never whether the set blocks the backdoor path.
  const result = handler({ dag: T02_CONFOUNDING, adjustment_set: [] });
  assert.equal(result.ok, false);
  assert.equal(result.sufficient, false);
  assert.deepEqual(result.open_backdoor_paths, [['X', 'C', 'Y']]);
  assert.deepEqual(result.problematic_variables, []);
  assert.equal(result.diagnostics.overadjustment_detected, false);
  assert.equal(result.diagnostics.identifiability, 'identifiable');
  assert.deepEqual(result.diagnostics.flags.map(f => f.code), ['ADJ_INSUFFICIENT']);
  assert.match(result.recommendation, /empty adjustment set/i);
  assert.match(result.recommendation, /analyze_dag/);
});

test('check_overadjustment: empty set when no backdoor path exists → ok=true', () => {
  const dsl = 'dag { X [exposure]; Y [outcome]; X -> M -> Y }';
  const result = handler({ dagitty_string: dsl, adjustment_set: [] });
  assert.equal(result.ok, true);
  assert.equal(result.sufficient, true);
  assert.deepEqual(result.open_backdoor_paths, []);
});

test('check_overadjustment: mediator-only set is sufficient but not ok', () => {
  const dsl = 'dag { X [exposure]; Y [outcome]; X -> M -> Y }';
  const result = handler({ dagitty_string: dsl, adjustment_set: ['M'] });
  assert.equal(result.sufficient, true);
  assert.equal(result.ok, false);
  assert.equal(result.problematic_variables[0]?.reason, 'descendant_of_exposure');
});

test('check_overadjustment: partial set names the path it leaves open', () => {
  const dsl = 'dag { X [exposure]; Y [outcome]; A -> X; A -> Y; B -> X; B -> Y; X -> Y }';
  const result = handler({ dagitty_string: dsl, adjustment_set: ['A'] });
  assert.equal(result.ok, false);
  assert.equal(result.sufficient, false);
  assert.deepEqual(result.open_backdoor_paths, [['X', 'B', 'Y']]);
  assert.equal(handler({ dagitty_string: dsl, adjustment_set: ['A', 'B'] }).ok, true);
});

test('check_overadjustment: instrument-like member → ADJ_INSTRUMENT warning, set still ok', () => {
  const dsl = 'dag { X [exposure]; Y [outcome]; Z -> X; C -> X; C -> Y; X -> Y }';
  const result = handler({ dagitty_string: dsl, adjustment_set: ['C', 'Z'] });
  assert.equal(result.ok, true);
  assert.deepEqual(result.diagnostics.flags.map(f => f.code), ['ADJ_INSTRUMENT']);
  assert.ok(result.citations.some(c => c.source === 'Myers et al. 2011'));
  assert.match(result.recommendation, /'Z'/);
});

test('check_overadjustment: exposure-ancestor that blocks a backdoor path is not called an instrument', () => {
  // C -> Z -> X, C -> Y: Z is upstream of X only, but it is the sole measured
  // blocker of X <- Z <- C -> Y.
  const dsl = 'dag { X [exposure]; Y [outcome]; C [latent]; C -> Z -> X; C -> Y; X -> Y }';
  const result = handler({ dagitty_string: dsl, adjustment_set: ['Z'] });
  assert.equal(result.ok, true);
  assert.deepEqual(result.diagnostics.flags, []);
});

test('check_overadjustment: bidirected edge in the DSL is analyzed as latent confounding', () => {
  const dsl = 'dag { X [exposure]; Y [outcome]; X -> Y; X <-> Y }';
  const result = handler({ dagitty_string: dsl, adjustment_set: [] });
  assert.equal(result.diagnostics.identifiability, 'unidentifiable');
  assert.equal(result.diagnostics.unmeasured_confounding_present, true);
  assert.equal(result.ok, false);
  const codes = result.diagnostics.flags.map(f => f.code);
  assert.ok(codes.includes('INPUT_REWRITTEN'));
  assert.ok(codes.includes('ADJ_INSUFFICIENT'));
});

test('check_overadjustment: T11 conditioning on B (descendant of X) → OVERADJ_DESCENDANT', () => {
  const result = handler({ dag: T11_OVERADJ, adjustment_set: ['B', 'C'] });
  assert.equal(result.ok, false);
  const probs = result.problematic_variables;
  assert.equal(probs.length, 1);
  assert.equal(probs[0]?.id, 'B');
  assert.equal(probs[0]?.reason, 'descendant_of_exposure');
  assert.equal(result.diagnostics.overadjustment_detected, true);
  assert.equal(result.diagnostics.identifiability, 'identifiable');
  assert.deepEqual(result.diagnostics.overadjustment_variables, ['B']);
  const codes = result.diagnostics.flags.map(f => f.code);
  assert.deepEqual(codes, ['OVERADJ_DESCENDANT']);
  // schisterman_overadjustment_2009 cited because of OVERADJ_DESCENDANT.
  const sources = result.citations.map(c => c.source);
  assert.ok(sources.includes('Schisterman, Cole & Platt 2009'));
});

test('check_overadjustment: T05 M-bias conditioning on M (collider) → OVERADJ_COLLIDER', () => {
  const result = handler({ dag: T05_MBIAS, adjustment_set: ['M'] });
  assert.equal(result.ok, false);
  const probs = result.problematic_variables;
  assert.equal(probs.length, 1);
  assert.equal(probs[0]?.id, 'M');
  assert.equal(probs[0]?.reason, 'collider');
  const codes = result.diagnostics.flags.map(f => f.code);
  // Conditioning on the collider opens X–U1–M–U2–Y, so the set is also insufficient.
  assert.deepEqual(codes, ['OVERADJ_COLLIDER', 'ADJ_INSUFFICIENT']);
  assert.equal(result.sufficient, false);
  const sources = result.citations.map(c => c.source);
  assert.ok(sources.includes('Greenland 2003'));
});

test('check_overadjustment: M-bias with latent U1 blocks the path but cannot be implemented', () => {
  // Conditioning on M opens path X←U1→M←U2→Y, but U1 is also conditioned and
  // re-blocks it. Engine pathBlocked handles this transparently.
  const result = handler({ dag: T05_MBIAS, adjustment_set: ['M', 'U1'] });
  assert.equal(result.sufficient, true);
  assert.equal(result.ok, false);
  assert.ok(result.diagnostics.flags.some(f=>f.code==='ADJ_LATENT_MEMBER'));
  assert.deepEqual(result.problematic_variables, []);
});

test('check_overadjustment: descendant of unconditioned collider → OVERADJ_DESCENDANT_OF_COLLIDER', () => {
  // Add a descendant D of the M-bias collider M, condition on D only.
  const dagWithDesc: DAG = {
    ...T05_MBIAS,
    nodes: [...T05_MBIAS.nodes, { id: 'D', label: 'D' }],
    edges: [...T05_MBIAS.edges, { src: 'M', tgt: 'D' }],
  };
  const result = handler({ dag: dagWithDesc, adjustment_set: ['D'] });
  assert.equal(result.ok, false);
  assert.equal(result.problematic_variables[0]?.id, 'D');
  assert.equal(result.problematic_variables[0]?.reason, 'descendant_of_collider');
  // Conditioning on D opens the M-bias path, so the set is also insufficient.
  assert.equal(result.sufficient, false);
  assert.deepEqual(result.open_backdoor_paths, [['X', 'U1', 'M', 'U2', 'Y']]);
  assert.equal(result.diagnostics.identifiability, 'identifiable');
  assert.equal(result.diagnostics.overadjustment_detected, true);
});

test('check_overadjustment: throws on adjustment_set containing exposure', () => {
  assert.throws(
    () => handler({ dag: T02_CONFOUNDING, adjustment_set: ['X'] }),
    /must not contain the exposure/
  );
});

test('check_overadjustment: throws on adjustment_set containing outcome', () => {
  assert.throws(
    () => handler({ dag: T02_CONFOUNDING, adjustment_set: ['Y'] }),
    /must not contain the outcome/
  );
});

test('check_overadjustment: throws on unknown adjustment_set member', () => {
  assert.throws(
    () => handler({ dag: T02_CONFOUNDING, adjustment_set: ['NOPE'] }),
    /'NOPE' is not a node/
  );
});

test('check_overadjustment: dagitty_string input path', () => {
  const dsl = `dagitty('dag { X [exposure]; Y [outcome]; C; X -> Y; C -> X; C -> Y }')`;
  const result = handler({ dagitty_string: dsl, adjustment_set: ['C'] });
  assert.equal(result.ok, true);
});

test('check_overadjustment: response includes engine_version', () => {
  const result = handler({ dag: T02_CONFOUNDING, adjustment_set: [] });
  assert.match(result.engine_version, /^\d+\.\d+\.\d+\+\S+$/);
});
