// MCP tool: check_overadjustment (spec §4.4).
// Detects overadjustment in a proposed adjustment set against a DAG.
// Distinguishes three failure modes (spec §5.2):
//   OVERADJ_DESCENDANT             — Z[i] is a descendant of the exposure
//   OVERADJ_COLLIDER               — Z[i] is a collider whose conditioning is
//                                    not justified by another set member
//   OVERADJ_DESCENDANT_OF_COLLIDER — Z[i] is a descendant of an unconditioned
//                                    collider whose conditioning would open
//                                    a non-causal path

import { z } from 'zod';

import {
  allPaths,
  checkAdjustmentSet,
  descendants,
  dSeparated,
  hasCycle,
  isCollider,
  pathBlocked,
  structuralRole,
} from '../../dag-engine.js';
import type { EngineEdge, EngineNode } from '../../dag-engine.js';

import {
  CITATIONS,
  CitationSchema,
  DAGSchema,
  DiagnosticsBlockSchema,
  FLAG_SEVERITY,
} from '../schemas.js';
import type { Citation, DAG, DiagnosticsBlock, FlagCode } from '../schemas.js';
import { ENGINE_VERSION } from '../version.js';

import * as parseDagitty from './parse_dagitty.js';

type Reason = 'descendant_of_exposure' | 'collider' | 'descendant_of_collider';

const REASON_TO_FLAG: Record<Reason, FlagCode> = {
  descendant_of_exposure: 'OVERADJ_DESCENDANT',
  collider: 'OVERADJ_COLLIDER',
  descendant_of_collider: 'OVERADJ_DESCENDANT_OF_COLLIDER',
};

// Two input shapes: { dag, adjustment_set } or { dagitty_string, adjustment_set }.
// The spec (§4.4) names the first; the second mirrors analyze_dag's pattern
// for consistency across the tool surface.
const AdjustmentSetSchema = z.array(z.string());

export const InputSchema = z.union([
  z.object({ dag: DAGSchema, adjustment_set: AdjustmentSetSchema }),
  z.object({ dagitty_string: z.string().min(1), adjustment_set: AdjustmentSetSchema }),
]);
export type Input = z.infer<typeof InputSchema>;

export const OutputSchema = z.object({
  // ok = the set is a valid adjustment set for the total effect: it blocks
  // every backdoor path (`sufficient`) AND has no overadjustment problem.
  ok: z.boolean(),
  sufficient: z.boolean(),
  open_backdoor_paths: z.array(z.array(z.string())),
  problematic_variables: z.array(z.object({
    id: z.string(),
    reason: z.enum(['descendant_of_exposure', 'collider', 'descendant_of_collider']),
    explanation: z.string(),
  })),
  recommendation: z.string(),
  diagnostics: DiagnosticsBlockSchema,
  engine_version: z.string(),
  citations: z.array(CitationSchema),
});
export type Output = z.infer<typeof OutputSchema>;

