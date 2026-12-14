// Run with node --import tsx scripts/preprint-simulation.mts
import assert from 'node:assert/strict';
import {handler, InputSchema} from '../src/tools/compute_bias.js';
import {simulateData, SIMULATION_RNG} from '../dag-engine.js';
import {ENGINE_VERSION} from '../src/version.js';

const exposure = 'SGLT2', outcome = 'CV_event', mediator = 'A1c';
const baseline = ['Age','eGFR','HF_history'];
const dag = {
  exposure, outcome,
  nodes: [exposure,mediator,outcome,...baseline].map(id => ({
    id, label:id, type:id === exposure ? 'exposure' : id === outcome ? 'outcome' :
      id === mediator ? 'mediator' : 'confounder'
  })),
  edges: [[exposure,mediator],[exposure,outcome],[mediator,outcome],
    ...baseline.flatMap(c=>[[c,exposure],[c,outcome]])].map(([src,tgt])=>({src,tgt}))
};
const n=10000;
const {data}=simulateData(dag.nodes,dag.edges,n,42);
const unique = new Set(data.map(r=>JSON.stringify(r))).size;
assert.equal(unique,n);
const summarize=(values:number[])=>{
  const mean=values.reduce((x,y)=>x+y,0)/values.length;
  const mcse=Math.sqrt(values.reduce((x,y)=>x+(y-mean)**2,0)/(values.length*(values.length-1)));
  return {mean, bias:mean-0.75, mcse, seed42:values[41]};
};
const estimates=[[],[],[]] as number[][];
for(let seed=1;seed<=100;seed++){
  const run=(adjustment_set:string[])=>handler(InputSchema.parse({dag,adjustment_set,n,seed}));
  const a=run(baseline), b=run([...baseline,mediator]);
  assert.equal(a.true_effect,0.75);
  assert.equal(a.crude_estimate,b.crude_estimate);
  assert.equal(a.adjustment_set_valid,true);
  assert.equal(b.adjustment_set_valid,false);
  assert.equal(b.diagnostics.identifiability,'identifiable');
  estimates[0].push(a.crude_estimate);
  estimates[1].push(a.adjusted_estimate);
  estimates[2].push(b.adjusted_estimate);
}
const [crude, adjusted, withMediator] = estimates.map(summarize);
assert.ok(Math.abs(adjusted.mean-.75)<.01 && Math.abs(withMediator.mean-.5)<.01);
console.log(JSON.stringify({engine:ENGINE_VERSION,rng:SIMULATION_RNG,n,seeds:[1,100],
  uniqueRowsSeed42:unique, allEdgeCoefficients:.5, trueTotal:.75, dag, crude,adjusted,withMediator},null,2));
