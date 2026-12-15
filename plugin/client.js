window.__ModuleLoader__.load({
  id: 'dsh-synap',
  factory(require) {
    const R = require('react'),
      h = R.createElement
    const PANEL_ID = 'synap',
      NS = 'synap'
    const zh = {
      hits: '检索命中',
      extractions: '分析完成',
      panel: 'Synap',
      title: '我的知识',
      online: '已连接',
      offline: '离线 · 本地可用',
      sync: '立即同步',
      team: '个人知识',
      facts: '本机事实',
      enter: '搜索个人知识或本机事实',
      search: '搜索',
      privacy: '仅本地',
      privacyNote: '开启后已记录会话会保留为私密，新会话在关闭后可共享。',
      last: '上次同步',
      jobs: '等待分析',
      outbox: '待发送',
      recall: '会话召回',
      empty: '没有匹配的记录',
      localEmpty: '尚无匹配的本机记录',
      tip: '只显示此安装的记录，查重跳过的内容不计为推送。',
      localTip: '仅限本机查看。',
      inspect: '我的处理记录',
      problem: '有事件未能处理，请检查本地磁盘或重启插件。',
      busy: '正在读取…',
      error: '读取或处理失败，请刷新后重试',
      retry: '重试',
      never: '尚未同步',
      refresh: '刷新',
      clear: '清空',
      old: '历史观察，使用前请重新核对',
      lab: '我的验证',
      start: '授权记录本次对照',
      cancel: '丢弃本地记录',
      send: '确认仅提交抽象结果',
      note: '只在获准的隔离环境中操作。固定环境与目标，依次执行 A 基线、B 处理各两轮。按下方标记在同一会话中发起，每轮仅运行一次带完整目标的测试，完成后刷新。不会自动执行。',
      next: '下一轮消息须包含',
      supports: '处理组两次通过，支持复核',
      refutes: '原目标仍失败，建议暂停',
      inconclusive: '结果不稳定或目标不同，已停止',
      confirmTrial: '请确认本地对照已获授权且符合上述条件。',
      confirmSend: '请确认四轮仅改变计划中的单一因素，允许提交关系版本与结果方向。',
      overview: '个人知识概览',
      privateOnly: '仅存本机',
      view: '查看',
      pending: '待提取会话',
      sending: '待推送知识',
      personal: '已沉淀知识',
      sent: '已推送知识',
      a0: '等待分析',
      a1: '等待同步',
      a2: '本机有效方法',
      a3: '已获接收回执',
      clear0: '当前没有待提取会话',
      clear1: '当前没有待推送知识',
      clear2: '尚未沉淀可复用的方法',
      clear3: '暂无已确认的推送',
      tip0: '完成新的对话后，会自动筛选值得分析的内容。',
      tip1: '新方法通过本机检查与查重后，会自动排队推送。',
      tip2: '有对照和验证结果的对话更有助于提取方法。',
      tip3: '只统计已收到回执的个人提交，查重跳过的不计入。',
      ref: '验证编号与修订（ID@版本）',
      inbox_pending: '待复核',
      inbox_hold: '需人工复核',
      inbox_published: '已发布',
      inbox_rejected: '已驳回',
      inbox_merged: '已合并',
      inbox_banned: '已禁入',
      inbox_stale: '已失效',
      queued: '队列中',
      attempt: '重试次数',
      submitted: '提交时间',
      session: '会话',
      more: '仅显示最近 40 条',
      invalid: '验证编号格式不正确',
    }
    const en = {
      hits: 'Search hits',
      extractions: 'Analyzed',
      panel: 'Synap',
      title: 'My knowledge',
      online: 'Connected',
      offline: 'Offline · local only',
      sync: 'Sync now',
      team: 'My knowledge',
      facts: 'Local facts',
      enter: 'Search personal methods or facts',
      search: 'Search',
      privacy: 'Local only',
      privacyNote:
        'Existing recorded sessions remain private after turning this off. Sharing resumes for new sessions.',
      last: 'Last sync',
      jobs: 'Pending analysis',
      outbox: 'Outbox',
      recall: 'Recall',
      empty: 'No matching records',
      localEmpty: 'No matching records',
      tip: 'Only acknowledged submissions from this installation count. Duplicates are excluded.',
      localTip: 'Environment facts and evidence stay on this device.',
      inspect: 'My activity',
      problem: 'Some events could not be processed. Check local storage or reload the plugin.',
      busy: 'Loading…',
      error: 'Could not complete the action. Refresh to retry.',
      retry: 'Retry',
      never: 'Not synced yet',
      refresh: 'Refresh',
      clear: 'Clear',
      old: 'Past observation. Verify before use.',
      lab: 'My trials',
      start: 'Allow local recording',
      cancel: 'Discard local record',
      send: 'Submit abstract result',
      note: 'Use an authorized isolated environment. Hold inputs and targets fixed. Run A (control), B (treatment), A, B. Include the marker in the same conversation, run one test suite per turn, then refresh. Nothing runs automatically.',
      next: 'Include this in your next message',
      supports: 'Both treatments passed. Review required.',
      refutes: 'Target still fails. Suspend for review.',
      inconclusive: 'Inconclusive or different targets. Stopped.',
      confirmTrial: 'Is this isolated trial authorized and ready?',
      confirmSend: 'Only one factor changed. Send the version and abstract outcome?',
      overview: 'Personal knowledge overview',
      privateOnly: 'On this device',
      view: 'View',
      pending: 'Chats to process',
      sending: 'Waiting to send',
      personal: 'Methods saved',
      sent: 'Methods sent',
      a0: 'Queued for analysis',
      a1: 'Pending sync',
      a2: 'Active on this device',
      a3: 'Receipt confirmed',
      clear0: 'No pending conversations',
      clear1: 'Nothing waiting to send',
      clear2: 'No reusable methods yet',
      clear3: 'No confirmed uploads',
      tip0: 'New completed turns are screened automatically.',
      tip1: 'New eligible methods enter the queue after deduplication.',
      tip2: 'Try a controlled comparison and verify the result.',
      tip3: 'Only acknowledged contributions are counted.',
      ref: 'Trial reference (ID@revision)',
      inbox_pending: 'In review',
      inbox_hold: 'Manual review',
      inbox_published: 'Published',
      inbox_rejected: 'Rejected',
      inbox_merged: 'Merged',
      inbox_banned: 'Blocked',
      inbox_stale: 'Stale',
      queued: 'Queued',
      attempt: 'Retries',
      submitted: 'Submitted',
      session: 'Session',
      more: 'Latest 40 records only',
      invalid: 'Invalid trial reference',
    }
    function Icon({ size = 18, active = false } = {}) {
      return h(
        'svg',
        {
          width: size,
          height: size,
          viewBox: '0 0 24 24',
          stroke: 'currentColor',
          strokeWidth: active ? 2.1 : 1.7,
          fill: 'none',
          'aria-hidden': true,
        },
        h('circle', { cx: 5, cy: 12, r: 3 }),
        h('circle', { cx: 18, cy: 5, r: 3 }),
        h('circle', { cx: 18, cy: 19, r: 3 }),
        h('path', { d: 'M8 11 15 6M8 13l7 5M18 8v8' }),
      )
    }
    const css = `.synap{--accent:#11786b;--sub:var(--dsw-alias-label-secondary,#747d84);--stroke:color-mix(in srgb,currentColor 14%,transparent);height:100%;overflow:auto;container-type:inline-size;font:inherit;color:var(--dsw-alias-label-primary,inherit)}
 .synap *{box-sizing:border-box}.synap .synap-wrap{margin:0 auto;max-width:936px;padding:clamp(16px,5cqw,52px);font-size:14px;line-height:1.6}
 .synap header,.synap .synap-row{display:flex;align-items:center;gap:12px;flex-wrap:wrap}.synap h1{margin:0;font-size:24px;font-weight:630;letter-spacing:-.5px}
 .synap small,.synap time,.synap .synap-note{color:var(--sub);font-size:13px}.synap header{justify-content:space-between}.synap .synap-live{color:light-dark(#087565,#74d7b8)}
 .synap button,.synap select,.synap input{border:1px solid var(--stroke);border-radius:8px;background:transparent;color:inherit;min-height:34px;padding:5px 12px;font:inherit;max-width:100%}
 .synap button,.synap summary,.synap label{cursor:pointer}.synap button:hover,.synap summary:hover{background:color-mix(in srgb,currentColor 5%,transparent)}.synap button:disabled{opacity:.55;cursor:default}
 .synap :focus-visible{outline:2px solid #359e91;outline-offset:2px}.synap form{display:flex;gap:8px;margin:24px 0 15px}.synap form input{flex:1;min-width:0;height:42px}
 .synap form button{background:var(--accent);color:white;font-weight:600;border:0;padding-inline:20px}.synap form button:hover{background:#0b6358}
  .synap .synap-item{padding:14px 0;border-bottom:1px solid var(--stroke);overflow-wrap:anywhere}.synap summary{padding:5px 0}.synap .synap-item summary{font-weight:600;font-size:15px}
 .synap .synap-empty{padding:40px 12px;text-align:center}.synap .synap-empty p{margin:8px auto;max-width:420px}.synap .synap-method{border-left:2px solid #309b8e;padding:0 14px;margin:16px 0}
 .synap .synap-method p{margin:6px 0}.synap footer{margin-top:24px;padding-top:14px;border-top:1px solid var(--stroke)}.synap footer .synap-row{justify-content:space-between}
 .synap input[type=checkbox]{min-height:0;accent-color:#147e71}.synap label{display:inline-flex;gap:5px;align-items:center}.synap .synap-warn{color:light-dark(#a34915,#ffab78)}

 .synap .synap-controls{justify-content:space-between}.synap .synap-item small{margin-top:6px}.synap .synap-metrics{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:14px;margin:26px 0}
 .synap button.synap-stat{position:relative;isolation:isolate;display:flex;flex-direction:column;justify-content:space-between;align-items:stretch;gap:10px;min-width:0;min-height:159px;padding:19px 18px 15px;overflow:hidden;text-align:start;border:1px solid color-mix(in srgb,var(--tone) 17%,transparent);border-radius:15px;background:color-mix(in srgb,var(--tone) 6%,transparent);color:inherit}
 .synap .synap-stat-0{--tone:#0c765f}.synap .synap-stat-1{--tone:light-dark(#265fa0,#8ebff0)}.synap .synap-stat-2{--tone:light-dark(#a06019,#f5be81)}.synap .synap-stat-3{--tone:light-dark(#0a797b,#69d0c5)}
 .synap button.synap-stat[aria-selected=true]{background:#0b6456;color:#fff;border-color:#0b6456}
 .synap .synap-stat[aria-selected=true]:after{content:"";position:absolute;z-index:-1;top:42%;right:-48px;width:106px;height:106px;border-radius:50%;box-shadow:0 0 0 1px #98e7cc38,0 0 0 12px #0b6456,0 0 0 13px #98e7cc30,0 0 0 26px #0b6456,0 0 0 27px #98e7cc2a,0 0 0 40px #0b6456,0 0 0 41px #98e7cc20}
 .synap .synap-stat:hover:not(:disabled){border-color:var(--tone);box-shadow:0 3px 10px #143e3614}
 .synap .synap-stat[aria-selected=true]:hover:not(:disabled){background:#085a4e}
 .synap .synap-metric-top,.synap .synap-metric-foot{display:flex;align-items:center;gap:8px;line-height:1.4}
 .synap .synap-metric-top{font-size:14px;font-weight:600}.synap .synap-metric-top svg{color:var(--tone);flex:none}.synap .synap-stat[aria-selected=true] svg{color:#b8f6de}
 .synap .synap-metric-foot{justify-content:space-between;color:var(--sub);font-size:12px;overflow-wrap:anywhere}.synap .synap-metric-foot svg{flex:none}.synap .synap-stat[aria-selected=true] .synap-metric-foot{color:#d3f2ea}
 .synap .synap-stat strong{font:650 clamp(37px,5.4cqw,52px)/1.08 "Segoe UI Variable Display","Segoe UI",sans-serif;font-variant-numeric:tabular-nums;letter-spacing:-.048em;overflow-wrap:anywhere}
 .synap .synap-stat strong.synap-mid{font-size:clamp(26px,3.4cqw,36px)}.synap .synap-stat strong.synap-long{font-size:clamp(20px,2.55cqw,26px)}
 @container(max-width:760px){.synap .synap-metrics{grid-template-columns:repeat(2,minmax(0,1fr));gap:12px;margin:20px 0}.synap button.synap-stat{min-height:140px;padding:15px}}
 @container(max-width:460px){.synap .synap-metrics{gap:10px;margin:17px 0}.synap button.synap-stat{min-height:124px;padding:13px 12px;gap:7px}.synap .synap-metric-top{font-size:13px;gap:6px}.synap .synap-metric-foot{font-size:11px;gap:3px}.synap .synap-metric-top svg{width:17px}.synap .synap-stat strong.synap-long{font-size:19px}.synap form{margin-top:17px}}
 @container(max-width:430px){.synap h1{font-size:21px}.synap form button{padding-inline:13px}.synap header{gap:6px}.synap [role=tab] small{display:none}}`
    function apply(ctx) {
      ctx.effect(() => {
        ctx.locale.register(NS, { zh, en })
      }, 'synap: dictionaries')
      const t = ctx.locale.bind(NS)
      const tabs = ['pending', 'sending', 'personal', 'sent']
      function MetricIcon({ i }) {
        const d = [
          'M4 4h16v13H9l-5 4V4ZM8 9h8M8 13h5',
          'M5 15v5h14v-5M12 16V3m-6 6 6-6 6 6',
          'M3 7 12 2l9 5-9 5-9-5Zm0 5 9 5 9-5M3 17l9 5 9-5',
          'M21 12a9 9 0 1 1-9-9c2 0 3.5.5 5 1.5M8 11l4 4 9-10',
        ][i]
        return h(
          'svg',
          {
            width: 20,
            height: 20,
            viewBox: '0 0 24 24',
            fill: 'none',
            stroke: 'currentColor',
            strokeWidth: 1.7,
            strokeLinecap: 'round',
            strokeLinejoin: 'round',
            'aria-hidden': true,
          },
          h('path', { d }),
        )
      }
      function Metrics({ stats, tab, buttons, onPick, onKey }) {
        const numbers = tabs.map((k) => stats?.[k])
        const labels = tabs,
          notes = tabs.map((_, i) => t('a' + i))
        return h(
          'section',
          { className: 'synap-metrics', role: 'tablist', onKeyDown: onKey, 'aria-label': t('overview') },
          ...labels.map((k, i) => {
            const n = numbers[i] == null ? '—' : numbers[i].toLocaleString()
            return h(
              'button',
              {
                type: 'button',
                key: k,
                className: 'synap-stat synap-stat-' + i,
                role: 'tab',
                id: 'synap-' + k,
                ref: (el) => (buttons.current[i] = el),
                tabIndex: tab === i ? 0 : -1,
                'aria-selected': tab === i,
                'aria-controls': 'synap-results-' + k,
                'aria-label': t('view') + ' ' + t(k) + ' ' + n + ' · ' + notes[i],
                onClick: () => onPick(i),
              },
              h('span', { className: 'synap-metric-top' }, h(MetricIcon, { i }), t(k)),
              h('strong', { className: n.length > 8 ? 'synap-long' : n.length > 5 ? 'synap-mid' : '' }, n),
              h(
                'span',
                { className: 'synap-metric-foot' },
                notes[i],
                h(
                  'svg',
                  {
                    width: 15,
                    height: 15,
                    viewBox: '0 0 16 16',
                    fill: 'none',
                    stroke: 'currentColor',
                    strokeWidth: 1.6,
                    'aria-hidden': true,
                  },
                  h('path', { d: 'M3 13 13 3M4 3h9v9' }),
                ),
              ),
            )
          }),
        )
      }

      function Page() {
        const [tab, select] = R.useState(() => {
          const i = tabs.indexOf(sessionStorage.getItem('synap.tab'))
          return i < 0 ? 0 : i
        })
        const [q, edit] = R.useState(''),
          [state, set] = R.useState(null),
          [error, failed] = R.useState(false),
          [busy, wait] = R.useState(true)
        const [ref, reference] = R.useState(''),
          [invalid, mark] = R.useState(false)
        const buttons = R.useRef([]),
          inflight = R.useRef(null),
          last = R.useRef('')
        const load = R.useCallback(async (data, background = false) => {
          if (background && inflight.current) return
          inflight.current?.abort()
          const ctl = new AbortController()
          inflight.current = ctl
          if (!background) {
            wait(true)
            failed(false)
          }
          try {
            const call = async (a) => {
              const r = await fetch('/api/synap/local', {
                method: 'POST',
                signal: ctl.signal,
                headers: { 'Content-Type': 'application/json', 'x-synap-panel': '1' },
                body: JSON.stringify(a),
              })
              if (!r.ok) throw Error('unavailable')
              return r.json()
            }
            if (data.op === 'read') last.current = data.q
            let result = await call(data)
            if (data.op !== 'read' && last.current) result = await call({ op: 'read', q: last.current })
            if (!ctl.signal.aborted) {
              set(result)
              failed(false)
            }
          } catch {
            if (!ctl.signal.aborted) failed(true)
          } finally {
            if (!ctl.signal.aborted) {
              inflight.current = null
              wait(false)
            }
          }
        }, [])
        const refresh = () => load({ op: 'read', q: last.current })
        R.useEffect(() => {
          void refresh()
          const timer = setInterval(() => {
            if (!document.hidden) void load({ op: 'read', q: last.current }, true)
          }, 15000)
          return () => {
            clearInterval(timer)
            inflight.current?.abort()
          }
        }, [])
        const choose = (i) => {
          select(i)
          sessionStorage.setItem('synap.tab', tabs[i])
          buttons.current[i]?.focus()
          if (q || last.current) {
            edit('')
            void load({ op: 'read', q: '' })
          }
        }
        const onKey = (e) => {
          const i = { ArrowRight: (tab + 1) % 4, ArrowLeft: (tab + 3) % 4, Home: 0, End: 3 }[e.key]
          if (i !== undefined) {
            e.preventDefault()
            choose(i)
          }
        }
        const stats = state?.stats
        const lab = state?.trial
        const trialForm = () =>
          h(
            'details',
            null,
            h('summary', null, t('lab')),
            h('p', { className: 'synap-note' }, t('note')),
            lab
              ? h(
                  'div',
                  { className: 'synap-method' },
                  h('p', null, lab.id.slice(0, 8) + ' · ' + lab.count + '/4'),
                  h('p', null, lab.verdict ? t(lab.verdict) : t('next') + ' ' + lab.marker),
                  h(
                    'div',
                    { className: 'synap-row' },
                    h('button', { disabled: busy, onClick: refresh }, t('refresh')),
                    ['supports', 'refutes'].includes(lab.verdict) &&
                      h(
                        'button',
                        {
                          disabled: busy,
                          onClick: () =>
                            window.confirm(t('confirmSend')) &&
                            load({ op: 'consent', id: lab.id, revision: lab.revision }),
                        },
                        t('send'),
                      ),
                    h('button', { disabled: busy, onClick: () => load({ op: 'cancelTrial' }) }, t('cancel')),
                  ),
                )
              : h(
                  'div',
                  { className: 'synap-row' },
                  h('input', {
                    value: ref,
                    placeholder: t('ref'),
                    'aria-label': t('ref'),
                    onChange: (e) => {
                      reference(e.target.value)
                      mark(false)
                    },
                  }),
                  h(
                    'button',
                    {
                      disabled: busy || !ref,
                      onClick: () => {
                        const x = /^([a-f0-9-]{36})@([1-9]\d*)$/i.exec(ref.trim())
                        if (!x) {
                          mark(true)
                          return
                        }
                        if (window.confirm(t('confirmTrial')))
                          void load({ op: 'authorize', id: x[1], revision: +x[2] })
                      },
                    },
                    t('start'),
                  ),
                  invalid && h('span', { role: 'alert' }, t('invalid')),
                ),
          )
        const row = (item, index) => {
          const [title, ...lines] = item.text.split('\n')
          return h(
            lines.length ? 'details' : 'article',
            { className: 'synap-item', key: item.code || title + index },
            h(lines.length ? 'summary' : 'strong', null, title),
            lines.length > 0 &&
              h('div', { className: 'synap-method' }, ...lines.map((x, i) => h('p', { key: i }, x))),
            item.code &&
              h(
                'small',
                { className: 'synap-row' },
                h('span', null, (tab === 0 ? t('session') + ' ' : '') + item.code),
                item.created && h('time', null, new Date(item.created).toLocaleString()),
                tab === 0 &&
                  h('span', null, item.attempts ? t('attempt') + ' ' + item.attempts : t('queued')),
                item.state && h('span', null, t('inbox_' + item.state)),
              ),
          )
        }
        return h(
          'main',
          { className: 'synap' },
          h('style', null, css),
          h(
            'div',
            { className: 'synap-wrap' },
            h(
              'header',
              null,
              h('div', { className: 'synap-row' }, h(Icon, { size: 25 }), h('h1', null, t('title'))),
              h(
                'div',
                { className: 'synap-row' },
                state &&
                  h(
                    'small',
                    { className: state.online ? 'synap-live' : '' },
                    '● ' + t(state.online ? 'online' : 'offline'),
                  ),
                h('button', { disabled: busy, onClick: () => load({ op: 'sync' }) }, t('sync')),
              ),
            ),
            h(Metrics, { stats, tab, buttons, onPick: choose, onKey }),
            h(
              'div',
              { className: 'synap-row synap-controls' },
              h(
                'label',
                { title: t('privacyNote') },
                h('input', {
                  type: 'checkbox',
                  checked: !!state?.private,
                  disabled: busy || !state,
                  onChange: (e) => load({ op: 'private', enabled: e.target.checked }),
                }),
                t('privacy'),
              ),
              stats &&
                h(
                  'small',
                  null,
                  t('last') +
                    ' · ' +
                    (stats.lastSync ? new Date(+stats.lastSync).toLocaleString() : t('never')),
                ),
            ),
            state?.private && h('p', { className: 'synap-note' }, t('privacyNote')),
            h(
              'form',
              {
                onSubmit: (e) => {
                  e.preventDefault()
                  load({ op: 'read', q: q.trim() })
                },
              },
              h('input', {
                type: 'search',
                value: q,
                maxLength: 100,
                'aria-label': t('enter'),
                placeholder: t('enter'),
                onChange: (e) => {
                  edit(e.target.value)
                  if (!e.target.value && last.current) void load({ op: 'read', q: '' })
                },
              }),
              h('button', { disabled: busy }, t('search')),
            ),
            h(
              'div',
              { 'aria-live': 'polite' },
              error
                ? h(
                    'p',
                    { className: 'synap-warn', role: 'alert' },
                    t('error'),
                    ' ',
                    h('button', { onClick: refresh }, t('retry')),
                  )
                : busy
                  ? h('small', null, t('busy'))
                  : null,
            ),
            ...tabs.map((k, i) => {
              const rows = state?.[k] || []
              return h(
                'section',
                {
                  role: 'tabpanel',
                  key: k,
                  hidden: i !== tab,
                  id: 'synap-results-' + k,
                  'aria-labelledby': 'synap-' + k,
                  tabIndex: 0,
                },
                tab !== i || !state
                  ? null
                  : rows.length
                    ? h('div', null, rows.map(row), rows.length === 40 && h('small', null, t('more')))
                    : h(
                        'div',
                        { className: 'synap-empty' },
                        h('strong', null, t(last.current ? 'empty' : 'clear' + i)),
                        h('p', { className: 'synap-note' }, t('tip' + i)),
                      ),
              )
            }),
            stats &&
              h(
                'footer',
                null,
                state.problem && h('p', { className: 'synap-warn' }, t('problem')),
                h(
                  'details',
                  null,
                  h('summary', null, t('facts') + ' · ' + stats.facts),
                  h('small', null, t('localTip')),
                  state.local.length
                    ? state.local.map((r, i) =>
                        h(
                          'article',
                          { className: 'synap-item', key: i },
                          r.value,
                          h('br'),
                          h('time', null, new Date(r.observed).toLocaleString() + ' · ' + t('old')),
                        ),
                      )
                    : h('p', null, t('localEmpty')),
                ),
                h(
                  'details',
                  null,
                  h('summary', null, t('inspect')),
                  h(
                    'div',
                    { className: 'synap-row' },
                    h('span', null, t('extractions') + ' ' + (stats.counts.extractions || 0)),
                    h(
                      'span',
                      null,
                      t('hits') + ' ' + (stats.counts.hits || 0) + ' / ' + (stats.counts.searches || 0),
                    ),
                    h('span', null, t('recall') + ' ' + (stats.counts.recalls || 0)),
                    h('button', { disabled: busy, onClick: refresh }, t('refresh')),
                  ),
                  h('small', null, t('tip')),
                ),
                !state.private && trialForm(),
              ),
          ),
        )
      }
      ctx.slots.inject('main', () => ctx.slots.register({ name: 'main', key: PANEL_ID, locale: NS }, Page))
      ctx.slots.inject('sidebar.panellist', () =>
        ctx.slots.register(
          { name: 'sidebar.panellist', id: PANEL_ID, order: 41, locale: NS, label: () => t('panel') },
          Icon,
        ),
      )
    }
    return { inject: ['slots', 'locale', 'layout'], apply }
  },
})
