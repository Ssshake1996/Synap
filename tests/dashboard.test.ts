import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { runInNewContext } from 'node:vm'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Personal } from '../src/client/local.js'
import { Sync } from '../src/client/sync.js'
import { factPage, feedback, groupFact, recent, record } from '../src/client/dashboard.js'
import { authorize, capture, consent, trialState } from '../src/client/trial.js'
import { events, fixtures, offline } from '../examples/replay.js'

test('Local facts are paged by recency. Text search is literal, independent of the selected knowledge list', (t) => {
  const p = new Personal(':memory:')
  t.after(() => p.close())
  p.register('local')
  const facts = [
    '系统版本为 windows 11',
    '本机设备只用于测试',
    '本机配置已恢复',
    '工作目录为 C:/demo',
    '使用 100% 本地配置',
    ...Array.from({ length: 10 }, (_, i) => 'HTTP 端口 ' + i),
  ]
  facts.forEach((value, i) => p.run('INSERT INTO facts VALUES(?,?,?,?)', 'local', 'local-' + i, value, i))
  assert.deepEqual(facts.slice(0, 4).map(groupFact), ['software', 'device', 'environment', 'location'])
  const first = factPage(p, ' http ', 'network', 0)
  const last = factPage(p, '', 'network', 999)
  assert.equal(first.total, 10)
  assert.equal(first.items.length, 8)
  assert.equal(last.page, 1)
  assert.deepEqual(
    [...first.items, ...last.items].map((r) => r.value),
    facts.slice(5).reverse(),
  )
  assert.equal(factPage(p, '%', 'all', 0).total, 1)
  assert.equal(factPage(p, '端口', 'device', 0).total, 0)
  assert.equal(factPage(p, "' OR 1=1 --", 'all', 0).total, 0)
  assert.equal(factPage(p, 'WINDOWS', 'software', 0).items[0].value, facts[0])
  assert.equal(p.panel('', 40, false).local.length, 0)
  assert.equal(p.panel('', 40, false).stats.facts, facts.length)
  assert.doesNotMatch(JSON.stringify(first), /local-|"s":/)
})

test('Upgrading a pre-journal database preserves totals, creates no invented history and scopes the latest 200 to the current library', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'synap-panel-'))
  const file = join(dir, 'personal.sqlite')
  const old = new Personal(file)
  old.run('DROP TABLE activity')
  old.run("INSERT OR REPLACE INTO counts VALUES('extractions',7)")
  old.run("INSERT INTO facts VALUES('s','h','本机版本 1',1)")
  old.setAutoExtract(false)
  old.close()
  const p = new Personal(file)
  t.after(() => {
    p.close()
    rmSync(dir, { recursive: true, force: true })
  })
  assert.equal(p.panel().stats.counts.extractions, 7)
  assert.equal(p.autoExtract, false)
  assert.equal(factPage(p, '', 'all', 0).total, 1)
  assert.equal(recent(p).length, 0)
  for (let i = 0; i < 204; i++) record(p, 'created')
  p.bind('A')
  assert.equal(recent(p).length, 200)
  assert.equal(recent(p).at(-1)?.n, 5)
  p.bind('B', { url: 'http://127.0.0.1:1234', transfer: false })
  assert.equal(recent(p).length, 0)
  record(p, 'revised')
  assert.equal(p.get('SELECT count(*) n FROM activity').n, 201)
  p.bind('A', { url: 'http://127.0.0.1:1235', transfer: false })
  assert.equal(recent(p).length, 200)
})

test('A journal contains only allowlisted reasons and abstract titles. A privacy change also purges descendants', (t) => {
  const p = new Personal(':memory:')
  t.after(() => p.close())
  p.register('parent-secret')
  p.register('child-secret', 0, 'parent-secret')
  record(p, 'invalid', 'parent-secret', 'order')
  record(p, 'noMethod', 'child-secret', 'unknown-secret')
  record(p, 'raw-secret' as never)
  const log = recent(p)
  assert.equal(log.length, 2)
  assert.equal(log[0].title, null)
  assert.ok(log[1].title)
  assert.doesNotMatch(JSON.stringify(log), /secret/)
  p.protect('parent-secret')
  record(p, 'exists', 'child-secret', 'order')
  assert.deepEqual(recent(p), [])
  p.toggle(true)
  record(p, 'syncUnavailable')
  assert.equal(recent(p).length, 0)
})

test('Delivery details require a matching local method. No repeated warning or receipt entry from a polling loop', async (t) => {
  const p = new Personal(':memory:')
  t.after(() => p.close())
  const sync = new Sync(p, 'http://127.0.0.1:1234')
  sync.offline()
  sync.offline()
  assert.equal(recent(p).length, 1)
  for (const e of events(fixtures[0])) p.ingest('original-session', e)
  await p.drain(offline)
  assert.ok(recent(p).some((x) => x.kind === 'stored'))
  assert.ok(recent(p).some((x) => x.kind === 'skipped'))
  const [{ request, hash }] = p.rows("SELECT request,hash FROM outbox WHERE kind='proposal'")
  const expected = p.panel().sending[0].detail
  assert.ok(expected.steps.length && expected.branches.length && expected.stop)
  feedback(p, request, 'hold')
  p.run("UPDATE outbox SET state='hold',body=NULL WHERE request=?", request)
  p.run('INSERT INTO acknowledged VALUES(?)', request)
  feedback(p, request, 'hold')
  assert.equal(recent(p).filter((x) => x.reason === 'hold').length, 1)
  assert.deepEqual(p.panel().sent[0].detail, expected)
  assert.doesNotMatch(JSON.stringify(p.panel().sent), /original-session|[a-f0-9]{64}/)
  p.run("UPDATE outbox SET state='rejected' WHERE request=?", request)
  assert.equal(p.panel().sent[0].detail, undefined)
  p.run("UPDATE outbox SET state='published' WHERE request=?", request)
  p.run('INSERT INTO banned VALUES(?)', hash)
  assert.equal(p.panel().sent[0].detail, undefined)
  p.run('DELETE FROM banned')
  p.protect('original-session')
  assert.equal(p.panel().sent[0].detail, undefined)
})

