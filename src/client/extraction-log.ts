import { appendFileSync, lstatSync, mkdirSync, renameSync } from 'node:fs'
import { join } from 'node:path'
import { sha } from '../shared/method.js'

export class InvalidEvidence extends Error {}

export type Stage =
  'list' | 'read' | 'prepare' | 'model' | 'parse' | 'validate' | 'recheck' | 'write' | 'worker'
export type Failure = {
  source: 'live' | 'history' | 'replay'
  stage: Stage
  session?: string
  seq?: number
  started: number
  attempt?: number
  error: unknown
} & (
  | { action: 'retry'; retryAt: number }
  | { action: 'manual' | 'next_scan' | 'repair' | 'kept_prior' | 'quarantine' | 'next_tick'; retryAt?: never }
)

// DSH providers can include the entire prompt, endpoint or response in an
// Error. Never stringify an exception, provider payload or validation issue.
const transport = new Set([
  'TRANSPORT',
  'ENOTFOUND',
  'EAI_AGAIN',
  'ECONNREFUSED',
  'ECONNRESET',
  'ENETUNREACH',
  'EHOSTUNREACH',
  'EPIPE',
  'UND_ERR_SOCKET',
  'CERT_HAS_EXPIRED',
  'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
  'DEPTH_ZERO_SELF_SIGNED_CERT',
  'ERR_TLS_CERT_ALTNAME_INVALID',
])
const timeouts = new Set([
  'TIMEOUT',
  'ETIMEDOUT',
  'UND_ERR_CONNECT_TIMEOUT',
  'UND_ERR_HEADERS_TIMEOUT',
  'UND_ERR_BODY_TIMEOUT',
])
const routing = new Set([
  'NO_ADAPTER',
  'UNKNOWN_MODEL',
  'MISSING_CREDENTIAL',
  'INVALID_CREDENTIAL',
  'MODEL_UNSUPPORTED',
])
const provider = new Set([
  'RATE_LIMIT',
  'QUOTA',
  'ACCOUNT_QUOTA',
  'SERVER',
  'CONTEXT_WINDOW_EXCEEDED',
  'EMPTY_RESPONSE',
  'MALFORMED_RESPONSE',
  'STREAM_CLOSED',
  'CONTENT_REFUSED',
  'ABORTED',
])
const storage = new Set([
  'EACCES',
  'EPERM',
  'ENOSPC',
  'EDQUOT',
  'EROFS',
  'SQLITE_FULL',
  'SQLITE_BUSY',
  'SQLITE_READONLY',
  'ERR_SQLITE_ERROR',
])
type Diagnosis = {
  stage: Stage | 'route'
  code: string
  httpStatus?: number
  detail?: string
  sqliteCode?: number
}

