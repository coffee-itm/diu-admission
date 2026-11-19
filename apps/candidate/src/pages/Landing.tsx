import type { CSSProperties, ReactNode } from 'react'
import { Link, Navigate } from 'react-router'
import {
  ArrowRight,
  ArrowUpRight,
  BrainCircuit,
  BriefcaseBusiness,
  Calculator,
  CalendarClock,
  CircleCheck,
  Flag,
  GraduationCap,
  Languages,
  MailCheck,
  MonitorSmartphone,
  ShieldCheck,
  Timer,
  Trophy,
  UserPlus,
} from 'lucide-react'
import { Button, cn } from '@diu/ui'
import { useAuth } from '../features/auth/store'
import { CAMPUS_SRCSET, HERO_SIZES, HERO_SRCSET } from '../lib/brand'

const SECTIONS = [
  { name: 'Mathematical Reasoning', icon: Calculator },
  { name: 'Logical & Analytical Thinking', icon: BrainCircuit },
  { name: 'Basic IT Literacy', icon: MonitorSmartphone },
  { name: 'English Proficiency', icon: Languages },
  { name: 'Business & Management Aptitude', icon: BriefcaseBusiness },
]

const STATS = [
  { value: 54, unit: 'min', label: 'Test duration' },
  { value: 50, unit: '', label: 'Questions' },
  { value: 5, unit: '', label: 'Sections' },
  { value: 1, unit: 'day', label: 'Results for all' },
]

const FEATURES = [
  {
    icon: Timer,
    title: '54 minutes, 50 questions',
    body: 'Five sections, one question per screen, with a clear timer and your answers saved as you go.',
    wide: true,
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
    body: 'Scores are released to all candidates at the announced time — nobody gets a head start.',
    wide: true,
  },
]

const STEPS = [
  { icon: UserPlus, title: 'Create your account', body: 'Sign up and verify your email.' },
  { icon: GraduationCap, title: 'Choose your program', body: 'One test covers every DIU program.' },
  { icon: CalendarClock, title: 'Book a slot', body: 'Online or in a campus lab.' },
  { icon: Timer, title: 'Take the test', body: '54 minutes, one question at a time.' },
  { icon: MailCheck, title: 'Get your result', body: 'Published to everyone at once.' },
]

export function Landing() {
  const status = useAuth((s) => s.status)
  if (status === 'signed_in') return <Navigate to="/dashboard" replace />
  return (
    <div className="overflow-x-clip">
      <Hero />
      <Stats />
      <Preview />
      <Features />
      <Steps />
      <Sections />
      <Campus />
      <FinalCta />
    </div>
  )
}

function Container({ className, children }: { className?: string; children: ReactNode }) {
  return <div className={cn('mx-auto w-full max-w-6xl px-4 sm:px-6', className)}>{children}</div>
}

function Eyebrow({ children }: { children: ReactNode }) {
  return <p className="text-sm font-semibold uppercase tracking-[0.14em] text-primary">{children}</p>
}

/* ───────────────────────────── Hero ───────────────────────────── */

