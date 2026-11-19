import type { LoginResponse, Me } from '@diu/schemas'
import { api } from '../../lib/api'
import { useAuth } from './store'

/** Restores the session from the refresh cookie on page load. */
export async function bootstrap() {
  if (await api.refresh()) {
    try {
      useAuth.getState().signedIn(await api.get<Me>('/me'))
      return
    } catch {
      /* fall through */
    }
  }
  useAuth.getState().signedOut()
}

export async function login(email: string, password: string, turnstileToken?: string) {
  const r = await api.post<LoginResponse>('/auth/login', { email, password, turnstileToken })
  if (r.status !== 'ok') throw new Error('Unexpected sign-in response')
  api.setToken(r.accessToken)
  useAuth.getState().signedIn(r.user)
}

export async function logout() {
  await api.post('/auth/logout').catch(() => undefined)
  api.setToken(null)
  useAuth.getState().signedOut()
}

export async function reloadMe() {
  await api.refresh()
  useAuth.getState().setUser(await api.get<Me>('/me'))
}
