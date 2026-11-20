import { useRef, useState } from 'react'
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router'
import { FileQuestion, LogOut, Menu, PanelLeftClose, PanelLeftOpen, Search, Users } from 'lucide-react'
import { Breadcrumbs, Button, cn, CommandPalette, Dialog, SheetContent, ThemeToggle } from '@diu/ui'
import { api } from '../lib/api'
import { useAuth, useCan } from '../lib/auth'
import { ROLE_LABEL } from '../lib/format'
import { crumbsFor } from './crumbs'
import { NAV, visibleSections } from './nav'

export { NAV }

const COLLAPSE_KEY = 'diu.console.nav.collapsed'
const crest = `${import.meta.env.BASE_URL}brand/crest-64.png`

/** Sidebar rail state, remembered per browser. Storage can be blocked (private mode, policy): then it just resets. */
function useCollapsed() {
  const [collapsed, set] = useState(() => {
    try {
      return localStorage.getItem(COLLAPSE_KEY) === '1'
    } catch {
      return false
    }
  })
  const toggle = () => {
    const next = !collapsed
    set(next)
    try {
      localStorage.setItem(COLLAPSE_KEY, next ? '1' : '0')
    } catch {
      /* not persisted */
    }
  }
  return [collapsed, toggle] as const
}

const initials = (name?: string) =>
  (name ?? '')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join('')

function Brand({ compact }: { compact?: boolean }) {
  return (
    <span className="flex items-center gap-2.5">
      <img src={crest} alt="" width={32} height={32} className="size-8 shrink-0" />
      {compact ? null : (
        <span className="grid leading-tight">
          <span className="text-sm font-semibold">DIU Admission</span>
          <span className="text-xs text-muted-foreground">Console</span>
        </span>
      )}
    </span>
  )
}

/**
 * Grouped, role-filtered navigation. `collapsed` is the desktop icon rail; the drawer is always expanded. The desktop
 * aside stays in the DOM (CSS-hidden) below `lg`, so the drawer copy takes its own id prefix to keep ids unique.
 */
function Sidebar({
  collapsed = false,
  onNavigate,
  idPrefix = 'nav',
}: {
  collapsed?: boolean
  onNavigate?: () => void
  idPrefix?: string
}) {
  const can = useCan()
  const sections = visibleSections(can)
  return (
    <nav className="grid gap-1 overflow-y-auto" aria-label="Main">
      {sections.map((s, i) => (
        <div key={s.id} className="grid gap-0.5">
          <h2
            className={cn(
              'px-3 pb-1 pt-4 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground',
              collapsed && 'sr-only',
            )}
          >
            {s.label}
          </h2>
          {collapsed && i > 0 ? <div aria-hidden className="mx-3 my-1.5 border-t border-border" /> : null}
          {s.items.map((n) => (
            <NavLink
              key={n.to}
              to={n.to}
              end={n.to === '/'}
              onClick={onNavigate}
              viewTransition
              title={collapsed ? n.label : undefined}
              id={`${idPrefix}-${n.to.slice(1) || 'home'}`}
              className={({ isActive }) =>
                cn(
                  'relative flex items-center gap-3 rounded-md px-3 text-sm font-medium transition-colors motion-reduce:transition-none',
                  onNavigate ? 'min-h-11' : 'min-h-9',
                  collapsed && 'justify-center px-0',
                  isActive
                    ? 'bg-primary-soft text-primary-soft-foreground before:absolute before:inset-y-1.5 before:left-0 before:w-0.5 before:rounded-full before:bg-primary-soft-foreground'
                    : 'text-muted-foreground hover:bg-muted hover:text-foreground',
                )
              }
            >
              <n.icon className="size-4 shrink-0" />
              <span className={cn(collapsed && 'sr-only')}>{n.label}</span>
            </NavLink>
          ))}
        </div>
      ))}
    </nav>
  )
}

