-- Curated analytics views for "Ask the data" (§14.2 AI-06). No PII, no answer keys. ai_reader gets SELECT on these only.
CREATE OR REPLACE VIEW app.v_results AS
SELECT r.exam_id, e.title AS exam_title, p.code AS program_code, d.code AS department_code, f.code AS faculty_code,
       r.total_score::float AS total_score, r.total_questions, r.percentage::float AS percentage, r.eligibility,
       r.failed_sections, r.time_taken_sec, r.disqualified, r.integrity_status, r.status AS result_status,
       cp.hsc_group, cp.ssc_gpa::float AS ssc_gpa, cp.hsc_gpa::float AS hsc_gpa
FROM app.results r
JOIN app.exams e ON e.id = r.exam_id
JOIN app.programs p ON p.id = r.program_id
JOIN app.departments d ON d.id = p.department_id
JOIN app.faculties f ON f.id = d.faculty_id
JOIN app.candidate_profiles cp ON cp.user_id = r.candidate_id;
--> statement-breakpoint
CREATE OR REPLACE VIEW app.v_section_scores AS
SELECT r.exam_id, p.code AS program_code, kv.key AS section_code, (kv.value->>'percent')::float AS percent,
       (kv.value->>'correct')::int AS correct, (kv.value->>'total')::int AS total, r.disqualified
FROM app.results r
JOIN app.programs p ON p.id = r.program_id
CROSS JOIN LATERAL jsonb_each(r.section_scores) kv;
--> statement-breakpoint
CREATE OR REPLACE VIEW app.v_sessions AS
SELECT s.exam_id, p.code AS program_code, s.status, s.risk_level, s.risk_score::float AS risk_score,
       s.offline_total_sec, s.resume_count, s.started_at, s.submitted_at, s.violation_counts
FROM app.sessions s
JOIN app.candidate_profiles cp ON cp.user_id = s.candidate_id
JOIN app.programs p ON p.id = cp.program_id;
--> statement-breakpoint
CREATE OR REPLACE VIEW app.v_registrations AS
SELECT g.exam_id, p.code AS program_code, d.code AS department_code, f.code AS faculty_code, g.status, g.created_at,
       (u.email_verified_at IS NOT NULL) AS email_verified
FROM app.registrations g
JOIN app.users u ON u.id = g.candidate_id
JOIN app.candidate_profiles cp ON cp.user_id = g.candidate_id
JOIN app.programs p ON p.id = cp.program_id
JOIN app.departments d ON d.id = p.department_id
JOIN app.faculties f ON f.id = d.faculty_id;
--> statement-breakpoint
CREATE OR REPLACE VIEW app.v_items AS
SELECT q.id AS question_id, s.code AS section_code, q.difficulty, q.status, q.served_count, d.code AS department_code,
       (q.stats->>'pCorrect')::float AS p_correct, (q.stats->>'discrimination')::float AS discrimination,
       (q.stats->>'avgTimeMs')::float AS avg_time_ms
FROM app.questions q
JOIN app.sections s ON s.id = q.section_id
JOIN app.departments d ON d.id = q.department_id;
--> statement-breakpoint
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ai_reader') THEN
    GRANT SELECT ON app.v_results, app.v_section_scores, app.v_sessions, app.v_registrations, app.v_items TO ai_reader;
  END IF;
END $$;
