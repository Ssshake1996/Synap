window.__ModuleLoader__.load({
  id: 'dsh-synap',
  factory(require) {
    const R = require('react'),
      h = R.createElement
    const PANEL_ID = 'synap',
      NS = 'synap'
    const zh = {
      sxMine: '我的知识',
      sxGraph: '知识图谱',
      sxSearch: '搜索概念、方法和核验条件',
      sxFilter: '知识类型',
      sxAll: '全部类型',
      sxconcept: '概念',
      sxflow: '操作流程',
      sxFlowLink: '同轮操作',
      sxTimeline: '调用顺序',
      sxFlowInfo: '按本次观测排列。字段不同先停止，缺读回先补证。值相同仍需重新绑定对象并独立验收。',
      sxCompareOnly: '有字段差异，暂停核对',
      sxCheckPending: '待独立验收',
      sxPartial: '存在并行或不完整的观测，不能确定依赖',
      sxNoRead: '末步缺少可比读回，结果未知',
      sxBlockedStep: '存在失败或未确认步骤，停止推断',
      sxTurn: '轮次',
      sxArguments: '输入',
      sxReturns: '返回',
      sxFlowFeed: '候选传参',
      sxFlowCompare: '读回比对',
      sxFlowRepeat: '复用输入',
      sxFlowEcho: '回显核对',
      sxFlowsame: '相同',
      sxFlowdifferent: '不同',
      sxFlowunknown: '未知',
      sxFlowreturned: '已返回',
      sxFlowfailed: '调用失败',
      sxFlowopaque: '未展开',
      sxFlowJump: '查看来源步骤',
      sxPath: '步骤',
      sxDeps: '字段关系',
      sxFlowRule: '适用条件与核验',
      sxsameName: '同名线索，需核对含义',
      sxClues: '仅命名线索',
      sxExcluded: '历史误提已隔离',
      sxExcludedInfo: '已保留原始记录。问句、请求等不参与概念检索。可预览有依据的旧用法，补提其中的术语。',
      sxObserved: '从用法发现 · 尚无释义',
      sxField: '从工具字段发现 · 行数据仅供本机核对',
      sxMeaning: '有原文释义 · 待核对',
      sxLabelLocal: '术语仅本机可见',
      sxAction: '操作',
      sxTrace: '概念提取',
      sxTermProposed: '提出',
      sxRetained: '保留',
      sxDrop: '未通过',
      sxVisible: '当前可见',
      sxKnown: '团队已有',
      sxReplayPreview: '预览历史补提',
      sxReplayInfo:
        '仅补充本机概念，不重推历史。适用于证据未变的旧用法，每次最多 6 个会话轮次，占用日常提取额度。',
      sxReplayNone: '暂无可补提的旧用法，或本次提取额度不足。',
      sxReplayGo: '确认空闲时补提',
      sxQueued: '排队中',
      sxDone: '已补提',
      sxRetry: '未完成，可重新预览',
      sxFailed: '操作未完成，请重新预览。',
      sxAbort: '取消',
      sxusage: '用法',
      sxmethod: '方法',
      sxrule: '规则与声明',
      sxdecision: '决策',
      sxcounterexample: '反例',
      sxhypothesis: '假设',
      sxSource: '来源会话',
      sxReadings: '条记录',
      sxConceptCount: '个概念',
      sxSenseCount: '条释义',
      sxUseCount: '条用法',
      sxSourceCount: '个来源',
      sxOneSource: '个来源',
      sxOneUse: '条用法',
      sxOneSense: '条释义',
      sxOneConcept: '个概念',
      sxLastState: '最近来源',
      sxSenses: '同名记录',
      sxAmbiguity: '有多条释义，请按适用范围核对。图谱仅显示选中记录的关系。',
      sxMatchSource: '当前记录的来源',
      sxUsageOnly: '未给出释义',
      sxSelection: '当前记录',
      sxGraphOf: '查看图谱',
      sxShow: '查看详情',
      sxLink: '相关知识',
      sxNext: '沿关系查看',
      sxGoBack: '返回上一条',
      sxconditional: '适用条件',
      sxusageRole: '参与角色',
      sxTarget: '目标角色',
      sxTerm: '关联术语',
      sxTrigger: '需要核实',
      sxProvided: '可检查',
      sxIntent: '来自用户意图',
      sxStructure: '来自工具结构',
      sxRead: '来自目标读回',
      sxClaim: '声明内容',
      sxSummary: '提取摘要',
      sxWhen: '适用范围',
      sxCheck: '核验方法',
      sxGuard: '适用限制',
      sxProof: '证据来源',
      sxobserved: '有本轮观测',
      sxdeclared: '用户声明',
      sxpending: '待验证',
      sxqueued: '待推送',
      sxpublished: '已推送',
      sxexists: '团队已有',
      sxlocal: '本机留存',
      sxOnly: '仅在本机显示',
      sxCount: '条知识',
      sxCards: '选择知识',
      sxNone: '还没有沉淀知识',
      sxWaiting: '有会话正在等待提取，空闲时会自动处理。',
      sxDisabled: '自动提取已关闭。开启后会处理新完成的对话。',
      sxIdle: '完成一轮对话后，Synap 会在空闲时分析其中的操作和结果。',
      sxAnalyzed: '已分析的会话还没有形成可保留的知识。可在处理记录中查看原因。',
      sxHidden: '当前会话受保护，个人知识不可见。',
      sxJournal: '查看处理记录',
      sxLost: '这条知识已不可用，请重新选择。',
      sxNoRelations: '这条知识只有摘要，还没有可展示的关系。',
      sxFindRelated: '查找有关系的知识',
      sxConnected: '有关系的知识',
      sxNotYet: '还没有可绘制的关系',
      sxNoData: '有了明确的角色、引用或操作步骤，图谱会自动显示。',
      sxLabels: '本机实例',
      sxReveal: '查看本机称呼',
      sxHide: '隐藏称呼',
      sxUnknownName: '无法核对原会话，保留匿名位置。',
      sxAlias: '对象',
      sxUnbound: '仅根据本轮称呼配对，身份未核实',
      sxBound: '该次快照中已核对身份',
      sxRef: '引用概念',
      sxIn: '被引用',
      sxDefined: '释义',
      sxopposes: '反例提示',
      sxpossible: '候选衔接',
      sxrefers: '明确引用',
      sxnames: '术语用法',
      sxidentity: '对象身份',
      sxrelation: '对应关系',
      sxscope: '成员范围',
      sxversion: '版本',
      sxstate: '局部状态',
      sxoutcome: '实际结果',
      sxGiven: '已记录',
      sxProposed: '待验证关系',
      sxExplore: '选择节点查看依据',
      sxAdvice: '虚线表示待验证的关系，需逐项核实。',
      sxNoOrder: '只能作为核验线索，不能据此确定操作顺序。',
      sxPart: '操作步骤',
      sxPreview: '本机关系',
      sxRestart: '完全退出并重启 DSH 后即可查看知识图谱。',
      sxMode: '知识视图',
      sxBefore: '前提',
      sxStop: '停止条件',
      sxBranch: '观察分支',
      sxSeeAlso: '查看关联知识',
      all: '全部',
      network: '网络',
      location: '路径',
      software: '系统与版本',
      device: '设备',
      environment: '环境配置',
      findFact: '在本机事实中搜索',
      factsIntro: '设备、环境与配置，仅存本机',
      noFacts: '暂时没有本机事实',
      noFactsHint: '对话里明确说明的设备和环境信息会保存在这里。',
      found: '匹配',
      prev: '上一页',
      nextPage: '下一页',
      observed: '记录于',
      resetFilter: '清除筛选',
      stored: '提取',
      skipped: '跳过',
      duplicate: '查重',
      pushed: '推送',
      attention: '异常',
      journal: '实时提取和同步',
      scanSessions: '近期会话',
      scanTitle: '最近会话分析',
      scanBudget: '近 24 小时可用调用',
      oldTeam: '当前服务未启用待验证知识同步，候选已留在本机排队。请联系管理员升级团队服务。',
      scanNote: '处理记录仅本机可见。合规候选同步到团队库，标为待验证，由服务端巡检。',
      scanEmpty: '还没有可分析的完整对话',
      scanError: '部分历史读取失败，稍后自动重试。',
      scanRounds: '已分析轮次',
      scanSaved: '已记录',
      scan_done: '已处理',
      scan_retry: '待重试',
      scan_budget: '等待额度',
      scan_reading: '分析中',
      scan_queued: '排队中',
      why_handled: '本轮已由实时提取处理',
      scanEarlier: '此前轮次',
      why_stated: '本轮声明，待核对',
      why_uncertain: '假设，待验证',
      why_procedure: '可复用方法，待验证',
      why_test_passed: '本轮测试通过，仅记录观察',
      why_test_failed: '本轮测试失败，仅记录观察',
      why_readback_passed: '本轮回读符合预期，仅记录观察',
      why_readback_failed: '本轮回读与预期不符，仅记录观察',
      why_chatter: '寒暄，跳过',
      why_one_off: '一次性操作，跳过',
      why_insufficient: '证据不足，未沉淀',
      why_repeat: '重复内容，已跳过',
      why_unfinished: '本轮未完整结束',
      why_changed: '内容有替换，已跳过',
      why_paused: '暂停期间，已跳过',
      why_empty: '没有用户输入',
      why_limit: '达到近 24 小时上限',
      why_route: 'DSH 默认模型不可用',
      why_read: '暂时无法读取会话',
      why_model: '模型调用失败或返回格式异常',
      why_storage: '个人库写入失败，将自动重试',
      journalHint: '仅显示当前知识库最近 200 条本机记录，旧版仅保留累计统计。',
      journalEmpty: '暂无实时提取或同步记录',
      journalLead: '查看提取、查重和推送结果',
      localStats: '本机累计',
      rec_created: '已保存在个人知识库',
      rec_revised: '已根据新证据修订',
      rec_rechecked: '复验通过，重新排队推送',
      rec_insufficient: '对照证据不足，等待后续观察',
      rec_noMethod: '未发现新的可复用方法',
      rec_supported: '本次观察支持已有方法',
      rec_unchanged: '与本机已有方法相同',
      rec_exists: '团队库已有相同内容，未重复推送',
      rec_banned: '方法处于冷却期，本次未推送',
      rec_pending: '旧版提交，等待服务端处理',
      rec_hold: '旧版暂存，等待服务端处理',
      rec_published: '已在团队知识库发布',
      rec_merged: '已合并到已有方法',
      rec_rejected: '未通过服务端校验',
      rec_stale: '关联版本已失效',
      rec_withdrawn: '本机证据不足，已停止引用',
      rec_invalid: '提取结果未通过校验，已搁置',
      rec_retryModel: '模型调用未完成，将自动重试',
      rec_retryEvidence: '提取结果未通过校验，将自动重试',
      rec_retryStorage: '个人库写入失败，将自动重试',
      rec_syncUnavailable: '同步暂不可用，恢复后自动重试',
      rec_wrongLibrary: '知识库已变更，请重新测试连接',
      serviceSync: '知识同步',
      processEmpty: '后续的提取、跳过和推送会按时间记录。',
      labIntro: '记录四轮 A/B 对照，验证方法是否适用',
      labWait: '待验证',
      labActive: '进行中',
      labComplete: '已完成',
      labStopped: '已停止',
      labConfirm: '待提交',
      labQueued: '结果待同步',
      labReceived: '结果已提交',
      labExpired: '提交已失效',
      labA: '基线',
      labB: '处理',
      roundName: '第',
      roundDone: '已记录',
      roundNext: '下一轮',
      roundPending: '待记录',
      pass: '通过',
      fail: '未通过',
      noTrial: '从 MCP 的“验证假设”中取得编号，获授权后开始记录。',
      expires: '有效至',
      discardCheck: '确定丢弃本次对照记录吗？此操作无法撤回。',
      copy: '复制',
      copied: '已复制',
      copyError: '复制失败，请选中文字复制',
      midHint: '知识检索、组合规划与验证建议',
      sharing: '如需暂停提取，请在会话前关闭自动提取',
      legacyServer: '当前服务尚未启用直接发布，请升级团队服务。',
      idleModel: '空闲时使用 DSH 模型提取知识。',
      mcp_ready: '已就绪',
      mcp_failed: '发现失败',
      mcp_offline: '离线',
      mcp_checking: '正在发现',
      reloadTools: '重新发现',
      mcpOffline: '工具暂不可用。请检查当前团队服务和网络连接。',
      mcpMissing: '未能获取工具，请重新发现或检查服务版本。',
      mcpStale: '上次发现的工具，当前无法调用',
      toolCopy: '复制工具调用名',
      tool_scoped: '项目知识',
      use_scoped: '按项目、版本和术语查找团队声明与依赖',
      tool_search: '检索知识',
      use_search: '按问题和操作查找已发布方法',
      tool_get: '查看方法',
      use_get: '读取指定方法的有效版本',
      tool_related: '关联方法',
      use_related: '查看条件分支与备选路径',
      tool_plan: '组合规划',
      use_plan: '根据实际观察选择下一步',
      tool_hypotheses: '验证假设',
      use_hypotheses: '查找待验证的关系和对照方案',
      preconditions: '适用前提',
      steps: '操作步骤',
      branches: '观察与分支',
      counter: '反例边界',
      verify: '验证方法',
      stop: '停止条件',
      showSteps: '步',
      listHint: '搜索当前知识列表',
      lastSubmission: '上次提交',
      noMatch: '换个关键词或清除筛选后再试。',
      nextRetry: '下次重试',
      extractPaused: '自动提取已暂停',
      mutedFacts: '仅本机',
      whyLocal: '检查环境是否有变动，历史记录可能已过时。',
      settings: '团队服务',
      currentRoot: '当前服务',
      address: '服务地址',
      addressNote: '同一知识库的成员共享已发布方法。同步、MCP 和更新使用同一地址。',
      testServer: '测试连接',
      applyServer: '保存并应用',
      useDefault: '恢复默认',
      switchOnly: '只连接新库',
      transfer: '同步已有可共享方法',
      changed: '这是另一个知识库。原库的会话、待办和回执会保留，旧版受保护会话和本机事实不会复制。',
      firstShare: '首次接通会自动补推已有的可共享方法。',
      serviceFail: '未应用更改。请检查内网地址、证书和 Synap 服务版本，重新测试连接。',
      testOK: '知识服务可用',
      mismatch: '服务对应的知识库已变更。同步暂停，请测试连接后选择。',
      toolList: 'MCP 工具',
      toolHint: '当前会话未刷新工具时，请新开会话。',
      checkUpdate: '检查更新',
      update: '插件更新',
      u_unknown: '等待检查',
      u_unavailable: '未取得有效签名清单',
      u_unsigned: '安装包未配置信任公钥',
      u_manual: '请通过 DSH 插件管理安装',
      u_current: '已是当前版本',
      u_restart: '已安装，请重启 DSH 生效',
      restartPanel: '新版界面已安装。请保存工作并重启 DSH，启用新的提取和共享规则。',
      u_engine: '引擎已就绪，请重启 DSH 生效',
      u_cancelled: '安装已取消',
      u_overridden: '安装被本地配置覆盖',
      modelCalls: '模型调用',
      reused: '省去重复调用',
      invalidOutput: '无效结果已搁置',
      unavailableService: '不可用',
      checkLater: '未检测到',
      verifiedSave: '已应用',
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
      autoExtract: '自动提取知识',
      extractOn: '空闲时用 DSH 模型分析新旧会话的脱敏摘要。合规候选自动共享，标为待验证。',
      extractOff: '已暂停。保留原有任务，暂停期间的内容不会补提。',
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
      supports: '两次处理均通过，支持该假设',
      refutes: '处理后仍失败，不支持该假设',
      measured: '两组对照已完成',
      timed:
        '请固定输入、模型和预算。提交内容含对照编号、安装标识、四轮测试结果及每轮从发问到结束的耗时（毫秒）。',
      confirmTimed: '确认四轮只改变方案，独立验收一致，允许提交四轮耗时和结果？',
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
      a2: '本机当前可见',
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
      inbox_unverified: '待验证',
      inbox_pending: '旧版处理中',
      inbox_hold: '旧版处理中',
      inbox_published: '已发布',
      inbox_rejected: '已驳回',
      inbox_merged: '已合并',
      inbox_banned: '已移除',
      inbox_stale: '已失效',
      queued: '队列中',
      attempt: '重试次数',
      submitted: '提交时间',
      session: '会话',
      more: '仅显示最近 40 条',
      invalid: '验证编号格式不正确',
    }
    const en = {
      sxMine: 'My knowledge',
      sxGraph: 'Knowledge graph',
      sxSearch: 'Search concepts, methods and checks',
      sxFilter: 'Knowledge type',
      sxAll: 'All types',
      sxconcept: 'Concept',
      sxflow: 'Workflow',
      sxFlowLink: 'Same turn',
      sxTimeline: 'Call order',
      sxFlowInfo: 'Observed order. Stop on mismatch. Request missing observations. Even equal values need fresh binding and independent checks.',
      sxCompareOnly: 'Field mismatch · stop and check',
      sxCheckPending: 'Independent check required',
      sxPartial: 'Parallel or incomplete observations. Dependencies are uncertain.',
      sxNoRead: 'No comparable final readback. Outcome unknown.',
      sxBlockedStep: 'Failed or unconfirmed step. Stop and inspect.',
      sxTurn: 'Turn',
      sxArguments: 'Inputs',
      sxReturns: 'Outputs',
      sxFlowFeed: 'Possible input',
      sxFlowCompare: 'Compare',
      sxFlowRepeat: 'Reuse input',
      sxFlowEcho: 'Echo',
      sxFlowsame: 'Same',
      sxFlowdifferent: 'Different',
      sxFlowunknown: 'Unknown',
      sxFlowreturned: 'Returned',
      sxFlowfailed: 'Failed',
      sxFlowopaque: 'Opaque',
      sxFlowJump: 'Go to source step',
      sxPath: 'Steps',
      sxDeps: 'Links',
      sxFlowRule: 'Conditions and checks',
      sxsameName: 'Same spelling, verify meaning',
      sxClues: 'Name clues only',
      sxExcluded: 'Earlier labels excluded',
      sxExcludedInfo:
        'Original records are preserved. Questions and requests stay out of concept search. Preview eligible uses to recover their terms.',
      sxObserved: 'Discovered through use · No definition yet',
      sxField: 'Observed in a tool column · Rows stay on this device',
      sxMeaning: 'Source definition · Pending verification',
      sxLabelLocal: 'Term visible on this device only',
      sxAction: 'Operation',
      sxTrace: 'Concept extraction',
      sxTermProposed: 'Proposed',
      sxRetained: 'Kept',
      sxDrop: 'Rejected',
      sxVisible: 'Visible',
      sxKnown: 'Already shared',
      sxReplayPreview: 'Preview earlier checks',
      sxReplayInfo:
        'Add local concepts to up to 6 unchanged earlier checks. Uses the regular daily quota. No resubmission.',
      sxReplayNone: 'No eligible checks or remaining quota.',
      sxReplayGo: 'Confirm idle review',
      sxQueued: 'Queued',
      sxDone: 'Reviewed',
      sxRetry: 'Incomplete, preview again',
      sxFailed: 'Could not proceed. Preview again.',
      sxAbort: 'Cancel',
      sxusage: 'Usage',
      sxmethod: 'Method',
      sxrule: 'Rules & claims',
      sxdecision: 'Decision',
      sxcounterexample: 'Counterexample',
      sxhypothesis: 'Hypothesis',
      sxSource: 'Source session',
      sxReadings: 'records',
      sxConceptCount: 'concepts',
      sxSenseCount: 'definitions',
      sxUseCount: 'uses',
      sxSourceCount: 'sources',
      sxOneSource: 'source',
      sxOneUse: 'use',
      sxOneSense: 'definition',
      sxOneConcept: 'concept',
      sxLastState: 'Latest source',
      sxSenses: 'Records by name',
      sxAmbiguity: 'Multiple definitions. Check the scope. The graph follows the selected record.',
      sxMatchSource: 'Sources for this record',
      sxUsageOnly: 'Meaning unspecified',
      sxSelection: 'Selected record',
      sxGraphOf: 'View graph',
      sxShow: 'View details',
      sxLink: 'Related entries',
      sxNext: 'Explore connection',
      sxGoBack: 'Back',
      sxconditional: 'Condition',
      sxusageRole: 'Roles',
      sxTarget: 'Target role',
      sxTerm: 'Term',
      sxTrigger: 'Needs',
      sxProvided: 'Checks',
      sxIntent: 'User intent',
      sxStructure: 'Tool structure',
      sxRead: 'Targeted readback',
      sxClaim: 'Statement',
      sxSummary: 'Extracted summary',
      sxWhen: 'Scope',
      sxCheck: 'Check',
      sxGuard: 'Limit',
      sxProof: 'Basis',
      sxobserved: 'Observed in a turn',
      sxdeclared: 'User declaration',
      sxpending: 'Unverified',
      sxqueued: 'Queued',
      sxpublished: 'Pushed',
      sxexists: 'Already shared',
      sxlocal: 'Saved locally',
      sxOnly: 'Shown on this device only',
      sxCount: 'entries',
      sxCards: 'Select an entry',
      sxNone: 'No saved knowledge yet',
      sxWaiting: 'Sessions are waiting for idle extraction.',
      sxDisabled: 'Extraction is off. Enable it to process new turns.',
      sxIdle: 'Once a turn finishes, Synap will review its actions and results when idle.',
      sxAnalyzed: 'No eligible entries from the analyzed sessions. See processing history for details.',
      sxHidden: 'Knowledge is hidden in protected mode.',
      sxJournal: 'View processing history',
      sxLost: 'This entry is no longer available. Select another.',
      sxNoRelations: 'This entry has a summary only. No relationships to show yet.',
      sxFindRelated: 'Find connected entries',
      sxConnected: 'With relationships',
      sxNotYet: 'No relationships yet',
      sxNoData: 'The graph will appear when roles, references or steps are available.',
      sxLabels: 'Local instances',
      sxReveal: 'Show local names',
      sxHide: 'Hide names',
      sxUnknownName: 'Source unavailable or changed. Names remain hidden.',
      sxAlias: 'Object',
      sxUnbound: 'Paired by mention only. Identity unverified.',
      sxBound: 'Identity matched in that snapshot',
      sxRef: 'References',
      sxIn: 'Referenced by',
      sxDefined: 'Meaning',
      sxopposes: 'Counterexample',
      sxpossible: 'Possible link',
      sxrefers: 'Explicit reference',
      sxnames: 'Term usage',
      sxidentity: 'Identity',
      sxrelation: 'Relationship',
      sxscope: 'Membership',
      sxversion: 'Version',
      sxstate: 'Local state',
      sxoutcome: 'Outcome',
      sxGiven: 'Recorded',
      sxProposed: 'Tentative',
      sxExplore: 'Select a node for details',
      sxAdvice: 'Dashed connections require independent checks.',
      sxNoOrder: 'Check each item independently. No sequence has been established.',
      sxPart: 'Steps',
      sxPreview: 'Local relationships',
      sxRestart: 'Quit and restart DSH to load the knowledge graph.',
      sxMode: 'Knowledge view',
      sxBefore: 'Preconditions',
      sxStop: 'Stop condition',
      sxBranch: 'Branches',
      sxSeeAlso: 'View related entry',
      all: 'All',
      network: 'Network',
      location: 'Paths',
      software: 'Versions',
      device: 'Devices',
      environment: 'Environment',
      findFact: 'Search device facts',
      factsIntro: 'Device and environment details stay here',
      noFacts: 'No device facts yet',
      noFactsHint: 'Explicit device and environment details from chats appear here.',
      found: 'Matches',
      prev: 'Previous',
      nextPage: 'Next',
      observed: 'Recorded',
      resetFilter: 'Clear filters',
      stored: 'Extracted',
      skipped: 'Skipped',
      duplicate: 'Duplicate',
      pushed: 'Sent',
      attention: 'Issues',
      journal: 'Live extraction and sync',
      scanSessions: 'Recent chats',
      scanTitle: 'Recent session analysis',
      scanBudget: 'Calls left in 24h',
      oldTeam:
        'This service cannot sync unverified knowledge yet. Candidates stay queued locally. Ask the administrator to upgrade the service.',
      scanNote: 'Receipts stay local. Eligible candidates sync as unverified for server review.',
      scanEmpty: 'No complete conversations to analyze yet',
      scanError: 'Some history could not be read. Retrying later.',
      scanRounds: 'Turns analyzed',
      scanSaved: 'Saved',
      scan_done: 'Processed',
      scan_retry: 'Retry later',
      scan_budget: 'Budget hold',
      scan_reading: 'Analyzing',
      scan_queued: 'Queued',
      why_handled: 'Already handled live',
      scanEarlier: 'Earlier turns',
      why_stated: 'Declaration to check',
      why_uncertain: 'Unverified hypothesis',
      why_procedure: 'Unverified method',
      why_test_passed: 'Test passed, observation only',
      why_test_failed: 'Test failed, observation only',
      why_readback_passed: 'Readback matched, observation only',
      why_readback_failed: 'Readback differed, observation only',
      why_chatter: 'Small talk skipped',
      why_one_off: 'One-off request skipped',
      why_insufficient: 'Insufficient evidence',
      why_repeat: 'Duplicate skipped',
      why_unfinished: 'Unfinished turn',
      why_changed: 'Edited turn skipped',
      why_paused: 'Skipped during pause',
      why_empty: 'No user message',
      why_limit: '24-hour call limit',
      why_route: 'Default DSH model unavailable',
      why_read: 'Cannot read session yet',
      why_model: 'Model unavailable or invalid output',
      why_storage: 'Local database write failed. Will retry',
      journalHint: 'Shows up to 200 recent entries for this library. Earlier versions saved totals only.',
      journalEmpty: 'No live extraction or sync activity yet',
      journalLead: 'Review extraction, deduplication and delivery',
      localStats: 'Device totals',
      rec_created: 'Saved to your personal library',
      rec_revised: 'Revised with fresh evidence',
      rec_rechecked: 'Revalidated and queued again',
      rec_insufficient: 'Not enough evidence for a comparison yet',
      rec_noMethod: 'No new reusable method found',
      rec_supported: 'Observation supports an existing method',
      rec_unchanged: 'Matches an existing local method',
      rec_exists: 'Already in the team library. No duplicate upload',
      rec_banned: 'Cooling down. Not sent.',
      rec_pending: 'Legacy delivery pending on server',
      rec_hold: 'Legacy submission queued on server',
      rec_published: 'Published in the team library',
      rec_merged: 'Merged into an existing method',
      rec_rejected: 'Server validation failed',
      rec_stale: 'Referenced revision expired',
      rec_withdrawn: 'Insufficient local evidence. Local use stopped.',
      rec_invalid: 'Invalid extraction held for new evidence',
      rec_retryModel: 'Model call incomplete. Will retry',
      rec_retryEvidence: 'Validation failed. Will retry',
      rec_retryStorage: 'Local database write failed. Will retry',
      rec_syncUnavailable: 'Sync unavailable. Will retry when online',
      rec_wrongLibrary: 'Library changed. Test the connection again',
      serviceSync: 'Library sync',
      processEmpty: 'New extraction, skip and delivery events will appear here.',
      labIntro: 'Record four A/B trials to test a method',
      labWait: 'Ready',
      labActive: 'In progress',
      labComplete: 'Complete',
      labStopped: 'Stopped',
      labConfirm: 'Ready to submit',
      labQueued: 'Result queued',
      labReceived: 'Result submitted',
      labExpired: 'Submission expired',
      labA: 'Baseline',
      labB: 'Treatment',
      roundName: 'Round',
      roundDone: 'Recorded',
      roundNext: 'Next',
      roundPending: 'Waiting',
      pass: 'Passed',
      fail: 'Failed',
      noTrial: 'Get a reference from Test hypotheses and start only if authorized.',
      expires: 'Expires',
      discardCheck: 'Discard this trial record? This cannot be undone.',
      copy: 'Copy',
      copied: 'Copied',
      copyError: 'Select and copy manually',
      midHint: 'Search, planning and verification',
      sharing: 'To pause new extraction, turn it off before starting a session.',
      legacyServer: 'Upgrade the team server to enable direct publication.',
      idleModel: 'Extracts knowledge with the DSH model when idle.',
      mcp_ready: 'Ready',
      mcp_failed: 'Discovery failed',
      mcp_offline: 'Offline',
      mcp_checking: 'Discovering',
      reloadTools: 'Rediscover',
      mcpOffline: 'Tools unavailable. Check the team service and your connection.',
      mcpMissing: 'Could not load tools. Retry discovery or check the server version.',
      mcpStale: 'Last seen tools, currently unavailable',
      toolCopy: 'Copy full tool name',
      tool_scoped: 'Project knowledge',
      use_scoped: 'Look up concepts and dependencies by project and version',
      tool_search: 'Search methods',
      use_search: 'Find published methods by problem and action',
      tool_get: 'Read a method',
      use_get: 'Read the active revision of a method',
      tool_related: 'Related methods',
      use_related: 'Check branches and alternative paths',
      tool_plan: 'Plan across methods',
      use_plan: 'Choose a next step from observed results',
      tool_hypotheses: 'Test hypotheses',
      use_hypotheses: 'Find pending relationships and experiments',
      preconditions: 'Requirements',
      steps: 'Steps',
      branches: 'Observations and branches',
      counter: 'Counterexample',
      verify: 'Verification',
      stop: 'Stop when',
      showSteps: 'steps',
      listHint: 'Search the selected list',
      lastSubmission: 'Last submission',
      noMatch: 'Try another keyword or clear the filters.',
      nextRetry: 'Next retry',
      extractPaused: 'Auto-extraction paused',
      mutedFacts: 'Device only',
      whyLocal: 'Confirm the current environment before using an older observation.',
      settings: 'Team service',
      currentRoot: 'Connected address',
      address: 'Service address',
      addressNote: 'All members share published methods. Sync, MCP and updates use this address.',
      testServer: 'Test connection',
      applyServer: 'Save and apply',
      useDefault: 'Restore default',
      switchOnly: 'Connect only',
      transfer: 'Also share eligible methods',
      changed:
        'Different library. Existing sessions, pending work and receipts stay with the old library. Previously protected sessions and device facts stay local.',
      firstShare: 'On first connection eligible methods will be sent automatically.',
      serviceFail:
        'No change applied. Check the internal address, certificate and service version, then test again.',
      testOK: 'Service ready',
      mismatch: 'Library changed. Sync paused. Test the connection to continue.',
      toolList: 'MCP tools',
      toolHint: 'Start a new session if the current tool list has not refreshed.',
      checkUpdate: 'Check for updates',
      update: 'Plugin update',
      u_unknown: 'Waiting for check',
      u_unavailable: 'No valid signed manifest',
      u_unsigned: 'No pinned key',
      u_manual: 'Install via DSH plugin manager',
      u_current: 'Up to date',
      u_restart: 'Installed. Restart DSH to apply.',
      restartPanel:
        'The interface has been updated. Save your work and restart DSH to apply the new extraction and sharing rules.',
      u_engine: 'Engine ready. Restart DSH to apply.',
      u_cancelled: 'Installation cancelled',
      u_overridden: 'Overridden by local settings',
      modelCalls: 'Model calls',
      reused: 'Calls saved',
      invalidOutput: 'Invalid outputs held',
      unavailableService: 'Unavailable',
      checkLater: 'Not detected',
      verifiedSave: 'Applied',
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
      autoExtract: 'Auto-extract knowledge',
      extractOn: 'Uses DSH when idle on sanitized summaries. Eligible candidates are shared as unverified.',
      extractOff: 'Paused. Earlier tasks are saved. Content from the pause will be skipped.',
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
      supports: 'Both treatments passed. Supports the hypothesis.',
      refutes: 'Still failing after treatment. Hypothesis not supported.',
      measured: 'Two pairs measured',
      timed:
        'Fix inputs, model and budget. Submitting shares the comparison and installation IDs, four test outcomes and elapsed times from user message to turn end (ms).',
      confirmTimed:
        'Only the approach changed, with identical independent checks. Share four timings and outcomes?',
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
      inbox_unverified: 'Unverified',
      inbox_pending: 'Legacy queue',
      inbox_hold: 'Legacy queue',
      inbox_published: 'Published',
      inbox_rejected: 'Rejected',
      inbox_merged: 'Merged',
      inbox_banned: 'Removed',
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
 .synap .synap-auto{margin-top:16px;gap:4px 14px}.synap button.synap-switch{display:inline-flex;align-items:center;gap:9px;padding:4px 0;border:0;font-weight:600}.synap button.synap-switch:hover{background:transparent;color:light-dark(#087565,#74d7b8)}
 .synap .synap-switch::before{content:'';width:36px;height:21px;border-radius:20px;background:radial-gradient(circle at 10.5px 50%,white 7px,transparent 8px),#737c85}
 .synap .synap-switch[aria-checked=true]::before{background:radial-gradient(circle at 25.5px 50%,white 7px,transparent 8px),var(--accent)}
 .synap .synap-switch[aria-disabled=true]{opacity:.6;cursor:wait}.synap .synap-auto small{flex:1 1 235px}
 .synap .synap-service{margin:16px 0;padding:16px 18px;border:1px solid var(--stroke);border-radius:12px;overflow-wrap:anywhere;display:grid;gap:12px}
 .synap .synap-service label{display:grid;gap:6px;min-width:0;font-weight:550}.synap .synap-service input{width:100%;min-width:0;font:inherit;padding:9px 11px}
 .synap .synap-service .synap-main{background:var(--accent);color:white}.synap .synap-service p{margin:0;line-height:1.55}.synap .synap-service code{font-size:12px;user-select:text;white-space:normal}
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
 @container(max-width:430px){.synap h1{font-size:21px}.synap form button{padding-inline:13px}.synap header{gap:6px}.synap [role=tab] small{display:none}}
.synap{--sp-green:light-dark(#086a5b,#80e2cc);--sp-muted:light-dark(#606b76,#adb9c4);--sp-soft:color-mix(in srgb,currentColor 3%,transparent);--sp-rule:color-mix(in srgb,currentColor 10%,transparent);--sub:var(--dsw-alias-label-secondary,var(--sp-muted))}
.synap .synap-wrap{padding-block:clamp(20px,3.5cqw,38px) 56px}
.synap .synap-metrics{margin:21px 0}
.synap .synap-live{color:var(--sp-green)}
.synap .sp-row,.synap .sp-between,.synap .sp-pages,.synap .sp-link,.synap .sp-icon-btn{display:flex;align-items:center;gap:7px;flex-wrap:wrap}
.synap .sp-between{justify-content:space-between;gap:6px 12px}
.synap .sp-between>small{flex:1 1 180px}
.synap .sp-between>small+small{flex:none}
.synap svg{flex:none;vertical-align:middle}
.synap .sp-teal{--sp-ink:var(--sp-green)}
.synap .sp-blue{--sp-ink:light-dark(#2c60a4,#97c7ff)}
.synap .sp-gold{--sp-ink:light-dark(#94550f,#f3bf82)}
.synap .sp-red{--sp-ink:light-dark(#b23e2f,#ffafa3)}
.synap .sp-gray{--sp-ink:var(--sp-muted)}
.synap .sp-badge,.synap .sp-avatar{display:inline-flex;align-items:center;justify-content:center;gap:5px;flex:none;color:var(--sp-ink);background:color-mix(in srgb,var(--sp-ink) 9%,transparent)}
.synap .sp-avatar{width:39px;height:39px;border-radius:12px}
.synap .sp-badge{min-height:24px;border-radius:7px;padding:2px 9px;font-size:12px;line-height:1.45;font-weight:550;font-variant-numeric:tabular-nums}
.synap time,.synap code{font-variant-numeric:tabular-nums}
.synap time{font-size:12px;white-space:nowrap}
.synap .sp-fold,.synap .sp-method,.synap .sp-entry{overflow-wrap:anywhere;text-align:start}
.synap footer{margin-top:20px;padding:0;border:1px solid var(--stroke);border-radius:15px}
.synap .sp-fold+.sp-fold{border-top:1px solid var(--sp-rule)}
.synap button.sp-toggle{display:flex;align-items:center;gap:14px;text-align:start;width:100%;border:0;padding:15px 19px;background:transparent;border-radius:13px;min-height:75px}
.synap .sp-toggle:hover,.synap .sp-fold.is-open>.sp-toggle{background:var(--sp-soft)}
.synap .sp-fold.is-open>.sp-toggle{border-bottom-left-radius:0;border-bottom-right-radius:0}
.synap .sp-title{display:flex;flex:1;flex-direction:column;min-width:0;gap:1px;line-height:1.55}
.synap .sp-title strong{font-size:15px;font-weight:620}
.synap .sp-title small,.synap .sp-footnote{font-size:12.5px;color:var(--sp-muted)}
.synap .sp-chevron{color:var(--sp-muted);display:flex;align-items:center}
.synap .sp-toggle[aria-expanded=true] .sp-chevron,.synap details[open]>summary>svg:last-child{transform:rotate(180deg)}
.synap .sp-body{padding:16px 20px 20px;min-width:0}
.synap .sp-body[hidden]{display:none}
.synap .sp-body p{margin:4px 0 12px}
.synap .sp-find,.synap .sp-search{display:flex;align-items:center;gap:9px;flex:1 1 170px;padding-inline:12px;min-width:0;border:1px solid var(--stroke);border-radius:9px;cursor:text;color:var(--sp-muted)}
.synap .sp-find:focus-within,.synap .sp-search:focus-within{border-color:var(--sp-green);box-shadow:0 0 0 2px color-mix(in srgb,var(--sp-green) 13%,transparent)}
.synap .sp-find input,.synap .sp-search input{border:0;padding-inline:0;outline:none;width:100%;min-width:0;color:var(--dsw-alias-label-primary,CanvasText)}
.synap .sp-search input{height:39px}
.synap .sp-filters{display:flex;align-items:center;gap:5px;flex-wrap:wrap;margin:13px 0}
.synap .sp-filters button,.synap button.sp-link,.synap .sp-pages button{display:inline-flex;gap:6px;align-items:center;border:1px solid transparent;min-height:30px;padding:3px 10px;color:var(--sp-muted);font-size:13px}
.synap .sp-filters button[aria-pressed=true]{color:var(--sp-green);background:color-mix(in srgb,var(--sp-green) 10%,transparent);font-weight:600}
.synap .sp-filters button span{font-size:12px;font-variant-numeric:tabular-nums}
.synap button.sp-link,.synap .sp-pages button{color:var(--sp-green);font-weight:530}
.synap .sp-pages{justify-content:center;margin:13px 0 0;font-size:12px;color:var(--sp-muted)}
.synap .sp-fact,.synap .sp-events li{border-bottom:1px solid var(--sp-rule)}
.synap summary::-webkit-details-marker{display:none}
.synap .sp-fact>summary,.synap .sp-entry>summary,.synap .sp-entry>.sp-line,.synap .sp-events li{display:flex;align-items:center;gap:12px;list-style:none;padding:12px 4px}
.synap .sp-fact>summary>svg,.synap .sp-entry>summary>svg{color:var(--sp-muted)}
.synap .sp-value{overflow:hidden;white-space:nowrap;text-overflow:ellipsis;flex:1;min-width:0}
.synap .sp-fact-body{padding:10px 14px 12px;background:var(--sp-soft);border-radius:9px;user-select:text;margin-bottom:10px;white-space:pre-wrap;overflow-wrap:anywhere}
.synap .sp-fact-body small{display:block;margin-top:7px}
.synap .sp-totals{display:grid;grid-template-columns:repeat(6,minmax(0,1fr));background:var(--sp-soft);padding:14px 8px;gap:15px 0;border-radius:10px;margin:8px 0 20px}
.synap .sp-totals>div{display:flex;flex-direction:column;gap:4px;align-items:center;text-align:center;padding:0 5px}
.synap .sp-totals>div+div{border-inline-start:1px solid var(--sp-rule)}
.synap .sp-totals strong{font:620 23px/1.2 'Segoe UI',sans-serif;letter-spacing:-.03em}
.synap .sp-totals small,.synap .sp-events small{display:block;font-size:12px}
.synap .sp-totals strong small{display:inline;font-weight:400;font-size:14px}
.synap .sp-events,.synap .sp-method ol,.synap .sp-method ul,.synap .sp-rounds{list-style:none;margin:0;padding:0}
.synap .sp-events li>div{flex:1;min-width:0}
.synap .sp-events li strong{font-weight:570}
.synap .sp-footnote{display:block;margin-top:13px}
.synap .sp-entry{border-bottom:1px solid var(--sp-rule)}
.synap .sp-entry>summary,.synap .sp-entry>.sp-line{padding:13px 8px;gap:11px}
.synap .sp-entry[open]>summary{color:var(--sp-green)}
.synap .sp-meta{display:flex;flex-wrap:wrap;align-items:center;gap:3px 12px;font-size:12px;color:var(--sp-muted)}
.synap .sp-meta code{font-size:12px}
.synap .sp-method{padding:4px 15px 18px 58px;display:grid;gap:16px}
.synap .sp-part h4,.synap .sp-subhead{font-size:13px;font-weight:600;margin:0 0 6px;color:var(--sp-muted)}
.synap .sp-condition{border-radius:6px;background:var(--sp-soft);padding:4px 9px;font-size:13px}
.synap .sp-method li{display:flex;align-items:baseline;gap:9px;margin-top:6px}
.synap .sp-method li b{display:inline-grid;place-items:center;min-width:21px;background:color-mix(in srgb,var(--sp-green) 9%,transparent);color:var(--sp-green);border-radius:50%;font-size:12px;line-height:21px}
.synap .sp-method li svg{color:var(--sp-green);align-self:start;margin-top:3px}
.synap .sp-outcomes,.synap .sp-tools{display:grid;gap:10px;grid-template-columns:repeat(2,minmax(0,1fr))}
.synap .sp-verify,.synap .sp-boundary{background:color-mix(in srgb,var(--ink) 6%,transparent);border-radius:9px;padding:11px 13px;--ink:var(--sp-green)}
.synap .sp-boundary{--ink:light-dark(#91500a,#f7be7e)}
.synap .sp-verify h4,.synap .sp-boundary h4{color:var(--ink)}
.synap .sp-rounds{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:8px;margin:12px 0 16px}
.synap .sp-rounds li{border-radius:9px;padding:10px 12px;border:1px solid var(--stroke);display:flex;flex-direction:column;gap:4px}
.synap .sp-rounds strong span{font-family:'Segoe UI',sans-serif;margin-right:2px}
.synap .sp-rounds .done{border-color:transparent;background:var(--sp-soft)}
.synap .sp-rounds .now{border-color:var(--sp-green);background:color-mix(in srgb,var(--sp-green) 6%,transparent);color:var(--sp-green)}
.synap .sp-rounds .done svg{color:var(--sp-green);margin-right:5px}
.synap .sp-rounds .failed svg{color:light-dark(#b04335,#ff9a8c)}
.synap .sp-start{margin-top:14px}
.synap .sp-start input{min-width:0;flex:1 1 260px}
.synap .sp-start [role=alert]{flex-basis:100%;color:light-dark(#b23e2f,#ffafa3)}
.synap .sp-marker{margin:12px 0;padding:12px;border-radius:8px;background:var(--sp-soft)}
.synap .sp-marker code,.synap .sp-tool code{user-select:all}
.synap .sp-body button.synap-main,.synap .synap-service button.synap-main{background:var(--accent);color:#fff;border-color:transparent}
.synap .synap-main:hover{filter:brightness(.93)}
.synap .synap-service{gap:14px;padding:18px}
.synap .synap-service>.sp-fold{border:1px solid var(--sp-rule);border-radius:12px}
.synap .synap-service .sp-toggle{padding:12px 14px;min-height:68px}
.synap .synap-service .sp-body{padding:10px 14px 14px}
.synap .sp-tools{margin-top:10px}
.synap .sp-tool{border:1px solid var(--sp-rule);border-radius:10px;padding:12px 13px 8px;display:flex;gap:4px;flex-direction:column}
.synap .sp-tool .sp-row>svg{color:var(--sp-green)}
.synap .sp-tool .sp-between{gap:3px;flex-wrap:nowrap;margin-top:auto}
.synap .sp-tool code{color:var(--sp-muted);font-size:11.5px;line-height:1.4;word-break:break-all}
.synap .sp-copy button{border:none;padding:3px;min-height:28px;width:28px;display:inline-grid;place-items:center;color:var(--sp-green)}
.synap .sp-copy{display:inline-flex;align-items:center;gap:2px;flex:none}
.synap .sp-copy small{max-width:85px;font-size:11px}
.synap form{margin:18px 0 10px}
.synap .synap-empty{padding:27px 12px;display:flex;align-items:center;text-align:left;gap:14px;justify-content:center;border-radius:12px}
.synap .synap-empty>svg{color:var(--sp-muted)}
.synap .synap-empty p{margin:3px 0}
.synap .synap-empty strong{font-weight:580}
.synap .sp-tools:empty{display:none}
@container(max-width:800px){.synap .sp-totals{grid-template-columns:repeat(3,minmax(0,1fr))}.synap .sp-totals>div:nth-child(4){border-inline-start:0}.synap .sp-tools{grid-template-columns:minmax(0,1fr)}}
@container(max-width:600px){
.synap .sp-method{padding:5px 0 17px}.synap .sp-outcomes{grid-template-columns:minmax(0,1fr)}.synap .sp-rounds{grid-template-columns:1fr 1fr}
.synap .synap-empty{flex-wrap:wrap;gap:7px;text-align:center;padding:20px 5px}
.synap .synap-service{padding:12px;gap:10px}.synap .synap-service .sp-body{padding:10px}.synap button.sp-toggle,.synap .synap-service .sp-toggle{padding:14px 12px;gap:10px}
.synap .sp-avatar{width:32px;height:32px;border-radius:10px}.synap .sp-avatar>svg{width:18px}
.synap .sp-body{padding:12px}.synap .sp-title strong{font-size:14px}.synap .sp-title small{font-size:12px}
.synap .sp-badge{font-size:11.5px;padding:2px 6px}.synap .sp-entry>summary,.synap .sp-entry>.sp-line{padding-inline:2px;gap:7px}
.synap .sp-events li{display:grid;grid-template-columns:auto minmax(0,1fr);gap:2px 9px}.synap .sp-events time{grid-column:2}
.synap .sp-fact>summary{display:grid;grid-template-columns:auto minmax(0,1fr) auto;gap:2px 8px}.synap .sp-fact summary time{grid-column:2}.synap .sp-fact summary>svg{grid-column:3;grid-row:1/3}
.synap .sp-filters{gap:4px 2px}.synap .sp-filters button{padding-inline:7px}.synap .sp-between{gap:5px}.synap .sp-rounds li{padding:8px}
.synap .sp-title small{line-height:1.45}.synap .sp-entry .sp-avatar{display:none}
.synap .sp-toggle{display:grid!important;grid-template-columns:auto minmax(0,1fr) auto auto;align-items:center}
.synap .sp-toggle .sp-title{display:contents}.synap .sp-toggle .sp-avatar{grid-row:1/3}.synap .sp-toggle .sp-title small{grid-column:2/4;grid-row:2}.synap .sp-toggle .sp-chevron{grid-row:1/3;grid-column:4}
.synap button.sp-toggle,.synap .synap-service .sp-toggle{row-gap:4px;column-gap:8px}
}
@container(max-width:370px){.synap .sp-toggle .sp-avatar{display:none}.synap .sp-toggle .sp-title strong{grid-column:2}.synap .sp-toggle{grid-template-columns:0 minmax(0,1fr) auto auto!important}.synap .sp-toggle .sp-title small{font-size:11.5px}.synap .sp-toggle .sp-badge svg{display:none}.synap .sp-empty{flex-wrap:wrap}}
.synap .synap-wrap{max-width:1220px;padding-inline:clamp(15px,3.8cqw,46px)}
.synap .synap-metrics{margin-block:19px 12px}
.synap .synap-controls{margin-block:10px 19px}
.synap .sx-nav,.synap .sx-button,.synap .sx-chip,.synap .sx-tags,.synap .sx-between,.synap .sx-meta,.synap .sx-filters,.synap .sx-selected,.synap .sx-pair{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.synap .sx-nav{border-bottom:1px solid var(--stroke);gap:22px;margin:6px 0 16px}
.synap .sx-nav button.sx-button{display:inline-flex;align-items:center;gap:7px;min-height:40px;padding:5px 2px 10px;border:none;border-radius:0;color:var(--sub);font-weight:600}
.synap .sx-nav button[aria-pressed=true]{box-shadow:0 2px var(--sp-green);color:var(--sp-green)}
.synap .sx-nav button:hover{color:var(--sp-green);background:none}
.synap .sx-explorer{min-width:0;margin-bottom:24px}
.synap .sx-explorer h2{font-size:clamp(17px,2.2cqw,22px);line-height:1.45;letter-spacing:-.02em;font-weight:620;margin:14px 0 7px;text-wrap:pretty}
.synap .sx-filters{margin-bottom:14px;gap:10px}
.synap .sx-filters select{font-size:13px;height:39px;max-width:42%;background-color:var(--dsw-alias-background-base,Canvas)}
.synap .sx-search{display:flex;align-items:center;flex:1 1 155px;min-width:0;border:1px solid var(--stroke);border-radius:9px;padding-left:12px;color:var(--sub)}
.synap .sx-search input{height:37px;min-width:0;width:100%;border:0;padding:6px 10px;background:none;font-size:13px}
.synap .sx-search:focus-within{border-color:var(--sp-green)}
.synap .sx-between,.synap .sx-selected{justify-content:space-between}
.synap .sx-work{display:grid;grid-template-columns:clamp(215px,27cqw,310px) minmax(0,1fr);gap:18px;align-items:start;min-height:250px}
.synap .sx-rail{min-width:0}
.synap .sx-choices{display:grid;gap:7px;max-height:558px;overflow:auto;scrollbar-width:thin;padding:3px;margin:-3px}
.synap button.sx-item{display:grid;text-align:start;line-height:1.45;gap:6px;border:1px solid var(--stroke);padding:13px 14px;border-radius:12px;width:100%;min-width:0}
.synap button.sx-item[aria-pressed=true]{border-color:color-mix(in srgb,var(--sp-green) 56%,transparent);background:color-mix(in srgb,var(--sp-green) 7%,transparent)}
.synap .sx-item small{font-size:11px;font-variant-numeric:tabular-nums}
.synap .sx-item strong,.synap .sx-preview,.synap .sx-node b{display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden;overflow-wrap:anywhere;min-width:0}
.synap .sx-item strong{font-weight:600}
.synap .sx-item .sx-preview{color:var(--sub);font-size:12px;-webkit-line-clamp:1}
.synap .sx-content{container:sxView / inline-size;min-width:0;border:1px solid var(--stroke);border-radius:14px;overflow-wrap:anywhere;padding:clamp(14px,2cqw,24px);scroll-margin:14px}
.synap button.sx-button,.synap button.sx-back{gap:6px;font-size:13px;font-weight:550;color:var(--sp-green);min-height:31px}
.synap button.sx-back{border:0;padding-inline:0;margin-bottom:8px}
.synap .sx-chip{font-size:12px;line-height:1.6;gap:5px;color:var(--leaf);font-weight:600}
.synap .sx-audit{margin:8px 0 16px;padding:10px 12px;border:1px solid var(--sp-rule);border-radius:10px;line-height:1.6;font-size:13px}
.synap .sx-audit summary{cursor:pointer;font-weight:600}
.synap .sx-audit .sp-totals{margin-top:10px}
.synap .sx-audit p{margin:8px 0}
.synap .sx-excluded{padding:8px 10px;border-left:3px solid currentColor;background:color-mix(in srgb,currentColor 4%,transparent)}
.synap .sx-replay{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-top:10px}
.synap .sx-concept,.synap .sx-decision{--leaf:light-dark(#3d5fa7,#abcaff)}
.synap .sx-method,.synap .sx-rule{--leaf:light-dark(#84531e,#edc08d)}
.synap .sx-usage{--leaf:var(--sp-green)}
.synap .sx-hypothesis{--leaf:light-dark(#764491,#deb1fa)}
.synap .sx-counterexample{--leaf:light-dark(#ae4133,#ffae9d)}
.synap .sx-meta,.synap .sx-meta time{font-size:12px;color:var(--sub);gap:4px 16px;line-height:1.55}
.synap .sx-readings{display:grid;gap:6px;margin:8px 0 14px}
.synap .sx-readings>small{color:var(--sub);line-height:1.55;font-size:12px}
.synap .sx-readings .sx-tags{font-size:13px;color:var(--sub);font-variant-numeric:tabular-nums;gap:3px 14px;margin-bottom:2px}
.synap button.sx-reading{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:6px 12px;text-align:start;align-items:center;line-height:1.45;border-radius:9px;border:1px solid var(--stroke);padding:8px 11px;min-width:0}
.synap .sx-reading>span{display:flex;gap:4px 10px;flex-wrap:wrap;align-items:baseline;min-width:0}
.synap .sx-reading b{font-weight:560;font-size:13px;overflow-wrap:anywhere}
.synap .sx-reading small{font-size:12px;color:var(--sub)}
.synap button.sx-reading[aria-pressed=true]{color:var(--sp-green);border-color:color-mix(in srgb,var(--sp-green) 54%,transparent);background:color-mix(in srgb,var(--sp-green) 7%,transparent)}
.synap .sx-reading[aria-pressed=true]>small{color:var(--sp-green)}
.synap .sx-current{display:flex;align-items:center;gap:9px;flex-wrap:wrap;font-size:13px;margin:0 0 7px}
@container sxView (width < 350px){.synap button.sx-reading{grid-template-columns:minmax(0,1fr);gap:2px}.synap .sx-reading>span{display:grid;gap:2px}}
.synap .sx-fields{border-top:1px solid var(--sp-rule);padding-top:5px;margin-top:16px}
.synap .sx-fields dl,.synap .sx-fields dd{margin:0}
.synap .sx-field{display:grid;grid-template-columns:minmax(84px,25%) minmax(0,1fr);gap:12px;padding:12px 0;line-height:1.6}
.synap .sx-field+.sx-field{border-top:1px solid var(--sp-rule)}
.synap .sx-field dt{display:flex;gap:6px;align-items:baseline;color:var(--sub);font-size:13px}
.synap .sx-fields .sp-method{padding:12px 0}
.synap .sx-plain{padding:14px 0 6px;font-size:15px}
.synap .sx-links,.synap .sx-pairs{display:grid;gap:9px;padding-top:15px;margin-top:13px;border-top:1px solid var(--sp-rule)}
.synap .sx-links button{display:flex;align-items:center;gap:9px;font-size:13px;padding:9px 12px;text-align:start}
.synap .sx-links button>span{flex:1}
.synap .sx-links button small{font-size:12px;color:var(--sp-green)}
.synap .sx-pairs strong{display:inline-flex;gap:7px;align-items:center}
.synap .sx-pair{font-size:13px}
.synap .sx-pair span{background:var(--sp-soft);border:1px solid var(--sp-rule);border-radius:7px;padding:5px 12px}
.synap .sx-pairs small,.synap .sx-links small,.synap .sx-selected small{font-size:12px}
.synap .sx-plot{margin-top:18px;border:1px solid var(--sp-rule);border-radius:12px;overflow:hidden}
.synap div.sx-flow{margin-top:16px;overflow-wrap:anywhere;font-size:13px}
.synap .sx-flow small{color:var(--sub);font-size:12px}
.synap .sx-flow ol{list-style:none;margin:14px 0;padding:0}
.synap .sx-flow li{position:relative;padding:0 0 14px 36px}
.synap .sx-flow li:not(:last-child):before{content:'';position:absolute;top:28px;bottom:0;left:13px;width:1px;background:var(--stroke)}
.synap .sx-flow-index{position:absolute;top:0;left:0;width:27px;height:27px;display:grid;place-items:center;border-radius:50%;background:color-mix(in srgb,var(--sp-green) 12%,transparent);color:var(--sp-green);font-weight:700}
.synap .sx-flow section{display:grid;gap:6px;padding:12px 14px;border:1px solid var(--stroke);border-radius:12px;min-width:0}
.synap .sx-flow li:focus{outline:none}
.synap .sx-flow li:focus section{outline:2px solid var(--sp-green)}
.synap .sx-flow code{display:block;color:inherit;font-size:13px;white-space:pre-wrap;word-break:break-word;min-width:0}
.synap .sx-flow .sx-warn{color:light-dark(#a33817,#ffaf8a);font-weight:600}
.synap .sx-flow-links{display:flex;flex-wrap:wrap;gap:6px}
.synap .sx-flow button{display:flex;align-items:center;gap:6px;flex-wrap:wrap;color:var(--sp-green);font-size:12px;min-width:0;max-width:100%;background:color-mix(in srgb,currentColor 6%,transparent);border:1px solid transparent;border-radius:7px;padding:5px 8px;cursor:pointer}
.synap .sx-flow button:hover,.synap .sx-flow button:focus-visible{outline:1px solid currentColor}
.synap .sx-flow .sx-flow-note{margin-top:10px;padding:12px;border-radius:10px;background:color-mix(in srgb,var(--sp-green) 6%,transparent)}
.synap .sx-legend{padding:11px 14px;font-size:13px;font-weight:550;border-bottom:1px solid var(--sp-rule)}
.synap .sx-legend>span,.synap .sx-legend small{display:inline-flex;align-items:center;gap:7px}
.synap .sx-legend small{font-size:12px;font-weight:400}
.synap .sx-solid,.synap .sx-dashed{width:18px;border-top:2px solid var(--sub)}.synap .sx-dashed{border-top-style:dashed}
.synap .sx-canvas{position:relative;background-color:light-dark(#f7faf9,#181f20);background-image:radial-gradient(color-mix(in srgb,currentColor 11%,transparent) .8px, transparent .9px);background-size:15px 15px}
.synap .sx-canvas>svg{position:absolute;inset:0;width:100%;height:100%;color:light-dark(#8ca39f,#718784)}
.synap .sx-canvas .is-active{color:var(--sp-green)}
.synap .sx-canvas .sx-node,.synap .sx-edge{position:absolute;transform:translate(-50%,-50%)}
.synap button.sx-node{border:1px solid color-mix(in srgb,var(--leaf) 34%,transparent);background:light-dark(#fff,#242b2e);border-radius:11px;line-height:1.45;display:grid;gap:5px;align-content:center;text-align:start;min-width:0;box-shadow:0 2px 4px #13384708,0 6px 15px #13384706;padding:10px 11px}
.synap .sx-canvas .sx-node{width:25.2%;min-height:76px}
.synap .sx-node span{display:flex;align-items:center;gap:5px;color:var(--leaf);font-size:11px;white-space:nowrap;text-overflow:ellipsis;overflow:hidden}
.synap .sx-node b{font-size:13px;line-height:1.4;font-weight:600}
.synap .sx-node:hover,.synap .sx-node[aria-pressed=true]{border-color:var(--leaf);box-shadow:0 0 0 3px color-mix(in srgb,var(--leaf) 10%,transparent)}
.synap button.sx-core{background:light-dark(#0b6456,#174e45);color:#fff;border-color:#106451;--leaf:#cbfbec}
.synap .sx-canvas .sx-core{width:23.6%}
.synap .sx-core b{font-size:15px}
.synap .sx-edge{font-size:11px;line-height:1.25;color:light-dark(#496763,#bcd4cd);max-width:10.2%;padding:3px 4px;overflow:hidden;text-align:center;overflow-wrap:anywhere;border-radius:5px;background:light-dark(#f7faf9,#181f20);display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2}
.synap .sx-selected{border-top:1px solid var(--sp-rule);font-size:13px;padding:12px 15px;line-height:1.55}
.synap .sx-selected>div{flex:1 1 185px}
.synap .sx-selected strong{color:var(--sp-green);font-size:12px}
.synap .sx-selected p{margin:3px 0}
.synap .sx-tree{display:none}
.synap .sx-explorer .synap-empty{padding:26px 16px;border:1px dashed var(--stroke);border-radius:12px;background:var(--sp-soft)}
.synap .sx-explorer .synap-empty button{margin:13px auto 0}
@container (max-width:785px){
.synap .sx-work{grid-template-columns:minmax(0,1fr);gap:16px}
.synap .sx-choices{grid-auto-flow:column;grid-auto-columns:minmax(184px,46%);scroll-snap-type:x proximity}
.synap .sx-item{scroll-snap-align:start}
.synap .sx-rail .sp-pages{margin-top:10px}
.synap .sx-filters small{display:none}
}
@container sxView (max-width:505px){
.synap .sx-canvas{display:none}
.synap .sx-tree{display:grid;gap:8px;padding:14px;background:var(--sp-soft)}
.synap .sx-tree>div{display:grid;grid-template-columns:30% minmax(0,1fr);align-items:center;gap:8px}
.synap .sx-tree small{font-size:11px;color:var(--sp-green);padding:4px 0 4px 8px;border-left:2px solid var(--sp-green)}
.synap .sx-tree .sx-tentative small{border-left-style:dashed}
.synap .sx-tree .sx-core{width:100%}
.synap .sx-field{gap:3px;grid-template-columns:minmax(0,1fr)}
.synap .sx-node b{font-size:12px}
}
`
    const glyphs = {
      graph:
        'M12 3a3 3 0 1 1 0 6 3 3 0 0 1 0-6ZM5 15a3 3 0 1 1 0 6 3 3 0 0 1 0-6ZM19 15a3 3 0 1 1 0 6 3 3 0 0 1 0-6ZM10.5 8.5 6.5 15.5 M13.5 8.5 17.5 15.5M8 18H16',
      facts: 'M3 5h18v12H3z M8 21h8 M12 17v4 M7 9h6 M7 13h3',
      inspect: 'M3 11a9 9 0 1 1 2 7 M3 5v6h6 M12 7v5l3 2',
      lab: 'M9 3h6 M10 3v6l-6 10a1.4 1.4 0 0 0 1.2 2h13.6a1.4 1.4 0 0 0 1.2-2L14 9V3 M8 13h8 M10 17h.01 M14 18h.01',
      mcp: 'M9 7V3m6 4V3M6 7h12v4a6 6 0 0 1-12 0zM12 17v4M4 7h16',
      chevron: 'm6 9 6 6 6-6',
      lock: 'M6 10h12v10H6z M8 10V7a4 4 0 1 1 8 0v3',
      search: 'M17 10.5a6.5 6.5 0 1 1-13 0 6.5 6.5 0 1 1 13 0zm-2 5L21 21',
      get: 'M4 4h5a3 3 0 0 1 3 3v14a3 3 0 0 0-3-3H4z M20 4h-5a3 3 0 0 0-3 3v14a3 3 0 0 1 3-3h5z',
      related:
        'M7 6v9c0 2 1 3 3 3h4 M7 9h7 M17 6a3 3 0 1 1 0 6 3 3 0 1 1 0-6 M17 15a3 3 0 1 1 0 6 3 3 0 1 1 0-6 M7 2a2 2 0 1 1 0 4 2 2 0 1 1 0-4',
      plan: 'M3 4h6v6H3z M15 14h6v6h-6z M9 7h6q3 0 3 3v4 M6 10v4q0 3 3 3h6',
      scoped: 'M4 4h16v12H4z M8 20h8 M12 16v4 M8 8h8 M8 12h4',
      hypotheses: 'M9 17h6c0-4 4-4 4-9a7 7 0 0 0-14 0c0 5 4 5 4 9z M10 21h4',
      copy: 'M8 8h12v13H8z M5 16H3V3h12v2',
      check: 'm4 12 5 5L20 6',
      cross: 'M5 5l14 14M5 19 19 5',
      sync: 'M4 10a8 8 0 0 1 14-4l2 3m0-5v5h-5 M20 14a8 8 0 0 1-14 4l-2-3m0 5v-5h5',
      empty: 'M4 8l3-4h10l3 4v11H4z M4 12h5l1 2h4l1-2h5',
      warn: 'M12 4 2 20h20zM12 10v4m0 3v.1',
      settings:
        'M3 7h4m4 0h10M3 17h10m4 0h4 M7 7a2 2 0 1 1 4 0 2 2 0 1 1-4 0M13 17a2 2 0 1 1 4 0 2 2 0 1 1-4 0',
    }
    const ic = (name, size = 17) =>
      h(
        'svg',
        {
          'aria-hidden': true,
          viewBox: '0 0 24 24',
          width: size,
          height: size,
          stroke: 'currentColor',
          strokeWidth: 1.7,
          fill: 'none',
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
        },
        h('path', { d: glyphs[name] }),
      )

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

      const badge = (tone, label, icon) =>
        h('span', { className: 'sp-badge sp-' + tone }, icon && ic(icon, 13), label)
      const stamp = (n) =>
        n
          ? h(
              'time',
              { dateTime: new Date(n).toISOString(), title: new Date(n).toLocaleString() },
              new Date(n).toLocaleString(undefined, {
                year: 'numeric',
                month: '2-digit',
                day: '2-digit',
                hour: '2-digit',
                minute: '2-digit',
                hour12: false,
              }),
            )
          : null
      const empty = (title, note, action) =>
        h(
          'div',
          { className: 'synap-empty' },
          ic('empty', 24),
          h('div', null, h('strong', null, t(title)), note && h('p', { className: 'synap-note' }, t(note))),
          action,
        )
      function Fold({ id, icon, title, subtitle, tone, status, children, toggleRef }) {
        const [open, setOpen] = R.useState(() => sessionStorage.getItem('synap.open.' + id) === '1')
        const body = 'synap-fold-' + id
        return h(
          'section',
          { className: 'sp-fold' + (open ? ' is-open' : '') },
          h(
            'button',
            {
              type: 'button',
              className: 'sp-toggle',
              ref: toggleRef,
              id: body + '-title',
              'aria-expanded': open,
              'aria-controls': body,
              onClick: () => {
                sessionStorage.setItem('synap.open.' + id, open ? '0' : '1')
                setOpen(!open)
              },
            },
            h('span', { className: 'sp-avatar sp-' + tone }, ic(icon, 21)),
            h('span', { className: 'sp-title' }, h('strong', null, title), h('small', null, subtitle)),
            status,
            h('span', { className: 'sp-chevron' }, ic('chevron', 17)),
          ),
          h(
            'div',
            {
              className: 'sp-body',
              id: body,
              hidden: !open,
              role: 'region',
              'aria-labelledby': body + '-title',
            },
            open && children,
          ),
        )
      }
      function Copy({ value, label }) {
        const [msg, show] = R.useState('')
        R.useEffect(() => {
          if (!msg) return
          const timer = setTimeout(() => show(''), 2500)
          return () => clearTimeout(timer)
        }, [msg])
        const name = label || t('copy')
        return h(
          'span',
          { className: 'sp-copy' },
          h(
            'button',
            {
              type: 'button',
              title: name + ' · ' + value,
              'aria-label': name + ' ' + value,
              onClick: async () => {
                try {
                  await navigator.clipboard.writeText(value)
                  show('copied')
                } catch {
                  show('copyError')
                }
              },
            },
            ic(msg === 'copied' ? 'check' : 'copy', 15),
          ),
          msg && h('small', { role: 'status' }, t(msg)),
        )
      }
      function filters(keys, current, pick, counts) {
        return h(
          'div',
          { className: 'sp-filters' },
          keys.map((k) =>
            h(
              'button',
              { type: 'button', key: k, 'aria-pressed': k === current, onClick: () => pick(k) },
              t(k),
              counts && h('span', null, counts[k] || 0),
            ),
          ),
        )
      }
      function Pages({ total, size, page, onChange }) {
        if (total <= size) return null
        const last = Math.ceil(total / size)
        return h(
          'div',
          { className: 'sp-pages' },
          h('button', { type: 'button', disabled: page === 0, onClick: () => onChange(page - 1) }, t('prev')),
          h('span', { 'aria-live': 'polite' }, page + 1 + ' / ' + last),
          h(
            'button',
            { type: 'button', disabled: page >= last - 1, onClick: () => onChange(page + 1) },
            t('nextPage'),
          ),
        )
      }
      function Facts({ snapshot }) {
        const [term, search] = R.useState(''),
          [group, pick] = R.useState('all'),
          [page, go] = R.useState(0),
          [data, save] = R.useState(null),
          [error, fail] = R.useState(false),
          [retry, again] = R.useState(0)
        const key = JSON.stringify([term.trim(), group, page])
        R.useEffect(() => {
          const ctl = new AbortController()
          fail(false)
          const timer = setTimeout(
            async () => {
              try {
                const result = await fetch('/api/synap/local', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json', 'x-synap-panel': '1' },
                  body: JSON.stringify({ op: 'facts', q: term.trim(), group, page }),
                  signal: ctl.signal,
                })
                if (!result.ok) throw Error()
                const view = await result.json()
                if (!ctl.signal.aborted) {
                  save({ ...view, key })
                  if (page !== view.page) go(view.page)
                }
              } catch {
                if (!ctl.signal.aborted) fail(true)
              }
            },
            term ? 170 : 0,
          )
          return () => {
            clearTimeout(timer)
            ctl.abort()
          }
        }, [key, snapshot, retry])
        const reset = () => {
          go(0)
          search('')
          pick('all')
        }
        if (!snapshot.stats.facts) return empty('noFacts', 'noFactsHint')
        const ready = data?.key === key
        return h(
          R.Fragment,
          null,
          h(
            'div',
            { className: 'sp-row' },
            h(
              'label',
              { className: 'sp-find' },
              ic('search'),
              h('input', {
                type: 'search',
                value: term,
                placeholder: t('findFact'),
                'aria-label': t('findFact'),
                maxLength: 100,
                onChange: (e) => {
                  search(e.target.value)
                  go(0)
                },
              }),
            ),
            badge('teal', t('mutedFacts'), 'lock'),
          ),
          filters(['all', 'network', 'location', 'software', 'device', 'environment'], group, (k) => {
            pick(k)
            go(0)
          }),
          error
            ? h(
                'div',
                { role: 'alert', className: 'synap-warn' },
                t('error'),
                ' ',
                h('button', { onClick: () => again(retry + 1) }, t('retry')),
              )
            : !ready
              ? h('small', { role: 'status' }, t('busy'))
              : !data.total
                ? empty('localEmpty', 'noMatch', h('button', { onClick: reset }, t('resetFilter')))
                : h(
                    R.Fragment,
                    null,
                    h(
                      'div',
                      { className: 'sp-between' },
                      h('small', null, t('whyLocal')),
                      h('small', { role: 'status' }, t('found') + ' ' + data.total),
                    ),
                    data.items.map((row) =>
                      h(
                        'details',
                        { key: row.n, className: 'sp-fact' },
                        h(
                          'summary',
                          null,
                          badge('blue', t(row.category)),
                          h('span', { className: 'sp-value' }, row.value),
                          stamp(row.observed),
                          ic('chevron', 16),
                        ),
                        h(
                          'div',
                          { className: 'sp-fact-body' },
                          h('div', null, row.value),
                          h(
                            'small',
                            null,
                            t('observed') + ' · ',
                            stamp(row.observed),
                            ' · ',
                            t('privateOnly'),
                          ),
                        ),
                      ),
                    ),
                    h(Pages, { total: data.total, page: data.page, size: data.size, onChange: go }),
                  ),
        )
      }
      const logTone = { stored: 'teal', skipped: 'gray', duplicate: 'gold', pushed: 'blue', attention: 'red' }
      function Discovery({ stats, refresh }) {
        const [preview, setPreview] = R.useState(null)
        const [waiting, setWait] = R.useState(false)
        const task = R.useRef(null)
        R.useEffect(() => () => task.current?.abort(), [])
        const request = async () => {
          task.current?.abort()
          const controller = (task.current = new AbortController())
          setWait(true)
          try {
            const result = await localRead(
              preview?.ticket ? { op: 'queueReplay', ticket: preview.ticket } : { op: 'previewReplay' },
              controller.signal,
            )
            if (controller.signal.aborted) return
            if (preview?.ticket) {
              setPreview(null)
              refresh()
            } else setPreview(result)
          } catch {
            if (!controller.signal.aborted) setPreview({ error: true })
          } finally {
            if (!controller.signal.aborted) setWait(false)
          }
        }
        return h(
          'details',
          { className: 'sx-audit' },
          h('summary', null, t('sxTrace'), ' · ', t('sxVisible'), ' ', stats.visible),
          h(
            'div',
            { className: 'sp-totals' },
            [
              ['sxTermProposed', 'proposed'],
              ['sxRetained', 'kept'],
              ['sxDrop', 'invalid'],
              ['sxKnown', 'known'],
              ['sxClues', 'clues'],
            ].map(([key, name]) =>
              h('div', { key }, h('small', null, t(key)), h('strong', null, stats[name])),
            ),
          ),
          stats.excluded > 0 &&
            h(
              'p',
              { className: 'sx-excluded' },
              h('strong', null, t('sxExcluded'), ' · ', stats.excluded),
              ' ',
              t('sxExcludedInfo'),
            ),
          h('p', null, t('sxReplayInfo')),
          h(
            'small',
            null,
            t('sxQueued'),
            ' ',
            stats.queued,
            ' · ',
            t('sxDone'),
            ' ',
            stats.completed,
            ' · ',
            t('sxRetry'),
            ' ',
            stats.failed,
          ),
          h(
            'div',
            { className: 'sx-replay' },
            sxButton(
              preview?.ticket ? t('sxReplayGo') + ' · ' + preview.count : t('sxReplayPreview'),
              'inspect',
              request,
              { disabled: waiting || stats.queued > 0 },
            ),
            preview?.ticket && sxButton(t('sxAbort'), null, () => setPreview(null), { disabled: waiting }),
            preview &&
              !preview.ticket &&
              h('small', { role: 'status' }, t(preview.error ? 'sxFailed' : 'sxReplayNone')),
          ),
        )
      }
      function Analysis({ history, refresh }) {
        const [page, go] = R.useState(0)
        const { rows, remaining, allowance, scan } = history
        const start = Math.max(0, Math.min(page, Math.ceil(rows.length / 5) - 1))
        return h(
          R.Fragment,
          null,
          h(
            'div',
            { className: 'sp-between' },
            h('strong', { className: 'sp-subhead' }, t('scanTitle')),
            h('small', null, t('scanBudget') + ' ' + remaining + ' / ' + allowance),
          ),
          history.discovery && h(Discovery, { stats: history.discovery, refresh }),
          scan?.endsWith('_error') && h('small', { role: 'status' }, t('scanError')),
          !rows.length
            ? h('small', { className: 'sp-footnote' }, t('scanEmpty'))
            : h(
                'ol',
                { className: 'sp-events' },
                rows.slice(start * 5, start * 5 + 5).map((r) =>
                  h(
                    'li',
                    { key: r.code },
                    badge(
                      r.state === 'done'
                        ? 'teal'
                        : r.state === 'retry'
                          ? 'red'
                          : r.state === 'budget'
                            ? 'gold'
                            : 'blue',
                      t('scan_' + r.state),
                    ),
                    h(
                      'div',
                      null,
                      h(
                        'strong',
                        null,
                        r.code +
                          ' · ' +
                          t('scanRounds') +
                          ' ' +
                          r.processed +
                          ' · ' +
                          t('scanSaved') +
                          ' ' +
                          r.saved,
                      ),
                      r.reason && h('small', null, t('why_' + r.reason)),
                      r.recent?.length > 1 &&
                        h(
                          'details',
                          null,
                          h('summary', null, t('scanEarlier')),
                          r.recent
                            .slice(r.state === 'done' ? 1 : 0)
                            .map((v, i) => h('small', { key: i }, t('why_' + v))),
                        ),
                    ),
                    stamp(r.updated),
                  ),
                ),
              ),
          h(Pages, { total: rows.length, size: 5, page: start, onChange: go }),
          h('small', { className: 'sp-footnote' }, t('scanNote')),
        )
      }
      function Journal({ activity, counts, refresh, busy, history }) {
        const [kind, pick] = R.useState('all'),
          [page, go] = R.useState(0)
        const totals = { all: activity.length }
        for (const item of activity) totals[item.kind] = (totals[item.kind] || 0) + 1
        const rows = activity.filter((r) => kind === 'all' || r.kind === kind)
        const start = Math.max(0, Math.min(page, Math.ceil(rows.length / 8) - 1))
        return h(
          R.Fragment,
          null,
          h(
            'div',
            { className: 'sp-between' },
            h('small', null, t('localStats')),
            h(
              'button',
              { className: 'sp-link', disabled: busy, onClick: refresh },
              ic('sync', 15),
              t('refresh'),
            ),
          ),
          h(
            'div',
            { className: 'sp-totals' },
            ['extractions', 'hits', 'recall', 'modelCalls', 'reused', 'invalidOutput'].map((k) =>
              h(
                'div',
                { key: k },
                h('small', null, t(k)),
                h(
                  'strong',
                  null,
                  (counts[k === 'recall' ? 'recalls' : k] || 0).toLocaleString(),
                  k === 'hits' && h('small', null, ' / ' + (counts.searches || 0).toLocaleString()),
                ),
              ),
            ),
          ),
          history && h(Analysis, { history, refresh }),
          h('strong', { className: 'sp-subhead' }, t('journal')),
          filters(
            ['all', ...Object.keys(logTone)],
            kind,
            (v) => {
              pick(v)
              go(0)
            },
            totals,
          ),
          !rows.length
            ? empty(activity.length ? 'empty' : 'journalEmpty', activity.length ? null : 'processEmpty')
            : h(
                'ol',
                { className: 'sp-events' },
                rows
                  .slice(start * 8, start * 8 + 8)
                  .map((r) =>
                    h(
                      'li',
                      { key: r.n },
                      badge(logTone[r.kind], t(r.kind)),
                      h(
                        'div',
                        null,
                        h('strong', null, r.title || t('serviceSync')),
                        h('small', null, t('rec_' + r.reason)),
                      ),
                      stamp(r.at),
                    ),
                  ),
              ),
          h(Pages, { total: rows.length, page: start, size: 8, onChange: go }),
          h('small', { className: 'sp-footnote' }, t('journalHint')),
        )
      }
      function Tools({ service, reload, busy, online }) {
        const visible = service.tools.filter((name) => name !== 'knowledge_report')
        const state = service.mcp || (online && visible.length ? 'ready' : 'offline')
        const ready = state === 'ready'
        const label = t('mcp_' + state) + (ready ? ' · ' + visible.length : '')
        return h(
          Fold,
          {
            id: 'mcp',
            icon: 'mcp',
            title: t('toolList'),
            tone: 'teal',
            subtitle: t('midHint'),
            status: badge(
              ready ? 'teal' : state === 'failed' ? 'red' : 'gray',
              label,
              ready ? 'check' : undefined,
            ),
          },
          h(
            'div',
            { className: 'sp-between' },
            h(
              'small',
              null,
              t(
                ready
                  ? 'toolHint'
                  : state === 'offline'
                    ? 'mcpOffline'
                    : state === 'checking'
                      ? 'busy'
                      : 'mcpMissing',
              ),
            ),
            service.mcp &&
              h(
                'button',
                { className: 'sp-link', onClick: reload, disabled: busy },
                ic('sync', 15),
                t('reloadTools'),
              ),
          ),
          !ready && visible.length > 0 && h('small', { className: 'sp-footnote' }, t('mcpStale')),
          h(
            'div',
            { className: 'sp-tools' },
            visible.map((name) => {
              const suffix = name.replace(/^knowledge_/, '')
              const full = 'mcp__synap__' + name
              return h(
                'div',
                { key: name, className: 'sp-tool' },
                h('div', { className: 'sp-row' }, ic(suffix), h('strong', null, t('tool_' + suffix))),
                h('small', null, t('use_' + suffix)),
                h(
                  'div',
                  { className: 'sp-between' },
                  h('code', { title: full }, full),
                  h(Copy, { value: full, label: t('toolCopy') }),
                ),
              )
            }),
          ),
        )
      }
      function Knowledge({ detail: d }) {
        const group = (k, content, tone = '') =>
          h('div', { className: 'sp-part ' + tone }, h('h4', null, t(k)), content)
        return h(
          'div',
          { className: 'sp-method' },
          group(
            'preconditions',
            h(
              'div',
              { className: 'sp-row' },
              d.requires.map((v) => h('span', { className: 'sp-condition', key: v }, v)),
            ),
          ),
          group(
            'steps',
            h(
              'ol',
              null,
              d.steps.map((v, i) => h('li', { key: i }, h('b', null, i + 1), v)),
            ),
          ),
          group(
            'branches',
            h(
              'ul',
              null,
              d.branches.map((v, i) => h('li', { key: i }, ic('related', 15), v)),
            ),
          ),
          d.counterexample && group('counter', d.counterexample, 'sp-boundary'),
          h(
            'div',
            { className: 'sp-outcomes' },
            group('verify', d.verify, 'sp-verify'),
            group('stop', d.stop, 'sp-boundary'),
          ),
        )
      }
      function Steps({ lab }) {
        return h(
          'ol',
          { className: 'sp-rounds' },
          Array.from('ABAB', (arm, i) => {
            const seen = i < (lab?.count || 0),
              next = lab && !lab.verdict && i === lab.count
            return h(
              'li',
              {
                key: i,
                className: seen ? (lab.results?.[i] === false ? 'done failed' : 'done') : next ? 'now' : '',
              },
              h('strong', null, h('span', null, arm), ' ', t('lab' + arm)),
              h(
                'small',
                null,
                seen && lab.results?.[i] !== undefined ? ic(lab.results[i] ? 'check' : 'cross', 14) : null,
                t(
                  seen
                    ? lab.results?.[i] === undefined
                      ? 'roundDone'
                      : lab.results[i]
                        ? 'pass'
                        : 'fail'
                    : next
                      ? 'roundNext'
                      : 'roundPending',
                ),
              ),
            )
          }),
        )
      }

      const kinds = [
        'all',
        'flow',
        'concept',
        'usage',
        'method',
        'rule',
        'decision',
        'hypothesis',
        'counterexample',
        'structured',
      ]
      const iconFor = {
        flow: 'plan',
        concept: 'get',
        usage: 'plan',
        method: 'facts',
        rule: 'scoped',
        decision: 'check',
        hypothesis: 'hypotheses',
        counterexample: 'warn',
      }
      const kindName = (k) => t(k === 'all' ? 'sxAll' : k === 'structured' ? 'sxConnected' : 'sx' + k)
      const chip = (k) =>
        h('span', { className: 'sx-chip sx-' + k }, ic(iconFor[k] || 'related', 14), kindName(k))
      const localRead = async (data, signal) => {
        const response = await fetch('/api/synap/local', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-synap-panel': '1' },
          body: JSON.stringify(data),
          signal,
        })
        if (!response.ok) throw Error('unavailable')
        return response.json()
      }
      const sxButton = (label, icon, fn, params = {}) =>
        h(
          'button',
          { type: 'button', className: 'sx-button', onClick: fn, ...params },
          icon && ic(icon, 16),
          label,
        )
      function LocalPairs({ detail: d }) {
        const [names, show] = R.useState(null),
          [busy, loading] = R.useState(false)
        const request = R.useRef(null)
        R.useEffect(() => () => request.current?.abort(), [])
        R.useEffect(() => {
          if (!names?.length) return
          const clear = () => show(null)
          const timer = setTimeout(clear, 30000)
          document.addEventListener('visibilitychange', clear)
          return () => {
            clearTimeout(timer)
            document.removeEventListener('visibilitychange', clear)
          }
        }, [names])
        if (!d.pairs.length) return null
        const reveal = async () => {
          if (names?.length) return show(null)
          const ctl = new AbortController()
          request.current?.abort()
          request.current = ctl
          loading(true)
          try {
            const data = await localRead({ op: 'localNames', selected: d.id }, ctl.signal)
            if (!ctl.signal.aborted) show(data.names?.length === d.pairs.length ? data.names : [])
          } catch {
            if (!ctl.signal.aborted) show([])
          } finally {
            if (!ctl.signal.aborted) loading(false)
          }
        }
        return h(
          'div',
          { className: 'sx-pairs' },
          h(
            'div',
            { className: 'sx-between' },
            h('strong', null, ic('lock', 14), t('sxLabels')),
            sxButton(t(busy ? 'busy' : names?.length ? 'sxHide' : 'sxReveal'), null, reveal, {
              disabled: busy,
            }),
          ),
          d.pairs.map((pair, i) =>
            h(
              'div',
              { className: 'sx-pair', key: i },
              h('span', null, names?.[i]?.from || t('sxAlias') + ' ' + pair.from),
              h('small', null, d.usage.action, ' →'),
              h('span', null, names?.[i]?.to || t('sxAlias') + ' ' + pair.to),
            ),
          ),
          h(
            'small',
            { role: 'status' },
            t(
              names?.length === 0
                ? 'sxUnknownName'
                : d.pairs.every((p) => p.confirmed)
                  ? 'sxBound'
                  : 'sxUnbound',
            ),
            ' · ',
            t('sxOnly'),
          ),
        )
      }
      const linkName = (x) => t(x.relation === 'refers' && x.incoming ? 'sxIn' : 'sx' + x.relation)
      const field = (key, value, icon) =>
        value
          ? h(
              'div',
              { className: 'sx-field' },
              h('dt', null, icon && ic(icon, 15), t(key)),
              h('dd', null, value),
            )
          : null
      function Workflow({ flow: f, graph }) {
        const nodes = R.useRef([])
        const mismatch = f.links.some((e) => e.result === 'different')
        const uncertain = f.partial || f.links.some((e) => e.result === 'unknown')
        const failed = f.steps.some((s) => s.status !== 'returned')
        const headings = {
          feed: 'sxFlowFeed',
          compare: 'sxFlowCompare',
          repeat: 'sxFlowRepeat',
          echo: 'sxFlowEcho',
        }
        const alert = failed
          ? 'sxBlockedStep'
          : mismatch
            ? 'sxCompareOnly'
            : uncertain
              ? 'sxPartial'
              : !f.links.some((e) => e.kind === 'compare' && e.to === f.steps.length && e.source === e.target)
                ? 'sxNoRead'
                : 'sxCheckPending'
        const notes = [...new Set([f.trigger, ...f.checks, ...f.stop].filter(Boolean))]
        const focus = (i) => {
          const el = nodes.current[i - 1]
          el?.focus()
          el?.scrollIntoView({ block: 'center' })
        }
        return h(
          'div',
          { className: 'sx-flow' },
          h(
            'div',
            { className: 'sx-between' },
            h(
              'strong',
              null,
              t('sxTimeline') +
                ' · ' +
                f.steps.length +
                ' ' +
                t('sxPath') +
                ' / ' +
                f.links.length +
                ' ' +
                t('sxDeps'),
            ),
            h('span', { className: alert === 'sxCheckPending' ? '' : 'sx-warn' }, t(alert)),
          ),
          h('small', null, t('sxFlowInfo')),
          h(
            'ol',
            null,
            f.steps.map((s, i) => {
              const links = f.links.filter((e) => e.to === i + 1)
              return h(
                'li',
                {
                  key: i,
                  tabIndex: -1,
                  ref: (el) => {
                    nodes.current[i] = el
                  },
                },
                h('span', { className: 'sx-flow-index' }, i + 1),
                h(
                  'section',
                  null,
                  h(
                    'div',
                    { className: 'sx-between' },
                    h('small', null, t('sxTurn') + ' ' + s.turn),
                    h(
                      'small',
                      { className: s.status === 'returned' ? '' : 'sx-warn' },
                      t('sxFlow' + s.status),
                    ),
                  ),
                  h('code', null, s.template),
                  !graph &&
                    s.inputs.length > 0 &&
                    h('small', null, t('sxArguments') + ' · ' + s.inputs.join(', ')),
                  s.outputs.length > 0 && h('small', null, t('sxReturns') + ' · ' + s.outputs.join(', ')),
                  !!links.length &&
                    h(
                      'div',
                      { className: 'sx-flow-links' },
                      links.map((e, j) =>
                        h(
                          'button',
                          {
                            type: 'button',
                            key: j,
                            title: t('sxFlowJump') + ' ' + e.from,
                            onClick: () => focus(e.from),
                            className: e.result === 'same' ? '' : 'sx-warn',
                          },
                          h('b', null, e.from + ' → ' + e.to),
                          h('span', null, t(headings[e.kind])),
                          h('code', null, e.source + (e.source === e.target ? '' : ' → ' + e.target)),
                          h('strong', null, t('sxFlow' + e.result)),
                        ),
                      ),
                    ),
                ),
              )
            }),
          ),
          !!notes.length &&
            h(
              'div',
              { className: 'sx-flow-note' },
              h('strong', null, t('sxFlowRule')),
              notes.map((v, i) => h('div', { key: i }, v)),
            ),
        )
      }
      function Details({ detail: d, jump }) {
        const u = d.usage,
          c = d.claim
        return h(
          'div',
          { className: 'sx-fields' },
          d.flow?h(Workflow,{flow:d.flow}):d.discovery
            ? h(
                'dl',
                null,
                field(
                  'sxProof',
                  t(
                    d.discovery.meaning
                      ? 'sxMeaning'
                      : d.discovery.via === 'field'
                        ? 'sxField'
                        : 'sxObserved',
                  ),
                  'inspect',
                ),
                d.discovery.local && field('sxTerm', t('sxLabelLocal'), 'get'),
                field('sxDefined', d.discovery.meaning, 'get'),
                field('sxconditional', d.discovery.detail?.condition, 'scoped'),
                field('sxAction', d.discovery.detail?.operation, 'plan'),
                field('sxCheck', d.discovery.detail?.verify, 'check'),
                d.discovery.guard !== d.discovery.detail?.verify && field('sxGuard', d.discovery.guard, 'warn'),
              )
            : d.method
              ? h(Knowledge, { detail: d.method })
              : c
                ? h(
                    'dl',
                    null,
                    field('sxWhen', [c.project, c.version].filter(Boolean).join(' · '), 'scoped'),
                    field(
                      c.kind === 'definition' ? 'sxDefined' : 'sxClaim',
                      c.kind === 'definition' ? c.value : c.predicate + ' ' + c.value,
                      'get',
                    ),
                    field('sxconditional', c.condition, 'inspect'),
                    field('sxRef', c.related.filter((v) => v !== c.value).join(' · '), 'related'),
                  )
                : u
                  ? h(
                      'dl',
                      null,
                      field('sxTerm', u.detail?.terms?.join(' · '), 'get'),
                      field('sxconditional', u.detail?.condition, 'scoped'),
                      field('sxAction', u.detail?.operation, 'plan'),
                      field('sxusageRole', u.role + '  →  ' + u.peer, 'related'),
                      field('sxTrigger', t('sx' + u.need), 'scoped'),
                      field('sxProvided', t('sx' + u.offers), 'plan'),
                      field('sxCheck', u.detail?.verify || u.check, 'check'),
                      field('sxGuard', u.guard, 'warn'),
                      field(
                        'sxProof',
                        t(
                          u.basis === 'bound_read'
                            ? 'sxRead'
                            : u.basis === 'structure'
                              ? 'sxStructure'
                              : 'sxIntent',
                        ),
                        'inspect',
                      ),
                    )
                  : h('div', { className: 'sx-plain' }, d.summary),
          d.links.length > 0 &&
            h(
              'div',
              { className: 'sx-links' },
              h('strong', null, t('sxLink')),
              d.links.map((x) =>
                h(
                  'button',
                  { key: x.id, type: 'button', onClick: () => jump(x.id) },
                  ic('related', 14),
                  h('span', null, x.title),
                  h('small', null, linkName(x), ' ↗'),
                ),
              ),
              d.links.some((x) => x.relation === 'possible' || x.relation === 'opposes') &&
                h('small', null, t('sxNoOrder')),
            ),
        )
      }
      function graphLeaves(d) {
        const out = [],
          u = d.usage,
          c = d.claim,
          m = d.method
        const add = (
          edge,
          label,
          value,
          tone = 'concept',
          pending = false,
          incoming = false,
          link = null,
        ) => {
          if (value) out.push({ edge, label, value, tone, pending, incoming, link })
        }
        if (d.discovery) {
          const item = d.discovery
          add(t('sxDefined'), t('sxMeaning'), item.meaning, 'concept', true)
          add(t('sxconditional'), t('sxconditional'), item.detail?.condition, 'rule', true, true)
          add(t('sxAction'), t('sxAction'), item.detail?.operation, 'usage', true)
          add(t('sxCheck'), t('sxCheck'), item.detail?.verify, 'method', true)
          if (item.guard !== item.detail?.verify)
            add(t('sxGuard'), t('sxGuard'), item.guard, 'counterexample', true)
        } else if (u) {
          if (u.term && !d.links.some((x) => x.relation === 'names'))
            add(t('sxTerm'), t('sxTerm'), d.term, 'concept', true)
          add(u.action, t('sxTarget'), u.peer, 'usage', true)
          add(t('sxTrigger'), t('sxBefore'), t('sx' + u.need), 'concept', true, true)
          add(t('sxCheck'), t('sx' + u.offers), u.check, 'method', true)
          add(t('sxGuard'), t('sxGuard'), u.guard, 'counterexample', true)
        } else if (c) {
          add(c.predicate, c.kind === 'definition' ? t('sxDefined') : t('sxClaim'), c.value, 'concept')
          add(t('sxconditional'), t('sxconditional'), c.condition, 'rule', false, true)
          for (const term of c.related)
            if (term !== c.value && !d.links.some((x) => x.title === term)) add(t('sxRef'), t('sxRef'), term)
        } else if (m) {
          add(t('sxBefore'), t('sxBefore'), m.requires.join(' · '), 'concept', false, true)
          add(t('sxPart'), t('sxPart'), m.steps.join(' → '), 'method')
          add(t('sxBranch'), t('sxBranch'), m.branches.join(' · '), 'usage')
          add(t('verify'), t('verify'), m.verify, 'method')
          add(t('sxStop'), t('sxStop'), m.stop, 'counterexample')
          add(t('counter'), t('counter'), m.counterexample, 'counterexample')
        }
        for (const x of d.links)
          add(linkName(x), kindName(x.kind), x.title, x.kind, x.relation !== 'refers', x.incoming, x.id)
        return out
      }
      function Graph({ detail: d, jump, find }) {
        const [active, pick] = R.useState(-1)
        const leaves = graphLeaves(d),
          n = leaves.length
        if (!n) return empty('sxNoRelations', 'sxNoData', sxButton(t('sxFindRelated'), 'related', find))
        const current = leaves[active]
        const center = { label: kindName(d.kind), value: d.usage?.role || d.title, tone: d.kind }
        const height = Math.max(252, Math.ceil(n / 2) * 104 + 30)
        const positions = leaves.map((x, i) => {
          const side = i % 2 === 0 ? 1 : -1,
            count = side > 0 ? Math.ceil(n / 2) : Math.floor(n / 2)
          const y = (height * (Math.floor(i / 2) + 0.5)) / count
          return { x: 50 + side * 34.5, y, side, start: height / 2 + (y / height - 0.5) * 56 }
        })
        const pickNode = (node, index, style) =>
          h(
            'button',
            {
              key: index,
              type: 'button',
              className: 'sx-node sx-' + node.tone + (index === -1 ? ' sx-core' : ''),
              style,
              'aria-pressed': current ? active === index : index === -1,
              onClick: () => pick(index),
              title: node.value,
            },
            h('span', null, ic(iconFor[node.tone] || 'plan', 14), node.label, node.link && ' ↗'),
            h('b', null, node.value),
          )
        const hasCandidates = leaves.some((x) => x.pending)
        return h(
          'div',
          { className: 'sx-plot' },
          h(
            'div',
            { className: 'sx-between sx-legend' },
            h('span', null, ic('graph', 16), t('sxPreview'), ' · ', n),
            h(
              'small',
              null,
              leaves.some((x) => !x.pending) &&
                h(R.Fragment, null, h('i', { className: 'sx-solid' }), t('sxGiven')),
              hasCandidates && h(R.Fragment, null, h('i', { className: 'sx-dashed' }), t('sxProposed')),
            ),
          ),
          h(
            'div',
            { className: 'sx-canvas', style: { height: height + 'px' } },
            h(
              'svg',
              { viewBox: '0 0 1000 ' + height, preserveAspectRatio: 'none', 'aria-hidden': true },
              leaves.map((leaf, i) => {
                const { side, y, start } = positions[i],
                  a = 500 + side * 118,
                  b = 500 + side * 219,
                  mid = (a + b) / 2
                const path =
                  'M' +
                  a +
                  ' ' +
                  start +
                  ' C ' +
                  mid +
                  ' ' +
                  start +
                  ', ' +
                  mid +
                  ' ' +
                  y +
                  ', ' +
                  b +
                  ' ' +
                  y
                const end = leaf.incoming ? a : b,
                  dir = leaf.incoming ? -side : side,
                  top = leaf.incoming ? start : y
                return h(
                  'g',
                  { key: i, className: active === i ? 'is-active' : '' },
                  h('path', {
                    d: path,
                    fill: 'none',
                    stroke: 'currentColor',
                    strokeWidth: 1.6,
                    vectorEffect: 'non-scaling-stroke',
                    strokeDasharray: leaf.pending ? '4 4' : undefined,
                  }),
                  h('path', { fill: 'currentColor', d: 'M' + end + ' ' + top + 'l' + -dir * 10 + ' -4v8z' }),
                )
              }),
            ),
            pickNode(center, -1, { left: '50%', top: '50%' }),
            leaves.map((item, i) =>
              h(
                R.Fragment,
                { key: i },
                pickNode(item, i, { left: positions[i].x + '%', top: positions[i].y + 'px' }),
                h(
                  'span',
                  {
                    className: 'sx-edge',
                    title: item.edge,
                    style: {
                      left: 50 + positions[i].side * 16.85 + '%',
                      top: (positions[i].start + positions[i].y) / 2 + 'px',
                    },
                  },
                  item.edge,
                ),
              ),
            ),
          ),
          h(
            'div',
            { className: 'sx-tree' },
            pickNode(center, -1),
            leaves.map((leaf, i) =>
              h(
                'div',
                { key: i, className: leaf.pending ? 'sx-tentative' : '' },
                h('small', null, leaf.incoming ? '← ' : '→ ', leaf.edge),
                pickNode(leaf, i),
              ),
            ),
          ),
          h(
            'div',
            { className: 'sx-selected', 'aria-live': 'polite' },
            h(
              'div',
              null,
              h('strong', null, current ? (current.incoming ? '← ' : '→ ') + current.edge : t('sxExplore')),
              h('p', null, current?.value || d.summary),
              current?.pending && h('small', null, t('sxAdvice')),
            ),
            current?.link && sxButton(t('sxNext'), 'related', () => jump(current.link)),
          ),
        )
      }
      function Readings({ group: g, select }) {
        if (g.total < 2) return null
        return h(
          'div',
          { className: 'sx-readings', role: 'group', 'aria-label': t('sxSenses') },
          h(
            'div',
            { className: 'sx-tags' },
            g.meanings > 0 && h('span', null, g.meanings, ' ', t(g.meanings === 1 ? 'sxOneSense' : 'sxSenseCount')),
            g.uses > 0 && h('span', null, g.uses, ' ', t(g.uses === 1 ? 'sxOneUse' : 'sxUseCount')),
            h('span', null, g.sources, ' ', t(g.sources === 1 ? 'sxOneSource' : 'sxSourceCount')),
          ),
          g.meanings > 1 && h('small', null, t('sxAmbiguity')),
          g.variants.map((v) => {
            const active = v.id === g.active
            const scope = [v.negative && t('sxcounterexample'), v.scope].filter(Boolean).join(' · ')
            const label = [v.meaning, v.operation].filter(Boolean).join(' · ')
            const secondary = g.variants.some((a) => a.id !== v.id && a.scope === v.scope &&
              a.operation === v.operation && a.meaning === v.meaning && a.negative === v.negative)
            return h(
              'button',
              {
                key: v.id, type: 'button', className: 'sx-reading', 'aria-pressed': active,
                onClick: () => !active && select(v.id),
              },
              h('span', null, scope && h('small', null, scope), h('b', null, label),
                secondary && h('small', null, [...new Set([
                  t(v.declared ? 'sxdeclared' : 'sxpending'), v.verify, v.guard, v.source,
                ].filter(Boolean))].join(' · '))),
              h('small', null, active && '✓ ', v.sources, ' ', t(v.sources === 1 ? 'sxOneSource' : 'sxSourceCount')),
            )
          }),
          (g.previous || g.next) && h(
            'div', { className: 'sp-pages' },
            h('button', {type:'button',disabled:!g.previous,onClick:()=>select(g.previous)}, t('prev')),
            h('span', null, g.start + 1, '–', g.start + g.variants.length, ' / ', g.total),
            h('button', {type:'button',disabled:!g.next,onClick:()=>select(g.next)}, t('nextPage')),
          ),
        )
      }
      function Explorer({ view, switchView, snapshot, inspect }) {
        const [query, search] = R.useState(''),
          [filter, chooseKind] = R.useState('all'),
          [page, turn] = R.useState(0),
          [selected, pick] = R.useState(null),
          [back, trail] = R.useState([]),
          [data, receive] = R.useState(null),
          [err, fail] = R.useState(false),
          [again, retry] = R.useState(0)
        const box = R.useRef(null),
          follow = R.useRef(false)
        const requestKey = JSON.stringify({
          op: 'library',
          filter,
          page,
          q: query.trim(),
          selected: selected || undefined,
        })
        const ready = data?.key === requestKey ? data : null
        R.useEffect(() => {
          const ctl = new AbortController()
          const run = async () => {
            try {
              const result = await localRead(JSON.parse(requestKey), ctl.signal)
              if (!ctl.signal.aborted) {
                if (!Number.isInteger(result.total)) throw Error('bad response')
                receive({ ...result, key: requestKey })
                fail(false)
              }
            } catch {
              if (!ctl.signal.aborted) {
                fail(true)
                receive(null)
              }
            }
          }
          const timer = setTimeout(run, query ? 180 : 0)
          return () => {
            clearTimeout(timer)
            ctl.abort()
          }
        }, [snapshot, requestKey, again])
        const d = ready?.detail
        const fresh = (term = '', kind = 'all', n = 0) => {
          chooseKind(kind)
          turn(n)
          search(term)
          pick(null)
          trail([])
          fail(false)
        }
        R.useEffect(() => {
          if (!ready || !box.current || !follow.current) return
          follow.current = false
          const el = box.current
          if (el.clientWidth < 660 || el.getBoundingClientRect().top < 0)
            el.scrollIntoView({ block: 'start', behavior: 'instant' })
        }, [ready])
        const focus = () => {
          follow.current = true
        }
        function open(id) {
          if (d?.id === id) {
            box.current?.scrollIntoView({ block: 'start', behavior: 'instant' })
            return
          }
          pick(id)
          trail([])
          focus()
        }
        function jump(id) {
          if (!d) return
          trail((x) => [...x.slice(-7), { id: d.concept?.active || d.id, query, filter, page: ready.page }])
          pick(id)
          search('')
          chooseKind('all')
          turn(0)
          focus()
        }
        function previous() {
          const old = back[back.length - 1]
          if (!old) return
          focus()
          pick(old.id)
          search(old.query)
          chooseKind(old.filter)
          turn(old.page)
          trail((x) => x.slice(0, -1))
        }
        const noMatches = query || filter !== 'all'
        const emptyNote = !snapshot.autoExtract
          ? 'sxDisabled'
          : snapshot.stats.pending
            ? 'sxWaiting'
            : snapshot.history?.rows?.some((x) => x.processed)
              ? 'sxAnalyzed'
              : 'sxIdle'
        const graph = view === 'graph'
        const name = t(graph ? 'sxMine' : 'sxGraphOf')
        const list = ready?.items || []
        const selectedId = d?.id
        return h(
          'div',
          { className: 'sx-explorer' },
          h(
            'div',
            { className: 'sx-filters' },
            h(
              'label',
              { className: 'sx-search' },
              ic('search', 17),
              h('input', {
                type: 'search',
                value: query,
                'aria-label': t('sxSearch'),
                placeholder: t('sxSearch'),
                maxLength: 100,
                onChange: (e) => fresh(e.target.value, filter),
              }),
            ),
            h(
              'select',
              { 'aria-label': t('sxFilter'), value: filter, onChange: (e) => fresh(query, e.target.value) },
              kinds.map((k) => h('option', { value: k, key: k }, kindName(k))),
            ),
            ready && h('small', { 'aria-live': 'polite' }, ready.total, ' ',
              t(filter === 'concept' ? (ready.total === 1 ? 'sxOneConcept' : 'sxConceptCount') : 'sxCount')),
          ),
          err
            ? empty(
                'error',
                null,
                sxButton(t('retry'), 'sync', () => {
                  fail(false)
                  retry((x) => x + 1)
                }),
              )
            : ready && !ready.total
              ? ready.hidden
                ? empty('sxHidden')
                : noMatches
                  ? empty(
                      filter === 'structured' && !query ? 'sxNotYet' : 'empty',
                      filter === 'structured' && !query ? 'sxNoData' : 'noMatch',
                      sxButton(t('resetFilter'), 'cross', () => fresh()),
                    )
                  : empty(
                      graph ? 'sxNotYet' : 'sxNone',
                      graph ? 'sxNoData' : emptyNote,
                      sxButton(t('sxJournal'), 'inspect', inspect),
                    )
              : h(
                  'div',
                  { className: 'sx-work', 'aria-busy': !ready },
                  h(
                    'div',
                    { className: 'sx-rail' },
                    h(
                      'div',
                      { className: 'sx-choices', role: 'group', 'aria-label': t('sxCards') },
                      list.map((x) =>
                        h(
                          'button',
                          {
                            type: 'button',
                            key: x.id,
                            className: 'sx-item',
                            'aria-pressed': x.id === selectedId,
                            onClick: () => open(x.id),
                          },
                          h(
                            'span',
                            { className: 'sx-between' },
                            chip(x.kind),
                            x.created && h('small', null, new Date(x.created).toLocaleDateString()),
                          ),
                          h('strong', null, x.title),
                          x.readings > 1
                            ? h('span', { className: 'sx-preview' }, x.readings, ' ', t('sxReadings'))
                            : x.summary !== x.title && h('span', { className: 'sx-preview' }, x.summary),
                        ),
                      ),
                    ),
                    ready && h(Pages, { ...ready, onChange: (n) => fresh(query, filter, n) }),
                  ),
                  h(
                    'div',
                    { className: 'sx-content', ref: box },
                    !ready
                      ? h('p', { role: 'status' }, t('busy'))
                      : !d
                        ? empty(
                            'sxLost',
                            null,
                            sxButton(t('resetFilter'), 'sync', () => fresh()),
                          )
                        : h(
                            R.Fragment,
                            null,
                            back.length > 0 &&
                              sxButton('← ' + t('sxGoBack'), null, previous, { className: 'sx-back' }),
                            h(
                              'div',
                              { className: 'sx-between' },
                              h(
                                'div',
                                { className: 'sx-tags' },
                                chip(d.kind),
                                !d.concept && badge(
                                  d.trust === 'observed' ? 'teal' : d.trust === 'declared' ? 'blue' : 'gold',
                                  t('sx' + d.trust),
                                ),
                              ),
                              sxButton(graph ? t('sxShow') : name, graph ? 'facts' : 'graph', () =>
                                switchView(graph ? 'list' : 'graph'),
                              ),
                            ),
                            h('h2', null, d.title),
                            d.concept && h(Readings, { group: d.concept, select: pick }),
                            d.concept && h(
                              'div', {className:'sx-current'},
                              d.concept.total > 1 && h('strong', null, t('sxSelection')),
                              badge(d.trust === 'declared' ? 'blue' : 'gold', t('sx' + d.trust)),
                              d.discovery?.negative ? chip('counterexample') : null,
                              d.discovery && !d.discovery.meaning && h('small',null,t('sxUsageOnly')),
                            ),
                            h(
                              'div',
                              { className: 'sx-meta' },
                              d.concept?.sourceCount > 1
                                ? h('span', null, t('sxMatchSource'), ' · ', d.concept.sourceCodes.join(' / '),
                                    d.concept.sourceCount > d.concept.sourceCodes.length &&
                                      ' +' + (d.concept.sourceCount - d.concept.sourceCodes.length),
                                    ' · ', t('sxLastState'), ' ', d.source)
                                : h('span', null, t('sxSource') + ' · ' + d.source),
                              stamp(d.created),
                              h(
                                'span',
                                null,
                                t(
                                  ['published', 'queued', 'exists'].includes(d.state)
                                    ? 'sx' + d.state
                                    : 'sxlocal',
                                ),
                              ),
                            ),
                            graph&&d.flow?h(Workflow,{flow:d.flow,graph:true}):graph
                              ? h(Graph, {
                                  key: (d.concept?.active || d.id) + JSON.stringify(d.links),
                                  detail: d,
                                  jump,
                                  find: () => fresh('', 'structured'),
                                })
                              : h(Details, { detail: d, jump }),
                            h(LocalPairs, {
                              key: view + d.id + d.source + d.created + JSON.stringify(d.pairs),
                              detail: d,
                            }),
                          ),
                  ),
                ),
        )
      }

      function Page() {
        const [view, mode] = R.useState(() =>
          sessionStorage.getItem('synap.view') === 'graph' ? 'graph' : 'list',
        )
        const journalButton = R.useRef(null),
          views = R.useRef(null)
        const inspect = () => {
          const b = journalButton.current
          if (!b) return
          if (b.getAttribute('aria-expanded') !== 'true') b.click()
          b.focus()
          b.scrollIntoView({ block: 'start', behavior: 'instant' })
        }
        const switchView = (v) => {
          mode(v)
          sessionStorage.setItem('synap.view', v)
          views.current?.scrollIntoView({ block: 'start', behavior: 'instant' })
        }

        const [tab, select] = R.useState(() => {
          const i = tabs.indexOf(sessionStorage.getItem('synap.tab'))
          return i < 0 ? 2 : i
        })
        const [settings, showSettings] = R.useState(() => sessionStorage.getItem('synap.settings') === '1'),
          [address, setAddress] = R.useState(''),
          [probe, setProbe] = R.useState(null),
          [notice, setNotice] = R.useState('')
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
                // DSH can serve the new UI before it restarts the previous engine.
                // The old engine validates an exact JSON shape but ignores this header.
                headers: {
                  'Content-Type': 'application/json',
                  'x-synap-panel': '1',
                  'x-synap-facts': 'paged',
                },
                body: JSON.stringify(a),
              })
              if (!r.ok) throw Error('unavailable')
              return r.json()
            }
            if (data.op === 'read') last.current = data.q
            let result = await call(data)
            if (result.error) throw Error('service unavailable')
            if (data.op === 'probe' && !ctl.signal.aborted) {
              setProbe(result.tested)
              setAddress(result.tested.url)
              setNotice('')
            }
            if (data.op === 'connect' && !ctl.signal.aborted) {
              setProbe(null)
              setNotice('verifiedSave')
              setAddress(result.service.url)
            }
            if (data.op !== 'read' && last.current) result = await call({ op: 'read', q: last.current })
            if (!ctl.signal.aborted) {
              set(result)
              failed(false)
            }
          } catch {
            if (!ctl.signal.aborted && ['probe', 'connect'].includes(data.op)) {
              setNotice('serviceFail')
              setProbe(null)
            } else if (!ctl.signal.aborted) failed(true)
          } finally {
            if (!ctl.signal.aborted) {
              inflight.current = null
              wait(false)
            }
          }
        }, [])
        const service = state?.service
        const previousEngine = !!state && state.service?.clientPolicy !== 'shared'
        R.useEffect(() => {
          if (settings && service && !address && !probe) setAddress(service.url)
        }, [settings, service?.url])
        const changeAddress = (value) => {
          setAddress(value)
          setProbe(null)
          setNotice('')
        }
        const connect = (transfer) => load({ op: 'connect', url: probe.url, team: probe.team, transfer })
        const act = (key, fn, main = false) =>
          h(
            'button',
            { type: 'button', disabled: busy, className: main ? 'synap-main' : '', onClick: fn },
            t(key),
          )
        const settingsPanel = () =>
          h(
            'section',
            { id: 'synap-settings', className: 'synap-service', 'aria-label': t('settings') },
            h('small', null, t('currentRoot') + ' · ', h('code', null, service.url), '  ', service.library),
            h(
              'label',
              null,
              t('address'),
              h('input', {
                type: 'url',
                value: address,
                disabled: busy,
                spellCheck: false,
                onChange: (e) => changeAddress(e.target.value),
                placeholder: service.preset,
              }),
            ),
            h('small', null, t('addressNote')),
            !service.library && h('small', null, t('firstShare')),
            h(
              'div',
              { className: 'synap-row' },
              act(
                'testServer',
                () => {
                  setNotice('')
                  setProbe(null)
                  void load({ op: 'probe', url: address })
                },
                !probe,
              ),
              act('useDefault', () => changeAddress(service.preset)),
            ),
            notice &&
              h(
                'p',
                { role: 'status', className: notice === 'serviceFail' ? 'synap-warn' : 'synap-live' },
                t(notice),
              ),
            probe &&
              h(
                R.Fragment,
                null,
                h(
                  'p',
                  { role: 'status' },
                  t('testOK') +
                    ' · ' +
                    probe.team.slice(0, 8) +
                    '   /   MCP ' +
                    probe.tools.length +
                    '   /   ' +
                    t('update') +
                    ' ' +
                    (probe.version || t('checkLater')),
                ),
                probe.changed &&
                  h(
                    'p',
                    { className: 'synap-warn' },
                    t('changed') +
                      ' ' +
                      t('pending') +
                      ' ' +
                      state.stats.pending +
                      ' · ' +
                      t('sending') +
                      ' ' +
                      state.stats.sending,
                  ),
                h(
                  'div',
                  { className: 'synap-row' },
                  probe.changed
                    ? act('switchOnly', () => connect(false), true)
                    : act('applyServer', () => connect(), true),
                  probe.changed && act('transfer', () => connect(true)),
                ),
              ),
            state.online &&
              service.idleLeads === false &&
              h('small', { className: 'sp-footnote' }, t('oldTeam')),
            h(Tools, { service, busy, online: state.online, reload: () => load({ op: 'refreshTools' }) }),
            h(
              'div',
              { className: 'synap-row' },
              h(
                'small',
                null,
                'v' +
                  service.version +
                  ' · ' +
                  t('u_' + service.update.state) +
                  (service.update.version && service.update.version !== service.version
                    ? ' ' + service.update.version
                    : ''),
              ),
              act('checkUpdate', () => load({ op: 'update' })),
            ),
          )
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
        const choose = (i, focus = true) => {
          select(i)
          sessionStorage.setItem('synap.tab', tabs[i])
          if (focus) buttons.current[i]?.focus()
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
        const receipt = state?.lastTrial
        const lastDelivery =
          receipt?.state === 'queued'
            ? 'labQueued'
            : ['stale', 'rejected', 'banned'].includes(receipt?.state)
              ? 'labExpired'
              : 'labReceived'
        const verdict = lab?.verdict
        const stage = lab
          ? verdict
            ? verdict === 'inconclusive'
              ? 'labStopped'
              : 'labComplete'
            : lab.count
              ? 'labActive'
              : 'labWait'
          : receipt
            ? lastDelivery
            : 'labWait'
        const trialForm = () =>
          h(
            Fold,
            {
              id: 'lab',
              icon: 'lab',
              title: t('lab'),
              tone: 'gold',
              subtitle: lab
                ? verdict
                  ? t(verdict)
                  : t('labIntro')
                : receipt
                  ? t('lastSubmission') + ' · ' + new Date(receipt.created).toLocaleString()
                  : t('labIntro'),
              status: badge(
                ['labExpired', 'labStopped'].includes(stage)
                  ? 'red'
                  : ['labWait', 'labQueued'].includes(stage)
                    ? 'gray'
                    : 'teal',
                t(stage) + (lab && !verdict ? ' · ' + lab.count + '/4' : ''),
              ),
            },
            !lab && h('small', null, t('noTrial')),
            lab &&
              h(
                'div',
                { className: 'sp-between' },
                h(
                  'span',
                  { className: 'sp-row' },
                  h('code', { title: lab.id }, lab.id.slice(0, 8) + ' · v' + lab.revision),
                  h(Copy, { value: lab.id + '@' + lab.revision }),
                ),
                lab.until && h('small', null, t('expires') + ' ', stamp(lab.until)),
              ),
            h(Steps, { lab }),
            !verdict && h('p', { className: 'synap-note' }, t('note')),
            lab?.comparison && h('p', { className: 'synap-note' }, t('timed'), ' ', lab.times.join(' / ')),
            lab
              ? h(
                  'div',
                  null,
                  verdict
                    ? h(
                        'div',
                        { className: 'sp-marker sp-row' },
                        badge(verdict === 'supports' ? 'teal' : 'gold', t(verdict)),
                        verdict !== 'inconclusive' && t('labConfirm'),
                      )
                    : h(
                        'div',
                        { className: 'sp-marker sp-row' },
                        h('small', null, t('next')),
                        h('code', null, lab.marker),
                        h(Copy, { value: lab.marker }),
                      ),
                  h(
                    'div',
                    { className: 'sp-row' },
                    ['supports', 'refutes', 'measured'].includes(verdict) &&
                      act(
                        'send',
                        () =>
                          window.confirm(t(lab?.comparison ? 'confirmTimed' : 'confirmSend')) &&
                          load({ op: 'consent', id: lab.id, revision: lab.revision }),
                        true,
                      ),
                    !verdict && act('refresh', refresh),
                    act('cancel', () => window.confirm(t('discardCheck')) && load({ op: 'cancelTrial' })),
                  ),
                )
              : h(
                  'div',
                  { className: 'sp-start sp-row' },
                  h('input', {
                    value: ref,
                    placeholder: t('ref'),
                    'aria-label': t('ref'),
                    'aria-invalid': invalid,
                    onChange: (e) => {
                      reference(e.target.value)
                      mark(false)
                    },
                  }),
                  h(
                    'button',
                    {
                      disabled: busy || !ref.trim(),
                      className: 'synap-main',
                      onClick: () => {
                        const x = /^([a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12})@([1-9]\d*)$/i.exec(
                          ref.trim(),
                        )
                        if (!x || !Number.isSafeInteger(+x[2])) {
                          mark(true)
                          return
                        }
                        if (window.confirm(t('confirmTrial'))) {
                          void load({ op: 'authorize', id: x[1], revision: +x[2] })
                          reference('')
                        }
                      },
                    },
                    t('start'),
                  ),
                  invalid && h('span', { role: 'alert' }, t('invalid')),
                ),
          )
        const row = (item, index) => {
          const d = item.detail,
            title = d?.title || item.text.split('\n')[0]
          const info =
            tab === 0
              ? item.attempts
                ? t('attempt') + ' ' + item.attempts
                : t('queued')
              : tab === 1
                ? t('queued')
                : item.state
                  ? t('inbox_' + item.state)
                  : d
                    ? d.steps.length + ' ' + t('showSteps')
                    : ''
          const color =
            tab === 0 && item.attempts
              ? 'gold'
              : item.state
                ? ['rejected', 'banned', 'stale'].includes(item.state)
                  ? 'red'
                  : ['hold', 'pending', 'unverified'].includes(item.state)
                    ? 'gold'
                    : 'teal'
                : tab < 2
                  ? 'gray'
                  : 'teal'
          const header = h(
            d ? 'summary' : 'div',
            { className: 'sp-line' },
            h(
              'span',
              { className: 'sp-avatar sp-' + ['teal', 'blue', 'gold', 'teal'][tab] },
              ic(['inspect', 'sync', 'get', 'check'][tab], 18),
            ),
            h(
              'span',
              { className: 'sp-title' },
              h('strong', null, title),
              h(
                'span',
                { className: 'sp-meta' },
                item.code && h('code', null, (tab === 0 ? t('session') + ' ' : '') + item.code),
                item.created && stamp(item.created),
                tab === 0 &&
                  !!item.attempts &&
                  !!item.retry &&
                  h('span', null, t('nextRetry') + ' ', stamp(item.retry)),
              ),
            ),
            info && badge(color, info),
            d && ic('chevron', 17),
          )
          return h(
            d ? 'details' : 'article',
            { key: item.code || index, className: 'sp-entry' },
            header,
            d && h(Knowledge, { detail: d }),
          )
        }
        const activity = state?.activity || []
        const issues = activity.filter((e) => e.kind === 'attention').length
        const summary = stats
          ? [
              ['extractions', stats.counts.extractions],
              ['recall', stats.counts.recalls],
            ]
              .map(([k, n]) => t(k) + ' ' + (n || 0))
              .join('  ·  ')
          : ''
        const more = () =>
          h(
            'footer',
            null,
            h(
              Fold,
              {
                id: 'facts',
                icon: 'facts',
                title: t('facts'),
                tone: 'teal',
                subtitle: t('factsIntro'),
                status: badge('teal', stats.facts.toLocaleString(), 'lock'),
              },
              h(Facts, { snapshot: state }),
            ),
            h(
              Fold,
              {
                id: 'inspect',
                toggleRef: journalButton,
                icon: 'inspect',
                title: t('inspect'),
                tone: 'blue',
                subtitle: summary,
                status: issues
                  ? badge('red', t('attention') + ' ' + issues, 'warn')
                  : state.history?.rows?.length
                    ? badge('blue', t('scanSessions') + ' ' + state.history.rows.length.toLocaleString())
                    : badge('blue', activity.length.toLocaleString()),
              },
              h(Journal, { activity, counts: stats.counts, refresh, busy, history: state.history }),
            ),
            trialForm(),
          )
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
                service &&
                  h(
                    'button',
                    {
                      type: 'button',
                      'aria-expanded': settings,
                      'aria-controls': settings ? 'synap-settings' : undefined,
                      className: 'sp-icon-btn',
                      disabled: busy,
                      onClick: () => {
                        if (!settings) changeAddress(service.url)
                        sessionStorage.setItem('synap.settings', settings ? '0' : '1')
                        showSettings(!settings)
                      },
                    },
                    ic('settings', 15),
                    t('settings'),
                  ),
                h(
                  'button',
                  { className: 'sp-icon-btn', disabled: busy, onClick: () => load({ op: 'sync' }) },
                  ic('sync', 15),
                  t('sync'),
                ),
              ),
            ),
            service?.mismatch && h('p', { className: 'synap-warn' }, t('mismatch')),
            !previousEngine &&
              service?.directPublication === false &&
              h('p', { role: 'status', className: 'synap-warn' }, t('legacyServer')),
            previousEngine &&
              h('p', { role: 'status', className: 'sp-marker synap-warn' }, t('restartPanel')),
            service && settings && settingsPanel(),
            !previousEngine &&
              !settings &&
              ['engine', 'restart', 'manual'].includes(service?.update.state) &&
              h('p', { role: 'status' }, t('u_' + service.update.state)),
            typeof state?.autoExtract === 'boolean' &&
              h(
                'div',
                { className: 'synap-row synap-auto' },
                h(
                  'button',
                  {
                    type: 'button',
                    role: 'switch',
                    className: 'synap-switch',
                    'aria-checked': state.autoExtract,
                    'aria-disabled': busy,
                    'aria-describedby': 'synap-auto-hint',
                    onClick: () => {
                      if (!busy) void load({ op: 'autoExtract', enabled: !state.autoExtract })
                    },
                  },
                  t('autoExtract'),
                ),
                h(
                  'small',
                  { id: 'synap-auto-hint', 'aria-live': 'polite' },
                  t(
                    !state.autoExtract
                      ? 'extractOff'
                      : service?.directPublication
                        ? 'extractOn'
                        : 'idleModel',
                  ),
                ),
              ),
            h(Metrics, { stats, tab, buttons, onPick: choose, onKey }),
            h(
              'div',
              { className: 'synap-row synap-controls' },
              !previousEngine && h('small', null, t('sharing')),
              stats &&
                h(
                  'small',
                  null,
                  t('last') +
                    ' · ' +
                    (stats.lastSync ? new Date(+stats.lastSync).toLocaleString() : t('never')),
                ),
            ),

            state &&
              h(
                'div',
                { ref: views, className: 'sx-nav', role: 'group', 'aria-label': t('sxMode') },
                ['list', 'graph'].map((v, i) =>
                  sxButton(
                    t(i ? 'sxGraph' : 'sxMine'),
                    i ? 'graph' : 'get',
                    () => {
                      choose(2, false)
                      switchView(v)
                    },
                    { key: v, 'aria-pressed': tab === 2 && view === v },
                  ),
                ),
              ),
            tab === 2 &&
              state &&
              !state.explorer &&
              h('p', { role: 'status', className: 'synap-warn' }, t('sxRestart')),
            !(tab === 2 && state?.explorer) &&
              h(
                'form',
                {
                  onSubmit: (e) => {
                    e.preventDefault()
                    load({ op: 'read', q: q.trim() })
                  },
                },
                h(
                  'label',
                  { className: 'sp-search' },
                  ic('search'),
                  h('input', {
                    type: 'search',
                    value: q,
                    maxLength: 100,
                    'aria-label': t('listHint'),
                    placeholder: t('listHint'),
                    onChange: (e) => {
                      edit(e.target.value)
                      if (!e.target.value && last.current) void load({ op: 'read', q: '' })
                    },
                  }),
                ),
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
                  : i === 2 && state.explorer
                    ? !error &&
                      h(Explorer, {
                        view,
                        switchView,
                        snapshot: state,
                        inspect,
                        key: service?.team || service?.url || 'personal',
                      })
                    : rows.length
                      ? h('div', null, rows.map(row), rows.length === 40 && h('small', null, t('more')))
                      : empty(last.current ? 'empty' : 'clear' + i, last.current ? 'noMatch' : 'tip' + i),
              )
            }),
            state?.problem && h('p', { role: 'alert', className: 'synap-warn' }, t('problem')),
            stats && !previousEngine && more(),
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
