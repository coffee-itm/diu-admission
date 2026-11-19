-- §8.5 analytics materialized views (R-033). Grain is (exam, program) so role scope (§3.2) still applies by joining
-- programs/departments at read time. Averages are stored as sum + count so they can be re-aggregated across programs.
-- Refreshed by the worker job `refreshAnalytics` (every minute, only when the change counter moved).
CREATE SEQUENCE IF NOT EXISTS app.analytics_change_seq;
--> statement-breakpoint
-- Statement-level "something changed" signal. A sequence is non-transactional and lock-free, so this adds nothing
-- measurable to the exam hot path (no row is updated, nothing to contend on).
CREATE OR REPLACE FUNCTION app.analytics_touch() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, pg_temp AS $$
BEGIN
  PERFORM nextval('app.analytics_change_seq');
  RETURN NULL;
END $$;
--> statement-breakpoint
CREATE TRIGGER registrations_analytics_touch AFTER INSERT OR UPDATE OR DELETE ON app.registrations FOR EACH STATEMENT EXECUTE FUNCTION app.analytics_touch();
--> statement-breakpoint
CREATE TRIGGER sessions_analytics_touch AFTER INSERT OR UPDATE OR DELETE ON app.sessions FOR EACH STATEMENT EXECUTE FUNCTION app.analytics_touch();
--> statement-breakpoint
CREATE TRIGGER results_analytics_touch AFTER INSERT OR UPDATE OR DELETE ON app.results FOR EACH STATEMENT EXECUTE FUNCTION app.analytics_touch();
--> statement-breakpoint
CREATE TRIGGER users_analytics_touch AFTER UPDATE OF email_verified_at ON app.users FOR EACH STATEMENT EXECUTE FUNCTION app.analytics_touch();
--> statement-breakpoint
CREATE MATERIALIZED VIEW app.mv_program_breakdown AS
SELECT g.exam_id, cp.program_id,
  count(*)::int AS registrations,
  count(*) FILTER (WHERE u.email_verified_at IS NOT NULL)::int AS verified,
  count(s.id)::int AS started,
  count(*) FILTER (WHERE s.status IN ('submitted', 'expired'))::int AS completed,
  count(*) FILTER (WHERE s.status IN ('terminated', 'disqualified'))::int AS terminated,
  count(r.id)::int AS results,
  coalesce(sum(r.percentage) FILTER (WHERE NOT r.disqualified), 0)::numeric AS pct_sum,
  count(r.id) FILTER (WHERE NOT r.disqualified)::int AS pct_n,
  count(*) FILTER (WHERE r.eligibility = 'ELIGIBLE' AND NOT r.disqualified)::int AS eligible,
  count(*) FILTER (WHERE r.eligibility = 'CONDITIONALLY_ELIGIBLE' AND NOT r.disqualified)::int AS conditional,
  count(*) FILTER (WHERE r.eligibility = 'NOT_ELIGIBLE' AND NOT r.disqualified)::int AS not_eligible,
  count(*) FILTER (WHERE r.disqualified)::int AS disqualified,
  count(*) FILTER (WHERE s.risk_level = 'low')::int AS risk_low,
  count(*) FILTER (WHERE s.risk_level = 'medium')::int AS risk_medium,
  count(*) FILTER (WHERE s.risk_level = 'high')::int AS risk_high
FROM app.registrations g
JOIN app.users u ON u.id = g.candidate_id
JOIN app.candidate_profiles cp ON cp.user_id = g.candidate_id
LEFT JOIN app.sessions s ON s.registration_id = g.id
LEFT JOIN app.results r ON r.session_id = s.id
GROUP BY g.exam_id, cp.program_id;
--> statement-breakpoint
CREATE UNIQUE INDEX mv_program_breakdown_pk ON app.mv_program_breakdown (exam_id, program_id);
--> statement-breakpoint
CREATE MATERIALIZED VIEW app.mv_section_averages AS
SELECT r.exam_id, r.program_id, kv.key AS section_code,
  sum((kv.value->>'percent')::numeric) AS pct_sum, count(*)::int AS n
FROM app.results r
CROSS JOIN LATERAL jsonb_each(r.section_scores) kv
WHERE NOT r.disqualified
GROUP BY r.exam_id, r.program_id, kv.key;
--> statement-breakpoint
CREATE UNIQUE INDEX mv_section_averages_pk ON app.mv_section_averages (exam_id, program_id, section_code);
--> statement-breakpoint
CREATE MATERIALIZED VIEW app.mv_score_distribution AS
SELECT r.exam_id, r.program_id, least(floor(r.percentage / 10) * 10, 90)::int AS bucket, count(*)::int AS n
FROM app.results r
WHERE NOT r.disqualified
GROUP BY 1, 2, 3;
--> statement-breakpoint
CREATE UNIQUE INDEX mv_score_distribution_pk ON app.mv_score_distribution (exam_id, program_id, bucket);
--> statement-breakpoint
CREATE MATERIALIZED VIEW app.mv_submission_timeline AS
SELECT r.exam_id, r.program_id, date_bin('10 minutes', r.submitted_at, timestamptz '2000-01-01') AS at, count(*)::int AS n
FROM app.results r
GROUP BY 1, 2, 3;
--> statement-breakpoint
CREATE UNIQUE INDEX mv_submission_timeline_pk ON app.mv_submission_timeline (exam_id, program_id, at);
--> statement-breakpoint
-- Per item per exam (F-AN-05). Unanswered served items count as not correct, like the original query.
CREATE MATERIALIZED VIEW app.mv_item_stats AS
SELECT x.exam_id, a.question_id,
  count(*)::int AS served,
  count(*) FILTER (WHERE o.is_correct)::int AS correct,
  coalesce(sum(a.time_ms), 0)::bigint AS time_sum
FROM app.session_answers a
JOIN app.sessions x ON x.id = a.session_id AND x.status <> 'active'
LEFT JOIN app.question_options o ON o.id = a.option_id
GROUP BY x.exam_id, a.question_id;
--> statement-breakpoint
CREATE UNIQUE INDEX mv_item_stats_pk ON app.mv_item_stats (exam_id, question_id);
--> statement-breakpoint
-- REFRESH needs ownership; the app role (app_rw) calls this definer function instead.
CREATE OR REPLACE FUNCTION app.refresh_analytics() RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, pg_temp AS $$
BEGIN
  REFRESH MATERIALIZED VIEW CONCURRENTLY app.mv_program_breakdown;
  REFRESH MATERIALIZED VIEW CONCURRENTLY app.mv_section_averages;
  REFRESH MATERIALIZED VIEW CONCURRENTLY app.mv_score_distribution;
  REFRESH MATERIALIZED VIEW CONCURRENTLY app.mv_submission_timeline;
  REFRESH MATERIALIZED VIEW CONCURRENTLY app.mv_item_stats;
END $$;
--> statement-breakpoint
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_rw') THEN
    GRANT SELECT ON app.mv_program_breakdown, app.mv_section_averages, app.mv_score_distribution, app.mv_submission_timeline, app.mv_item_stats TO app_rw;
    GRANT USAGE, SELECT ON SEQUENCE app.analytics_change_seq TO app_rw;
    GRANT EXECUTE ON FUNCTION app.refresh_analytics() TO app_rw;
  END IF;
END $$;
