import { act } from 'react'
import { hydrateRoot } from 'react-dom/client'
import { renderToString } from 'react-dom/server'
import { RouterProvider } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AppTree } from './app/AppTree'
import { router } from './app/router'
import { render } from './prerender'

// The prerendered `/` is hydrated by main.tsx: the client tree must match the build-time markup, whatever the stored theme.
const client = <AppTree router={<RouterProvider router={router} />} />

describe('prerender hydration', () => {
  afterEach(() => localStorage.clear())

  it('the prerender is the client tree rendered on the server', () => {
    expect(render()).toBe(renderToString(client))
  })

  it.each([null, 'dark', 'light'])('hydrates without mismatch or re-paint (stored theme: %s)', async (theme) => {
    const html = render() // built with no stored theme, like the real build
    if (theme) localStorage.setItem('diu.theme', theme)
    const root = document.createElement('div')
    root.innerHTML = html
    document.body.append(root)
    const h1 = root.querySelector('h1')
    const errors: unknown[] = []
    const spy = vi.spyOn(console, 'error').mockImplementation((...a) => void errors.push(a))
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    await act(async () => {
      hydrateRoot(root, client, { onRecoverableError: (e) => console.error('hydration', e) })
    })
    spy.mockRestore()
    expect(errors).toEqual([])
    expect(root.querySelector('h1')).toBe(h1)
    expect(root.querySelectorAll('h1')).toHaveLength(1)
    root.remove()
  })
})