function Hero() {
  return (
    <section className="relative isolate overflow-hidden bg-brand-navy pb-28 pt-24 text-on-brand sm:pt-36 lg:pb-40">
      {/* DIU campus photo (the LCP element; preloaded from index.html) under a navy overlay that keeps the text legible. */}
      <picture>
        <img
          src="/brand/students-768.webp"
          srcSet={HERO_SRCSET}
          sizes={HERO_SIZES}
          width={768}
          height={255}
          fetchPriority="high"
          alt="Students walking across the DIU campus"
          className="lp-kenburns absolute inset-0 -z-20 size-full object-cover"
        />
      </picture>
      <div aria-hidden className="absolute inset-0 -z-10 bg-brand-navy/85 lg:bg-transparent" />
      <div
        aria-hidden
        className="absolute inset-0 -z-10 hidden bg-linear-to-r from-brand-navy/95 via-brand-navy/85 to-brand-navy/35 lg:block"
      />
      <div
        aria-hidden
        className="absolute inset-x-0 bottom-0 -z-10 h-40 bg-linear-to-t from-brand-navy to-transparent"
      />
      <div aria-hidden className="pointer-events-none absolute inset-0 -z-10">
        <div className="lp-aurora absolute -left-24 bottom-0 size-[24rem] rounded-full bg-brand-green/15 blur-3xl" />
      </div>

      <Container>
        <div className="grid max-w-3xl gap-6">
          <p className="lp-rise inline-flex w-fit items-center gap-2 rounded-full border border-on-brand/25 bg-on-brand/10 px-3 py-1 text-sm font-medium backdrop-blur">
            <span aria-hidden className="size-2 rounded-full bg-brand-green" />
            Daffodil International University
          </p>
          {/* Never animated in from hidden: it paints from the prerendered HTML. */}
          <h1 className="font-display text-balance text-4xl font-extrabold leading-[1.05] tracking-tight sm:text-5xl lg:text-6xl">
            One admission test for <span className="lp-shine">every DIU program.</span>
          </h1>
          <p className="lp-rise max-w-xl text-pretty text-base opacity-90 [--d:120ms] sm:text-lg">
            Create your account, choose your intended program and take the centralized aptitude test online or in a
            campus lab. Results are published to everyone at the same time.
          </p>
          <div className="lp-rise flex flex-wrap gap-3 [--d:220ms]">
            <Button
              asChild
              size="lg"
              className="group bg-brand-green text-brand-navy shadow-pop transition-all duration-300 hover:-translate-y-0.5 hover:bg-brand-green hover:brightness-110"
            >
              <Link to="/signup" id="cta-signup" data-testid="cta-signup" viewTransition>
                Create account
                <ArrowRight className="transition-transform duration-300 group-hover:translate-x-1" aria-hidden />
              </Link>
            </Button>
            <Button
              asChild
              size="lg"
              variant="ghost"
              className="text-on-brand ring-1 ring-on-brand/50 transition-all duration-300 hover:-translate-y-0.5 hover:bg-on-brand/15"
            >
              <Link to="/login" id="cta-login" viewTransition>
                Sign in
              </Link>
            </Button>
          </div>
          <ul className="lp-rise flex flex-wrap gap-x-5 gap-y-2 text-sm opacity-90 [--d:320ms]">
            {['Online or campus lab', 'One question per screen', 'Results for all at once'].map((t) => (
              <li key={t} className="flex items-center gap-1.5">
                <CircleCheck className="size-4 text-brand-green" aria-hidden />
                {t}
              </li>
            ))}
          </ul>
        </div>
      </Container>
    </section>
  )
}

/** A decorative, animated mock of the exam screen. */
function ExamPreview() {
  const options = ['24', '36', '42', '48']
  return (
    <div aria-hidden className="lp-reveal relative mx-auto w-full max-w-md select-none lg:max-w-none">
      <div className="absolute inset-6 -z-10 rounded-[2rem] bg-linear-to-br from-primary/40 to-accent/30 blur-2xl" />
      <div className="lp-float rounded-2xl border border-border bg-surface/90 p-5 shadow-pop backdrop-blur-xl sm:p-6">
        <div className="flex items-center justify-between gap-3">
          <div>
            <p className="text-xs font-medium uppercase tracking-wider text-muted-foreground">Mathematical Reasoning</p>
            <p className="text-sm font-semibold">Question 12 of 50</p>
          </div>
          <div className="relative grid size-12 place-items-center">
            <svg viewBox="0 0 40 40" className="absolute inset-0 -rotate-90">
              <circle cx="20" cy="20" r="18" fill="none" strokeWidth="3" className="stroke-muted" />
              <circle
                cx="20"
                cy="20"
                r="18"
                fill="none"
                strokeWidth="3"
                strokeLinecap="round"
                className="lp-countdown stroke-primary"
              />
            </svg>
            <Timer className="size-4 text-primary" />
          </div>
        </div>

        <div className="mt-4 h-1.5 overflow-hidden rounded-full bg-muted">
          <div className="lp-grow h-full w-[24%] rounded-full bg-linear-to-r from-primary to-accent" />
        </div>

        <p className="mt-5 font-medium leading-relaxed">
          A train covers 180 km in 2.5 hours. At the same speed, how far does it travel in 35 minutes?
        </p>

        <div className="mt-4 grid gap-2">
          {options.map((o, i) => {
            const picked = i === 2
            return (
              <div
                key={o}
                className={cn(
                  'flex items-center gap-3 rounded-lg border px-3 py-2.5 text-sm transition-colors',
                  picked ? 'lp-pick border-primary bg-primary-soft' : 'border-border bg-surface',
                )}
              >
                <span
                  className={cn(
                    'grid size-6 place-items-center rounded-full border text-xs font-semibold',
                    picked ? 'border-primary text-primary' : 'border-border-strong text-muted-foreground',
                  )}
                >
                  {String.fromCharCode(65 + i)}
                </span>
                <span>{o} km</span>
                {picked ? <CircleCheck className="lp-check ml-auto size-4 text-primary" /> : null}
              </div>
            )
          })}
        </div>

        <div className="mt-5 flex items-center justify-between text-xs text-muted-foreground">
          <span className="flex items-center gap-1.5">
            <Flag className="size-3.5" /> Flag for review
          </span>
          <span className="rounded-md bg-primary px-3 py-1.5 font-medium text-primary-foreground">Next</span>
        </div>
      </div>

      {/* Floating status chips */}
      <div className="lp-float absolute -top-4 left-6 hidden items-center gap-2 rounded-full border border-border bg-surface px-3 py-1.5 text-xs font-medium shadow-pop [animation-delay:-2s] sm:flex lg:-left-6">
        <span className="relative flex size-2">
          <span className="lp-ping absolute inline-flex size-full rounded-full bg-success opacity-75" />
          <span className="relative inline-flex size-2 rounded-full bg-success" />
        </span>
        Answer saved
      </div>
      <div className="lp-float absolute -bottom-5 -right-2 hidden items-center gap-2 rounded-xl border border-border bg-surface px-3 py-2 text-xs shadow-pop [animation-delay:-4s] sm:flex lg:-right-8">
        <span className="grid size-7 place-items-center rounded-lg bg-warning-soft text-warning">
          <Trophy className="size-4" />
        </span>
        <span>
          <span className="block font-semibold">Results day</span>
          <span className="text-muted-foreground">Released to everyone at once</span>
        </span>
      </div>
    </div>
  )
}

