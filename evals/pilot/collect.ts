import { lstatSync, readFileSync, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { zstdDecompressSync } from 'node:zlib'
import { createHash } from 'node:crypto'
import { messageText, privateText, type Event } from '../../src/client/observe.js'

type Header = { type: 'session'; id: string; cwd: string; version: number; createdAt: number }
export type Session = { header: Header; events: Event[] }
export type Scope = { from: number; until: number; limit: number; project?: string }
export const human = (e: Event) => e.type === 'user/message' && e.data?.source?.kind === 'user'
export const completed = (e: Event) => e.type === 'turn/end' && e.data?.reason?.kind === 'completed'
export const hash = (v: unknown) => createHash('sha256').update(JSON.stringify(v)).digest('hex')
const cap = 32 * 1024 * 1024
// Node's zstd decoder consumes a single frame. DSH can append one frame per event.
function unpack(bytes: Buffer) {
  const blocks: Buffer[] = []
  let remaining = cap
  for (let pos = 0; pos < bytes.length;) {
    if (!remaining || blocks.length >= 100000) throw Error('session size')
    const r = zstdDecompressSync(bytes.subarray(pos), {
      info: true,
      maxOutputLength: remaining,
    }) as unknown as { buffer: Buffer; engine: { bytesWritten: number } }
    if (!r.engine.bytesWritten || !r.buffer.length) throw Error('bad frame')
    pos += r.engine.bytesWritten
    remaining -= r.buffer.length
    blocks.push(r.buffer)
  }
  return Buffer.concat(blocks)
}
const keys =
  /(?:-----BEGIN (?:[A-Z ]+)?PRIVATE KEY|gh[pousr]_[a-z0-9_]{18,}|\bsk-[\w-]{12,}|Bearer\s+\S{10,}|(?:密钥|密码|口令|password|passwd|api[-_ ]?key|(?:access|refresh)[_-]?token|authorization)["']?\s*[:=：]\s*["']?[^\s"',}]{5,}|:\/\/[^\s/:]+:[^\s/@]+@)/i
const veto =
  /不要记录|不要留存|不要保存|不得分享|勿外传|仅自己|不对外|do not retain|confidential|#synap-[0-9a-f]{8}-[AB]\b/i
