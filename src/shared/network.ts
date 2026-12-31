import { z } from 'zod'
import { leadRef, safeSource, senseResult } from './claims.js'
import { sharedProcedure } from './workflow.js'

// Only explicit team search terms and opaque team node keys cross the wire.
// Never fill this request from a personal selection, session or search.
const id = z.string().regex(/^[0-9a-f]{32}$/)
export const networkQuery = z
  .strictObject({
    focus: id.optional(),
    q: z
      .string()
      .trim()
      .max(48)
      .regex(/^[\p{L}\p{N} ._+#%\-·]*$/u)
      .refine(safeSource)
      .optional(),
    page: z.int().nonnegative().max(1000000).optional(),
  })
  .refine((x) => !x.focus || !x.q)
export type NetworkQuery = z.infer<typeof networkQuery>
export const graphRecord = leadRef.extend({
  text: z.string().max(2048),
  scope: z.string().max(160).optional(),
  pending: z.boolean(),
})
export type GraphRecord = z.infer<typeof graphRecord>
const node = z.strictObject({
  id,
  kind: z.enum([
    'concept',
    'meaning',
    'usage',
    'counterexample',
    'method',
    'rule',
    'decision',
    'hypothesis',
    'flow',
    'check',
    'role',
  ]),
  title: z.string().max(512),
  degree: z.int().nonnegative(),
  count: z.int().nonnegative(),
  review: senseResult.optional(),
  workflow: sharedProcedure.optional(),
  records: z.array(graphRecord).max(6),
})
const edge = z.strictObject({
  from: id,
  to: id,
  kind: z.enum([
    'names',
    'refers',
    'meaning',
    'role',
    'target',
    'check',
    'flow',
    'compare',
    'opposes',
    'requires',
    'alternative',
    'routes_to',
    'verifies',
    'conflicts',
    'parallel',
    'same',
    'mentions',
  ]),
  pending: z.boolean(),
})
export type GraphNode = z.infer<typeof node>
export type GraphEdge = z.infer<typeof edge>
export const networkView = z
  .strictObject({
    team: z.uuid(),
    stamp: id,
    stale: z.boolean(),
    total: z.int().nonnegative(),
    links: z.int().nonnegative(),
    focus: id.optional(),
    matches: z.int().nonnegative(),
    page: z.int().nonnegative(),
    pages: z.int().nonnegative(),
    nodes: z.array(node).max(120),
    edges: z.array(edge).max(420),
  })
  .refine(({ focus, nodes, edges }) => {
    const ids = new Set(nodes.map((n) => n.id))
    return (
      ids.size === nodes.length &&
      (!focus || ids.has(focus)) &&
      edges.every((e) => e.from !== e.to && ids.has(e.from) && ids.has(e.to))
    )
  })
export type NetworkView = z.infer<typeof networkView>
