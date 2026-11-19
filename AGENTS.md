# Agent rules (DIU Admission v2)

The source of truth is [`docs/rebuild_plan.md`](docs/rebuild_plan.md). Task status lives in [`docs/STATUS.md`](docs/STATUS.md).

1. One task (§16) per session. Read §2, the sections its feature IDs point to, and §18.2.
2. Contracts first: API changes start in `packages/schemas`. Business rules live in `packages/domain` (pure, no IO).
3. Never send `is_correct`/explanations to candidate routes; never return a `withheld` result to a candidate. The
   integration suites `apps/api/test/session.test.ts` enforce this — keep them green.
4. React Compiler: no `useMemo`/`useCallback`/`memo`. Import routing from `react-router`.
5. Styling: semantic tokens only (`bg-surface`, `text-muted-foreground`…). ESLint rejects raw colors in `apps/*`.
6. Validate every input with Zod, authorize with `packages/domain/src/policy.ts`, audit every staff write (`writeAudit`).
7. Done = `pnpm lint typecheck test` + `pnpm test:integration` (+ E2E for touched journeys) green and STATUS.md updated.
8. Work through the delivery pipeline in [`docs/PIPELINE.md`](docs/PIPELINE.md): plan (Opus) → human approves → build
   (Sonnet) → test (Haiku) → review (Opus). In Claude Code run `/pipeline [task ID]`; with no ID it picks the next task.
