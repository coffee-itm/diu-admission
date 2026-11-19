import { Monitor, Moon, Sun } from 'lucide-react'
import { useState } from 'react'
import { getThemeMode, setThemeMode, type ThemeMode } from '../theme'
import { Button } from './button'

const next: Record<ThemeMode, ThemeMode> = { light: 'dark', dark: 'system', system: 'light' }
const label: Record<ThemeMode, string> = { light: 'Light theme', dark: 'Dark theme', system: 'System theme' }

/** Cycles light → dark → system (D12). */
export function ThemeToggle({ className }: { className?: string }) {
  const [mode, setMode] = useState<ThemeMode>(() => getThemeMode())
  const Icon = mode === 'light' ? Sun : mode === 'dark' ? Moon : Monitor
  return (
    <Button
      variant="ghost"
      size="icon"
      className={className}
      id="theme-toggle"
      data-testid="theme-toggle"
      aria-label={`${label[mode]} (click to change)`}
      title={label[mode]}
      onClick={() => {
        const m = next[mode]
        setThemeMode(m)
        setMode(m)
      }}
    >
      <Icon />
    </Button>
  )
}
