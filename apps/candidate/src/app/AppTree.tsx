import { StrictMode, type ReactNode } from 'react'
import { QueryClientProvider } from '@tanstack/react-query'
import { Toaster } from '@diu/ui'
import { queryClient } from '../lib/api'

/** The one provider tree: the client (main.tsx) and the build-time prerender (prerender.tsx) differ only in `router`. */
export function AppTree({ router }: { router: ReactNode }) {
  return (
    <StrictMode>
      <QueryClientProvider client={queryClient}>
        {router}
        <Toaster />
      </QueryClientProvider>
    </StrictMode>
  )
}
