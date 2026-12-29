import { randomInt } from 'node:crypto'
import { once } from 'node:events'
import type { Server } from 'node:net'

// The OS may assign a port in Fetch's restricted service range. Select a
// high loopback port for disposable HTTP fixtures. Only retry bind conflicts,
// never failed MCP requests, assertions or application startup.
export async function listenForTest(server: Server) {
  for (let attempt = 0; attempt < 12; attempt++) {
    try {
      server.listen(randomInt(49152, 65536), '127.0.0.1')
      await once(server, 'listening')
      return
    } catch (e) {
      if (!['EADDRINUSE', 'EACCES'].includes((e as NodeJS.ErrnoException).code ?? '')) throw e
    }
  }
  throw Error('Could not bind an isolated HTTP fixture on loopback')
}
