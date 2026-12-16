import { mkdtempSync } from 'node:fs'
import { join } from 'node:path'
import { after } from 'node:test'
import { testWorkspace } from '../scripts/test-temp.js'

// File-level teardown runs after the individual tests have closed their databases and servers.
const workspace = testWorkspace()
after(workspace.remove)

export const testDir = () => mkdtempSync(join(workspace.path, 'case-'))
