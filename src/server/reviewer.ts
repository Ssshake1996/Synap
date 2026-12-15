import { dictionary, checkUrl } from '../shared/method.js'
import { evaluation, type Evaluate } from './evolve.js'
import { outcome, type Reviewer } from './catalog.js'

// Endpoint is the operator's intranet chat completions URL, never a member credential.
export function reviewWithModel(endpoint: string, model: string, token?: string): Reviewer {
  const url = checkUrl(endpoint)
  return async (input) => {
    const r = await fetch(url, {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(45000),
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
      body: JSON.stringify({
        model,
        messages: [
          {
            role: 'system',
            content:
              `你是内网方法库复核员。没有原会话，不能编造独立验证。逐项检查条件、动作、分支、风险、替代解释和可复核性。若与 related 的一条方法同义则 merge 并给出已有 id。冲突、高影响、风险不清、缺少必要前提或错误推断应 hold，明显噪声 reject。有实际新增判断价值且低风险才 publish。base 非空表示修订，先确认原方法，无实质变化或存在争议则 hold。只输出 JSON {"decision":"publish|hold|merge|reject","target":null}，merge 时 target 为已有 UUID。词典 ` +
              JSON.stringify(dictionary),
          },
          { role: 'user', content: JSON.stringify(input) },
        ],
        temperature: 0,
        max_tokens: 512,
        response_format: { type: 'json_object' },
      }),
    })
    if (!r.ok) throw Error('review unavailable')
    const data = (await r.json()) as any
    return outcome.parse(JSON.parse(data.choices[0].message.content))
  }
}

export function auditWithModel(endpoint: string, model: string, token?: string): Evaluate {
  const url = checkUrl(endpoint)
  return async (input) => {
    const r = await fetch(url, {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(45000),
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
      body: JSON.stringify({
        model,
        messages: [
          {
            role: 'system',
            content:
              `检查已有团队方法的必要前提、停止规则和反证。报告次数不能证明事实。仅当方法步骤在逻辑上必须依赖未声明的条件时建议 narrow，condition 为词典 conditions 中一个键。存在严重逻辑错误并有反证信号时 isolate，其他 keep。不得发明验证、放宽范围或按改写提升可信度。严格返回 JSON {"action":"keep|narrow|isolate","condition":null}。词典` +
              JSON.stringify(dictionary),
          },
          { role: 'user', content: JSON.stringify(input) },
        ],
        temperature: 0,
        max_tokens: 512,
        response_format: { type: 'json_object' },
      }),
    })
    if (!r.ok) throw Error('review unavailable')
    const data = (await r.json()) as any
    return evaluation.parse(JSON.parse(data.choices[0].message.content))
  }
}
