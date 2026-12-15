import { dictionary, checkUrl } from '../shared/method.js'
import { evaluation, type Evaluate } from './evolve.js'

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
