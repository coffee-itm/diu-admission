import { Label as LabelPrimitive } from 'radix-ui'
import {
  useId,
  type InputHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
  type ComponentProps,
} from 'react'
import { cn } from '../cn'

const field =
  'w-full rounded-md border border-border-strong bg-surface px-3 text-sm text-foreground placeholder:text-muted-foreground transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-ring focus-visible:border-transparent disabled:opacity-60 aria-[invalid=true]:border-danger'

export function Input({ className, ...p }: InputHTMLAttributes<HTMLInputElement>) {
  return <input className={cn(field, 'h-10', className)} {...p} />
}
export function Textarea({ className, ...p }: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea className={cn(field, 'min-h-24 py-2 leading-relaxed', className)} {...p} />
}
/** Native select: accessible, tiny, works everywhere (incl. mid-range Android). */
export function Select({ className, children, ...p }: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select
      className={cn(
        field,
        'h-10 appearance-none bg-[length:16px] bg-[right_0.6rem_center] bg-no-repeat pr-8',
        className,
      )}
      style={{
        backgroundImage:
          'url("data:image/svg+xml,%3Csvg xmlns=%27http://www.w3.org/2000/svg%27 viewBox=%270 0 24 24%27 fill=%27none%27 stroke=%27%23888%27 stroke-width=%272%27%3E%3Cpath d=%27m6 9 6 6 6-6%27/%3E%3C/svg%3E")',
      }}
      {...p}
    >
      {children}
    </select>
  )
}
export function Label({ className, ...p }: ComponentProps<typeof LabelPrimitive.Root>) {
  return <LabelPrimitive.Root className={cn('text-sm font-medium text-foreground', className)} {...p} />
}
export function Checkbox({ className, ...p }: InputHTMLAttributes<HTMLInputElement>) {
  return (
    <input
      type="checkbox"
      className={cn('size-4 rounded border-border-strong accent-[var(--primary)]', className)}
      {...p}
    />
  )
}

/** Label + control + hint/error, wired with ids for a11y. */
export function Field({
  label,
  hint,
  error,
  children,
  className,
  id: idProp,
}: {
  label: ReactNode
  hint?: ReactNode
  error?: string
  children: (props: { id: string; 'aria-invalid'?: boolean; 'aria-describedby'?: string }) => ReactNode
  className?: string
  id?: string
}) {
  const auto = useId()
  const id = idProp ?? auto
  const desc = error ? `${id}-err` : hint ? `${id}-hint` : undefined
  // The control sits INSIDE the <label> (implicit association), so it stays labelled even when a caller passes its own id.
  return (
    <div className={cn('grid gap-1.5', className)}>
      <label className="grid gap-1.5">
        <span className="text-sm font-medium text-foreground">{label}</span>
        {children({ id, 'aria-invalid': error ? true : undefined, 'aria-describedby': desc })}
      </label>
      {error ? (
        <p id={`${id}-err`} className="text-xs text-danger" role="alert">
          {error}
        </p>
      ) : hint ? (
        <p id={`${id}-hint`} className="text-xs text-muted-foreground">
          {hint}
        </p>
      ) : null}
    </div>
  )
}
