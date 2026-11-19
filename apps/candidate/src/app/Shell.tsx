import { Link, Outlet, useLocation, useNavigate } from 'react-router'
import { LogOut } from 'lucide-react'
import { Button, cn, ThemeToggle } from '@diu/ui'
import { useAuth } from '../features/auth/store'
import { logout } from '../features/auth/session'

export function Logo() {
  return (
    <Link to="/" className="flex items-center gap-2 font-semibold tracking-tight" id="logo">
      <span className="grid size-8 place-items-center rounded-lg bg-linear-to-br from-primary to-accent text-sm font-bold text-primary-foreground shadow-card">
        D
      </span>
      <span>
        DIU <span className="text-muted-foreground font-medium">Admission</span>
      </span>
    </Link>
  )
}

export function Shell() {
  const user = useAuth((s) => s.user)
  const navigate = useNavigate()
  // The landing page is full-bleed (its sections set their own width); every other page keeps the narrow column.
  const wide = useLocation().pathname === '/'
  return (
    <div className="flex min-h-dvh flex-col">
      <header className="sticky top-0 z-30 border-b border-border bg-surface/75 backdrop-blur-lg backdrop-saturate-150">
        <div
          className={cn(
            'mx-auto flex h-14 items-center justify-between gap-2 px-4',
            wide ? 'max-w-6xl sm:px-6' : 'max-w-3xl',
          )}
        >
          <Logo />
          <div className="flex items-center gap-1">
            <ThemeToggle />
            {user ? (
              <Button
                variant="ghost"
                size="sm"
                id="sign-out"
                aria-label="Sign out"
                data-testid="sign-out"
                onClick={async () => {
                  await logout()
                  navigate('/login')
                }}
              >
                <LogOut /> <span className="hidden sm:inline">Sign out</span>
              </Button>
            ) : (
              <Button asChild variant="ghost" size="sm">
                <Link to="/login" id="nav-sign-in">
                  Sign in
                </Link>
              </Button>
            )}
          </div>
        </div>
      </header>
      <main className={cn('w-full flex-1', !wide && 'mx-auto max-w-3xl px-4 py-8')}>
        <Outlet />
      </main>
      <footer className="border-t border-border py-6 text-center text-xs text-muted-foreground">
        © Daffodil International University · Office of Admissions
      </footer>
    </div>
  )
}
