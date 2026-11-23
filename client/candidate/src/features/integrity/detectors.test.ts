import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { startDetectors } from './detectors'

let calls: Array<[string, Record<string, unknown>]>
let stop: () => void
const report = (t: string, d: Record<string, unknown> = {}) => calls.push([t, d])
const types = () => calls.map((c) => c[0])

function setVisibility(v: 'hidden' | 'visible') {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => v })
  document.dispatchEvent(new Event('visibilitychange'))
}

beforeEach(() => {
  calls = []
  vi.useFakeTimers()
  Object.defineProperty(document, 'fullscreenEnabled', { configurable: true, value: true })
  document.body.innerHTML = '<div id="root"></div>'
  stop = startDetectors({ report, appRoot: document.getElementById('root'), throttleMs: 0 })
})
afterEach(() => {
  stop()
  vi.useRealTimers()
})

describe('integrity detectors (§12.2)', () => {
  it('#1 tab switch', () => {
    setVisibility('hidden')
    setVisibility('visible')
    expect(types()).toEqual(['tab_hidden', 'visible'])
  })
  it('#2 focus loss is reported with its duration on regain', () => {
    setVisibility('visible')
    window.dispatchEvent(new Event('blur'))
    vi.advanceTimersByTime(2500)
    window.dispatchEvent(new Event('focus'))
    const [t, d] = calls.at(-1)!
    expect(t).toBe('focus_lost')
    expect(d.durationMs as number).toBeGreaterThanOrEqual(2500)
  })
  it('#3 fullscreen exit', () => {
    document.dispatchEvent(new Event('fullscreenchange'))
    expect(types()).toContain('fullscreen_exit')
  })
  it('#4 viewport shrunk (split screen)', () => {
    Object.defineProperty(window.screen, 'availWidth', { configurable: true, value: 1920 })
    Object.defineProperty(window.screen, 'availHeight', { configurable: true, value: 1080 })
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 900 })
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 1000 })
    window.dispatchEvent(new Event('resize'))
    expect(types()).toContain('viewport_shrunk')
  })
  it('#5 clipboard is blocked and logged', () => {
    const e = new Event('copy', { cancelable: true })
    document.dispatchEvent(e)
    expect(e.defaultPrevented).toBe(true)
    expect(calls.at(-1)).toEqual(['clipboard', { action: 'copy' }])
  })
  it('#6 right-click', () => {
    const e = new MouseEvent('contextmenu', { cancelable: true, bubbles: true })
    document.body.dispatchEvent(e)
    expect(e.defaultPrevented).toBe(true)
    expect(types()).toContain('context_menu')
  })
  it('#7 screenshot keys', () => {
    window.dispatchEvent(new KeyboardEvent('keyup', { key: 'PrintScreen' }))
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 's', metaKey: true, shiftKey: true }))
    expect(types().filter((t) => t === 'screenshot_attempt')).toHaveLength(2)
  })
  it('#8 blocked shortcuts, but answer keys stay allowed', () => {
    const ctrlC = new KeyboardEvent('keydown', { key: 'c', ctrlKey: true, cancelable: true })
    window.dispatchEvent(ctrlC)
    expect(ctrlC.defaultPrevented).toBe(true)
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'F12', cancelable: true }))
    const one = new KeyboardEvent('keydown', { key: '1', cancelable: true })
    window.dispatchEvent(one)
    const b = new KeyboardEvent('keydown', { key: 'b', cancelable: true })
    window.dispatchEvent(b)
    expect(one.defaultPrevented || b.defaultPrevented).toBe(false)
    expect(types().filter((t) => t === 'blocked_key')).toHaveLength(2)
  })
  it('#9 devtools size gap', () => {
    Object.defineProperty(window, 'outerWidth', { configurable: true, value: 1600 })
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1000 })
    Object.defineProperty(window, 'outerHeight', { configurable: true, value: 900 })
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 850 })
    vi.advanceTimersByTime(2100)
    expect(types()).toContain('devtools')
  })
  it('#9 console getter trap fires only when a console formats the bait', () => {
    stop()
    calls = []
    const reads: unknown[] = []
    const closed = { debug: (x: unknown) => void reads.push(x), clear: () => {} }
    stop = startDetectors({
      report,
      appRoot: document.getElementById('root'),
      throttleMs: 0,
      devtoolsTraps: true,
      console: closed,
      now: () => 0,
    })
    vi.advanceTimersByTime(3100)
    expect(reads).toHaveLength(1)
    expect(calls.filter((c) => c[1].via === 'console')).toHaveLength(0) // nothing read the element → console closed
    void (reads[0] as HTMLElement).id // what an open DevTools console does when it renders the element
    expect(calls).toContainEqual(['devtools', { via: 'console' }])
  })
  it('#9 debugger timing trap: a long pause means DevTools stopped on the statement', () => {
    stop()
    calls = []
    let t = 0
    const clock = () => (t += 400) // each read 400 ms apart → simulated pause
    stop = startDetectors({
      report,
      appRoot: document.getElementById('root'),
      throttleMs: 0,
      devtoolsTraps: true,
      console: { debug: () => {}, clear: () => {} },
      now: clock,
    })
    vi.advanceTimersByTime(3100)
    expect(calls).toContainEqual(['devtools', { via: 'debugger', pausedMs: 400 }])
  })
  it('#9 traps are off unless enabled (dev builds)', () => {
    const spy = vi.spyOn(console, 'debug')
    vi.advanceTimersByTime(6100)
    expect(spy).not.toHaveBeenCalled()
    spy.mockRestore()
  })
  it('#10 injected nodes outside the app root', async () => {
    const s = document.createElement('script')
    document.body.appendChild(s)
    const inside = document.createElement('div')
    document.getElementById('root')!.appendChild(inside)
    await vi.waitFor(() => expect(calls.filter((c) => c[0] === 'dom_injection')).toHaveLength(1))
    expect(calls.find((c) => c[0] === 'dom_injection')![1]).toEqual({ node: 'script' })
  })
  it('#10 ignores the app UI library nodes (Radix focus guards, portals)', async () => {
    const guard = document.createElement('span')
    guard.setAttribute('data-radix-focus-guard', '')
    document.body.appendChild(guard)
    const portal = document.createElement('div')
    portal.setAttribute('data-state', 'open')
    document.body.appendChild(portal)
    await Promise.resolve()
    await Promise.resolve()
    expect(types()).not.toContain('dom_injection')
  })
  it('#11 automation (navigator.webdriver)', () => {
    stop()
    Object.defineProperty(window.navigator, 'webdriver', { configurable: true, get: () => true })
    calls = []
    stop = startDetectors({ report, throttleMs: 0 })
    expect(types()).toContain('automation')
    Object.defineProperty(window.navigator, 'webdriver', { configurable: true, get: () => false })
  })
  it('throttles repeated reports of the same type', () => {
    stop()
    calls = []
    stop = startDetectors({ report, throttleMs: 10_000 })
    document.body.dispatchEvent(new MouseEvent('contextmenu', { cancelable: true, bubbles: true }))
    document.body.dispatchEvent(new MouseEvent('contextmenu', { cancelable: true, bubbles: true }))
    expect(types().filter((t) => t === 'context_menu')).toHaveLength(1)
  })
})
