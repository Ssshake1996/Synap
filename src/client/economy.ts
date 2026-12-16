import { createHash } from 'node:crypto'
import { validated, type Extract } from './observe.js'
import type { Personal } from './local.js'
// Memory-only, exact projection including model route, ordered observations, delta and previous result.
// A hit saves inference only. The caller still checks fresh evidence, privacy, bans and session ownership.
export function reuse(local: Personal, model: Extract) {
  const entries = new Map<string, { value: unknown; expires: number }>()
  let generation = 0
  const extract: Extract = async (input, route, signal) => {
    signal.throwIfAborted()
    const rev = generation,
      key = createHash('sha256')
        .update(JSON.stringify([local.library, route, input]))
        .digest('hex')
    const hit = entries.get(key)
    if (hit && hit.expires > Date.now()) {
      local.count('reused')
      return structuredClone(hit.value)
    }
    local.count('modelCalls')
    const answer = await model(input, route, signal)
    signal.throwIfAborted()
    try {
      validated(input, answer)
      const value = structuredClone(answer)
      if (rev === generation) {
        if (entries.size >= 128) entries.delete(entries.keys().next().value!)
        entries.set(key, { value, expires: Date.now() + 600000 })
      }
    } catch {
      /* The drain classifies and quarantines invalid responses. */
    }
    return answer
  }
  return {
    extract,
    clear() {
      generation++
      entries.clear()
    },
  }
}
