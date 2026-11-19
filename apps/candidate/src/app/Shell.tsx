import { Link, Outlet, useNavigate } from 'react-router'
import { LogOut } from 'lucide-react'
import { Button, ThemeToggle } from '@diu/ui'
import { useAuth } from '../features/auth/store'
import { logout } from '../features/auth/session'

export function Logo() {
  return (
    <Link to="/" className="flex items-center gap-2 font-semibold tracking-tight" id="logo">
      <span className="grid size-8 place-items-center rounded-md bg-primary text-sm font-bold text-primary-foreground">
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
  return (
    <div className="flex min-h-dvh flex-col">
      <header className="sticky top-0 z-30 border-b border-border bg-surface/90 backdrop-blur">
        <div className="mx-auto flex h-14 max-w-3xl items-center justify-between gap-2 px-4">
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
      <main className="mx-auto w-full max-w-3xl flex-1 px-4 py-8">
        <Outlet />
      </main>
      <footer className="border-t border-border py-6 text-center text-xs text-muted-foreground">
        © Daffodil International University · Office of Admissions
      </footer>
    </div>
  )
}
