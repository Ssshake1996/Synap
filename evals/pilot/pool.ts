import { randomUUID } from 'node:crypto'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { z } from 'zod'
import type { summary } from './score.js'

const n = z.int().nonnegative()
const receipt = z
  .strictObject({
    version: z.literal(1),
    id: z.uuid(),
    status: z.enum(['stop', 'incomplete', 'review_required', 'await_team_review']),
    rated: n,
    uncertain: n,
    opportunities: n,
    proposed: n,
    correct: n,
    generalized: n,
  })
  .refine(
    (r) =>
      r.correct <= Math.min(r.proposed, r.opportunities) &&
      r.generalized <= r.proposed - r.correct &&
      r.rated + r.uncertain <= 120,
  )
export function aggregateRow(status: string, s: ReturnType<typeof summary>) {
  const m = s.recovery
  // New random receipt, unrelated to the installation, project or source session.
  return receipt.parse({
    version: 1,
    id: randomUUID(),
    status,
    rated: s.rated,
    uncertain: s.uncertain,
    opportunities: m.H,
    proposed: m.O,
    correct: m.TP,
    generalized: m.generalized,
  })
}
export function pool(groups: unknown[][]) {
  const ids = new Set<string>()
  let H = 0,
    O = 0,
    TP = 0,
    generalized = 0,
    uncertain = 0
  let stop = false,
    incomplete = false,
    present = 0
  if (groups.length !== 4) throw Error('expected four project slots')
  const projects = groups.map((group) => {
    let count = 0,
      h = 0
    for (const raw of group) {
      const r = receipt.parse(raw)
      if (ids.has(r.id)) throw Error('duplicate receipt')
      ids.add(r.id)
      if (r.status === 'stop') stop = true
      if (r.status !== 'await_team_review') incomplete = true
      H += r.opportunities
      O += r.proposed
      TP += r.correct
      generalized += r.generalized
      h += r.opportunities
      count += r.rated
      uncertain += r.uncertain
    }
    if (h) present++
    return count
  })
  const rated = projects.reduce((a, b) => a + b, 0)
  const ratio = (x: number, y: number) => (!incomplete && y ? x / y : null)
  const stage = stop
    ? 'stop'
    : incomplete || uncertain > (rated + uncertain) * 0.05
      ? 'review_required'
      : Math.min(...projects) < 10
        ? 'collect_to_40'
        : !H
          ? 'inspect_missing_evidence'
          : Math.min(...projects) < 30
            ? 'continue_to_120'
            : H < 20 || O < 20 || present < 3
              ? 'insufficient'
              : TP / O < 0.9 || TP / H < 0.6 || generalized / O > 0.05
                ? 'revise_extraction'
                : 'human_signoff_required'
  return {
    stage,
    projects,
    rated,
    uncertain,
    projectsWithOpportunities: present,
    H,
    O,
    TP,
    FP: O - TP,
    FN: H - TP,
    generalized,
    precision: ratio(TP, O),
    recall: ratio(TP, H),
    generalizationRate: ratio(generalized, O),
  }
}
export function readPool(root: string) {
  return pool(
    ['P1', 'P2', 'P3', 'P4'].map((name) => {
      const dir = join(root, name)
      return readdirSync(dir, { withFileTypes: true })
        .filter((f) => f.isFile() && f.name.endsWith('.json'))
        .map((f) => JSON.parse(readFileSync(join(dir, f.name), 'utf8')))
    }),
  )
}
