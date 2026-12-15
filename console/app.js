const by = (id) => document.getElementById(id)
const token = location.hash.slice(1) || sessionStorage.getItem('operator')
if (location.hash) {
  sessionStorage.setItem('operator', token)
  history.replaceState(null, '', '/')
}
let data,
  tab = 'pending',
  selection = '',
  busy = false,
  sequence = 0
const groups = { pending: '待复核', active: '已发布', reports: '反馈', hidden: '已隔离', links: '关系' }
const names = {
  pending: '待复核',
  hold: '需人工复核',
  active: '已发布',
  proposed: '待验证',
  blocked: '已暂停',
  stale: '已失效',
  hidden: '已隔离',
  requires: '硬依赖',
  parallel: '可并行',
  conflicts: '互斥',
  alternative: '替代',
  routes_to: '条件转向',
  verifies: '验证',
  normal: '常规',
  calibrated: '时钟校准',
  age: '时龄对照',
  entry: '入口',
  wrong: '错误',
  outdated: '过时',
  evidence_lost: '证据失效',
  missing_condition: '缺少前提',
  privacy: '隐私',
}
const word = (k) => names[k] ?? k
const node = (kind, text, cls) => {
  const el = document.createElement(kind)
  if (text != null) el.textContent = text
  if (cls) el.className = cls
  return el
}
const box = (cls, ...items) => {
  const div = node('div', null, cls)
  div.append(...items)
  return div
}
const btn = (text, fn, cls = '') => {
  const b = node('button', text, cls)
  b.onclick = () => {
    if (!busy) fn()
  }
  return b
}
const status = (s, err = false) => {
  by('status').textContent = s
  by('status').className = err ? 'error' : ''
}
async function api(command) {
  const r = await fetch('/operator', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Synap-Operator': token },
    body: JSON.stringify(command),
    signal: AbortSignal.timeout(14500),
  })
  if (!r.ok) throw Error('Operation unavailable')
  return (await r.json()).result
}
const idOf = (r) => r.request || r.id
const title = (r) =>
  r.card
    ? data.dictionary.problems[r.card.problem]
    : r.kind
      ? data.dictionary.problems[r.source] + ' → ' + data.dictionary.problems[r.target]
      : word(r.reason)
