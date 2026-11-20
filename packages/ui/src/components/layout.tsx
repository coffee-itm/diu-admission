import { Dialog as D, Tabs as T } from 'radix-ui'
import { X } from 'lucide-react'
import {
  useState,
  type ComponentProps,
  type HTMLAttributes,
  type ReactNode,
  type TdHTMLAttributes,
  type ThHTMLAttributes,
} from 'react'
import { cn } from '../cn'

export function Card({ className, ...p }: HTMLAttributes<HTMLDivElement>) {
  return <div className={cn('rounded-lg border border-border bg-surface shadow-card', className)} {...p} />
}
export function CardHeader({
  title,
  description,
  action,
  className,
}: {
  title: ReactNode
  description?: ReactNode
  action?: ReactNode
  className?: string
}) {
  return (
    <div className={cn('flex items-start justify-between gap-4 p-5 pb-0', className)}>
      <div className="grid min-w-0 gap-1">
        <h2 className="text-base font-semibold leading-tight">{title}</h2>
        {description ? <p className="text-sm text-muted-foreground">{description}</p> : null}
      </div>
      {action}
    </div>
  )
}
export function CardBody({ className, ...p }: HTMLAttributes<HTMLDivElement>) {
  return <div className={cn('p-5', className)} {...p} />
}

export function Stat({
  label,
  value,
  hint,
  tone,
}: {
  label: ReactNode
  value: ReactNode
  hint?: ReactNode
  tone?: 'success' | 'warning' | 'danger'
}) {
  return (
    <Card className="p-4">
      <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{label}</p>
      <p
        className={cn(
          'mt-1 text-2xl font-semibold tabular-nums',
          tone === 'success' && 'text-success',
          tone === 'warning' && 'text-warning',
          tone === 'danger' && 'text-danger',
        )}
      >
        {value}
      </p>
      {hint ? <p className="mt-1 text-xs text-muted-foreground">{hint}</p> : null}
    </Card>
  )
}

// Dialog / Sheet (Radix: focus trap, Esc, aria wiring)
export const Dialog = D.Root
export const DialogTrigger = D.Trigger
export const DialogClose = D.Close
export function DialogContent({
  title,
  description,
  children,
  className,
  hideClose,
  ...p
}: ComponentProps<typeof D.Content> & { title: ReactNode; description?: ReactNode; hideClose?: boolean }) {
  return (
    <D.Portal>
      <D.Overlay className="fixed inset-0 z-50 bg-overlay animate-fade" />
      <D.Content
        className={cn(
          'fixed left-1/2 top-1/2 z-50 grid max-h-[90dvh] w-[calc(100vw-2rem)] max-w-lg -translate-x-1/2 -translate-y-1/2 gap-4 overflow-auto rounded-lg border border-border bg-surface-raised p-6 shadow-pop animate-in',
          className,
        )}
        {...p}
      >
        <div className="grid gap-1 pr-6">
          <D.Title className="text-lg font-semibold leading-tight">{title}</D.Title>
          {description ? (
            <D.Description className="text-sm text-muted-foreground">{description}</D.Description>
          ) : (
            <D.Description className="sr-only">{typeof title === 'string' ? title : 'Dialog'}</D.Description>
          )}
        </div>
        {children}
        {!hideClose ? (
          <D.Close
            className="absolute right-4 top-4 rounded-sm p-1 text-muted-foreground hover:bg-muted"
            aria-label="Close"
          >
            <X className="size-4" />
          </D.Close>
        ) : null}
      </D.Content>
    </D.Portal>
  )
}
export function SheetContent({
  title,
  children,
  className,
  side = 'right',
  ...p
}: ComponentProps<typeof D.Content> & { title: ReactNode; side?: 'right' | 'left' }) {
  return (
    <D.Portal>
      <D.Overlay className="fixed inset-0 z-50 bg-overlay animate-fade" />
      <D.Content
        className={cn(
          'fixed inset-y-0 z-50 flex w-[min(24rem,90vw)] flex-col gap-4 overflow-auto border-border bg-surface-raised p-5 shadow-pop animate-slide',
          side === 'right' ? 'right-0 border-l' : 'left-0 border-r',
          className,
        )}
        {...p}
      >
        <div className="flex items-center justify-between">
          <D.Title className="text-base font-semibold">{title}</D.Title>
          <D.Description className="sr-only">{typeof title === 'string' ? title : 'Panel'}</D.Description>
          <D.Close className="rounded-sm p-1 text-muted-foreground hover:bg-muted" aria-label="Close">
            <X className="size-4" />
          </D.Close>
        </div>
        {children}
      </D.Content>
    </D.Portal>
  )
}

