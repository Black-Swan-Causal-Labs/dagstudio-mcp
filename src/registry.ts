import * as parseDagitty from './tools/parse_dagitty.js';
import * as analyzeDag from './tools/analyze_dag.js';
import * as checkOveradjustment from './tools/check_overadjustment.js';
import * as getCanonicalExample from './tools/get_canonical_example.js';
import * as validateEngine from './tools/validate_engine.js';
import * as generateCode from './tools/generate_code.js';
import { z } from 'zod';
import * as simulateData from './tools/simulate_data.js';
import * as computeBias from './tools/compute_bias.js';


// Experimental handlers and fixtures stay available to internal tests only.
const publicValidation = {
  ...validateEngine,
  InputSchema: z.object({suite: z.literal('main').optional()}).strict(),
  descriptor: {
    name: 'validate_engine',
    description: 'Run T01–T15, the canonical adjustment-set checks.',
    inputSchema: {type:'object', properties:{suite:{type:'string',enum:['main']}}, additionalProperties:false}
  }
} as const;
const publicExamples = {
  ...getCanonicalExample,
  InputSchema: z.object({id: z.string().trim().toUpperCase().regex(/^T(0[1-9]|1[0-5])$/)}).strict(),
  descriptor: {
    name: 'get_canonical_example',
    description: 'Retrieve a canonical adjustment example T01–T15.',
    inputSchema: {type:'object', properties:{id:{type:'string',pattern:'^T(0[1-9]|1[0-5])$'}}, required:['id'], additionalProperties:false}
  }
} as const;

// Each entry computes locally and returns data. Generated code is never executed.
const tools = [parseDagitty, analyzeDag, checkOveradjustment, publicExamples,
  publicValidation, generateCode, simulateData, computeBias] as const;
export const HANDLERS = new Map(tools.map(t => [t.descriptor.name as string,t] as const));
export const DESCRIPTORS = tools.map(t=>({...t.descriptor, annotations:{
  readOnlyHint:true, destructiveHint:false, idempotentHint:true, openWorldHint:false
}}));
