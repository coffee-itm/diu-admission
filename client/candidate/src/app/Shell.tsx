import { Link, Outlet, useLocation, useNavigate } from 'react-router'
import { LogOut } from 'lucide-react'
import { Button, cn, ThemeToggle } from '@diu/ui'
import { useAuth } from '../features/auth/store'
import { logout } from '../features/auth/session'

export function Logo() {
  return (
    <Link to="/" className="flex items-center gap-2.5 tracking-tight" id="logo" viewTransition>
      <img src="/brand/crest-64.png" width="32" height="32" alt="" className="size-8 shrink-0" />
      <span className="grid leading-tight">
        <span className="font-display text-[0.7rem] font-bold uppercase tracking-wide sm:text-xs">
          Daffodil International University
        </span>
        <span className="text-xs font-medium text-muted-foreground">Admission</span>
      </span>
    </Link>
  )
}

// Routes that lay themselves out full-bleed (the landing sections and the auth split screen); the rest keep a narrow column.
const WIDE = new Set(['/', '/login', '/signup', '/verify', '/forgot', '/reset'])

export function Shell() {
  const user = useAuth((s) => s.user)
  const navigate = useNavigate()
  const path = useLocation().pathname
  const home = path === '/'
  const wide = WIDE.has(path)
  return (
    <div className="flex min-h-dvh flex-col">
      {/* Fixed so it can sit over the landing photo; it condenses on scroll (styles.css `.hdr`). */}
      <header
        className={cn(
          'hdr fixed inset-x-0 top-0 z-30 border-b text-foreground border-border bg-surface/75 backdrop-blur-lg backdrop-saturate-150',
          home && 'hdr-home',
        )}
      >
        <div
          className={cn(
            'hdr-bar mx-auto flex h-16 items-center justify-between gap-2 px-4',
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
                <Link to="/login" id="nav-sign-in" viewTransition>
                  Sign in
                </Link>
              </Button>
            )}
          </div>
        </div>
      </header>
      <main className={cn('w-full flex-1', !home && wide && 'pt-16', !wide && 'mx-auto max-w-3xl px-4 pb-8 pt-24')}>
        <Outlet />
      </main>
      <footer className="bg-brand-navy text-on-brand">
        <div className="mx-auto grid max-w-6xl gap-8 px-4 py-10 sm:px-6 md:grid-cols-[1.4fr_1fr]">
          <div className="grid content-start gap-3">
            <div className="flex items-center gap-3">
              <img src="/brand/crest-64.png" width="40" height="40" alt="" className="size-10" loading="lazy" />
              <div className="leading-tight">
                <p className="font-display font-bold">Daffodil International University</p>
                <p className="text-sm opacity-80">Office of Admissions</p>
              </div>
            </div>
            <p className="max-w-md text-sm opacity-80">
              One centralized aptitude test for every DIU program. Create your account, pick a slot and sit the test
              online or in a campus lab.
            </p>
          </div>
          <nav aria-label="Footer" className="grid content-start gap-2 text-sm">
            <Link to="/login" id="footer-sign-in" className="w-fit underline-offset-4 hover:underline" viewTransition>
              Sign in
            </Link>
            <Link to="/signup" id="footer-sign-up" className="w-fit underline-offset-4 hover:underline" viewTransition>
              Create account
            </Link>
            <a
              href="https://daffodilvarsity.edu.bd"
              id="footer-official-site"
              target="_blank"
              rel="noopener"
              className="w-fit underline-offset-4 hover:underline"
            >
              daffodilvarsity.edu.bd
            </a>
          </nav>
        </div>
        <p className="border-t border-on-brand/15 px-4 py-4 text-center text-xs opacity-80">
          © Daffodil International University · Office of Admissions
        </p>
      </footer>
    </div>
  )
}
