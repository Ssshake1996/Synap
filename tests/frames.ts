// Freeze the RC6 parser's *inputs to retrieval*, never its expected retrieval outcomes.
// Offline tests compare identical requests. Only evals/open-model.mjs measures live language quality.
import { readFileSync } from 'node:fs'
import { semanticFrame, intents as project, type Frame } from '../src/client/frame.js'
const rows = new Map<string, unknown>(
  JSON.parse(readFileSync(new URL('../fixtures/recorded-frames.json', import.meta.url), 'utf8')),
)
export function frame(text: string): Frame {
  if (!rows.has(text)) throw Error('missing recorded request: ' + text)
  return semanticFrame.parse(rows.get(text))
}
export const intents = (text: string) => project(frame(text))
export const continuedObservation = (text: string) => frame(text).continuation?.when
export const missingConditions = (text: string) => frame(text).missing