const time = (t) => new Date(t).toLocaleString('zh-CN', { hour12: false })
function showMetrics() {
  const s = data.stats
  const n = (o, k) => Number(o.find((r) => r.state === k)?.total || 0)
  const nums = [
    ['待复核', n(s.inbox, 'pending') + n(s.inbox, 'hold')],
    ['已发布方法', n(s.methods, 'active')],
    ['生效关系', n(s.relations, 'active')],
    ['规划命中 / 请求', s.planning.hits + ' / ' + s.planning.plans],
    ['语义索引', s.semantic.enabled ? s.semantic.indexed : '未启用'],
  ]
  by('stats').replaceChildren(...nums.map(([k, v]) => box('metric', node('span', k), node('b', v))))
  by('audit').replaceChildren(
    ...data.queue.latest.map((e) =>
      box(
        'row',
        node('span', e.event + ' · ' + e.actor),
        node('code', e.target.slice(0, 8) + ' / v' + e.rev),
        node('small', time(e.created)),
      ),
    ),
  )
}
function modal(title, items, action, label = '确认', danger = false) {
  const d = by('dialog')
  by('body').replaceChildren(node('h2', title), ...items)
  by('cancel').onclick = () => d.close()
  const go = by('confirm')
  go.textContent = label
  go.className = danger ? 'danger' : 'primary'
  go.onclick = () => {
    d.close()
    action()
  }
  d.showModal()
  by('cancel').focus()
}
async function run(command) {
  if (busy) return
  busy = true
  status('正在核验当前版本…')
  try {
    const result = await api(command)
    if (result === 'ignored' || result === 'stale') throw Error()
    await refresh('已处理，列表已更新')
  } catch {
    status('操作未确认。请刷新并核对版本、证据与依赖。', true)
  } finally {
    busy = false
  }
}
function ask(label, command, warning) {
  modal(
    label,
    [
      node('p', warning || '操作将记录到治理日志，请核对目标与修订。'),
      node('code', command.id || command.request || command.value.id),
    ],
    () => run(command),
    label,
    command.op === 'delete',
  )
}
function card(m) {
  const d = data.dictionary
  const content = box(
    'steps',
    node('p', '前提　' + m.preconditions.map((k) => d.conditions[k]).join('、')),
    node('p', '步骤　' + m.steps.map((k) => d.actions[k]).join(' → ')),
  )
  if (m.recovery)
    content.append(
      node(
        'p',
        m.recovery.ineffective
          ? '反例　曾尝试' + d.actions[m.recovery.ineffective] + '，原判据仍失败。仅适用于该对照。'
          : '反例　没有其他失败尝试的记录。',
      ),
    )
  for (const b of m.branches) content.append(node('p', d.observations[b.when] + ' → ' + d.actions[b.then]))
  content.append(node('p', '验证　' + d.verifications[m.verify]), node('p', '停止　' + d.stops[m.stop]))
  return content
}
async function historyOf(r) {
  const id = ++sequence
  const el = by('detail')
  try {
    const items = await api({ op: 'history', id: r.id })
    if (id !== sequence) return
    const block = box('history', node('h3', '历史修订'))
    el.querySelector('.history')?.remove()
    el.append(block)
    for (const h of items) {
      const section = node('details')
      section.append(node('summary', 'v' + h.rev + ' · ' + time(h.created) + ' · ' + h.actor), card(h.card))
      if (h.rev < r.rev)
        section.append(
          btn('基于此版恢复', () =>
            ask('恢复为新修订', { op: 'restore', id: r.id, revision: r.rev, from: h.rev }),
          ),
        )
      block.append(section)
    }
  } catch {
    status('历史读取失败，请刷新。', true)
  }
}
function detail(r) {
  sequence++
  const el = by('detail')
  el.replaceChildren()
  if (!r) {
    el.append(node('h2', '当前列表为空'), node('p', '切换队列或更换筛选词。', 'muted'))
    return
  }
  el.append(
    box('record', node('h2', title(r)), node('span', word(r.state || r.reason || tab), 'tag')),
    node('code', idOf(r) + (r.rev ? '  /  v' + r.rev : ''), 'muted'),
  )
  const group = box('actions')
  if (r.card) el.append(card(r.card))
  if (tab === 'pending') {
    if (r.base_id) el.append(node('p', '修订自 ' + r.base_id + ' / v' + r.base_rev))
    if (r.state === 'hold')
      el.append(node('p', '请独立核对重复、禁入范围与反例，无法确认时继续保留。', 'error'))
    for (const [op, t] of [
      ['reject', '驳回'],
      ['publish', '批准发布'],
    ])
      group.append(btn(t, () => ask(t, { op, request: r.request }), op === 'publish' ? 'primary' : ''))
  } else if (tab === 'links') {
    const d = data.dictionary
    el.append(
      node('h3', word(r.kind) + ' · ' + (d.observations[r.port] || word(r.port)) + ' · ' + word(r.scope)),
      node(
        'p',
        '本轮支持 ' +
          r.support +
          '　历史反例 ' +
          r.counter +
          '　' +
          (r.expired ? '已过期' : r.kind === 'requires' ? '随修订有效' : '截止 ' + r.expires.slice(0, 10)),
        'muted',
      ),
      node('h3', '来源 · v' + r.src_rev),
      card(r.origin),
      node('h3', '目标 · v' + r.dst_rev),
      card(r.destination),
    )
    if (['routes_to', 'verifies', 'parallel'].includes(r.kind))
      el.append(node('h3', '独立验证要求'), ...Object.values(r.experiment).map((x) => node('p', x)))
    const decide = (action, t, cls) =>
      btn(
        t,
        () =>
          ask(
            t,
            { op: 'decision', value: { action, id: r.id, revision: r.rev } },
            r.kind === 'requires' ? '依赖撤销会隔离受影响的派生方法。' : undefined,
          ),
        cls,
      )
    if (r.state !== 'blocked') group.append(decide('revoke', '撤销关系', 'danger'))
    if (r.state === 'blocked' || r.expired) group.append(decide('reopen', '重新提名'))
    else if (
      r.state === 'proposed' &&
      (+r.support || ['requires', 'alternative', 'conflicts'].includes(r.kind))
    )
      group.append(decide('approve', '批准关系', 'primary'))
  } else {
    group.append(btn('查看修订', () => historyOf(r)))
    if (tab === 'reports') el.append(node('p', time(r.created) + ' · 先核对反馈与对应修订。'))
    function govern(op, t, cls) {
      return btn(
        t,
        () =>
          ask(
            t,
            { op, id: r.id, revision: r.rev },
            op === 'delete'
              ? '永久清除正文与历史修订，禁入指纹将保留。此操作无法撤回。'
              : op === 'hide'
                ? '将暂停相关路径，并隔离依赖此方法的派生方法。'
                : undefined,
          ),
        cls,
      )
    }
    group.append(govern('delete', '永久删除', 'danger'))
    if (tab !== 'hidden') group.append(govern('hide', '隔离'))
    if (tab !== 'active') group.append(govern('keep', tab === 'hidden' ? '重新发布' : '保留方法', 'primary'))
  }
  el.append(group)
}
function list() {
  if (!data) return
  const filter = by('filter').value.trim().toLowerCase()
  const rows = data.queue[tab].filter((r) =>
    [title(r), idOf(r), r.kind, r.scope, r.state].join(' ').toLowerCase().includes(filter),
  )
  const current = rows.find((r) => idOf(r) === selection) || rows[0]
  by('tabs').replaceChildren(
    ...Object.entries(groups).map(([k, label]) => {
      const b = btn(label + ' ' + data.queue[k].length, () => {
        selection = ''
        tab = k
        by('filter').value = ''
        list()
      })
      b.setAttribute('aria-pressed', String(k === tab))
      return b
    }),
  )
  by('list').replaceChildren(
    ...rows.map((r) => {
      const b = btn(title(r), () => {
        selection = idOf(r)
        list()
      })
      b.append(
        node(
          'small',
          word(r.kind || r.state || r.reason || tab) +
            '　' +
            idOf(r).slice(0, 8) +
            (r.rev ? ' / v' + r.rev : ''),
        ),
      )
      b.setAttribute('aria-current', String(r === current))
      return b
    }),
  )
  if (!rows.length) by('list').append(node('p', '暂无匹配记录', 'empty'))
  detail(current)
}
async function refresh(message = '已刷新') {
  by('refresh').disabled = true
  try {
    data = await api({ op: 'dashboard' })
    showMetrics()
    list()
    status(message + ' · ' + new Date().toLocaleTimeString() + '　列表显示近期记录')
  } catch {
    status('未连接。请检查本机服务，并使用管理终端本次生成的链接重试。', true)
  } finally {
    by('refresh').disabled = false
  }
}
function select(label, items) {
  const el = node('select')
  for (const [k, v] of items) {
    const opt = node('option', v)
    opt.value = k
    el.append(opt)
  }
  const field = node('label', label)
  field.append(el)
  return { field, el }
}
by('new').onclick = () => {
  if (!data || busy) return
  const rows = data.queue.active
  if (rows.length < 2) {
    status('至少需要两条已发布的方法。', true)
    return
  }
  const options = rows.map((r, i) => [i, title(r) + ' · v' + r.rev + ' · ' + r.id.slice(0, 8)])
  const from = select('来源方法', options),
    to = select('目标方法', options)
  to.el.value = '1'
  const port = select('观察出口', [])
  const update = () => {
    const items = ['entry', ...rows[from.el.value].card.branches.map((x) => x.when)]
    port.el.replaceChildren(
      ...items.map((k) => {
        const o = node('option', data.dictionary.observations[k] || word(k))
        o.value = k
        return o
      }),
    )
  }
  from.el.onchange = update
  update()
  const choices = (label, keys) =>
    select(
      label,
      keys.map((k) => [k, word(k)]),
    )
  const kind = choices('关系', ['routes_to', 'verifies', 'requires', 'conflicts', 'parallel', 'alternative'])
  const scope = choices('适用范围', ['normal', 'calibrated', 'age'])
  const ref = (o) => ({ id: rows[o.el.value].id, revision: rows[o.el.value].rev })
  modal(
    '提出待审关系',
    [
      from.field,
      port.field,
      to.field,
      kind.field,
      scope.field,
      node('p', '硬依赖表示来源方法必须依赖目标方法。操作建议须经独立对照后才能批准。', 'muted'),
    ],
    () => {
      if (from.el.value === to.el.value) {
        status('两端必须是不同的方法。', true)
        return
      }
      tab = 'links'
      by('filter').value = ''
      selection = ''
      run({
        op: 'suggest',
        value: {
          from: ref(from),
          to: ref(to),
          port: port.el.value,
          kind: kind.el.value,
          scope: scope.el.value,
        },
      })
    },
    '提交复核',
  )
}
by('filter').oninput = list
by('refresh').onclick = () => refresh()
refresh()
