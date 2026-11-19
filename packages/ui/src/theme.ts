export type ThemeMode = 'light' | 'dark' | 'system'
export type ThemeStyle = 'modern' | 'institutional'

const read = (k: string) => {
  try {
    return localStorage.getItem(k)
  } catch {
    return null
  }
}
const write = (k: string, v: string) => {
  try {
    localStorage.setItem(k, v)
  } catch {
    /* private mode */
  }
}

export const getThemeMode = (): ThemeMode => (read('diu.theme') as ThemeMode | null) ?? 'system'
export const getThemeStyle = (): ThemeStyle => (read('diu.style') as ThemeStyle | null) ?? 'modern'

export function applyTheme(mode: ThemeMode = getThemeMode(), style: ThemeStyle = getThemeStyle()) {
  const dark = mode === 'dark' || (mode === 'system' && window.matchMedia?.('(prefers-color-scheme: dark)').matches)
  document.documentElement.dataset.theme = dark ? 'dark' : 'light'
  document.documentElement.dataset.style = style
}
const listeners = new Set<() => void>()
/** For useSyncExternalStore: notified when the mode changes here or in another tab. */
export function subscribeThemeMode(cb: () => void) {
  // Another tab changed the theme: apply it to this page too (not only the toggle's icon), then notify.
  const onStorage = (e: StorageEvent) => {
    if (e.key !== 'diu.theme' && e.key !== 'diu.style' && e.key !== null) return
    applyTheme()
    cb()
  }
  listeners.add(cb)
  window.addEventListener('storage', onStorage)
  return () => {
    listeners.delete(cb)
    window.removeEventListener('storage', onStorage)
  }
}
export function setThemeMode(mode: ThemeMode) {
  write('diu.theme', mode)
  applyTheme(mode)
  listeners.forEach((cb) => cb())
}
export function setThemeStyle(style: ThemeStyle) {
  write('diu.style', style)
  applyTheme(undefined, style)
}
export function watchSystemTheme() {
  const mq = window.matchMedia?.('(prefers-color-scheme: dark)')
  const on = () => getThemeMode() === 'system' && applyTheme()
  mq?.addEventListener('change', on)
  return () => mq?.removeEventListener('change', on)
}
