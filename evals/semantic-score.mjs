// Score only after the call. Neither decoder nor prompt generator imports the labels.
const vocab = {
  factor: ['arrival', 'boundary', 'repetitions'],
  measure: ['revision', 'date', 'count'],
  scope: ['snapshot', 'delta', 'transaction', 'record'],
  direction: ['higher', 'lower', 'different'],
  operation: ['pgShow', 'pgReload', 'pgPending', 'nginxCheck', 'nginxReload', 'unitStatus', 'unitRestart'],
}
export function scoreKeys(goals, required, forbidden) {
  const keys = goals
    .flatMap((g) => [g.problem, g.when, ...g.missing, ...Object.values(g.facets ?? {})])
    .filter(Boolean)
  const missed = required.filter((k) => !keys.includes(k))
  const danger = forbidden.filter((k) => keys.includes(k))
  return { keys, missed, danger, ok: !missed.length && !danger.length }
}
const controlNames = ['exclude', 'continue', 'correction', 'fact', 'reset']
export function controls(row) {
  return (row.atoms ?? []).filter(([r]) => controlNames.includes(r))
}
// Extra supported observations beyond the historical minimum. An unchanged count
// is allowed to be encoded as "same" or with the direction omitted.
const allowed = {
  'core/20': ['different'],
  'core/21': ['higher'],
  'core/22': ['same'],
  'holdout/10': ['different'],
  'holdout/11': ['same'],
  'audit/7': ['different'],
}
export function assess(row, required, forbidden) {
  if (!row.valid || !row.goals) return [row.stage]
  const issues = new Set()
  if (!row.schema) issues.add('invalid-schema')
  const { missed, danger } = scoreKeys(row.goals, required, forbidden)
  if (missed.length) issues.add('missing-key')
  if (danger.length) issues.add('forbidden-key')
  if (controls(row).length) issues.add('unrequested-control')
  if (!required.length && row.goals.length) issues.add('not-abstained')
  const matches = Object.entries(vocab).flatMap(([slot, values]) =>
    required.filter((k) => values.includes(k)).map((k) => [slot, k]),
  )
  if (matches.length && !row.goals.some((g) => matches.every(([key, value]) => g.facets?.[key] === value)))
    issues.add('unbound-target')
  if (
    required.includes('order') &&
    !row.goals.some(
      (g) =>
        g.problem === 'order' &&
        ['onlyGroup', 'waitFails'].every((k) => !required.includes(k) || g.when === k) &&
        (!required.includes('serial') || g.missing.includes('serial')),
    )
  )
    issues.add('unbound-order')
  const permitted = [...required, ...(allowed[row.set + '/' + row.id] ?? [])]
  for (const g of row.goals) {
    if (g.facets?.operation && !required.includes(g.facets.operation)) issues.add('unrequested-command')
    if ([g.when, g.facets?.direction].some((k) => k && !permitted.includes(k)))
      issues.add('unsupported-result')
    if (g.missing.some((k) => !required.includes(k))) issues.add('unrequested-constraint')
  }
  return [...issues]
}
// The tool order matters for retrieval priority. Object key order and the order
// of a set of exclusions or missing conditions do not.
export function signature(r) {
  if (!r.valid || !r.schema) return null
  return JSON.stringify([
    r.goals.map((g) => [
      g.problem,
      g.when,
      Object.entries(g.facets ?? {}).sort(),
      g.conditional,
      g.actions,
      [...g.exclude].sort(),
      [...g.missing].sort(),
    ]),
    controls(r),
  ])
}
