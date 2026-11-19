import { describe, expect, it } from 'vitest'
import type { Action } from '@diu/domain'
import type { ExamRow } from '@diu/schemas'
import { attentionItems } from './attention'

const NOW = new Date('2026-11-19T06:00:00Z') // 12:00 in Dhaka
const exam = (o: Partial<ExamRow>): ExamRow =>
  ({
    id: 'e1',
    title: 'Fall test',
    status: 'scheduled',
    regStartAt: '2026-11-01T00:00:00Z',
    regEndAt: '2026-11-30T00:00:00Z',
    releasedAt: null,
    releaseAt: null,
    slots: [],
    ...o,
  }) as ExamRow
const all = () => true
const none = (_: Action) => false

describe('attentionItems', () => {
  it('is empty when there is nothing to do', () => {
    expect(attentionItems({ queue: 0, exams: [], now: NOW, can: all })).toEqual([])
  })
  it('lists the review queue first', () => {
    const items = attentionItems({ queue: 3, exams: [exam({})], now: NOW, can: all })
    expect(items[0]).toMatchObject({ id: 'review', to: '/reviews' })
    expect(items[0]!.title).toContain('3')
  })
  it('flags live exams and exams starting today', () => {
    const live = attentionItems({ queue: 0, exams: [exam({ status: 'live' })], now: NOW, can: all })
    expect(live.map((i) => i.id)).toContain('live-e1')
    const today = attentionItems({
      queue: 0,
      exams: [
        exam({
          slots: [{ id: 's', startAt: '2026-11-19T09:00:00Z', endAt: '', capacity: 1, location: null, registered: 0 }],
        }),
      ],
      now: NOW,
      can: all,
    })
    expect(today.map((i) => i.id)).toContain('today-e1')
  })
  it('flags open registration and pending releases', () => {
    const items = attentionItems({
      queue: 0,
      exams: [exam({ id: 'a' }), exam({ id: 'b', status: 'closed', regEndAt: '2026-11-10T00:00:00Z' })],
      now: NOW,
      can: all,
    })
    expect(items.map((i) => i.id)).toEqual(['reg-a', 'release-b'])
  })
  it('skips a release that already happened and respects permissions', () => {
    const released = exam({ status: 'closed', releasedAt: '2026-11-18T00:00:00Z', regEndAt: '2026-11-10T00:00:00Z' })
    expect(attentionItems({ queue: 0, exams: [released], now: NOW, can: all })).toEqual([])
    expect(attentionItems({ queue: 5, exams: [exam({ status: 'live' })], now: NOW, can: none })).toEqual([])
  })
})
