// Research controls only. The production plugin never imports this file.
import { z } from 'zod'
import { problem, conditions } from '../src/shared/method.ts'
import { branch } from '../src/shared/plan.ts'

export const probePrompt =
  '从当前用户意图生成最少的检索条件 items。每条仅含 role 和 keys。只用枚举，没有可靠目标返回 {"items":[]}。不补全排障方案，不推断未报告的结果。\n1. 先判语气，再选目标。只保留亲测现象 observed、明确的问题 question、未证实的假设或 if 条件 hypothesis。引文、举例、否认、撤回、没执行的内容不作为目标。只问能否证明某事，不能认定已证明。每个独立目标各写一条，相同目标不要重复。\n2. 排障主题用一个主题键。顺序相关测试用 order，超时用 slow，缓存用 cache。仅 observed 可另附一个最具体的观察键。先区分实验组与对照组，红/绿分别指失败/通过。order 的分支互斥：用等长等待代替前序仍然失败才是 waitFails；前序触发而等长等待成功才是 onlyGroup；独立执行也失败才是 singleFails。未做等待对照就保留主题。猜测和提问只写主题，不能填分支。\n3. 命令类每条只填一个明确查问或实际执行的操作键。pg_settings 的 pending_restart→pgPending，SHOW→pgShow，pg_reload_conf→pgReload，nginx -t→nginxCheck，nginx -s reload→nginxReload，systemctl status→unitStatus，systemctl restart→unitRestart。检查、信号、状态成功都不能推出修改、生效或后续操作。忽略纯引述、否定的命令。\n4. 机制类不强套主题。将同一对照的已知各维度合写一条，各至多一个，未知省略。变量如到达先后 arrival、跨界 boundary、重复投递 repetitions；测量如可见版本 revision、业务归属日 date、副作用次数 count；范围如全量 snapshot、增量 delta、单条 record、事务 transaction。实测相对变化才加 lower/higher/different，不变省略方向。没读过某指标只省略它。\n5. 附加控制各自单列：缺少操作能力用 missing（顺序不可控用 serial），明确禁查某主题用 exclude，纠正已发布的方法用 correction 与主题，继续上次实测用 continue 与一个新分支，换题用 reset 与空数组。明确本机事实才用 fact 与原消息行号字符串。'

export function nestedProbe(vocabulary) {
  const lines = Array.from({ length: 32 }, (_, i) => String(i + 1))
  const keys = vocabulary.keys.items.enum.filter((k) => !lines.includes(k))
  const rule = (role, keys) => z.strictObject({ role: z.literal(role), keys })
  return z.strictObject({
    items: z
      .array(
        z.union([
          z.strictObject({
            role: z.enum(vocabulary.role.enum.slice(0, 6)),
            keys: z
              .array(z.enum(keys))
              .min(1)
              .max(8)
              .describe(
                'One topic and at most one outcome, OR one explicit operation, OR one comparison with at most one key per dimension.',
              ),
          }),
          rule(
            'missing',
            z
              .array(z.enum(Object.keys(conditions)))
              .min(1)
              .max(6),
          ),
          rule('exclude', z.array(problem).min(1).max(4)),
          rule('correction', z.array(problem).length(1)),
          rule('continue', z.array(branch).length(1)),
          rule('reset', z.array(z.string()).max(0)),
          rule('fact', z.array(z.enum(lines)).length(1)),
        ]),
      )
      .max(12),
  })
}
