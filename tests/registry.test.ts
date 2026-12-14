import test from 'node:test';
import assert from 'node:assert/strict';
import { HANDLERS, DESCRIPTORS } from '../src/registry.js';
test('Public registry only exposes eight read-only computations',()=>{
  assert.equal(DESCRIPTORS.length,8);
  assert.equal(HANDLERS.size,8);
  assert.equal(HANDLERS.has('classify_effect_modification'),false);
  assert.ok(DESCRIPTORS.every(t=>t.annotations.readOnlyHint && !t.annotations.openWorldHint && !t.annotations.destructiveHint));
  assert.throws(()=>HANDLERS.get('validate_engine')!.InputSchema.parse({suite:'all'}));
  assert.throws(()=>HANDLERS.get('get_canonical_example')!.InputSchema.parse({id:'EM01'}));
});
