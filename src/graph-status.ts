import { computeAdjustmentSets } from '../dag-engine.js';
import type { DAG } from './schemas.js';

// Identification here means existence of a measured backdoor adjustment set.
export function graphStatus(dag: DAG) {
  const result = computeAdjustmentSets(dag.exposure, dag.outcome, dag.nodes, dag.edges);
  const latent = new Set(dag.nodes.filter(n=>n.type==='latent').map(n=>n.id));
  return {
    identifiability: result?.sets.length ? 'identifiable' : 'unidentifiable',
    unmeasured_confounding_present: !!result?.backdoor.some(path=>path.some(id=>latent.has(id)))
  } as const;
}
