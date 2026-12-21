# Exam-day checklist

**Native launch gate:** [recovery and durable ACK](failover.md) and authorized staging load must pass first.
Check 2,000 concurrent sessions, WS/autosave p95 <150 ms, candidate REST p95 <300 ms, zero lost acknowledgements
and single finalization. Trigger test alerts for `/v1/health`, `/v1/ready`, queue lag, answer flush age, WS drops,
memory, Valkey AOF errors, disk, pool saturation, SMTP failures and backup age. Scrape only local API and worker
metrics. Enable `diu-exam-backup.timer` with `systemctl enable --now` at T-24h and `disable --now` after the
final slot instead of the legacy marker below. Verify encrypted off-site upload and on-call ownership.

**T-24 h**: pre-flight green on the exam page · Supabase on Pro (compute add-on if > 2,000 concurrent) · backup verified this week ·
`touch /backups/.exam-window` (hourly dumps) · SMTP provider limits checked (Brevo free ≈ 300/day is NOT enough for OTPs at scale — use SES).

**T-1 h**: System health all green · worker heartbeat < 30 s · queue depths ~0 · open the Live console for each slot.

**During**: watch Offline count. **ISP-wide outage** → Live console → _Allow all offline_ (reason: "ISP outage <area>")
before candidates return; they resume inside their remaining time. A single candidate offline too long → _Allow reconnect_ on their row.
Never extend time without a written reason (it is audited).

**After the last slot**: confirm Active = 0 → close the exam → review High-risk sessions on Integrity → set/confirm the release time →
`rm /backups/.exam-window`.

**Release**: Release center shows withheld count; at the release time the worker flips everything in one transaction.
Watch the delivery report; failures are retried ×5 with backoff, then listed.
