import { resolve } from 'node:path'
import { readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { randomBytes } from 'node:crypto'
import { sendLocal } from './control.js'
import { dictionary } from '../shared/method.js'
// This process runs as the operator, separate from the team API. Only the
// loopback browser gets a per-run capability, via a fragment, not a query.
export function operatorServer(root: string, token: string) {
  const assets = new Map(
    ['index.html', 'app.js', 'base.css'].map((name) => [
      '/' + name,
      readFileSync(new URL('../../console/' + name, import.meta.url)),
    ]),
  )
  const server = createServer({ requestTimeout: 10000 }, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Referrer-Policy', 'no-referrer')
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; img-src 'self' data:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'",
    )
    const host = '127.0.0.1:' + req.socket.localPort
    const deny = (status: number) => {
      res.writeHead(status)
      res.end()
    }
    if (req.headers.host !== host || (req.headers.origin && req.headers.origin !== 'http://' + host))
      return deny(403)
    const path = req.url === '/' ? '/index.html' : req.url!
    if (req.method === 'GET' && assets.has(path)) {
      res.setHeader(
        'Content-Type',
        (path.endsWith('js') ? 'text/javascript' : path.endsWith('css') ? 'text/css' : 'text/html') +
          '; charset=utf-8',
      )
      res.end(assets.get(path))
      return
    }
    if (path !== '/operator' || req.method !== 'POST') return deny(404)
    if (
      !token ||
      req.headers['x-synap-operator'] !== token ||
      req.headers['content-type'] !== 'application/json'
    )
      return deny(403)
    try {
      let body = ''
      req.setEncoding('utf8')
      for await (const chunk of req) {
        body += chunk
        if (body.length > 8192) return deny(413)
      }
      const command = JSON.parse(body)
      const execute = (x: unknown) => sendLocal(resolve(root, 'operator'), x)
      let result
      if (command.op === 'dashboard') {
        const [stats, queue] = await Promise.all([execute({ op: 'stats' }), execute({ op: 'list' })])
        result = { stats, queue, dictionary }
      } else result = await execute(command)
      res.setHeader('Content-Type', 'application/json; charset=utf-8')
      res.end(JSON.stringify({ result }))
    } catch {
      deny(409)
    }
  })
  return server
}
if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
  const token = randomBytes(32).toString('hex')
  const server = operatorServer(resolve(process.env.SYNAP_DATA || 'var'), token)
  server.listen(Number(process.env.SYNAP_CONSOLE_PORT || 0), '127.0.0.1', () => {
    const addr = server.address()
    if (addr && typeof addr !== 'string')
      console.log(
        'Local operator session. Keep this link private.\nhttp://127.0.0.1:' + addr.port + '/#' + token,
      )
  })
}