/* ───────────────────────────── Stats ───────────────────────────── */

function Stats() {
  return (
    <section aria-label="The test at a glance" className="relative z-10 -mt-14">
      <Container>
        <dl className="grid grid-cols-2 divide-border rounded-2xl border border-border bg-surface/85 shadow-pop backdrop-blur-xl sm:grid-cols-4 sm:divide-x">
          {STATS.map((s, i) => (
            <div key={s.label} className={cn('grid gap-1 px-4 py-6 text-center', i < 2 && 'max-sm:border-b')}>
              <dt className="order-2 text-sm text-muted-foreground">{s.label}</dt>
              <dd className="order-1 font-display text-4xl font-extrabold tracking-tight text-primary">
                {/* The real number for assistive tech; the counting copy is decorative (CSS counter, see styles.css). */}
                <span className="sr-only">{s.value}</span>
                <span aria-hidden className="lp-num" style={{ '--to': s.value } as CSSProperties}>
                  <span className="lp-num-fallback">{s.value}</span>
                </span>
                {s.unit ? <span className="ml-1 text-lg font-semibold text-muted-foreground">{s.unit}</span> : null}
              </dd>
            </div>
          ))}
        </dl>
      </Container>
    </section>
  )
}

/* ───────────────────────────── Preview ───────────────────────────── */

function Preview() {
  return (
    <section className="py-20 sm:py-28">
      <Container className="grid items-center gap-14 lg:grid-cols-2">
        <div className="lp-reveal grid gap-4">
          <Eyebrow>Exam preview</Eyebrow>
          <h2 className="font-display text-balance text-3xl font-bold tracking-tight sm:text-4xl">
            See the exam before you sit it
          </h2>
          <p className="max-w-lg text-pretty text-muted-foreground">
            One question per screen, a clear timer and your answers saved as you go. Flag anything you want to revisit
            and review it before you submit.
          </p>
          <ul className="mt-2 grid gap-2 text-sm">
            {[
              'Answers saved automatically',
              'Flag questions for review',
              'A precheck makes sure your device is ready',
            ].map((t) => (
              <li key={t} className="flex items-center gap-2">
                <CircleCheck className="size-4 text-success" aria-hidden />
                {t}
              </li>
            ))}
          </ul>
        </div>
        <ExamPreview />
      </Container>
    </section>
  )
}

/* ───────────────────────────── Features ───────────────────────────── */

