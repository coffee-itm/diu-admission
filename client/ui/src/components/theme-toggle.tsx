import { Monitor, Moon, Sun } from 'lucide-react'
import { useSyncExternalStore } from 'react'
import { getThemeMode, setThemeMode, subscribeThemeMode, type ThemeMode } from '../theme'
import { Button } from './button'

const next: Record<ThemeMode, ThemeMode> = { light: 'dark', dark: 'system', system: 'light' }
const label: Record<ThemeMode, string> = { light: 'Light theme', dark: 'Dark theme', system: 'System theme' }

/** Cycles light → dark → system (D12). */
export function ThemeToggle({ className, id = 'theme-toggle' }: { className?: string; id?: string }) {
  // The server snapshot ('system') is used while hydrating the prerendered page, then the stored mode takes over.
  const mode = useSyncExternalStore(subscribeThemeMode, getThemeMode, (): ThemeMode => 'system')
  const Icon = mode === 'light' ? Sun : mode === 'dark' ? Moon : Monitor
  return (
    <Button
      variant="ghost"
      size="icon"
      className={className}
      id={id}
      data-testid={id}
      aria-label={`${label[mode]} (click to change)`}
      title={label[mode]}
      onClick={() => {
        setThemeMode(next[mode])
      }}
    >
      <Icon />
    </Button>
  )
}
