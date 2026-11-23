import { Check, ChevronRight } from 'lucide-react'
import type { ReactNode } from 'react'
import { cn } from '../cn'

export interface StepperStep {
  id: string
  label: ReactNode
}

/** Linear progress through a flow. `current` is the 0-based index of the active step; `steps.length` means all done. */
export function Stepper({
  steps,
  current,
  label = 'Progress',
  className,
}: {
  steps: StepperStep[]
  current: number
  label?: string
  className?: string
}) {
  return (
    <ol role="list" aria-label={label} className={cn('flex w-full items-center gap-2', className)}>
      {steps.map((s, i) => {
        const state = i < current ? 'done' : i === current ? 'current' : 'todo'
        return (
          <li
            key={s.id}
            aria-current={state === 'current' ? 'step' : undefined}
            data-state={state}
            className={cn('flex items-center gap-2', i < steps.length - 1 && 'flex-1')}
          >
            <span
              aria-hidden
              className={cn(
                'grid size-7 shrink-0 place-items-center rounded-full border text-xs font-semibold tabular-nums',
                state === 'done' && 'border-primary bg-primary text-primary-foreground',
                state === 'current' && 'border-2 border-primary bg-surface text-primary',
                state === 'todo' && 'border-border-strong bg-surface text-muted-foreground',
              )}
            >
              {state === 'done' ? <Check className="size-4" /> : i + 1}
            </span>
            <span
              className={cn(
                'text-sm font-medium',
                state === 'todo' ? 'text-muted-foreground' : 'text-foreground',
                state !== 'current' && 'max-sm:sr-only',
              )}
            >
              {s.label}
              {state === 'done' ? <span className="sr-only"> (completed)</span> : null}
            </span>
            {i < steps.length - 1 ? (
              <span aria-hidden className={cn('h-px min-w-3 flex-1', state === 'done' ? 'bg-primary' : 'bg-border')} />
            ) : null}
          </li>
        )
      })}
    </ol>
  )
}

export interface Crumb {
  label: ReactNode
  href?: string
}

const crumbLink = 'rounded-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline'

/**
 * Trail of ancestors ending at the current page. Every item but the last is a link; the last never is.
 * `@diu/ui` has no router, so apps may pass `renderLink` (e.g. a react-router `Link`) for the linked items.
 */
export function Breadcrumbs({
  items,
  renderLink,
  className,
}: {
  items: Crumb[]
  renderLink?: (item: Crumb, className: string) => ReactNode
  className?: string
}) {
  return (
    <nav aria-label="Breadcrumb" className={className}>
      <ol className="flex flex-wrap items-center gap-1 text-sm">
        {items.map((item, i) => {
          const last = i === items.length - 1
          return (
            <li key={i} className="flex items-center gap-1">
              {last ? (
                <span aria-current="page" className="font-medium text-foreground">
                  {item.label}
                </span>
              ) : renderLink && item.href ? (
                renderLink(item, crumbLink)
              ) : item.href ? (
                <a href={item.href} className={crumbLink}>
                  {item.label}
                </a>
              ) : (
                <span className="text-muted-foreground">{item.label}</span>
              )}
              {last ? null : <ChevronRight aria-hidden className="size-4 text-muted-foreground" />}
            </li>
          )
        })}
      </ol>
    </nav>
  )
}