function sensitive(row: any): boolean {
  if (typeof row === 'string') return keys.test(row)
  if (!row || typeof row !== 'object') return false
  if (
    row.private === true ||
    row.isPrivate === true ||
    row.localOnly === true ||
    row.visibility === 'private'
  )
    return true
  return Object.values(row).some(sensitive)
}
function projectKey(cwd: string) {
  const val = resolve(cwd)
  return process.platform === 'win32' ? val.toLowerCase() : val
}
export function collect(roots: string[], scope: Scope) {
  const counts = {
    files: 0,
    invalid: 0,
    duplicates: 0,
    protected: 0,
    branch: 0,
    noDialog: 0,
    unsupported: 0,
    inProgress: 0,
    conflict: 0,
    outOfScope: 0,
    beyondLimit: 0,
  }
  const groups = new Map<
    string,
    { best: Session; blocked: boolean; branch: boolean; conflict: boolean; bad: boolean }
  >()
  const paths = new Set<string>()
  function read(path: string) {
    if (paths.has(path)) return
    paths.add(path)
    counts.files++
    let group: ReturnType<typeof groups.get>
    try {
      if (lstatSync(path).size > cap) throw Error('file size')
      const file = readFileSync(path)
      const raw = new TextDecoder('utf8', { fatal: true }).decode(
        path.endsWith('.jsonl') ? file : unpack(file),
      )
      const lines = raw.trimEnd().split(/\r?\n/)
      const h = JSON.parse(lines.shift()!)
      if (
        h?.type !== 'session' ||
        typeof h.id !== 'string' ||
        !h.id ||
        typeof h.cwd !== 'string' ||
        !h.cwd ||
        !Number.isSafeInteger(h.createdAt) ||
        !Number.isSafeInteger(h.version)
      )
        throw Error('header')
      const item: Session = { header: h, events: [] }
      group = groups.get(h.id)
      if (!group) {
        group = { best: item, blocked: false, branch: false, conflict: false, bad: false }
        groups.set(h.id, group)
      } else counts.duplicates++
      // Veto the complete lineage before considering version, sampling, or model eligibility.
      group.branch ||= !!(h.parentSession || h.parentSessionId || h.isSeeded || h.delegationDepth)
      group.blocked ||= sensitive(h) || keys.test(raw)
      if (group.blocked || group.branch) return
      const events: Event[] = lines.map((s, i) => {
        const e = JSON.parse(s)
        if (e?.seq !== i || typeof e.type !== 'string') throw Error('sequence')
        return e
      })
      if (
        events.some((e) => {
          if (sensitive(e.data)) return true
          if (e.type !== 'user/message') return false
          const text = messageText(e.data ?? {})
          return privateText(text) || veto.test(text)
        })
      ) {
        group.blocked = true
        return
      }
      item.events = events
      const prior = group.best
      if (prior === item) return
      if (projectKey(prior.header.cwd) !== projectKey(h.cwd) || prior.header.createdAt !== h.createdAt)
        group.conflict = true
      if (h.version === prior.header.version) {
        const n = Math.min(prior.events.length, events.length)
        if (hash(prior.events.slice(0, n)) !== hash(events.slice(0, n))) group.conflict = true
        if (events.length > prior.events.length) group.best = item
      } else if (h.version > prior.header.version) group.best = item
    } catch {
      if (group) group.bad = true
      counts.invalid++
    }
  }
  function walk(dir: string) {
    if (lstatSync(dir).isSymbolicLink()) throw Error('linked directory')
    for (const f of readdirSync(dir, { withFileTypes: true })) {
      if (
        f.isSymbolicLink() ||
        ['node_modules', '.git', 'plugins', 'plugin-archives', 'cache'].includes(f.name)
      )
        continue
      if (f.isDirectory()) walk(join(dir, f.name))
      else if (f.isFile() && /\.jsonl(?:\.zstd)?$/.test(f.name)) read(join(dir, f.name))
    }
  }
  for (const dir of roots) walk(resolve(dir))
  const items: Session[] = []
  for (const { best, blocked, branch, conflict, bad } of groups.values()) {
    const { header: h, events } = best
    if (bad) continue
    if (branch) {
      counts.branch++
      continue
    }
    if (blocked) {
      counts.protected++
      continue
    }
    if (conflict) {
      counts.conflict++
      continue
    }
    if (!events.some(human)) {
      counts.noDialog++
      continue
    }
    if (h.version !== 4) {
      counts.unsupported++
      continue
    }
    if (
      h.createdAt < scope.from ||
      h.createdAt >= scope.until ||
      (scope.project !== undefined && projectKey(scope.project) !== projectKey(h.cwd))
    ) {
      counts.outOfScope++
      continue
    }
    const last = events.findLast(
      (e) => human(e) || e.type === 'turn/end' || e.type === 'tool/call' || e.type === 'tool/result',
    )
    if (last?.type !== 'turn/end') {
      counts.inProgress++
      continue
    }
    items.push(best)
  }
  items.sort((a, b) => a.header.createdAt - b.header.createdAt || a.header.id.localeCompare(b.header.id))
  counts.beyondLimit = Math.max(0, items.length - scope.limit)
  return { counts, items: items.slice(0, scope.limit) }
}
// Local receipts are salted per batch. Never send them to models or the team service.
export function index(items: Session[], salt: string) {
  const projects = new Map<string, number>()
  return items.map(({ header: h, events }, n) => {
    const k = projectKey(h.cwd)
    if (!projects.has(k)) projects.set(k, projects.size + 1)
    return {
      id: 'S' + (n + 1).toString().padStart(3, '0'),
      project: 'P' + projects.get(k),
      start: new Date(h.createdAt).toISOString(),
      receipt: hash([salt, h.id, h.cwd, events]),
      turns: events.filter(human).length,
      sources: events
        .filter((e) => human(e) || (e.type === 'tool/result' && e.surfaceOp?.op !== 'replace'))
        .map((e) => e.seq),
    }
  })
}

// Reviewers match local DSH history by start time, turn and ordinal, without
// duplicating any messages. This key contains no extraction or scoring outcomes.
export function positions(events: Event[]) {
  let turn = 1,
    ordinal = 0
  return events.flatMap((e) => {
    if (e.type === 'turn/end') {
      turn++
      ordinal = 0
      return []
    }
    if (human(e)) return [{ seq: e.seq, turn, role: 'user', ordinal: 0 }]
    if (e.type === 'tool/result' && e.surfaceOp?.op !== 'replace')
      return [{ seq: e.seq, turn, role: 'result', ordinal: ++ordinal }]
    return []
  })
}
