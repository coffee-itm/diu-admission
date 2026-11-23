import { describe, expect, it } from 'vitest'
import { crumbsFor } from './crumbs'

const labels = (p: string) => crumbsFor(p).map((c) => c.label)
const hrefs = (p: string) => crumbsFor(p).map((c) => c.href)

describe('crumbsFor', () => {
  it('home is a single crumb', () => {
    expect(labels('/')).toEqual(['Home'])
  })
  it('list pages', () => {
    expect(labels('/exams')).toEqual(['Home', 'Exams'])
    expect(hrefs('/exams')).toEqual(['/', undefined])
  })
  it('new', () => {
    expect(labels('/exams/new')).toEqual(['Home', 'Exams', 'New exam'])
  })
  it('detail and edit link back up the trail', () => {
    expect(labels('/exams/7c1f')).toEqual(['Home', 'Exams', 'Exam'])
    expect(labels('/exams/7c1f/edit')).toEqual(['Home', 'Exams', 'Exam', 'Edit'])
    expect(hrefs('/exams/7c1f/edit')).toEqual(['/', '/exams', '/exams/7c1f', undefined])
  })
  it('questions and integrity', () => {
    expect(labels('/questions/abc/edit')).toEqual(['Home', 'Questions', 'Question', 'Edit'])
    expect(labels('/questions/new')).toEqual(['Home', 'Questions', 'New question'])
    expect(labels('/integrity/9')).toEqual(['Home', 'Integrity', 'Case'])
  })
  it('names sections that differ from their path', () => {
    expect(labels('/reviews')).toEqual(['Home', 'Review queue'])
    expect(labels('/org')).toEqual(['Home', 'Org units'])
    expect(labels('/ask')).toEqual(['Home', 'Ask the data'])
  })
  it('ignores a trailing slash and the query', () => {
    expect(labels('/exams/?x=1')).toEqual(['Home', 'Exams'])
  })
  it('unknown path falls back to Home', () => {
    expect(labels('/nope')).toEqual(['Home'])
    expect(labels('/nope/deeper')).toEqual(['Home'])
  })
})
