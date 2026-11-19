# Exam-day checklist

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
