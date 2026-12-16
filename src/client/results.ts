import { sha } from '../shared/method.js'
// Only counts and controlled codes can reach the extraction model.
export type Evidence = {
  family: 'tests' | 'typecheck'
  state: 'passed' | 'failed' | 'partial' | 'skipped' | 'unknown'
  executed: boolean
  pass?: number
  fail?: number
  targets?: number
  nested?: boolean
}
const summaryLabels: Record<string, string> = {
  测试: 'tests',
  用例总数: 'tests',
  通过: 'pass',
  失败: 'fail',
  跳过: 'skipped',
  取消: 'cancelled',
  待办: 'todo',
}
const zhCount = /^(?:ℹ|#) (测试|用例总数|通过|失败|跳过|取消|待办)[ ：:]+([0-9０-９]+)\s*$/
export function layer(
  text: string,
  error?: string,
  exit?: unknown,
  local?: (identity: string, failed: string) => void,
): Evidence | undefined {
  const lines = text.replace(/\x1b\[[0-9;]*m/g, '').split(/\r?\n/)
  const counts: Record<string, number> = Object.create(null)
  const cases = new Map<string, string>()
  let invalid = false,
    tail = false,
    summary = false,
    quoted = false
  const unknown: Evidence = { family: 'tests', state: 'unknown', executed: false }
  for (const l of lines) {
    if (/^✖ failing tests:|^(?:ℹ|#) duration_ms /.test(l)) tail = true
    // Normalise counter labels and digits only. The test names below retain exact identity.
    const localized = zhCount.exec(l)
    const f = localized
      ? ['', summaryLabels[localized[1]], localized[2].normalize('NFKC')]
      : /^(?:ℹ|#) (tests|pass|fail|skipped|cancelled|todo) (\d+)\s*$/.exec(l)
    if (f) {
      if (tail || Object.hasOwn(counts, f[1]) || !Number.isSafeInteger(+f[2])) invalid = true
      counts[f[1]] = +f[2]
      summary = true
    } else if (!summary && !tail) {
      const a = /^(✔|✖|﹣|✎) (.+?)(?: \([\d.]+ms\))?$/.exec(l)
      const b = /^(not ok|ok) \d+ - (.+?)(?:\s+# (SKIP|TODO)\b.*)?$/i.exec(l)
      const row = a || b
      if (row) {
        if (cases.has(row[2])) invalid = true
        cases.set(
          row[2],
          b?.[3]
            ? b[3].toUpperCase() === 'SKIP'
              ? 'skipped'
              : 'todo'
            : (
                {
                  '✔': 'pass',
                  '✖': 'fail',
                  '﹣': 'skipped',
                  '✎': 'todo',
                  ok: 'pass',
                  'not ok': 'fail',
                } as Record<string, string>
              )[row[1]],
        )
      }
    }
    if (/\b0 (?:tests? )?passed\b/i.test(l)) quoted = true
  }
  if (!summary && !cases.size) {
    if (/(?:^|\s)error TS\d{4,5}:/m.test(text))
      return {
        family: 'typecheck',
        state: error === 'unknown' || exit === 0 ? 'unknown' : 'failed',
        executed: error !== 'unknown' && exit !== 0,
      }
    return
  }
  if (
    error === 'unknown' ||
    invalid ||
    !['tests', 'pass', 'fail', 'skipped', 'cancelled'].every((k) => Object.hasOwn(counts, k))
  )
    return unknown
  const { tests, pass, fail, skipped, cancelled, todo = 0 } = counts
  if (
    tests !== pass + fail + skipped + cancelled + todo ||
    cancelled ||
    (error === 'failure' && !fail) ||
    (exit !== undefined && (!Number.isInteger(exit) || Number(exit) < 0 || (exit !== 0) !== !!fail))
  )
    return unknown
  if (
    cases.size &&
    (cases.size !== tests ||
      ['pass', 'fail', 'skipped', 'todo'].some(
        (k) => [...cases.values()].filter((v) => v === k).length !== (counts[k] ?? 0),
      ))
  )
    return unknown
  if (local && cases.size && !skipped && !todo) {
    const names = [...cases.keys()].sort()
    local(sha(JSON.stringify(names)), sha(JSON.stringify(names.filter((k) => cases.get(k) === 'fail'))))
  }
  return {
    family: 'tests',
    state: !pass && !fail ? 'skipped' : fail ? 'failed' : skipped || todo ? 'partial' : 'passed',
    executed: pass + fail > 0,
    pass,
    fail,
    targets: cases.size,
    nested: quoted,
  }
}
