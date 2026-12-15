import { checkUrl, methodSchema, dictionary, type Method } from '../shared/method.js'
import { relation } from '../shared/plan.js'
import type { Catalog } from './catalog.js'
import { z } from 'zod'
const response = z.strictObject({
  target: z.int().min(0).max(7),
  port: relation.shape.port,
  kind: z.enum(['none', 'routes_to', 'verifies']),
  scope: z.enum(['normal', 'age', 'calibrated']),
})
export type Nominate = (input: { source: Method; options: Method[] }) => Promise<z.infer<typeof response>>
export function nominationModel(endpoint: string, model: string, key?: string): Nominate {
  const url = checkUrl(endpoint)
  return async (input) => {
    const r = await fetch(url, {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(30000),
      headers: { 'Content-Type': 'application/json', ...(key ? { Authorization: 'Bearer ' + key } : {}) },
      body: JSON.stringify({
        model,
        temperature: 0,
        max_tokens: 300,
        response_format: { type: 'json_object' },
        messages: [
          {
            role: 'system',
            content:
              '只提名值得做独立对照的跨方法假设。来源出口能提出可被目标方法验证或推翻的预测才提名，禁止把相似或共同出现当成支持。输出 JSON {"target":从0起的候选序号,"port":"来源实际观察键或entry","kind":"none|routes_to|verifies","scope":"normal|age|calibrated"}。age 仅限缓存时龄独立读回，calibrated 仅限跨时钟分段计时。没有合适的选 none。词典 ' +
              JSON.stringify(dictionary),
          },
          { role: 'user', content: JSON.stringify(input) },
        ],
      }),
    })
    if (!r.ok) throw Error('nomination unavailable')
    return response.parse(JSON.parse(((await r.json()) as any).choices[0].message.content))
  }
}
// No user text, inferred evidence, installation or command is in a model input.
export async function discoverWithModel(db: Catalog, nominate: Nominate) {
  const q = db.store.read
  const [src] = await q(
    "SELECT id,rev,card FROM methods WHERE state='active' AND explore_at<=now() ORDER BY explore_at,id LIMIT 1",
  )
  if (!src) return false
  const rows = await q(
    `SELECT b.id,b.rev,b.card FROM methods a JOIN methods b ON b.id<>a.id AND b.state='active'
 LEFT JOIN semantic x ON x.id=a.id AND x.rev=a.rev AND x.space=$3
 LEFT JOIN semantic y ON y.id=b.id AND y.rev=b.rev AND y.space=$3
 WHERE a.id=$1 AND a.rev=$2 AND a.state='active' AND NOT EXISTS (SELECT 1 FROM method_links l WHERE l.src=a.id AND l.dst=b.id)
 AND (a.terms && b.terms OR (x.id IS NOT NULL AND y.id IS NOT NULL))
 ORDER BY coalesce(x.embedding <=> y.embedding,1)+(a.features <=> b.features),b.id LIMIT 8`,
    [src.id, src.rev, db.semantics.space],
  )
  await q("UPDATE methods SET explore_at=now()+interval '24 hours' WHERE id=$1 AND rev=$2", [src.id, src.rev])
  if (!rows.length) return false
  try {
    const r = response.parse(
      await nominate({
        source: methodSchema.parse(src.card),
        options: rows.map((row) => methodSchema.parse(row.card)),
      }),
    )
    const dst = rows[r.target]
    if (!dst || r.kind === 'none') return false
    await db.relations.suggest(
      {
        from: { id: src.id, revision: src.rev },
        to: { id: dst.id, revision: dst.rev },
        kind: r.kind,
        port: r.port,
        scope: r.scope,
      },
      'discovery',
    )
    return true
  } catch {
    await q("UPDATE methods SET explore_at=now()+interval '30 minutes' WHERE id=$1 AND rev=$2", [
      src.id,
      src.rev,
    ])
    return false
  }
}
