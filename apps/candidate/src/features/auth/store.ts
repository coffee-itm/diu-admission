import { create } from 'zustand'
import type { Me } from '@diu/schemas'

interface AuthState {
  status: 'loading' | 'signed_in' | 'signed_out'
  user: Me | null
  signedIn(user: Me): void
  signedOut(): void
  setUser(user: Me): void
}

export const useAuth = create<AuthState>((set) => ({
  status: 'loading',
  user: null,
  signedIn: (user) => set({ status: 'signed_in', user }),
  signedOut: () => set({ status: 'signed_out', user: null }),
  setUser: (user) => set({ user }),
}))
