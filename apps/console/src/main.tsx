import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { QueryClientProvider } from '@tanstack/react-query'
import { RouterProvider } from 'react-router'
import type { Me } from '@diu/schemas'
import { applyTheme, Toaster, watchSystemTheme } from '@diu/ui'
import './styles.css'
import { api, queryClient } from './lib/api'
import { useAuth } from './lib/auth'
import { router } from './app/router'

applyTheme()
watchSystemTheme()
void (async () => {
  if (await api.refresh()) {
    try {
      return useAuth.getState().signedIn(await api.get<Me>('/me'))
    } catch {
      /* fall through */
    }
  }
  useAuth.getState().signedOut()
})()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
      <Toaster />
    </QueryClientProvider>
  </StrictMode>,
)
