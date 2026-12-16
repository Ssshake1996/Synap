import { terms } from '../shared/learning.js'
import { checkUrl, sha, render, methodSchema, actions, problems, observations } from '../shared/method.js'
import type { Store } from './storage.js'
import type { Goal } from '../shared/plan.js'
export interface Embedding {
  space: string
  encode: (input: string[], signal: AbortSignal) => Promise<number[][]>
}
export function embeddingProvider(
  url: string,
  model: string,
  dimensions: number,
  key?: string,
  version = '1',
): Embedding {
  const endpoint = checkUrl(url)
  if (!Number.isInteger(dimensions) || dimensions < 2 || dimensions > 4096)
    throw Error('embedding dimensions must be 2..4096')
  return {
    space: sha(JSON.stringify([endpoint, model, dimensions, version])),
    async encode(input, signal) {
      const reply = await fetch(endpoint, {
        method: 'POST',
        signal,
        redirect: 'error',
        headers: { 'Content-Type': 'application/json', ...(key ? { Authorization: 'Bearer ' + key } : {}) },
        body: JSON.stringify({ model, input }),
      })
      if (!reply.ok) throw Error('embedding unavailable')
      const { data } = (await reply.json()) as any
      if (!Array.isArray(data) || data.length !== input.length) throw Error('invalid response')
      return data
        .sort((a, b) => a.index - b.index)
        .map((r, i) => {
          const v = r.embedding
          if (
            r.index !== i ||
            !Array.isArray(v) ||
            v.length !== dimensions ||
            !v.every((x: unknown) => typeof x === 'number' && Number.isFinite(x) && Math.abs(x) < 1e10) ||
            !v.some((x: number) => x !== 0)
          )
            throw Error('invalid vector')
          return v
        })
    },
  }
}
export class Semantics {
  private cache = new Map<string, string>()
  failures = 0
  constructor(
    private store: Store,
    private provider?: Embedding,
  ) {}
  get space() {
    return this.provider?.space ?? ''
  }
  async query(g: Goal) {
    if (!this.provider) return null
    // Build from dictionary entries only. Text, logs and local observations never enter here.
    const words = [
      problems[g.problem],
      ...terms(g.facets ?? {}),
      g.when ? observations[g.when] : '',
      ...g.actions.map((x) => actions[x]),
    ].join(' ')
    const old = this.cache.get(words)
    if (old) return old
    try {
      const [v] = await this.provider.encode([words], AbortSignal.timeout(65))
      const data = JSON.stringify(v)
      if (this.cache.size >= 512) this.cache.delete(this.cache.keys().next().value!)
      this.cache.set(words, data)
      return data
    } catch {
      this.failures++
      return null
    }
  }
  async index(batch = 24) {
    if (!this.provider) return 0
    const rows = await this.store.read(
      `SELECT m.id,m.rev,m.card FROM methods m LEFT JOIN semantic s ON m.id=s.id AND m.rev=s.rev AND s.space=$1
     WHERE m.state='active' AND s.id IS NULL ORDER BY m.updated,m.id LIMIT $2`,
      [this.space, batch],
    )
    if (!rows.length) return 0
    try {
      const vectors = await this.provider.encode(
        rows.map((r) => render(methodSchema.parse(r.card))),
        AbortSignal.timeout(15000),
      )
      return await this.store.write(async (q) => {
        let n = 0
        for (const [i, r] of rows.entries()) {
          const saved = await q(
            `INSERT INTO semantic(id,rev,space,embedding)
      SELECT id,rev,$3,$4::vector FROM methods WHERE id=$1 AND rev=$2 AND state='active'
      ON CONFLICT(id) DO UPDATE SET rev=excluded.rev,space=excluded.space,embedding=excluded.embedding RETURNING id`,
            [r.id, r.rev, this.space, JSON.stringify(vectors[i])],
          )
          n += saved.length
        }
        return n
      })
    } catch {
      this.failures++
      return 0
    }
  }
  async stats() {
    return {
      enabled: !!this.provider,
      indexed: Number(
        (
          await this.store.read(
            "SELECT count(*) n FROM semantic s JOIN methods m ON s.id=m.id AND s.rev=m.rev WHERE m.state='active' AND s.space=$1",
            [this.space],
          )
        )[0].n,
      ),
      failures: this.failures,
    }
  }
}
