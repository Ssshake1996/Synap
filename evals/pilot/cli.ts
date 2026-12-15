import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { pathToFileURL } from 'node:url'
import { freeze, seal, execute, grade, Stop } from './batch.js'
import { cached, calibrate, live } from './model.js'
import { demo } from './demo.js'
import { readPool } from './pool.js'

const help = `本机 DSH 试用工具。仅在成员授权和本机目录下执行。
  npm run pilot -- demo
  npm run pilot -- collect --batch 名称 --since ISO时间 --project 项目目录 [--until ISO时间] [--limit 10]
  npm run pilot -- collect --batch 名称 --history [--backups]
  npm run pilot -- screen --batch 名称 [--controls 合成答复文件]
  npm run pilot -- seal --batch 名称
  npm run pilot -- run --batch 名称 (--live 或 --controls 合成答复文件)
  npm run pilot -- score --batch 名称
  npm run pilot -- pool --folder 汇总目录
  npm run pilot -- controls --out 合成答复文件
回放时重复采集使用的 --project 与 --backups。screen 仅作排查，使用后该批次不可盲评。
批次默认保存在个人主目录下的 .synap-pilot。详见 evals/pilot/README.md。`
function time(t?: string) {
  const value = Date.parse(t ?? '')
  if (!t || !/(Z|[+-]\d\d:\d\d)$/.test(t) || !Number.isSafeInteger(value))
    throw new Stop('请用带时区的 ISO 时间')
  return value
}
export async function main(args: string[]) {
  const { positionals, values: v } = parseArgs({
    args,
    allowPositionals: true,
    strict: true,
    options: {
      batch: { type: 'string' },
      since: { type: 'string' },
      until: { type: 'string' },
      project: { type: 'string' },
      limit: { type: 'string' },
      folder: { type: 'string' },
      history: { type: 'boolean' },
      backups: { type: 'boolean' },
      live: { type: 'boolean' },
      controls: { type: 'string' },
      out: { type: 'string' },
      help: { type: 'boolean' },
    },
  })
  const command = positionals[0]
  if (!command || v.help) return help
  const allowed: Record<string, string[]> = {
    collect: ['batch', 'project', 'since', 'until', 'limit', 'history', 'backups'],
    screen: ['batch', 'project', 'backups', 'controls'],
    seal: ['batch'],
    run: ['batch', 'project', 'backups', 'live', 'controls'],
    score: ['batch'],
    controls: ['out'],
    demo: [],
    pool: ['folder'],
  }
  if (
    positionals.length !== 1 ||
    !Object.hasOwn(allowed, command) ||
    Object.keys(v).some((k) => !allowed[command].includes(k))
  )
    throw new Stop(help)
  if (command === 'pool') {
    if (!v.folder) throw new Stop('需指定包含 P1 至 P4 的汇总目录')
    const result = readPool(v.folder)
    if (['stop', 'review_required', 'revise_extraction', 'inspect_missing_evidence'].includes(result.stage))
      process.exitCode = 1
    return result
  }
  if (command === 'demo') {
    const result = await demo()
    if (!result.passed) process.exitCode = 1
    return result
  }
  if (command === 'controls') {
    if (!v.out || existsSync(v.out)) throw new Stop('需指定未使用的 --out 文件')
    const data = await calibrate()
    writeFileSync(v.out, JSON.stringify(data, null, 2), { flag: 'wx', mode: 0o600 })
    const passed = data.cases.every((x) => x.ok)
    if (!passed) process.exitCode = 1
    return { passed, syntheticOnly: true, usage: data.usage, cases: data.cases.length }
  }
  if (!v.batch || !/^[\p{L}\d_-]{1,64}$/u.test(v.batch))
    throw new Stop('请使用只含字母、文字、数字、下划线、连字符的批次号')
  const home = process.env.SYNAP_PILOT_HOME || join(homedir(), '.synap-pilot')
  const dir = join(home, v.batch)
  const roots = [join(process.env.DSH_HOME || join(homedir(), '.dsh'), 'sessions')]
  if (v.backups) {
    if (!process.env.LOCALAPPDATA) throw new Stop('无法定位升级备份')
    roots.push(join(process.env.LOCALAPPDATA, 'DSH', 'upgrade-backups'))
  }
  const b = { dir, roots, project: v.project ? resolve(v.project) : undefined }
  if (command === 'collect') {
    if (!v.history && (!v.project || !v.since || v.backups))
      throw new Stop('新批次须指定获准项目与授权开始时间，备份仅用于历史回放')
    const from = v.since ? time(v.since) : 0,
      until = v.until ? time(v.until) : Date.now(),
      limit = Number(v.limit ?? 10)
    if (from >= until || until > Date.now() || !Number.isSafeInteger(limit) || limit < 1 || limit > 120)
      throw new Stop('核对起止时间及采样上限 1 到 120')
    mkdirSync(home, { recursive: true, mode: 0o700 })
    return freeze(b, { from, until, limit }, !!v.history)
  }
  if (command === 'seal') return seal(dir)
  if (command === 'score') {
    const result = grade(dir)
    if (['stop', 'incomplete', 'review_required'].includes(result.status)) process.exitCode = 1
    return result
  }
  if (command === 'screen' && !v.controls) return execute(b, false, 'observe')
  if (v.controls && !v.live)
    return execute(b, command === 'run', 'controls', cached(JSON.parse(readFileSync(v.controls, 'utf8'))))
  if (v.live && !v.controls && v.project && !v.backups) {
    const approved = process.env.SYNAP_APPROVED_DSH_ORIGIN
    if (!approved) throw new Stop('须先核准内网模型路由')
    const provider = await live(approved)
    try {
      const result = await execute(b, true, 'dsh', provider.extract)
      if (result.deferred) process.exitCode = 1
      return { ...result, usage: provider.usage }
    } finally {
      await provider.close()
    }
  }
  throw new Stop('live 仅限获准项目和内网端点。也可以指定 --controls 做隔离复核')
}
export function dispatch() {
  main(process.argv.slice(2))
    .then((result) => console.log(typeof result === 'string' ? result : JSON.stringify(result, null, 2)))
    .catch((e) => {
      // Parsing errors and model exceptions can contain original paths, user text or secrets.
      console.error(
        e instanceof Stop
          ? e.message
          : '未完成。请检查 DSH 目录、冻结状态、模型可用性或标注格式。详见 evals/pilot/README.md',
      )
      process.exitCode = 1
    })
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) dispatch()
