import { create } from 'zustand'
import type { CandidateQuestion, SessionState } from '@diu/schemas'
import type { ChannelStatus } from './channel'

export interface Item {
  index: number
  qid: string
  section: string
  answered: boolean
  flagged: boolean
  visited: boolean
  optionId: string | null
}

interface ExamStore {
  session: (SessionState & { sessionKey: string }) | null
  items: Item[]
  index: number
  questions: Record<number, CandidateQuestion>
  deadline: number
  status: ChannelStatus
  pending: number
  warning: { message: string; level: 'info' | 'warning' | 'final' } | null
  ended: { kind: 'submitted' | 'terminated' | 'kicked' | 'expired'; reason?: string } | null
  remaining: Record<string, number>
  init(s: SessionState & { sessionKey: string }): void
  setIndex(i: number): void
  setQuestion(q: CandidateQuestion): void
  answer(qid: string, opt: string | null): void
  flag(qid: string, on: boolean): void
  setDeadline(ms: number): void
  setStatus(s: ChannelStatus, pending: number): void
  warn(w: ExamStore['warning']): void
  end(e: ExamStore['ended']): void
  setRemaining(r: Record<string, number>): void
  reset(): void
}

export const useExam = create<ExamStore>((set) => ({
  session: null,
  items: [],
  index: 0,
  questions: {},
  deadline: 0,
  status: 'connecting',
  pending: 0,
  warning: null,
  ended: null,
  remaining: {},
  init: (s) => {
    const firstOpen = s.items.findIndex((i) => !i.answered)
    set({
      session: s,
      items: s.items,
      index: firstOpen >= 0 ? firstOpen : 0,
      deadline: Date.parse(s.deadlineAt),
      remaining: s.remaining,
      ended: null,
      warning: null,
      questions: {},
    })
  },
  setIndex: (index) =>
    set((st) => ({ index, items: st.items.map((it) => (it.index === index ? { ...it, visited: true } : it)) })),
  setQuestion: (q) => set((st) => ({ questions: { ...st.questions, [q.index]: q } })),
  answer: (qid, opt) =>
    set((st) => ({
      items: st.items.map((it) => (it.qid === qid ? { ...it, optionId: opt, answered: opt !== null } : it)),
      questions: Object.fromEntries(
        Object.entries(st.questions).map(([k, q]) => [k, q.qid === qid ? { ...q, selected: opt } : q]),
      ),
    })),
  flag: (qid, on) => set((st) => ({ items: st.items.map((it) => (it.qid === qid ? { ...it, flagged: on } : it)) })),
  setDeadline: (deadline) => set({ deadline }),
  setStatus: (status, pending) => set({ status, pending }),
  warn: (warning) => set({ warning }),
  end: (ended) => set((st) => (st.ended ? st : { ended })), // first outcome wins (a later error frame must not rewrite it)
  setRemaining: (remaining) => set({ remaining }),
  reset: () => set({ session: null, items: [], questions: {}, ended: null, warning: null, index: 0 }),
}))
