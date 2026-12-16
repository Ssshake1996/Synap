import { build } from 'esbuild'
import { spawnSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
const r = spawnSync(process.execPath, ['node_modules/typescript/bin/tsc'], { stdio: 'inherit' })
if (r.status !== 0) process.exit(1)
await build({
  entryPoints: ['src/dsh/host.ts'],
  outfile: 'plugin/engine.mjs',
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node24',
  legalComments: 'eof',
})
await build({
  entryPoints: ['src/dsh/loader.ts'],
  outfile: 'plugin/index.mjs',
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node24',
  legalComments: 'eof',
})
// Bundle the read-only deployment check with the same protocol and URL checks the plugin uses.
await build({
  entryPoints: ['src/server/doctor.ts'],
  outfile: 'dist/server/doctor.js',
  bundle: true,
  packages: 'external',
  platform: 'node',
  format: 'esm',
  target: 'node24',
})
writeFileSync('plugin/LICENSES.txt', 'Zod\n' + readFileSync('node_modules/zod/LICENSE', 'utf8'))
