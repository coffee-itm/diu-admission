import { describe, expect, it } from 'vitest'
import { guardSql } from './sqlGuard'

describe('Ask-the-data SQL guard (AI-06)', () => {
  it('accepts one SELECT over whitelisted views with LIMIT', () => {
    expect(
      guardSql("select program_code, avg(percentage) from v_results where exam_id = 'x' group by 1 limit 50;").views,
    ).toEqual(['v_results'])
    expect(
      guardSql(
        'select r.program_code, s.section_code from v_results r join v_section_scores s on s.program_code = r.program_code limit 10',
      ).views.sort(),
    ).toEqual(['v_results', 'v_section_scores'])
  })
  it.each([
    ['delete from v_results limit 1', /SELECT|parse/],
    ['update v_results set percentage = 100', /SELECT|parse/],
    ['select * from v_results', /LIMIT/],
    ['select * from v_results limit 5000', /at most 1000/],
    ['select * from users limit 5', /Unknown view/],
    ['select * from app.v_results limit 5', /schema/],
    ['select * from v_results limit 5; drop table x', /one statement/],
    ['select pg_sleep(10) from v_results limit 1', /not allowed/],
    ["select current_setting('x') from v_results limit 1", /not allowed/],
    ['select * from (select * from pg_shadow) x limit 1', /Unknown view|not allowed/],
  ])('rejects %s', (q, msg) => {
    expect(() => guardSql(q)).toThrow(msg)
  })
})
