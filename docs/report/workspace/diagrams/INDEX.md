# Diagram index

Six TikZ figures for the report. Each `.tex` is self-contained and compiles to
`<stem>.pdf`; `make_diagrams.sh` rebuilds every `.pdf` and a 200 dpi `<stem>.png`
from it. Print each at 14 cm wide (or a little less) so the smallest label stays
above 7 pt.

| File | What it shows | Figure |
|---|---|---|
| `bpmn.tex` | BPMN swimlane (Candidate, Faculty Member, Department Head, Dean, Administrator) for the full admission process: register and verify, register for exam, sit and submit, answer approval workflow, create and publish exam, live-console and integrity review, scheduled release and result view. Rounded-rect tasks, thin start / thick end circles, labelled exclusive gateways, dashed message flows, legend. | Figure 3.1 |
| `usecase.tex` | UML use case diagram, boundary "DIU Admission". Actor left: Candidate (12 use cases, incl. Webcam proctoring and Safe Exam Browser check). Actors right: Faculty Member, Department Head, Dean, Administrator. `<<include>>` (Sit exam -> Start session; Submit exam -> Score on server), `<<extend>>` (Webcam proctoring -> Sit exam; SEB check -> Start session). System-constraint note inside the boundary. | Figure 3.2 |
| `activity.tex` | UML activity diagram of one exam session: dashboard, exam-window check, pre-check, declaration, server session creation, fork (question delivery / heartbeat / integrity / autosave), reconnect decision, violation policy, time-remaining loop, flush and score to `withheld`, "results published at `<releaseAt>`", wait, scheduled release, view result. Shows the autosave hot path (Valkey, then batched flush to Postgres). | Figure 3.3 |
| `sequence.tex` | UML sequence diagram (hand-rolled TikZ), lifelines Candidate browser, API (Fastify), Valkey, Postgres, Worker. Ten numbered groups: start session, fetch question, answer/autosave, heartbeat, integrity detection, worker flush, submit, withheld result (403 RESULT_WITHHELD), scheduled release, view result. | Figure 3.4 |
| `architecture.tex` | Deployment topology as running: two SPAs on Vercel (separate origins); on the cloud VM, nginx :80 -> Caddy :8080 -> api :3000 plus worker, Valkey 8 and a backup container; managed cloud: Supabase PostgreSQL + pgvector through the Supavisor pooler, Cloudflare R2, SMTP provider, OpenAI-compatible AI provider. Dashed group boxes for Browser / Cloud VM / Managed cloud; every arrow labelled with protocol and credential. | Figure 4.2 |
| `er.tex` | Entity-relationship diagram of all 30 tables of schema `app` in four columns (organisation/identity, question bank, exams/sessions, results/system). Double border = append-only hash-chained table. Dagger = `question_options.is_correct`, the answer key. U = a uniqueness rule the database enforces. Cardinality is text (1 / N / 0..1), not a crow's foot. | Figure 4.3 |

Build:

```
./make_diagrams.sh
```