function Features() {
  return (
    <section className="py-20 sm:py-28">
      <Container>
        <div className="lp-reveal mx-auto grid max-w-2xl gap-3 text-center">
          <Eyebrow>Why it works</Eyebrow>
          <h2 className="font-display text-balance text-3xl font-bold tracking-tight sm:text-4xl">
            Built to be simple, fair and stress-free
          </h2>
        </div>
        <div className="mt-12 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {FEATURES.map((f) => (
            <article
              key={f.title}
              className={cn(
                'lp-reveal lp-glow group rounded-2xl border border-border bg-surface p-6 shadow-card transition-all duration-300 hover:-translate-y-1 hover:shadow-pop',
                f.wide && 'lg:col-span-2',
              )}
            >
              <span className="grid size-11 place-items-center rounded-xl bg-primary-soft text-primary-soft-foreground transition-transform duration-300 group-hover:-rotate-6 group-hover:scale-110">
                <f.icon className="size-5" aria-hidden />
              </span>
              <h3 className="mt-5 text-lg font-semibold">{f.title}</h3>
              <p className="mt-1.5 text-muted-foreground">{f.body}</p>
            </article>
          ))}
        </div>
      </Container>
    </section>
  )
}

/* ───────────────────────────── Steps ───────────────────────────── */

function Steps() {
  return (
    <section className="relative isolate overflow-hidden bg-surface-sunken py-20 sm:py-28">
      <div aria-hidden className="lp-grid absolute inset-0 -z-10 opacity-40" />
      <Container>
        <div className="lp-reveal mx-auto grid max-w-2xl gap-3 text-center">
          <Eyebrow>How it works</Eyebrow>
          <h2 className="font-display text-balance text-3xl font-bold tracking-tight sm:text-4xl">
            From sign-up to result in five steps
          </h2>
        </div>
        <div className="relative mt-14">
          <div
            aria-hidden
            className="absolute left-6 top-6 h-[calc(100%-3rem)] w-px bg-linear-to-b from-brand-navy via-brand-green to-transparent lg:left-[10%] lg:right-[10%] lg:h-px lg:w-auto lg:bg-linear-to-r"
          />
          <ol className="relative grid gap-8 lg:grid-cols-5 lg:gap-4">
            {STEPS.map((s, i) => (
              <li
                key={s.title}
                className="lp-reveal group relative flex gap-4 lg:flex-col lg:items-center lg:text-center"
              >
                <span className="relative grid size-12 shrink-0 place-items-center rounded-2xl border border-border bg-surface text-primary shadow-card transition-all duration-300 group-hover:-translate-y-1 group-hover:border-primary group-hover:shadow-pop">
                  <s.icon className="size-5" aria-hidden />
                  <span className="absolute -right-2 -top-2 grid size-5 place-items-center rounded-full bg-primary text-[0.65rem] font-bold text-primary-foreground">
                    {i + 1}
                  </span>
                </span>
                <div>
                  <h3 className="font-semibold">{s.title}</h3>
                  <p className="mt-1 text-sm text-muted-foreground">{s.body}</p>
                </div>
              </li>
            ))}
          </ol>
        </div>
      </Container>
    </section>
  )
}

/* ───────────────────────────── Sections ───────────────────────────── */

function Sections() {
  return (
    <section className="py-20 sm:py-28">
      <Container>
        <div className="lp-reveal mx-auto grid max-w-2xl gap-3 text-center">
          <Eyebrow>What's on the test</Eyebrow>
          <h2 className="font-display text-balance text-3xl font-bold tracking-tight sm:text-4xl">
            Five sections, one score
          </h2>
          <p className="text-muted-foreground">The same aptitude test for every program.</p>
        </div>
        <ol className="mt-12 grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          {SECTIONS.map((s, i) => (
            <li
              key={s.name}
              className="lp-reveal lp-glow group flex items-center gap-3 rounded-2xl border border-border bg-surface p-4 shadow-card transition-all duration-300 hover:-translate-y-1 hover:shadow-pop lg:flex-col lg:items-start lg:p-5"
            >
              <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-linear-to-br from-primary to-brand-green text-primary-foreground shadow-card transition-transform duration-300 group-hover:scale-110">
                <s.icon className="size-5" aria-hidden />
              </span>
              <div>
                <p className="text-xs font-semibold text-muted-foreground">Section {i + 1}</p>
                <p className="font-medium leading-snug">{s.name}</p>
              </div>
            </li>
          ))}
        </ol>

        {/* Infinite ribbon of section names (decorative). */}
        <div aria-hidden className="lp-marquee-mask mt-14 overflow-hidden">
          <div className="lp-marquee flex w-max gap-3">
            {[...SECTIONS, ...SECTIONS, ...SECTIONS, ...SECTIONS].map((s, i) => (
              <span
                key={i}
                className="flex items-center gap-2 whitespace-nowrap rounded-full border border-border bg-surface px-4 py-2 text-sm text-muted-foreground"
              >
                <s.icon className="size-4 text-primary" />
                {s.name}
              </span>
            ))}
          </div>
        </div>
      </Container>
    </section>
  )
}