export const descriptor = {
  name: 'check_overadjustment',
  description:
    "Validate a proposed adjustment set for the total effect of exposure on outcome. " +
    "Answers two questions: (1) is the set SUFFICIENT — does it block every backdoor path " +
    "(exact d-separation test; `sufficient`, with any paths left open in " +
    "`open_backdoor_paths`); and (2) does it OVERADJUST — does any member bias the estimate. " +
    "`ok` is true only when the set is sufficient and free of overadjustment. Use this to " +
    "check the covariates a paper or protocol actually adjusted for.\n\n" +
    "Overadjustment failure modes:\n" +
    "  • descendant_of_exposure — variable is caused by the exposure; conditioning on it " +
    "blocks part of the causal effect being estimated, changing the estimand " +
    "(Schisterman 2009).\n" +
    "  • collider — variable is a collider on a non-causal X→Y path whose conditioning " +
    "opens that path; conditioning is unjustified unless another set member re-blocks it.\n" +
    "  • descendant_of_collider — variable is downstream of an unconditioned collider; " +
    "conditioning induces the same M-bias as conditioning on the collider directly " +
    "(Greenland 2003).\n\n" +
    "Also warns (without failing the set) when a member is instrument-like — it affects the " +
    "outcome only through the exposure — or is declared latent.\n\n" +
    "Accepts either a canonical DAG object or a dagitty_string; both forms must be paired " +
    "with adjustment_set.\n\n" +
    "Outputs are conditional on the encoded structure. DAG Studio verifies analyses given a " +
    "DAG; it does not verify the DAG correctly encodes domain knowledge.",
  // MCP requires inputSchema.type === 'object' at the top level (oneOf-only
  // schemas fail SDK validation and clients drop the whole tools list). Both
  // variants live in a single flat object; runtime Zod union enforces XOR.
  inputSchema: {
    type: 'object',
    description:
      "Provide either `dag` (canonical DAG object) or `dagitty_string`, plus the " +
      "`adjustment_set` to evaluate.",
    properties: {
      dag: {
        type: 'object',
        description: 'Canonical DAG object (nodes + edges + exposure + outcome).',
      },
      dagitty_string: {
        type: 'string',
        minLength: 1,
        description: "Alternative DAG input: dagitty('dag { ... }') DSL.",
      },
      adjustment_set: {
        type: 'array',
        items: { type: 'string' },
        description: 'Array of node ids proposed for adjustment.',
      },
    },
    required: ['adjustment_set'],
  },
} as const;

