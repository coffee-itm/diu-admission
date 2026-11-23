import type { HTMLAttributes, ReactNode } from 'react'
import { cn } from '../cn'
import { EmptyState } from './feedback'
import { Table, TBody, TD, TH, THead, TR } from './layout'

/** Clamps to 0-100; anything that is not a finite number counts as 0. */
export const clampPercent = (n: number) => (Number.isFinite(n) ? Math.min(100, Math.max(0, n)) : 0)

/** Determinate progress bar. `label` names it for assistive technology (there is no visible text). */
export function Progress({ value, label, className }: { value: number; label: string; className?: string }) {
  const v = clampPercent(value)
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={v}
      className={cn('h-2 w-full overflow-hidden rounded-full bg-muted', className)}
    >
      <div
        className="h-full rounded-full bg-primary transition-[width] duration-200 motion-reduce:transition-none"
        style={{ width: `${v}%` }}
      />
    </div>
  )
}

export interface ResponsiveColumn<T> {
  key: string
  header: ReactNode
  cell: (row: T) => ReactNode
  /** Phone card layout only; falls back to `cell`. Use it to drop ids / test ids that would otherwise render twice. */
  cardCell?: (row: T) => ReactNode
  className?: string
}

/**
 * Data table from `sm` up (scroll container, sticky first column); a card list below `sm`, where each card is titled by
 * the first column and lists the others as label/value pairs. Data-driven on purpose: children are rendered once per
 * layout, so cells must not carry ids or test ids (or give them a `cardCell` without). `rowProps` lands on the table
 * row only, so a row test id stays unique.
 */
export function ResponsiveTable<T>({
  columns,
  rows,
  rowKey,
  caption,
  empty,
  className,
  rowProps,
}: {
  columns: ResponsiveColumn<T>[]
  rows: T[]
  rowKey: (row: T) => string
  caption?: string
  empty?: ReactNode
  className?: string
  rowProps?: (row: T) => HTMLAttributes<HTMLTableRowElement> & { 'data-testid'?: string }
}) {
  if (rows.length === 0 && empty) return <EmptyState title={empty} />
  const [first, ...rest] = columns
  return (
    <div className={className}>
      <div className="hidden sm:block">
        <Table label={caption}>
          {caption ? <caption className="sr-only">{caption}</caption> : null}
          <THead>
            <TR>
              {columns.map((c, i) => (
                <TH
                  key={c.key}
                  scope="col"
                  className={cn(i === 0 && 'sticky left-0 z-10 bg-surface-sunken', c.className)}
                >
                  {c.header}
                </TH>
              ))}
            </TR>
          </THead>
          <TBody>
            {rows.map((r) => (
              <TR key={rowKey(r)} {...rowProps?.(r)}>
                {columns.map((c, i) => (
                  <TD key={c.key} className={cn(i === 0 && 'sticky left-0 z-10 bg-surface font-medium', c.className)}>
                    {c.cell(r)}
                  </TD>
                ))}
              </TR>
            ))}
          </TBody>
        </Table>
      </div>
      <ul role="list" aria-label={caption} className="grid grid-cols-1 gap-3 sm:hidden">
        {rows.map((r) => (
          <li key={rowKey(r)} className="min-w-0 rounded-lg border border-border bg-surface p-4 shadow-card">
            {first ? <div className="min-w-0 break-words font-medium">{(first.cardCell ?? first.cell)(r)}</div> : null}
            <dl className="mt-2 grid grid-cols-1 gap-1.5 text-sm">
              {rest.map((c) => (
                <div key={c.key} className="flex min-w-0 items-baseline justify-between gap-3">
                  <dt className="shrink-0 text-muted-foreground">{c.header}</dt>
                  <dd className="min-w-0 break-words text-right">{(c.cardCell ?? c.cell)(r)}</dd>
                </div>
              ))}
            </dl>
          </li>
        ))}
      </ul>
    </div>
  )
}
