import { ApiClient, createQueryClient } from '@diu/api-client'
import { useAuth } from '../features/auth/store'

export const api = new ApiClient({
  client: 'candidate',
  baseUrl: import.meta.env.VITE_API_BASE ?? '/v1',
  timeoutMs: 20_000, // exam traffic is small; submitExam retries inside the 30 s grace
  onSessionExpired: () => useAuth.getState().signedOut(),
})
export const queryClient = createQueryClient()
export { ApiError } from '@diu/api-client'
