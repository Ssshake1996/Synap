import { build } from 'esbuild'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, copyFileSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
// Build from a fixed allowlist. Never walk the user's evaluation directory.
mkdirSync('output', { recursive: true })
const stage = mkdtempSync('output/pilot-kit-')
for (const d of ['lib', 'fixtures']) mkdirSync(join(stage, d))
await build({
  entryPoints: ['evals/pilot/cli.ts'],
  outfile: join(stage, 'lib/app.mjs'),
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node24',
  legalComments: 'eof',
})
await build({
  entryPoints: ['evals/transfer.ts'],
  outfile: join(stage, 'transfer.mjs'),
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node24',
  legalComments: 'eof',
})
const files = ['lib/app.mjs', 'pilot.mjs', 'dictionary.json', 'transfer.mjs']
const dictionary = execFileSync(process.execPath, [
  '--import',
  'tsx/esm',
  '--input-type=module',
  '-e',
  "import {dictionary} from './src/shared/method.ts'; console.log(JSON.stringify(dictionary,null,2))",
])
writeFileSync(join(stage, 'dictionary.json'), dictionary)
writeFileSync(join(stage, 'pilot.mjs'), "import { dispatch } from './lib/app.mjs'\ndispatch()\n")
for (const [src, dest] of [
  ['fixtures/business.json', 'fixtures/business.json'],
  ['evals/expected.json', 'expected.json'],
  ['LICENSE', 'LICENSE'],
  ['node_modules/zod/LICENSE', 'LICENSE-Zod'],
  ['evals/pilot/README.md', 'README.md'],
]) {
  copyFileSync(src, join(stage, dest))
  files.push(dest)
}
const smoke = JSON.parse(
  execFileSync(process.execPath, ['transfer.mjs', 'demo'], { cwd: stage, encoding: 'utf8' }),
)
if (!smoke.scoringSmoke || smoke.rows !== 192) throw Error('paired scoring failed')
const result = JSON.parse(
  execFileSync(process.execPath, ['pilot.mjs', 'demo'], { cwd: stage, encoding: 'utf8' }),
)
// Only score the fixtures actually shipped to this runner. Other suites also
// keep their expected results in the shared registry.
const labels = JSON.parse(readFileSync(join(stage, 'expected.json'), 'utf8'))
const fixtures = JSON.parse(readFileSync(join(stage, 'fixtures/business.json'), 'utf8'))
const positives = fixtures.filter(({ id }) => Object.hasOwn(labels, id)).length
if (!positives || !result.passed || result.metrics.TP !== positives || !result.syntheticOnly)
  throw Error('pilot failed')
writeFileSync(
  join(stage, 'SHA256SUMS.txt'),
  files
    .map(
      (f) =>
        createHash('sha256')
          .update(readFileSync(join(stage, f)))
          .digest('hex') +
        '  ' +
        f,
    )
    .join('\n') + '\n',
)
console.log('Standalone pilot, synthetic smoke passed', stage)
