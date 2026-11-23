import { create } from 'zustand'
import { authorize, type Action, type Actor } from '@diu/domain'
import type { Me } from '@diu/schemas'

interface AuthState {
  status: 'loading' | 'signed_in' | 'signed_out'
  user: Me | null
  signedIn(u: Me): void
  signedOut(): void
}
export const useAuth = create<AuthState>((set) => ({
  status: 'loading',
  user: null,
  signedIn: (user) => set({ status: 'signed_in', user }),
  signedOut: () => set({ status: 'signed_out', user: null }),
}))

/** Client-side capability check — convenience only; the API enforces the same policy (§3.3). */
export function useCan() {
  const user = useAuth((s) => s.user)
  const actor: Actor | null = user ? { id: user.id, role: user.role, scopes: user.scopes } : null
  return (action: Action, res?: Parameters<typeof authorize>[2]) => (actor ? authorize(actor, action, res) : false)
}
