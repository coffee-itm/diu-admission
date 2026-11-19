import { Dialog as D } from 'radix-ui'
import { Search } from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'
import { cn } from '../cn'

export interface CommandItem {
  id: string
  label: string
  group?: string
  icon?: ReactNode
  keywords?: string
  run: () => void
}

/** ⌘K command palette (§15.3). Keyboard: ↑/↓ to move, Enter to run, Esc to close. */
export function CommandPalette({
  items,
  open,
  onOpenChange,
}: {
  items: CommandItem[]
  open: boolean
  onOpenChange: (o: boolean) => void
}) {
  const [q, setQ] = useState('')
  const [active, setActive] = useState(0)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        onOpenChange(!open)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onOpenChange])
  const ql = q.trim().toLowerCase()
  const shown = items
    .filter((i) => !ql || `${i.label} ${i.group ?? ''} ${i.keywords ?? ''}`.toLowerCase().includes(ql))
    .slice(0, 12)
  const run = (i: CommandItem | undefined) => {
    if (!i) return
    onOpenChange(false)
    setQ('')
    i.run()
  }
  return (
    <D.Root open={open} onOpenChange={onOpenChange}>
      <D.Portal>
        <D.Overlay className="fixed inset-0 z-50 bg-overlay animate-fade" />
        <D.Content className="fixed left-1/2 top-[15vh] z-50 w-[calc(100vw-2rem)] max-w-lg -translate-x-1/2 overflow-hidden rounded-lg border border-border bg-surface-raised shadow-pop animate-in">
          <D.Title className="sr-only">Command palette</D.Title>
          <D.Description className="sr-only">Search pages and actions</D.Description>
          <div className="flex items-center gap-2 border-b border-border px-3">
            <Search className="size-4 text-muted-foreground" aria-hidden />
            <input
              autoFocus
              id="command-input"
              data-testid="command-input"
              value={q}
              onChange={(e) => {
                setQ(e.target.value)
                setActive(0)
              }}
              onKeyDown={(e) => {
                if (e.key === 'ArrowDown') setActive((a) => Math.min(a + 1, shown.length - 1))
                if (e.key === 'ArrowUp') setActive((a) => Math.max(a - 1, 0))
                if (e.key === 'Enter') run(shown[active])
              }}
              placeholder="Search pages and actions…"
              className="h-12 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
              aria-label="Search"
              role="combobox"
              aria-expanded
              aria-controls="command-list"
            />
            <kbd className="rounded border border-border px-1.5 text-[10px] text-muted-foreground">Esc</kbd>
          </div>
          <ul id="command-list" role="listbox" className="max-h-80 overflow-auto p-1">
            {shown.length === 0 ? (
              <li className="px-3 py-6 text-center text-sm text-muted-foreground">No results</li>
            ) : null}
            {shown.map((i, idx) => (
              <li
                key={i.id}
                role="option"
                aria-selected={idx === active}
                onMouseEnter={() => setActive(idx)}
                onClick={() => run(i)}
                className={cn(
                  'flex cursor-pointer items-center gap-3 rounded-sm px-3 py-2 text-sm [&_svg]:size-4 [&_svg]:text-muted-foreground',
                  idx === active && 'bg-muted',
                )}
              >
                {i.icon}
                <span className="flex-1">{i.label}</span>
                {i.group ? <span className="text-xs text-muted-foreground">{i.group}</span> : null}
              </li>
            ))}
          </ul>
        </D.Content>
      </D.Portal>
    </D.Root>
  )
}