// Tabs
export const Tabs = T.Root
export function TabsList({ className, ...p }: ComponentProps<typeof T.List>) {
  return (
    <T.List
      className={cn(
        'inline-flex h-10 max-w-full items-center gap-1 overflow-x-auto rounded-md bg-muted p-1 text-muted-foreground',
        className,
      )}
      {...p}
    />
  )
}
export function TabsTrigger({ className, ...p }: ComponentProps<typeof T.Trigger>) {
  return (
    <T.Trigger
      className={cn(
        'inline-flex h-8 shrink-0 items-center whitespace-nowrap rounded-sm px-3 text-sm font-medium transition-colors data-[state=active]:bg-surface data-[state=active]:text-foreground data-[state=active]:shadow-card',
        className,
      )}
      {...p}
    />
  )
}
export const TabsContent = T.Content

// Table
/** `label` names the scroll region when the table overflows (default "Scrollable table"); give each table its own. */
export function Table({ className, label, ...p }: HTMLAttributes<HTMLTableElement> & { label?: string }) {
  // A region that scrolls sideways must be reachable by keyboard (WCAG 2.1.1): it takes focus only while it overflows.
  const [scrolls, setScrolls] = useState(false)
  return (
    <div
      ref={(el) => {
        if (!el || typeof ResizeObserver === 'undefined') return
        const check = () => setScrolls(el.scrollWidth > el.clientWidth + 1)
        const ro = new ResizeObserver(check)
        ro.observe(el)
        if (el.firstElementChild) ro.observe(el.firstElementChild)
        check()
        return () => ro.disconnect()
      }}
      className="w-full overflow-x-auto"
      {...(scrolls ? { tabIndex: 0, role: 'region', 'aria-label': label ?? 'Scrollable table' } : {})}
    >
      <table className={cn('w-full caption-bottom text-sm', className)} {...p} />
    </div>
  )
}
export const THead = (p: HTMLAttributes<HTMLTableSectionElement>) => (
  <thead
    className="border-b border-border bg-surface-sunken/60 text-left text-xs uppercase tracking-wide text-muted-foreground"
    {...p}
  />
)
export const TBody = (p: HTMLAttributes<HTMLTableSectionElement>) => <tbody className="divide-y divide-border" {...p} />
export const TR = ({ className, ...p }: HTMLAttributes<HTMLTableRowElement>) => (
  <tr className={cn('transition-colors hover:bg-muted/50', className)} {...p} />
)
export const TH = ({ className, ...p }: ThHTMLAttributes<HTMLTableCellElement>) => (
  <th className={cn('h-10 px-3 font-medium whitespace-nowrap', className)} {...p} />
)
export const TD = ({ className, ...p }: TdHTMLAttributes<HTMLTableCellElement>) => (
  <td className={cn('px-3 py-2.5 align-middle', className)} {...p} />
)

export function PageHeader({
  title,
  description,
  actions,
  breadcrumb,
}: {
  title: ReactNode
  description?: ReactNode
  actions?: ReactNode
  breadcrumb?: ReactNode
}) {
  return (
    <div className="flex flex-col gap-3 pb-6 sm:flex-row sm:flex-wrap sm:items-end sm:justify-between">
      <div className="grid min-w-0 gap-1 sm:flex-1 sm:basis-64">
        {breadcrumb ? <div className="text-xs text-muted-foreground">{breadcrumb}</div> : null}
        <h1 className="break-words text-2xl font-semibold tracking-tight">{title}</h1>
        {description ? <p className="text-sm text-muted-foreground">{description}</p> : null}
      </div>
      {actions ? <div className="flex min-w-0 max-w-full flex-wrap gap-2">{actions}</div> : null}
    </div>
  )
}