export function handler(input: Input): Output {
  // Discriminate on dagitty_string variant.
  let dag: DAG;
  let parseWarnings: string[] = [];
  if ('dagitty_string' in input) {
    const parsed = parseDagitty.handler({ dagitty_string: input.dagitty_string });
    parseWarnings = parsed.warnings ?? [];
    dag = parsed;
  } else {
    dag = input.dag;
  }
  const Z = input.adjustment_set;

  // Standard DAG-level validation (mirrors analyze_dag).
  if (!dag.exposure || !dag.outcome) {
    throw new Error(
      "DAG must declare both exposure and outcome. Set them via the DAG's " +
      "`exposure`/`outcome` fields, or via `[exposure]`/`[outcome]` annotations in the " +
      "dagitty DSL."
    );
  }
  const nodeIds = new Set(dag.nodes.map(n => n.id));
  if (!nodeIds.has(dag.exposure)) {
    throw new Error(`exposure '${dag.exposure}' is not a node in the DAG.`);
  }
  if (!nodeIds.has(dag.outcome)) {
    throw new Error(`outcome '${dag.outcome}' is not a node in the DAG.`);
  }
  const engineNodes = dag.nodes as EngineNode[];
  const engineEdges = dag.edges as EngineEdge[];
  if (hasCycle(engineNodes, engineEdges)) {
    throw new Error("DAG must be acyclic; found a directed cycle.");
  }

  // Adjustment-set validation.
  for (const z of Z) {
    if (!nodeIds.has(z)) {
      throw new Error(
        `adjustment_set member '${z}' is not a node in the DAG. ` +
        `Remove it from the set or add a corresponding node.`
      );
    }
    if (z === dag.exposure) {
      throw new Error(
        `adjustment_set must not contain the exposure ('${z}'). Conditioning on the exposure ` +
        `removes the variation whose effect is being estimated.`
      );
    }
    if (z === dag.outcome) {
      throw new Error(
        `adjustment_set must not contain the outcome ('${z}').`
      );
    }
  }

  const exp = dag.exposure;
  const out = dag.outcome;
  const problematic = classifyAdjustmentSet(dag, Z, engineNodes, engineEdges);
  const check = checkAdjustmentSet(exp, out, Z, engineNodes, engineEdges);
  const sufficient = check.blocksBackdoor;
  const ok = sufficient && problematic.length === 0;

  // Backdoor paths the set leaves open (bounded listing, for explanation only;
  // `sufficient` itself comes from the exact d-separation test).
  const openBackdoor = sufficient ? [] : allPaths(exp, out, engineEdges).filter(p =>
    p.length >= 2 &&
    engineEdges.some(e => e.src === p[1] && e.tgt === exp) &&
    !pathBlocked(p, Z, engineEdges)
  );

  // Instrument-like members: ancestors of the exposure that, given the rest of
  // the set, have no open route to the outcome except through the exposure.
  // (An exposure-ancestor that sits on a backdoor path is a legitimate
  // blocker and is not flagged.)
  const backdoorEdges = engineEdges.filter(e => e.src !== exp);
  const instruments = Z.filter(z =>
    structuralRole(z, exp, out, engineEdges) === 'instrument' &&
    dSeparated(z, out, Z.filter(v => v !== z), backdoorEdges)
  );

  // Citations: pearl_backdoor always; schisterman on any DESCENDANT;
  // greenland_collider on any COLLIDER or DESCENDANT_OF_COLLIDER (per spec §5.4).
  const citationKeys = new Set<keyof typeof CITATIONS>(['pearl_backdoor']);
  if (problematic.some(p => p.reason === 'descendant_of_exposure')) {
    citationKeys.add('schisterman_overadjustment_2009');
  }
  if (problematic.some(p => p.reason === 'collider' || p.reason === 'descendant_of_collider')) {
    citationKeys.add('greenland_collider_2003');
  }
  if (instruments.length) citationKeys.add('myers_instrument_2011');
  const citations: Citation[] = [...citationKeys].map(k => ({ ...CITATIONS[k] }));

  // Build flags from the per-variable classification.
  const flags: DiagnosticsBlock['flags'] = problematic.map(p => ({
    severity: FLAG_SEVERITY[REASON_TO_FLAG[p.reason]],
    code: REASON_TO_FLAG[p.reason],
    message: p.explanation,
  }));
  const addFlag = (code: FlagCode, message: string) =>
    flags.push({ severity: FLAG_SEVERITY[code], code, message });

  for (const w of parseWarnings) addFlag('INPUT_REWRITTEN', w);
  if (!sufficient) {
    const shown = openBackdoor.slice(0, 5).map(p => p.join(' – ')).join('; ');
    addFlag(
      'ADJ_INSUFFICIENT',
      `The set {${Z.join(', ')}} does not block every backdoor path from '${exp}' to '${out}'` +
      (shown ? `; still open: ${shown}${openBackdoor.length > 5 ? '; …' : ''}.` : '.') +
      ' The estimate remains confounded under this DAG.'
    );
  }
  for (const z of instruments) {
    addFlag(
      'ADJ_INSTRUMENT',
      `'${z}' is instrument-like: given the rest of the set it relates to the outcome only ` +
      'through the exposure. Adjusting for it removes no confounding, costs precision, and ' +
      'amplifies bias from any unmeasured confounding (Myers et al. 2011).'
    );
  }
  for (const z of check.latentMembers) {
    addFlag(
      'ADJ_LATENT_MEMBER',
      `'${z}' is declared latent (unmeasured) and cannot be adjusted for in practice.`
    );
  }

  // The proposed analysis identifies the total effect only if the set is
  // sufficient and carries no critical overadjustment flag.
  const hasCritical = flags.some(f => f.severity === 'critical');

  const diagnostics: DiagnosticsBlock = {
    identifiability: hasCritical ? 'unidentifiable' : 'identifiable',
    unmeasured_confounding_present: false,
    overadjustment_detected: problematic.length > 0,
    overadjustment_variables: problematic.length ? problematic.map(p => p.id) : undefined,
    flags,
  };

  const recommendation = buildRecommendation(problematic, Z, sufficient, instruments);

  return {
    ok,
    sufficient,
    open_backdoor_paths: openBackdoor,
    problematic_variables: problematic,
    recommendation,
    diagnostics,
    engine_version: ENGINE_VERSION,
    citations,
  };
}

interface Problematic {
  id: string;
  reason: Reason;
  explanation: string;
}

