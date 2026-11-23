import { createRoot, hydrateRoot } from 'react-dom/client'
import { RouterProvider } from 'react-router'
import { applyTheme, TURNSTILE_SCRIPT_URL, watchSystemTheme } from '@diu/ui'
import './styles.css'
import { bootstrap } from './features/auth/session'
import { router } from './app/router'
import { AppTree } from './app/AppTree'

// Trusted Types (§5.4): the app never assigns HTML strings; a strict default policy rejects any library that tries.
const tt = (
  window as unknown as {
    trustedTypes?: { createPolicy: (n: string, p: Record<string, (s: string) => string>) => unknown }
  }
).trustedTypes
if (tt) {
  try {
    tt.createPolicy('default', {
      createHTML: (s) => {
        if (s === '') return s
        throw new TypeError('HTML injection blocked')
      },
      createScriptURL: (s) => {
        if (new URL(s, location.href).origin === location.origin) return s
        // Narrow exception: exactly the Cloudflare Turnstile loader (only requested when a site key is configured).
        if (s === TURNSTILE_SCRIPT_URL) return s
        throw new TypeError('Script URL blocked')
      },
    })
  } catch {
    /* already defined */
  }
}

applyTheme()
watchSystemTheme()
void bootstrap()

const root = document.getElementById('root')!
const app = <AppTree router={<RouterProvider router={router} />} />
// `/` ships prerendered (scripts/prerender.mjs): hydrate it so the painted nodes (the LCP heading) are kept, not replaced.
if (location.pathname === '/' && root.firstElementChild) {
  hydrateRoot(root, app, { onRecoverableError: (err) => console.error('hydration', err) })
} else {
  createRoot(root).render(app)
}

// PWA (offline app shell). Production only: `vite dev` has no generated sw.js and HMR must not be intercepted.
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    void navigator.serviceWorker.register('/sw.js').catch((err: unknown) => console.warn('service worker', err))
  })
}
