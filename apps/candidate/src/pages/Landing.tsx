import { Link, Navigate } from 'react-router'
import { CalendarClock, ShieldCheck, Timer, Trophy } from 'lucide-react'
import { Button, Card } from '@diu/ui'
import { useAuth } from '../features/auth/store'

const SECTIONS = [
  'Mathematical Reasoning',
  'Logical & Analytical Thinking',
  'Basic IT Literacy',
  'English Proficiency',
  'Business & Management Aptitude',
]

export function Landing() {
  const status = useAuth((s) => s.status)
  if (status === 'signed_in') return <Navigate to="/dashboard" replace />
  return (
    <div className="grid gap-10">
      <section className="grid gap-5 pt-4">
        <p className="text-sm font-medium text-primary">Daffodil International University</p>
        <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">One admission test for every DIU program.</h1>
        <p className="max-w-xl text-muted-foreground">
          Create your account, choose your intended program and take the centralized aptitude test online or in a campus
          lab. Results are published to everyone at the same time.
        </p>
        <div className="flex flex-wrap gap-3">
          <Button asChild size="lg">
            <Link to="/signup" id="cta-signup" data-testid="cta-signup">
              Create account
            </Link>
          </Button>
          <Button asChild size="lg" variant="secondary">
            <Link to="/login" id="cta-login">
              Sign in
            </Link>
          </Button>
        </div>
      </section>
      <section className="grid gap-3 sm:grid-cols-2">
        {[
          {
            icon: Timer,
            title: '54 minutes, 50 questions',
            body: 'Five sections, one question per screen, with a clear timer.',
          },
          {
            icon: CalendarClock,
            title: 'Pick your slot',
            body: 'Register for a morning or afternoon slot that suits you.',
          },
          {
            icon: ShieldCheck,
            title: 'Fair for everyone',
            body: 'The exam is monitored. Rules are explained before you start.',
          },
          {
            icon: Trophy,
            title: 'Results on one day',
            body: 'Scores are released to all candidates at the announced time.',
          },
        ].map((f) => (
          <Card key={f.title} className="flex gap-3 p-4">
            <f.icon className="mt-0.5 size-5 shrink-0 text-primary" aria-hidden />
            <div>
              <p className="font-medium">{f.title}</p>
              <p className="text-sm text-muted-foreground">{f.body}</p>
            </div>
          </Card>
        ))}
      </section>
      <section>
        <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-muted-foreground">Sections</h2>
        <ol className="grid gap-2 sm:grid-cols-2">
          {SECTIONS.map((s, i) => (
            <li
              key={s}
              className="flex items-center gap-3 rounded-md border border-border bg-surface px-3 py-2 text-sm"
            >
              <span className="grid size-6 place-items-center rounded-full bg-primary-soft text-xs font-semibold text-primary-soft-foreground">
                {i + 1}
              </span>
              {s}
            </li>
          ))}
        </ol>
      </section>
    </div>
  )
}