function classifyAdjustmentSet(
  dag: DAG,
  Z: string[],
  engineNodes: EngineNode[],
  engineEdges: EngineEdge[]
): Problematic[] {
  const exp = dag.exposure!;
  const out = dag.outcome!;
  const descOfExp = descendants(exp, engineEdges);
  const xyPaths = allPaths(exp, out, engineEdges);

  const problematic: Problematic[] = [];

  for (const z of Z) {
    // Priority 1: descendant of exposure (most direct violation — blocks
    // part of the causal effect itself).
    if (descOfExp.has(z)) {
      problematic.push({
        id: z,
        reason: 'descendant_of_exposure',
        explanation:
          `'${z}' is a descendant of the exposure. Conditioning on it blocks part of the ` +
          `causal effect being estimated, changing the estimand from total effect to a ` +
          `controlled-direct or natural-direct effect.`,
      });
      continue;
    }

    // Priority 2 & 3: did adding z to Z open a previously-blocked X-Y path?
    // If yes, find the responsible collider on that path.
    const Zwithout = Z.filter(x => x !== z);
    let isResponsibleCollider = false;
    let isDescendantOfResponsibleCollider = false;

    for (const path of xyPaths) {
      const wasBlocked = pathBlocked(path, Zwithout, engineEdges);
      const isNowBlocked = pathBlocked(path, Z, engineEdges);
      if (!wasBlocked || isNowBlocked) continue;

      // Path was blocked under Z\{z} and unblocked under Z → adding z opened it.
      // The responsible collider is the one whose conditioning (or whose
      // descendant being in Z) flipped the blocking status.
      for (let i = 1; i < path.length - 1; i++) {
        const c = path[i]!;
        const prev = path[i - 1]!;
        const next = path[i + 1]!;
        if (!isCollider(c, prev, next, engineEdges)) continue;
        if (c === z) {
          isResponsibleCollider = true;
        } else if (descendants(c, engineEdges).has(z)) {
          isDescendantOfResponsibleCollider = true;
        }
      }
    }

    if (isResponsibleCollider) {
      problematic.push({
        id: z,
        reason: 'collider',
        explanation:
          `'${z}' is a collider on at least one non-causal X→Y path. Conditioning on it ` +
          `opens that path and induces selection bias unless another set member also lies ` +
          `on the path and re-blocks it.`,
      });
    } else if (isDescendantOfResponsibleCollider) {
      problematic.push({
        id: z,
        reason: 'descendant_of_collider',
        explanation:
          `'${z}' is a descendant of an unconditioned collider on a non-causal X→Y path. ` +
          `Conditioning on it induces the same M-bias as conditioning on the collider ` +
          `directly (Greenland 2003).`,
      });
    }
  }

  return problematic;
}

function buildRecommendation(
  problematic: Problematic[],
  Z: string[],
  sufficient: boolean,
  instruments: string[]
): string {
  const label = Z.length === 0 ? 'The empty adjustment set' : `The proposed adjustment set {${Z.join(', ')}}`;
  const parts: string[] = [];
  if (problematic.length > 0) {
    const remove = problematic.map(p => `'${p.id}'`).join(', ');
    parts.push(
      `Remove ${remove} from the adjustment set. Each is biasing the estimate per the ` +
      `reasons listed in problematic_variables.`
    );
  }
  if (!sufficient) {
    parts.push(
      `${label} leaves at least one backdoor path open (see open_backdoor_paths), so it is ` +
      `not sufficient to control confounding under this DAG. Run analyze_dag for the minimal ` +
      `sufficient adjustment sets.`
    );
  }
  if (parts.length === 0) {
    parts.push(
      `${label} is a valid adjustment set under this DAG: it blocks every backdoor path and ` +
      `contains no descendant of the exposure or path-opening collider.`
    );
  }
  if (instruments.length > 0) {
    parts.push(
      `Consider dropping the instrument-like variable(s) ${instruments.map(z => `'${z}'`).join(', ')}.`
    );
  }
  return parts.join(' ');
}
