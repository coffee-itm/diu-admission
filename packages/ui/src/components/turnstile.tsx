import { useEffect, useRef, useState, type ReactNode } from 'react'

/** The one script URL Turnstile needs. The candidate Trusted Types default policy allows exactly this URL. */
export const TURNSTILE_SCRIPT_URL = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit'

interface TurnstileApi {
  render(
    el: HTMLElement,
    o: { sitekey: string; callback: (t: string) => void; 'expired-callback': () => void; 'error-callback': () => void },
  ): string
  remove(id: string): void
}
type W = Window & { turnstile?: TurnstileApi }

let loading: Promise<TurnstileApi> | null = null
function loadTurnstile() {
  loading ??= new Promise<TurnstileApi>((resolve, reject) => {
    const s = document.createElement('script')
    s.src = TURNSTILE_SCRIPT_URL
    s.async = true
    s.onload = () =>
      (window as W).turnstile ? resolve((window as W).turnstile!) : reject(new Error('Turnstile missing'))
    s.onerror = () => ((loading = null), reject(new Error('Turnstile failed to load')))
    document.head.appendChild(s)
  })
  return loading
}

/** Renders the widget; calls `onToken` with the token, or '' when it expires or errors. `onToken` should be stable (a state setter). */
export function Turnstile({
  siteKey,
  onToken,
  className,
}: {
  siteKey: string
  onToken: (token: string) => void
  className?: string
}) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    let id: string | undefined
    let dead = false
    loadTurnstile()
      .then((ts) => {
        if (dead || !ref.current) return
        id = ts.render(ref.current, {
          sitekey: siteKey,
          callback: onToken,
          'expired-callback': () => onToken(''),
          'error-callback': () => onToken(''),
        })
      })
      .catch(() => onToken(''))
    return () => {
      dead = true
      if (id) (window as W).turnstile?.remove(id)
    }
  }, [siteKey, onToken])
  return <div ref={ref} className={className} data-testid="turnstile" />
}

/**
 * Widget state for a form. With no site key (dev, tests, default builds) nothing renders and `required` is false.
 * Tokens are single-use: call `reset()` after every submit attempt.
 */
export function useTurnstile(siteKey: string | undefined): {
  widget: ReactNode
  token: string | undefined
  required: boolean
  reset: () => void
} {
  const [token, setToken] = useState('')
  const [n, setN] = useState(0)
  return {
    widget: siteKey ? <Turnstile key={n} siteKey={siteKey} onToken={setToken} className="flex justify-center" /> : null,
    token: siteKey ? token || undefined : undefined,
    required: !!siteKey,
    reset: () => (setToken(''), setN((x) => x + 1)),
  }
}
