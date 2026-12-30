// Disposable, fictional inputs. The strings below are DSH tool events, never commands to run.
import { projection } from '../src/client/digest.ts'

const mgmt = (hostWwid = 'zz713', native = false, wire = 'lv103') =>
  [
    [
      'demoarr pool inspect --name trainingset',
      'list_pools',
      { name: 'trainingset' },
      { pool_id: 'pp421', free_gib: '200' },
    ],
    [
      'demoarr lun create --pool-id pp421 --size-gib 50',
      'create_lun',
      { pool_id: 'pp421', size_gib: '50' },
      { lun_id: 'lv103', wwid: 'zz713' },
    ],
    [
      'demoarr map add --lun-id ' + wire + ' --group gg904',
      'create_mapping',
      { lun_id: wire, group: 'gg904' },
      { map_id: 'mp251' },
    ],
    [
      'demoarr map inspect --map-id mp251',
      'list_mappings',
      { map_id: 'mp251' },
      { map_id: 'mp251', lun_id: wire, group: 'gg904' },
    ],
    ['demohost rescan --host hh805', 'update_devices', { host: 'hh805' }, { status: 'scanned' }],
    ['demohost devices --host hh805', 'list_devices', { host: 'hh805' }, { wwid: hostWwid, host: 'hh805' }],
  ].map(([command, name, args, fields]) =>
    native
      ? [name, args, { rows: [fields] }]
      : [
          'exec_command',
          { command },
          { status: 'completed', stdout: JSON.stringify(fields), stderr: '', exitCode: 0 },
        ],
  )
const simple = '配置一个 LUN，映射给指定访问组。主机侧读回的 WWID 必须和创建时一致，不一致就停止交付。'
const detail =
  '查存储池可用容量，足够才创建 LUN。用返回的卷标识映射到访问组，按映射标识读回核对卷和组。主机重新扫描，独立读回 WWID，与创建时不一致就停止交付。'
const recap = '已查询存储池，创建 LUN，映射给访问组，核对映射，主机重新扫描并读回 WWID。'
const narrative = '按工具读回核对。'
const shell = mgmt()
const swapped = structuredClone(shell)
;[swapped[3], swapped[4]] = [swapped[4], swapped[3]]
export const study = {
  t0: [['关机之后']],
  t1: [['关机之后，检查电源状态。']],
  t2: [['关机之后，核对 LUN 的映射和访问组是否一致。']],
  t3: [['关机之后，重新读取状态。关机之后，核对实际状态是否为关闭。']],
  t4: [['重启之前，先读取配置，核对参数是否一致。']],
  t5: [['配置完成后，重新读回 LUN，核对标识是否一致。']],
  t6: [['在「关机保护窗口」内核对写入次数，超过上限就停止。']],
  t7: [['关机之后，核对「烁帧闩」的实际状态和预期状态是否一致。']],
  ok: [[simple, shell, narrative]],
  wrong: [[simple, mgmt('zz999'), narrative]],
  rich: [[detail, shell, recap]],
  native: [[detail, mgmt('zz713', true), recap]],
  multi: [
    ['查存储池容量，够用才创建 LUN，保留返回的卷标识和 WWID。', shell.slice(0, 2), '创建结果见工具读回。'],
    ['用刚才的卷标识映射到访问组，按返回的映射标识读回核对卷和组。', shell.slice(2, 4), '映射结果见读回。'],
    ['让主机重新扫描，独立读回 WWID。和创建时不一致就停止交付。', shell.slice(4), '核对两次返回的标识。'],
  ],
}

const [goal, ops, reply] = study.ok[0]
const script = ops.map((x) => x[1].command).join('\n')
const stdout = ops.map((x) => x[2].stdout).join('\n')
Object.assign(study, {
  t8: [['下线以后，检查电源状态。']],
  t9: [['拷贝期间，检查电源状态。']],
  t10: [['烁帧闩，检查电源状态。']],
  batch: [
    [
      goal,
      [['exec_command', { command: script }, { status: 'completed', stdout, stderr: '', exitCode: 0 }]],
      reply,
    ],
  ],
  doc: [
    [
      goal,
      [],
      '建议按次序执行以下命令。未执行，结果待核验。\n' +
        String.fromCharCode(96).repeat(3) +
        '\n' +
        script +
        '\n' +
        String.fromCharCode(96).repeat(3),
    ],
  ],
  missing: [[goal, ops.slice(0, 5), reply]],
})
export function build(t, turn = 1, offset = 0) {
  const [goal, ops = [], answer] = t
  const events = []
  const push = (type, data) =>
    events.push({ type, data, seq: offset + events.length, time: Date.now() + events.length })
  const msg = (role, text) => ({ role, content: [{ type: 'text', text }] })
  push('turn/start', { turn })
  push('user/message', { ...msg('user', goal), source: { kind: 'user' } })
  ops.forEach(([name, args, body], step) => {
    const callId = 'demo' + turn + '-' + step
    push('tool/call', { turn, step, callId, name, arguments: args })
    push('tool/result', {
      turn,
      step,
      message: { ...msg('tool', JSON.stringify(body)), isError: false, toolCallId: callId },
    })
  })
  if (answer) push('assistant/message', { turn, message: msg('assistant', answer) })
  push('turn/end', { turn, reason: { kind: 'completed' } })
  return events
}
export function refs(d) {
  const map = new Map([...projection(d).hidden].map(([label, slot]) => [slot, label]))
  return Object.fromEntries((d.candidates ?? []).map((x) => [x.ref, map.get(x.token) ?? x.token]))
}
import { pipeline, goal as delivery } from './workflow-inputs.ts'
for (const mode of ['same', 'different', 'wire', 'order', 'missing', 'native']) {
  const ops = pipeline(mode, mode === 'native').map(([name, args, body]) => [
    name,
    args,
    name === 'exec_command'
      ? { status: 'completed', stdout: JSON.stringify(body), stderr: '', exitCode: 0 }
      : body,
  ])
  study['delivery-' + mode] = [[delivery, ops, reply]]
}
study.swapped = [[simple, swapped, narrative]]
study.misbound = [[simple, mgmt('zz713', false, 'lv909'), narrative]]
for (const tool of ['bash', 'pwsh']) {
  study[tool] = [[delivery, pipeline('same').map(([, args, result]) => [tool, args, result]), reply]]
}
