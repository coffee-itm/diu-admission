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
export function setThemeMode(mode: ThemeMode) {
  write('diu.theme', mode)
  applyTheme(mode)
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
