import { open } from './implicit-dsh.mjs'
import { HistoryReader } from '../src/dsh/history.ts'
import { hostModel, classifyTurn } from '../src/dsh/host.ts'
import { reuse } from '../src/client/economy.ts'
import { Personal } from '../src/client/local.ts'
import { explore, libraryRequest } from '../src/client/explorer.ts'
import { study, build, refs } from './workflow-cases.mjs'
import { mkdirSync, existsSync, writeFileSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import assert from 'node:assert/strict'
const replay = process.env.SYNAP_EVAL_REPLAY
if (
  !process.argv.includes('--synthetic-only') ||
  !process.env.SYNAP_EVAL_DIR ||
  (!replay && !process.env.SYNAP_DSH_BIN)
)
  throw Error('Synthetic opt-in, installed DSH and disposable working directory required')
const here = resolve(process.env.SYNAP_EVAL_DIR)
const saved = join(here, 'samples')
mkdirSync(saved, { recursive: true })

const jobs = []
for (let i = 1; i <= 3; i++)
  for (const [id, turns] of Object.entries(study)) {
    const to = join(saved, id + '-' + i)
    if (!existsSync(to + '.json')) jobs.push({ i, id, turns, to })
  }
const p = replay
  ? { route: { model: 'recorded' }, close: async () => {} }
  : await open(process.env.SYNAP_DSH_BIN)
console.log(p.route.model, jobs.length)
let failures = 0
async function one({ i, id, turns, to }) {
  const frozen = replay
    ? JSON.parse(readFileSync(join(replay, 'samples', id + '-' + i + '.json'))).calls
    : undefined
  const session = { id: 'synthetic' + id + i, version: 4 },
    all = [],
    calls = [],
    topics = []
  let step = 0,
    problem
  const llm = {
    async prepareCall(...args) {
      const call = await p.llm.prepareCall(...args)
      return {
        config: call.config,
        async *stream(opts) {
          const input = JSON.parse(opts.messages[0].content[0].text)
          assert(
            !/demoarr|demohost|gg904|lv103|hh805|pp421|zz713|zz999|mp251|bk714|st339|st059|quartz|la327|rq519|co723|tk682/.test(
              JSON.stringify(input),
            ),
          )
          for await (const chunk of call.stream(opts)) {
            if (chunk.type === 'usage')
              calls.at(-1).usage = [chunk.usage.inputTokens, chunk.usage.outputTokens]
            yield chunk
          }
        },
      }
    },
  }
  const infer = async (kind, d, run) => {
    const now = Date.now(),
      record = { step, kind, d, refs: kind === 'idle' ? refs(d) : undefined }
    calls.push(record)
    try {
      if (frozen) {
        const cached = frozen[calls.length - 1]
        assert.equal(cached.kind, kind)
        assert.deepEqual(cached.d, JSON.parse(JSON.stringify(d)))
        Object.assign(record, { answer: cached.answer, usage: cached.usage })
      } else record.answer = await run()
      return record.answer
    } catch (e) {
      problem = e.name
      throw e
    } finally {
      record.ms = frozen ? frozen[calls.length - 1]?.ms : Date.now() - now
    }
  }
  const db = to + '-' + Date.now() + '.sqlite'
  if (existsSync(db)) throw Error('Use new path')
  const l = new Personal(db)
  const model = hostModel(llm)
  const { extract } = reuse(l, async (d, route, signal) => {
    if (!l.study.reserve()) throw Error('Not enough test quota')
    return infer('drain', d, () => model(d, route, signal))
  })
  const h = new HistoryReader(l, { readSession: async () => ({ session, events: all }) }, async (d, signal) =>
    infer(d.retry ? 'repair' : 'idle', d, () => classifyTurn(llm, p.route, d, signal)),
  )
  try {
    for (const t of turns) {
      const events = build(t, ++step, all.length)
      all.push(...events)
      for (const e of events) l.ingest(session.id, e, p.route)
      h.wake(session.id)
      for (let k = 0; k < 6; k++) {
        const before = l.study.remaining()
        await l.drain(
          extract,
          (topic, sources, selected, repair) => topics.push({ step, topic, sources, selected, repair }),
          () => true,
          1,
        )
        if (l.study.remaining() === before) break
      }
      await h.tick(() => true)
      if (l.study.progress(session.id)?.state !== 'done') break
    }
    if (frozen) assert.equal(frozen.length, calls.length)
    const query = (o = {}) => explore(l, libraryRequest.parse({ op: 'library', ...o }))
    const items = []
    for (let page = 0; page === 0 || page * 7 < query().total; page++)
      for (const it of query({ page }).items) items.push(query({ selected: it.id }).detail)
    const terms = items.filter((x) => x.kind === 'concept').map((x) => x.title)
    const notes = l.rows('select summary from learning_notes').map((o) => o.summary)
    const store = {
      terms,
      notes,
      items,
      issues: l.rows('select topic,upto,done,attempts,card from issues'),
      payload: l.leads.pending().map(({ summary, grade, pattern }) => ({
        summary,
        grade,
        body: pattern ? JSON.parse(pattern) : undefined,
      })),
      traces: l
        .rows('SELECT seq,topic,obs from evidence')
        .map((r) => ({ seq: r.seq, topic: r.topic, trace: JSON.parse(r.obs).trace })),
      metrics: l.panel().history?.discovery,
    }
    const state = l.study.progress(session.id)?.state
    const ok =
      state === 'done' && !problem && step === turns.length && store.issues.every((x) => x.upto === x.done)
    const row = { id, i, state, step, problem, calls, topics, ...store }
    writeFileSync(to + (ok ? '.json' : '.incomplete.json'), JSON.stringify(row, null, 2))
    console.log(
      id,
      i,
      ok ? 'ok' : 'incomplete',
      state,
      calls.map((c) => c.kind).join(','),
      'terms',
      terms.join('/'),
      'records',
      items.length,
      'outgoing',
      store.payload.length,
    )
    if (!ok) failures++
  } finally {
    l.close()
  }
}
try {
  await Promise.all(
    Array.from({ length: 3 }, async () => {
      while (jobs.length && failures < 3) await one(jobs.shift())
    }),
  )
} finally {
  await p.close()
}
if (failures || jobs.length) process.exitCode = 1