export function Shell() {
  const user = useAuth((s) => s.user)
  const can = useCan()
  const navigate = useNavigate()
  const { pathname } = useLocation()
  const items = visibleSections(can).flatMap((s) => s.items)
  const [menu, setMenu] = useState(false)
  const [cmd, setCmd] = useState(false)
  // Radix only restores focus to a <Trigger>; these overlays are opened from state, so return it ourselves.
  const returnTo = useRef<HTMLElement | null>(null)
  const setCommand = (open: boolean) => {
    if (open) returnTo.current = document.activeElement as HTMLElement | null
    else setTimeout(() => returnTo.current?.focus(), 0)
    setCmd(open)
  }
  const [collapsed, toggleCollapsed] = useCollapsed()
  const crumbs = crumbsFor(pathname)
  const signOut = async () => {
    await api.post('/auth/logout').catch(() => undefined)
    api.setToken(null)
    useAuth.getState().signedOut()
    navigate('/login')
  }
  return (
    <div className="flex min-h-dvh">
      <aside
        id="console-sidebar"
        className={cn(
          'sticky top-0 hidden h-dvh shrink-0 flex-col border-r border-border bg-surface p-3 transition-[width] duration-200 [view-transition-name:console-sidebar] motion-reduce:transition-none lg:flex',
          collapsed ? 'w-16' : 'w-60',
        )}
      >
        <div className={cn('mb-1 flex items-center gap-1 py-1', collapsed ? 'flex-col' : 'justify-between px-1')}>
          <Brand compact={collapsed} />
          <Button
            variant="ghost"
            size="icon-sm"
            onClick={toggleCollapsed}
            id="nav-toggle"
            data-testid="nav-toggle"
            aria-expanded={!collapsed}
            aria-controls="console-sidebar"
            aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          >
            {collapsed ? <PanelLeftOpen /> : <PanelLeftClose />}
          </Button>
        </div>
        <Sidebar collapsed={collapsed} />
      </aside>
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-20 border-b border-border bg-surface/90 backdrop-blur [view-transition-name:console-header]">
          <div className="flex h-14 items-center gap-2 px-4">
            <Button
              variant="ghost"
              size="icon"
              className="max-lg:size-11 lg:hidden"
              onClick={() => setMenu(true)}
              aria-label="Menu"
              id="open-menu"
            >
              <Menu />
            </Button>
            <button
              onClick={() => setCommand(true)}
              className="flex h-11 flex-1 items-center gap-2 rounded-md border border-border bg-surface-sunken px-3 text-sm text-muted-foreground sm:max-w-sm lg:h-9"
              id="open-command"
              data-testid="open-command"
            >
              <Search className="size-4" /> Search…
              <kbd className="ml-auto hidden rounded border border-border px-1.5 text-[10px] sm:inline">⌘K</kbd>
            </button>
            <div className="ml-auto flex items-center gap-1">
              <ThemeToggle className="max-lg:size-11" />
              <div className="flex items-center gap-2 px-1">
                <span
                  aria-hidden
                  className="grid size-8 shrink-0 place-items-center rounded-full bg-primary-soft text-xs font-semibold text-primary-soft-foreground"
                >
                  {initials(user?.name)}
                </span>
                <span className="grid min-w-0 text-xs leading-tight max-sm:sr-only">
                  <span className="truncate font-medium" data-testid="me-name">
                    {user?.name}
                  </span>
                  <span className="text-muted-foreground">{ROLE_LABEL[user?.role ?? '']}</span>
                </span>
              </div>
              <Button
                variant="ghost"
                size="sm"
                className="max-lg:h-11 max-lg:min-w-11"
                onClick={signOut}
                id="sign-out"
                data-testid="sign-out"
                aria-label="Sign out"
              >
                <LogOut /> <span className="hidden sm:inline">Sign out</span>
              </Button>
            </div>
          </div>
          {crumbs.length > 1 ? (
            <Breadcrumbs
              items={crumbs}
              className="px-4 pb-2"
              renderLink={(c, cls) => (
                <Link to={c.href!} className={cls} viewTransition>
                  {c.label}
                </Link>
              )}
            />
          ) : null}
        </header>
        <main className="mx-auto w-full max-w-7xl flex-1 p-4 sm:p-6">
          <Outlet />
        </main>
      </div>
      <Dialog open={menu} onOpenChange={setMenu}>
        <SheetContent
          title="DIU Admission"
          side="left"
          onCloseAutoFocus={(e) => {
            e.preventDefault()
            document.getElementById('open-menu')?.focus()
          }}
        >
          <Sidebar onNavigate={() => setMenu(false)} idPrefix="drawer-nav" />
          <div className="mt-auto rounded-md bg-surface-sunken p-3 text-xs">
            <p className="truncate font-medium">{user?.name}</p>
            <p className="text-muted-foreground">{ROLE_LABEL[user?.role ?? '']}</p>
          </div>
        </SheetContent>
      </Dialog>
      <CommandPalette
        open={cmd}
        onOpenChange={setCommand}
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
