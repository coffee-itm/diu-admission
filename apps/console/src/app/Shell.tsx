import { useState, type ComponentType } from 'react'
import { NavLink, Outlet, useNavigate } from 'react-router'
import {
  MessageSquareText,
  Activity,
  BarChart3,
  ClipboardCheck,
  FileQuestion,
  Gauge,
  Home,
  LogOut,
  Menu,
  Network,
  ScrollText,
  Search,
  Settings,
  ShieldAlert,
  Trophy,
  Users,
  CalendarRange,
} from 'lucide-react'
import type { Action } from '@diu/domain'
import { Button, cn, CommandPalette, Dialog, SheetContent, ThemeToggle } from '@diu/ui'
import { api } from '../lib/api'
import { useAuth, useCan } from '../lib/auth'
import { ROLE_LABEL } from '../lib/format'

interface NavItem {
  to: string
  label: string
  icon: ComponentType<{ className?: string }>
  can?: Action | Action[]
}
export const NAV: NavItem[] = [
  { to: '/', label: 'Home', icon: Home },
  { to: '/questions', label: 'Questions', icon: FileQuestion, can: 'question.view' },
  {
    to: '/reviews',
    label: 'Review queue',
    icon: ClipboardCheck,
    can: ['question.review_dept', 'question.approve_final'],
  },
  { to: '/exams', label: 'Exams', icon: CalendarRange, can: 'exam.view' },
  { to: '/live', label: 'Live console', icon: Activity, can: 'live.view' },
  { to: '/integrity', label: 'Integrity', icon: ShieldAlert, can: 'integrity.view' },
  { to: '/results', label: 'Results', icon: Trophy, can: 'results.view' },
  { to: '/analytics', label: 'Analytics', icon: BarChart3, can: 'analytics.view' },
  { to: '/ask', label: 'Ask the data', icon: MessageSquareText, can: 'analytics.view' },
  { to: '/users', label: 'Users', icon: Users, can: 'users.manage' },
  { to: '/org', label: 'Org units', icon: Network, can: 'org.view' },
  { to: '/settings', label: 'Settings', icon: Settings, can: 'settings.manage' },
  { to: '/audit', label: 'Audit log', icon: ScrollText, can: 'audit.view' },
  { to: '/health', label: 'System health', icon: Gauge, can: 'settings.manage' },
]

function useNav() {
  const can = useCan()
  return NAV.filter((n) => !n.can || (Array.isArray(n.can) ? n.can.some((a) => can(a)) : can(n.can)))
}

function Sidebar({ onNavigate }: { onNavigate?: () => void }) {
  const items = useNav()
  return (
    <nav className="grid gap-0.5" aria-label="Main">
      {items.map((n) => (
        <NavLink
          key={n.to}
          to={n.to}
          end={n.to === '/'}
          onClick={onNavigate}
          id={`nav-${n.to.slice(1) || 'home'}`}
          className={({ isActive }) =>
            cn(
              'flex items-center gap-3 rounded-md px-3 py-2 text-sm font-medium transition-colors',
              isActive
                ? 'bg-primary-soft text-primary-soft-foreground'
                : 'text-muted-foreground hover:bg-muted hover:text-foreground',
            )
          }
        >
          <n.icon className="size-4" />
          {n.label}
        </NavLink>
      ))}
    </nav>
  )
}

export function Shell() {
  const user = useAuth((s) => s.user)
  const navigate = useNavigate()
  const items = useNav()
  const [menu, setMenu] = useState(false)
  const [cmd, setCmd] = useState(false)
  const signOut = async () => {
    await api.post('/auth/logout').catch(() => undefined)
    api.setToken(null)
    useAuth.getState().signedOut()
    navigate('/login')
  }
  return (
    <div className="flex min-h-dvh">
      <aside className="sticky top-0 hidden h-dvh w-60 shrink-0 flex-col border-r border-border bg-surface p-3 lg:flex">
        <div className="mb-4 flex items-center gap-2 px-2 py-1">
          <span className="grid size-8 place-items-center rounded-md bg-primary text-sm font-bold text-primary-foreground">
            D
          </span>
          <span className="text-sm font-semibold">DIU Admission</span>
        </div>
        <Sidebar />
        <div className="mt-auto rounded-md bg-surface-sunken p-3 text-xs">
          <p className="truncate font-medium" data-testid="me-name">
            {user?.name}
          </p>
          <p className="text-muted-foreground">{ROLE_LABEL[user?.role ?? '']}</p>
        </div>
      </aside>
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-20 flex h-14 items-center gap-2 border-b border-border bg-surface/90 px-4 backdrop-blur">
          <Button
            variant="ghost"
            size="icon"
            className="lg:hidden"
            onClick={() => setMenu(true)}
            aria-label="Menu"
            id="open-menu"
          >
            <Menu />
          </Button>
          <button
            onClick={() => setCmd(true)}
            className="flex h-9 flex-1 items-center gap-2 rounded-md border border-border bg-surface-sunken px-3 text-sm text-muted-foreground sm:max-w-sm"
            id="open-command"
            data-testid="open-command"
          >
            <Search className="size-4" /> Search…
            <kbd className="ml-auto hidden rounded border border-border px-1.5 text-[10px] sm:inline">⌘K</kbd>
          </button>
          <div className="ml-auto flex items-center gap-1">
            <ThemeToggle />
            <Button
              variant="ghost"
              size="sm"
              onClick={signOut}
              id="sign-out"
              data-testid="sign-out"
              aria-label="Sign out"
            >
              <LogOut /> <span className="hidden sm:inline">Sign out</span>
            </Button>
          </div>
        </header>
        <main className="mx-auto w-full max-w-7xl flex-1 p-4 sm:p-6">
          <Outlet />
        </main>
      </div>
      <Dialog open={menu} onOpenChange={setMenu}>
        <SheetContent title="DIU Admission" side="left">
          <Sidebar onNavigate={() => setMenu(false)} />
        </SheetContent>
      </Dialog>
      <CommandPalette
        open={cmd}
        onOpenChange={setCmd}
        items={[
          ...items.map((n) => ({
            id: n.to,
            label: n.label,
            group: 'Go to',
            icon: <n.icon />,
            run: () => navigate(n.to),
          })),
          ...(items.some((i) => i.to === '/questions')
            ? [
                {
                  id: 'new-q',
                  label: 'New question',
                  group: 'Action',
                  icon: <FileQuestion />,
                  run: () => navigate('/questions/new'),
                },
              ]
            : []),
          ...(items.some((i) => i.to === '/users')
            ? [
                {
                  id: 'invite',
                  label: 'Invite staff',
                  group: 'Action',
                  icon: <Users />,
                  run: () => navigate('/users?invite=1'),
                },
              ]
            : []),
          { id: 'signout', label: 'Sign out', group: 'Account', icon: <LogOut />, run: signOut },
        ]}
      />
    </div>
  )
}
