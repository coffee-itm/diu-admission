import { ApiClient, createQueryClient } from '@diu/api-client'
import { useAuth } from './auth'

export const api = new ApiClient({
  client: 'console',
  baseUrl: import.meta.env.VITE_API_BASE ?? '/v1',
  onSessionExpired: () => useAuth.getState().signedOut(),
})
export const queryClient = createQueryClient()
export { ApiError } from '@diu/api-client'
