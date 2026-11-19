import type { ComponentType } from 'react'
import {
  Activity,
  BarChart3,
  CalendarRange,
  ClipboardCheck,
  FileQuestion,
  Gauge,
  Home,
  MessageSquareText,
  Network,
  ScrollText,
  Settings,
  ShieldAlert,
  Trophy,
  Users,
} from 'lucide-react'
import type { Action } from '@diu/domain'

export interface NavItem {
  to: string
  label: string
  icon: ComponentType<{ className?: string }>
  can?: Action | Action[]
}
export interface NavSection {
  id: string
  label: string
  items: NavItem[]
}

/** Grouped navigation (R-068). Visibility comes from `can()`, never from hard-coded roles. */
export const NAV_SECTIONS: NavSection[] = [
  {
    id: 'work',
    label: 'Work',
    items: [
      { to: '/', label: 'Home', icon: Home },
      { to: '/questions', label: 'Questions', icon: FileQuestion, can: 'question.view' },
      {
        to: '/reviews',
        label: 'Review queue',
        icon: ClipboardCheck,
        can: ['question.review_dept', 'question.approve_final'],
      },
      { to: '/exams', label: 'Exams', icon: CalendarRange, can: 'exam.view' },
    ],
  },
  {
    id: 'operations',
    label: 'Operations',
    items: [
      { to: '/live', label: 'Live console', icon: Activity, can: 'live.view' },
      { to: '/integrity', label: 'Integrity', icon: ShieldAlert, can: 'integrity.view' },
      { to: '/results', label: 'Results', icon: Trophy, can: 'results.view' },
    ],
  },
  {
    id: 'insight',
    label: 'Insight',
    items: [
      { to: '/analytics', label: 'Analytics', icon: BarChart3, can: 'analytics.view' },
      { to: '/ask', label: 'Ask the data', icon: MessageSquareText, can: 'analytics.view' },
    ],
  },
  {
    id: 'administration',
    label: 'Administration',
    items: [
      { to: '/users', label: 'Users', icon: Users, can: 'users.manage' },
      { to: '/org', label: 'Org units', icon: Network, can: 'org.view' },
      { to: '/settings', label: 'Settings', icon: Settings, can: 'settings.manage' },
      { to: '/audit', label: 'Audit log', icon: ScrollText, can: 'audit.view' },
      { to: '/health', label: 'System health', icon: Gauge, can: 'settings.manage' },
    ],
  },
]

export const NAV: NavItem[] = NAV_SECTIONS.flatMap((s) => s.items)

const allowed = (n: NavItem, can: (a: Action) => boolean) =>
  !n.can || (Array.isArray(n.can) ? n.can.some((a) => can(a)) : can(n.can))

/** Sections with the items `can` allows; a section left empty is dropped. */
export function visibleSections(can: (a: Action) => boolean): NavSection[] {
  return NAV_SECTIONS.map((s) => ({ ...s, items: s.items.filter((n) => allowed(n, can)) })).filter(
    (s) => s.items.length > 0,
  )
}