function diagnose(stage: Stage, error: unknown): Diagnosis {
  const e = error instanceof Error ? error : undefined
  const codes: string[] = []
  let status: number | undefined, sqliteCode: number | undefined
  // Both thrown LlmError.failure and streamed finish.reason.failure are used
  // by DSH. Follow only bounded, known structured fields.
  let cursor: any = error
  for (let i = 0; i < 4 && cursor && typeof cursor === 'object'; i++, cursor = cursor.cause) {
    for (const part of [cursor, cursor.failure]) {
      if (!part) continue
      const http = part.status ?? part.statusCode ?? part.response?.status
      if (Number.isInteger(http) && http >= 400 && http <= 599) status ??= http
      if (typeof part.code === 'string') codes.push(part.code)
      if (
        part.code === 'ERR_SQLITE_ERROR' &&
        Number.isInteger(part.errcode) &&
        part.errcode > 0 &&
        part.errcode <= 65535
      )
        sqliteCode = part.errcode
    }
  }
  const disk = codes.find((c) => storage.has(c))
  if (stage === 'write' || disk?.includes('SQLITE'))
    return { stage: 'write', code: 'storage', detail: disk, sqliteCode }
  if (stage === 'list' || stage === 'read' || stage === 'recheck') {
    return {
      stage,
      code:
        e?.message === 'history format'
          ? 'history_format'
          : e?.message === 'incomplete replay'
            ? 'event_gap'
            : stage === 'list'
              ? 'session_list_failed'
              : 'session_read_failed',
      detail: disk ?? codes.find((c) => transport.has(c) || timeouts.has(c) || c === 'ENOENT'),
      httpStatus: status,
    }
  }
  if (stage === 'parse' || error instanceof SyntaxError) return { stage: 'parse', code: 'invalid_json' }
  if (stage === 'validate')
    return { stage, code: e?.name === 'ZodError' ? 'invalid_schema' : 'evidence_rejected' }
  if (stage !== 'model')
    return { stage, code: e?.message === 'summary size' ? 'summary_too_large' : 'processing_failed' }
  if (e?.message === 'No active model route') return { stage: 'route', code: 'route_missing' }
  const route = codes.find((c) => routing.has(c)),
    upstream = codes.find((c) => provider.has(c))
  if (status) return { stage, code: 'http', httpStatus: status, detail: route ?? upstream }
  if (route) return { stage: 'route', code: 'route_unavailable', detail: route }
  const timeout = codes.find((c) => timeouts.has(c))
  if (timeout || e?.name === 'TimeoutError') return { stage, code: 'timeout', detail: timeout }
  const network =
    codes.find((c) => transport.has(c) && c !== 'TRANSPORT') ?? codes.find((c) => c === 'TRANSPORT')
  if (network) return { stage, code: 'network', detail: network }
  if (upstream) return { stage, code: 'provider_error', detail: upstream }
  if (e?.message === 'max-tokens') return { stage, code: 'max_tokens' }
  if (e?.message === 'incomplete model reply') return { stage, code: 'incomplete_reply' }
  if (e?.message === 'budget') return { stage, code: 'budget_exhausted' }
  return { stage, code: 'model_failed' }
}

export class ExtractionLog {
  private readonly directory: string
  constructor(
    home: string,
    private warn: (line: string) => void = (line) => console.warn(line),
    private maxBytes = 1024 * 1024,
  ) {
    this.directory = join(home, 'logs')
  }
  write(f: Failure) {
    try {
      const now = Date.now()
      const line = JSON.stringify({
        time: new Date(now).toISOString(),
        source: f.source,
        session: f.session ? sha(f.session).slice(0, 8) : undefined,
        seq: Number.isSafeInteger(f.seq) ? f.seq : undefined,
        ...diagnose(f.stage, f.error),
        durationMs: Math.max(0, now - f.started),
        attempt: f.attempt,
        action: f.action,
        retryAt: f.retryAt === undefined ? undefined : new Date(f.retryAt).toISOString(),
      })
      // Do not let either sink disable the other, consume retries or alter commits.
      try {
        this.warn('[Synap] ' + line)
      } catch {}
      try {
        this.append(line + '\n')
      } catch {
        this.warn('[Synap] extraction_log_unavailable')
      }
    } catch {
      /* diagnostics must never escape into the extraction path */
    }
  }
  private append(line: string) {
    const dir = this.directory
    mkdirSync(dir, { recursive: true, mode: 0o700 })
    if (!lstatSync(dir).isDirectory()) throw Error('unsafe log directory')
    const file = join(dir, 'extraction.jsonl')
    const active = lstatSync(file, { throwIfNoEntry: false })
    if (active && (!active.isFile() || active.nlink !== 1)) throw Error('unsafe log file')
    if (active && active.size + Buffer.byteLength(line) > this.maxBytes) {
      const previous = join(dir, 'extraction.1.jsonl')
      if (lstatSync(previous, { throwIfNoEntry: false })?.isFile())
        renameSync(previous, join(dir, 'extraction.2.jsonl'))
      renameSync(file, previous)
    }
    appendFileSync(file, line, { mode: 0o600 })
  }
}