test('The A/B progress view exposes booleans only and never submits a completed trial without consent', (t) => {
  const p = new Personal(':memory:')
  t.after(() => p.close())
  const trial = { id: randomUUID(), revision: 1 }
  p.register('trial')
  authorize(p, trial)
  for (let i = 0; i < 4; i++) {
    const v = trialState(p)!
    assert.ok(v.until > Date.now())
    assert.equal(v.marker.slice(-1), 'ABAB'[i])
    capture(p, 'trial', v.marker, {
      ok: i % 2 === 1,
      failed: 'private-case',
      targets: 'private-target',
      seq: i,
    })
  }
  const done = trialState(p)!
  assert.deepEqual(done.results, [false, true, false, true])
  assert.equal(done.marker, '')
  assert.equal(done.verdict, 'supports')
  assert.doesNotMatch(JSON.stringify(done), /private-/)
  assert.equal(p.panel().lastTrial, null)
  consent(p, trial)
  assert.equal(p.panel().lastTrial.state, 'queued')
  assert.equal(p.panel().trial, null)
})

test('DSH facade mounts one matching sidebar entry and page per load, with bilingual keys and no stale slot on disposal', () => {
  const js = readFileSync(new URL('../plugin/client.js', import.meta.url), 'utf8')
  let addon: any
  runInNewContext(js, {
    window: {
      __ModuleLoader__: {
        load(spec: any) {
          assert.equal(spec.id, 'dsh-synap')
          addon = spec.factory((name: string) => {
            assert.equal(name, 'react')
            return { createElement: () => null }
          })
        },
      },
    },
  })
  const active = new Map<string, any>()
  for (let i = 0; i < 2; i++) {
    const unload: Array<() => unknown> = []
    let dictionary: any
    addon.apply({
      effect: (fn: () => unknown) => fn(),
      locale: {
        register(ns: string, d: any) {
          assert.equal(ns, 'synap')
          dictionary = d
        },
        bind: () => (key: string) => dictionary.zh[key],
      },
      slots: {
        inject(name: string, cb: () => () => unknown) {
          unload.push(cb())
          assert.ok(active.has(name))
        },
        register(spec: any, component: unknown) {
          assert.equal(typeof component, 'function')
          assert.ok(!active.has(spec.name))
          active.set(spec.name, spec)
          return () => active.delete(spec.name)
        },
      },
    })
    assert.equal(active.size, 2)
    assert.equal(active.get('sidebar.panellist').id, active.get('main').key)
    assert.equal(active.get('sidebar.panellist').label(), 'Synap')
    assert.deepEqual(Object.keys(dictionary.zh).sort(), Object.keys(dictionary.en).sort())
    for (const code of ['zh', 'en']) {
      const shipped = JSON.parse(
        readFileSync(new URL(`../plugin/locale/${code}.json`, import.meta.url), 'utf8'),
      )
      assert.deepEqual(shipped, { ...dictionary[code] })
      assert(shipped.sharing && !shipped.privacy && !shipped.tool_report)
    }
    for (const action of ['search', 'get', 'related', 'plan', 'hypotheses']) {
      assert.ok(dictionary.zh['tool_' + action] && dictionary.en['use_' + action])
    }
    unload.reverse().forEach((fn) => fn())
    assert.equal(active.size, 0)
  }
})

test('A newly loaded UI can still read the strict RC2 engine until DSH restarts', async () => {
  const effects: Array<() => unknown> = []
  const requests: Array<{ body: string; headers: Record<string, string> }> = []
  const react = {
    createElement: () => null,
    useState: (init: any) => [typeof init === 'function' ? init() : init, () => {}],
    useRef: (current: any) => ({ current }),
    useEffect: (fn: () => unknown) => effects.push(fn),
    useCallback: (fn: unknown) => fn,
  }
  let page: () => unknown = () => null
  runInNewContext(readFileSync(new URL('../plugin/client.js', import.meta.url), 'utf8'), {
    window: {
      __ModuleLoader__: {
        load(spec: any) {
          spec
            .factory(() => react)
            .apply({
              effect: (fn: () => unknown) => fn(),
              locale: { register() {}, bind: () => (key: string) => key },
              slots: {
                inject: (name: string, fn: () => unknown) => fn(),
                register: (spec: { name: string }, component: () => unknown) => {
                  if (spec.name === 'main') page = component
                },
              },
            })
        },
      },
    },
    sessionStorage: { getItem: () => null },
    AbortController,
    setInterval: () => 0,
    clearInterval: () => {},
    fetch: async (_: string, opts: any) => {
      requests.push(opts)
      return { ok: true, json: async () => ({ local: [], service: { version: '1.1.0-rc.2', tools: [] } }) }
    },
  })
  page()
  const disposals = effects.map((fn) => fn())
  await new Promise((resolve) => setImmediate(resolve))
  for (const stop of disposals) if (typeof stop === 'function') stop()
  assert.equal(requests.length, 1)
  assert.deepEqual(JSON.parse(requests[0].body), { op: 'read', q: '' })
  assert.equal(requests[0].headers['x-synap-facts'], 'paged')
  assert.equal(requests[0].headers['x-synap-panel'], '1')
})
