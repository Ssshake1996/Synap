# Working on Synap with an agent

Synap turns observed software troubleshooting into reviewable methods. The team service is independent of DSH. Keep personal data and concrete evidence local.

## Long-term goal

**在模型、工具、权限和总预算相同的前提下，Synap 应从日常工作学习，让 Agent 独立解决更多未见问题，更快通过已有任务的独立验收。**

Read the [design](DESIGN.md). Project and domain labels are optional. Explicit conditions and version boundaries still apply. Preserve counterexamples and invalidate every dependent revision on withdrawal. Compare alternatives within the patrol budget, retain opposite evidence and require local authorization. Count independently solved tasks and paired completion times on common successes.

Use project-independent representations. Test unfamiliar projects without registering domain types or hand-writing per-project parsers. Keep declared requirements separate from observed outcomes, shared procedures and tentative explanations. Evaluate progress on held-out developer and tester work with independent checks, negative cases, changed requirements and withdrawal. Remembering more records alone is insufficient.

On this development checkout keep working data inside the project. In a dedicated PowerShell session run `. .\scripts\project-env.ps1` from the repository root. Keep `tmp/`, `var/`, `.work/` and `.synap-pilot/` untracked. Use only disposable synthetic inputs in automated tests.

## 团队部署

请按 [中文部署与运维指南](DEPLOY.zh-CN.md) 选择外置 PostgreSQL 或内置 PGlite，核对原库编号。自检入口为 `node dist/server/doctor.js --url http://127.0.0.1:7437`。以下开发示例只操作临时库，不会部署团队服务。

## First run

Use Node.js 24.11.1 or a compatible 24.x and Python 3.10+ with `python` on PATH for packaging. From the repository root run the following commands.

```sh
npm ci --no-audit --no-fund
npm run example
npm run example:compose
npm run accept
```

No DSH installation, credentials, external model or running database are required for these exercises. The first install needs access to a package registry or a populated package cache. The examples create isolated local databases and bind only to loopback. They do not read DSH sessions.

## Pick the smallest reproducible change

| If changing | Start here | Test the boundary |
| --- | --- | --- |
| Tool contracts | `src/client/tools.ts`, `src/client/results.ts` | ambiguous response, exit conflict, missing identity, untrusted quotation |
| Multi-turn extraction | `src/client/local.ts`, `window.ts`, `recovery.ts` and `observe.ts` in that directory | restart, stale result, changed target or criterion, private session |
| Schema or vocabulary | `src/shared/method.ts`, `src/shared/plan.ts` | old fingerprints, canonical form, wire compatibility, dictionary mismatch |
| DSH integration | `src/dsh/host.ts`, `src/client/sync.ts` and `intent.ts` | user veto, no approval by recall, stale revisions, byte limit |
| MCP and team service | `src/server/http.ts`, `catalog.ts`, `relations.ts` and `planner.ts` | pending links, conflicts, counterevidence, revoked or deleted intermediate step |
| Evaluation | `fixtures/`, `examples/`, `evals/` and `tests/` | add expected outcomes before adapting implementation |

1. Read the relevant contract and a failing example. Preserve the user's existing changes. Keep generated `dist/` and plugin bundles out of commits.
2. Use synthetic values only. Add a positive case and a plausible counterexample. Put the label in `evals/expected.json` for positive cases. An absent ID means the extraction must abstain. Keep the offline adapter independent of the labels.
3. Run a focused test with `node --import tsx --test tests/recovery.test.ts`. Run `npm run accept` before handing off. For distribution changes also run `npm run package` in a clean checkout.
4. Report the input, expected outcome, observed result and limits. Separate offline fixture checks from live-model and real-session evidence.

## Invariants

- Raw conversations, paths, arguments, account information, local identifiers and their hashes do not belong in team requests, model projections, repository fixtures or CI logs. A protected pre-upgrade session and its descendants must not trigger Synap model requests or uploads.
- A command exit, message wording or successful write alone cannot prove a task outcome. Keep unsuccessful interventions separate from recommended steps. Test the evidence boundary for each failure. A new eligible method publishes immediately after server validation. Only server-side governance can revise or remove it. A repeated check demonstrates an observation under a specific condition, not optimality.
- A retrieval is advisory. Use independent evidence before approving an edge. A model response cannot grant execution or publication permission. The exercise's simulated operator and ABAB consent are for disposable fixtures only.
- Verify revisions and revocations before injection. Retain the deletion archive across restores. Count distinct deletions for cooldowns. Re-entry requires new evidence after expiry. Preserve offline retries, request IDs, data and installation identifiers during upgrades.
- Keep CI self-contained. Never add a real session export, a secret, a private endpoint or a developer profile to this repository. Do not push tags or publish a release without the maintainer's authorization.

## Example task for a coding agent

> Add a synthetic case in which a configuration reload appears successful but the final independent read points to a different environment. Reproduce it first. Reject unsupported recovery without suppressing a valid same-environment control. Run focused tests and the full acceptance suite. Explain which result fields justify the decision.

See [architecture](ARCHITECTURE.md), [example guide](examples/README.md), [scoring](evals/README.md) and [acceptance](ACCEPTANCE.md).
