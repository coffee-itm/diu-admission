# Delivery pipeline (multi-model)

How every task is built. The goal: spend the strongest model only where judgement matters (planning, review) and move
the bulk work (writing code, reading test logs) to cheaper models. Any agent working on this repo follows this file.
In Claude Code it is automated by the `/pipeline` skill (`.claude/skills/pipeline/SKILL.md`) and the subagents in
`.claude/agents/`.

## Stages

|  #  | Stage  | Who                         | Model               | Input                                                         | Output                              |
| :-: | :----- | :-------------------------- | :------------------ | :------------------------------------------------------------ | :---------------------------------- |
|  0  | Pick   | orchestrator (main session) | Opus                | `docs/STATUS.md`                                              | one task ID                         |
|  1  | Plan   | orchestrator                | Opus, effort high   | task ID, `rebuild_plan.md` §2 + linked sections + §18.2, code | `docs/plans/<ID>.md`                |
|  ⏸  | Gate   | **human**                   | —                   | the plan file                                                 | approve / change                    |
|  2  | Build  | `builder` subagent          | Sonnet, effort high | the plan file                                                 | code + tests + STATUS.md update     |
|  3  | Test   | `test-runner` subagent      | Haiku, effort low   | which suites to run                                           | PASS, or trimmed failures only      |
|  4  | Review | `reviewer` subagent         | Opus, effort high   | plan file + `git diff`                                        | verdict + findings                  |
|  5  | Report | orchestrator                | Opus                | all of the above                                              | summary to the human; human commits |

Loops:

- **Test red** → `builder` gets the failure summary and fixes → `test-runner` again. **Max 2 fix rounds.** Still red →
  the orchestrator investigates itself (and may revise the plan).
- **Review has blocking findings** → `builder` fixes → `test-runner` → `reviewer` once more. Still blocking → stop and
  report to the human.
- Advisory (non-blocking) review findings are listed in the report and, if worth doing, added to STATUS.md
  "Known defects / follow-ups" instead of growing the current task.

## Rules

1. **One task per run** (AGENTS.md rule 1). A task is a STATUS.md row (`R-0xx`) or a "Known defects" entry (`D-xx`).
2. **The plan file is the handoff.** Subagents start cold; they read the plan instead of re-exploring the repo. A plan
   must therefore name exact files, functions, contracts and acceptance tests.
3. **The test-runner never fixes anything** and returns at most ~60 lines. Raw logs stay in its scratch files.
4. **The reviewer sees only the plan and the diff**, never the build transcript, so the review is independent.
5. **Nobody but the human commits or pushes**, unless the human said so for this run.
6. **Pick order** when the human does not name a task: (a) open "Known defects" by severity, (b) the first 🟡/⬜ row in
   STATUS.md whose remaining gap can be closed in code on this machine. Rows blocked on things only the human can
   provide (staging host, Supabase, real devices, pen test, AI key) are skipped and mentioned in the report.
7. Done = AGENTS.md rule 7: `pnpm lint typecheck test` + `pnpm test:integration` (+ E2E for touched journeys) green,
   review clean, STATUS.md updated. Run `pnpm openapi` when routes or schemas change and commit `docs/api/openapi.json`
   (CI fails on a stale file).

## Plan file template (`docs/plans/<ID>.md`)

```markdown
# <ID> — <title>

Status: draft | approved | built | done
Spec: rebuild_plan.md §… (feature IDs …)

## Goal

One paragraph: what is true when this is done.

## Changes

- `path/to/file.ts` — what changes and why (function names).
- Contracts first: `packages/schemas` … ; rules: `packages/domain` …

## Acceptance tests

- `apps/api/test/….test.ts` — "<test name>": setup → action → expected.
- Unit: …

## Suites to run

unit · integration · E2E <journey> (only if a candidate/console journey changed)

## Risks / non-goals

- …
```

## Running without Claude Code

Another agent (or a human) follows the same stages by hand: write the plan file, implement it, run the Definition of
Done commands, then review the diff against the reviewer checklist in `.claude/agents/reviewer.md`.