/* ───────────────────────────── Campus ───────────────────────────── */

function Campus() {
  return (
    <section className="pb-20 sm:pb-28">
      <Container>
        <figure className="lp-clip relative isolate aspect-[4/3] overflow-hidden rounded-3xl bg-brand-navy shadow-pop sm:aspect-[21/9]">
          <img
            src="/brand/campus-768.webp"
            srcSet={CAMPUS_SRCSET}
            sizes="(min-width: 1152px) 1152px, 100vw"
            width={1280}
            height={533}
            loading="lazy"
            decoding="async"
            alt="The Daffodil International University campus"
            className="lp-parallax absolute inset-0 -z-10 size-full object-cover"
          />
          <div
            aria-hidden
            className="absolute inset-0 -z-10 bg-linear-to-t from-brand-navy/90 via-brand-navy/30 to-transparent"
          />
          <figcaption className="absolute inset-x-0 bottom-0 flex flex-wrap items-end justify-between gap-4 p-6 text-on-brand sm:p-10">
            <div className="grid gap-1">
              <p className="text-sm font-semibold uppercase tracking-[0.14em] opacity-90">Life at DIU</p>
              <p className="font-display text-2xl font-bold tracking-tight sm:text-3xl">
                A campus built for your future
              </p>
            </div>
            <a
              href="https://daffodilvarsity.edu.bd"
              id="link-official-site"
              target="_blank"
              rel="noopener"
              className="inline-flex items-center gap-2 rounded-full bg-on-brand/15 px-4 py-2 text-sm font-medium ring-1 ring-on-brand/40 backdrop-blur transition-colors hover:bg-on-brand/25"
            >
              Visit daffodilvarsity.edu.bd
              <ArrowUpRight className="size-4" aria-hidden />
            </a>
          </figcaption>
        </figure>
      </Container>
    </section>
  )
}

/* ───────────────────────────── Final CTA ───────────────────────────── */

function FinalCta() {
  return (
    <section className="pb-20 sm:pb-28">
      <Container>
        <div className="lp-reveal relative isolate overflow-hidden rounded-3xl bg-brand-navy px-6 py-14 text-center text-on-brand shadow-pop sm:px-12 sm:py-20">
          <img
            src="/brand/students-768.webp"
            srcSet={HERO_SRCSET}
            sizes="(min-width: 1152px) 1152px, 100vw"
            width={768}
            height={255}
            loading="lazy"
            decoding="async"
            alt=""
            aria-hidden
            className="absolute inset-0 -z-20 size-full object-cover opacity-20"
          />
          <div aria-hidden className="pointer-events-none absolute inset-0 -z-10">
            <div className="lp-aurora absolute -left-16 -top-16 size-72 rounded-full bg-brand-green/25 blur-3xl" />
            <div className="lp-aurora absolute -bottom-20 -right-10 size-80 rounded-full bg-primary/30 blur-3xl [animation-delay:-9s]" />
          </div>
          <h2 className="font-display text-balance text-3xl font-bold tracking-tight sm:text-4xl">
            Your DIU journey starts here
          </h2>
          <p className="mx-auto mt-3 max-w-xl text-pretty opacity-90">
            It takes a minute to create an account. Choose your program and slot when you're ready.
          </p>
          <div className="mt-8 flex flex-wrap justify-center gap-3">
            <Button
              asChild
              size="lg"
              className="group bg-brand-green text-brand-navy shadow-pop transition-all duration-300 hover:-translate-y-0.5 hover:bg-brand-green hover:brightness-110"
            >
              <Link to="/signup" id="cta-signup-bottom" viewTransition>
                Create account
                <ArrowRight className="transition-transform duration-300 group-hover:translate-x-1" aria-hidden />
              </Link>
            </Button>
            <Button
              asChild
              size="lg"
              variant="ghost"
              className="text-on-brand ring-1 ring-on-brand/50 hover:bg-on-brand/15"
            >
              <Link to="/login" id="cta-login-bottom" viewTransition>
                I already have an account
              </Link>
            </Button>
          </div>
        </div>
      </Container>
    </section>
  )
}
