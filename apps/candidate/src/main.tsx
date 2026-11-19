import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { QueryClientProvider } from '@tanstack/react-query'
import { RouterProvider } from 'react-router'
import { applyTheme, Toaster, TURNSTILE_SCRIPT_URL, watchSystemTheme } from '@diu/ui'
import './styles.css'
import { queryClient } from './lib/api'
import { bootstrap } from './features/auth/session'
import { router } from './app/router'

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

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
      <Toaster />
    </QueryClientProvider>
  </StrictMode>,
)
