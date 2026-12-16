import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { parseArgs } from 'node:util'
import { serviceMeta } from '../client/sync.js'
import { Methods, intranet, pluginVersion, serviceRoot } from '../dsh/service.js'
import { Bundles, fetchBytes } from '../dsh/update.js'

// Reuse the desktop protocol. No installer, profile, model invocation, manual token or knowledge write.
const hints = {
  arguments: '用 node dist/server/doctor.js --help 查看参数。内网须使用 HTTPS，只有本机回环可以使用 HTTP。',
  network: '核对内网 DNS、代理和地址范围。若返回代理虚拟地址，请让内网域名直连并解析到真实内网 IP。',
  health: '检查服务进程、端口、证书链、反向代理及 SYNAP_HOSTS，确认 /health 返回匹配的服务版本。',
  bootstrap: '检查 /v2/bootstrap 的路由、服务版本、词典和直接发布能力。',
  library: '库编号不一致。暂停切换，核对数据库、数据目录和域名。',
  mcp: '检查 /mcp 的 POST 转发、Host 和请求头，核对六个只读工具及组合规划是否可用。',
  manifest: '检查 /updates/plugin.json、签发公钥、到期时间和服务器时钟。',
  bundle: '检查更新包文件名、包大小及摘要，确保先上传包再切换清单。',
}
const report: Record<string, unknown> = { ok: false, client: pluginVersion, updates: 'not_checked' }
let stage: keyof typeof hints = 'arguments'
const read = async (url: string) => {
  const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(6000) })
  if (!response.ok) {
    report.http = response.status
    throw Error()
  }
  return response.json()
}
async function check() {
  const { values } = parseArgs({
    options: {
      url: { type: 'string' },
      team: { type: 'string' },
      updates: { type: 'boolean' },
      help: { type: 'boolean' },
    },
  })
  if (values.help) {
    console.log(
      'node dist/server/doctor.js [--url https://synap.internal] [--team 八位库编号] [--updates]\n无参数时检查本机服务，读取 PORT 或默认 7437。只读检查，结果为 JSON。',
    )
    return
  }
  if (values.team !== undefined && !/^[a-f0-9]{8}$/i.test(values.team)) throw Error()
  const base = serviceRoot(values.url ?? 'http://127.0.0.1:' + (process.env.PORT || '7437'))
  stage = 'network'
  await intranet(base)
  stage = 'health'
  const health = await read(base + '/health')
  if (health?.ok !== true || health.version !== pluginVersion) throw Error()
  report.version = health.version
  stage = 'bootstrap'
  const meta = serviceMeta.parse(await read(base + '/v2/bootstrap'))
  if (!meta.directPublication || !meta.timedBans) throw Error()
  report.directPublication = true
  report.team = meta.teamId.slice(0, 8)
  stage = 'library'
  if (values.team && report.team !== values.team.toLowerCase()) throw Error()
  stage = 'mcp'
  const mcp = new Methods(base, meta.teamId)
  try {
    const names = await mcp.discover()
    if (
      !['search', 'get', 'related', 'plan', 'hypotheses', 'scoped'].every((k) =>
        names.includes('knowledge_' + k),
      )
    )
      throw Error()
    const plan = await mcp.call('knowledge_plan', { goals: [{ problem: 'order', when: 'waitFails' }] })
    if (!Array.isArray(plan?.paths) || plan.paths.length !== 1) throw Error()
    report.tools = names.length
  } finally {
    mcp.close()
  }
  if (values.updates) {
    stage = 'manifest'
    const key = readFileSync(
      process.env.SYNAP_PACKAGE_KEY || new URL('../../scripts/update-key.pub', import.meta.url),
      'utf8',
    )
    const info = await new Bundles(key, '', pluginVersion).inspect(base)
    stage = 'bundle'
    const bytes = await fetchBytes(base + '/updates/' + info.sha256 + '.tgz', 16 * 1024 * 1024)
    if (info.expires <= Date.now() || createHash('sha256').update(bytes).digest('hex') !== info.sha256)
      throw Error()
    report.updates = 'verified'
    report.updateVersion = info.version
    report.expires = new Date(info.expires).toISOString()
  }
  console.log(JSON.stringify({ ...report, ok: true }))
}
check().catch(() => {
  // Never print an operator's address, response bodies, auth material or a stack trace.
  console.log(JSON.stringify({ ...report, stage, hint: hints[stage] }))
  process.exitCode = 1
})
