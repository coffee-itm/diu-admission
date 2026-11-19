---
name: pipeline
description: Run the multi-model delivery pipeline (plan with Opus → build with Sonnet → test with Haiku → review with Opus) for one DIU Admission task. Use when asked to continue building the project, work on a STATUS.md task (R-0xx) or known defect (D-xx), or "run the pipeline". Args - optional task ID.
---

# /pipeline [task ID]

You are the **orchestrator** (main session, Opus). Follow `docs/PIPELINE.md`; this file is the step-by-step runbook.
Keep your own context small: delegate building and test runs, and read only the subagents' summaries.

## 0. Pick

- With an argument, use that task.
- Without one, apply the pick order in `docs/PIPELINE.md` rule 6 (Known defects first, then the first actionable
  🟡/⬜ row in `docs/STATUS.md`). Tell the human which task you picked and why in one line.
- If `docs/plans/<ID>.md` already exists with `Status: approved` or `built`, resume at the matching stage.

## 1. Plan (you)

Read `AGENTS.md`, `rebuild_plan.md` §2, the sections the task's feature IDs point to, and §18.2. Then read the relevant
code. Write `docs/plans/<ID>.md` from the template in `docs/PIPELINE.md`. Name exact files, functions, tests, and
which suites to run.

**Gate:** show the human the plan (use `send_to_user` if available, otherwise your reply) and wait for approval. On
approval set `Status: approved`. Skip the gate only if the human said "no plan gate" for this run.

## 2. Build

Call the Agent tool with `subagent_type: "builder"` and `run_in_background: false`. Prompt:
`Implement docs/plans/<ID>.md.` On a fix round, add the failure or review summary verbatim.

## 3. Test

Call the Agent tool with `subagent_type: "test-runner"` and `run_in_background: false`. Prompt: the suites from the
plan (say "include E2E" only if the plan lists it).

- `PASS`: go to 4.
- `FAIL`: back to 2 with the failures. **At most 2 fix rounds**, then debug it yourself (you may revise the plan; tell
  the human).
- `BLOCKED`: report to the human (e.g. Docker not running).

## 4. Review

Call the Agent tool with `subagent_type: "reviewer"` and `run_in_background: false`. Prompt: `Review the change for
docs/plans/<ID>.md.` List the changed files if git has no commits to diff against.

- `APPROVE`: go to 5.
- `CHANGES_REQUIRED`: builder fixes the blocking items → test-runner → reviewer **once more**. Still blocking → stop
  and report.
- Add advisory findings worth doing to STATUS.md "Known defects / follow-ups" as new `D-xx` entries.

## 5. Report

Set the plan's `Status: done`, make sure STATUS.md reflects the task, and give the human:

- what changed (files) and the tests that prove it
- suite results from the test-runner, quoted, not paraphrased
- review verdict and any follow-ups added
- the next task you would pick

Do not commit or push unless the human asked. If they did, use Conventional Commits (commitlint is enforced).

## Continuing

If the human asked to keep going, start again at step 0 with the next task. Pause at each plan gate.
