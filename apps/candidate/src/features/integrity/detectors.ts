// Client-side integrity detectors (§12.2). The browser only REPORTS; the server recounts, scores and penalizes.
export type Report = (type: string, data?: Record<string, unknown>) => void

export interface DetectorOptions {
  report: Report
  /** Root element the app renders into; DOM nodes outside it are suspicious (#10). */
  appRoot?: HTMLElement | null
  /** Minimum gap between two reports of the same type (debounce floods). */
  throttleMs?: number
  win?: Window
  doc?: Document
  pollMs?: number
  /** #9 console-getter + debugger-timing traps. Off in dev (they'd pause/clear the developer's own console). */
  devtoolsTraps?: boolean
  /** Monotonic clock (tests). */
  now?: () => number
  /** Console used for the getter trap (tests). */
  console?: Pick<Console, 'debug' | 'clear'>
}

const BLOCKED_COMBOS = new Set(['c', 'v', 'x', 'a', 'p', 's', 'u', 'f'])
const DEVTOOLS_COMBOS = new Set(['i', 'j', 'c'])

export function isIOS(nav: Navigator = navigator) {
  return /iPad|iPhone|iPod/.test(nav.userAgent) || (nav.platform === 'MacIntel' && nav.maxTouchPoints > 1)
}

/** Starts every detector; returns a cleanup function. */
export function startDetectors(o: DetectorOptions): () => void {
  const win = o.win ?? window
  const doc = o.doc ?? document
  const throttle = o.throttleMs ?? 1500
  const last = new Map<string, number>()
  const report: Report = (type, data = {}) => {
    const now = Date.now()
    if (now - (last.get(type) ?? 0) < throttle) return
    last.set(type, now)
    o.report(type, data)
  }
  const cleanups: Array<() => void> = []
  const on = <K extends string>(target: EventTarget, ev: K, fn: (e: Event) => void, opts?: AddEventListenerOptions) => {
    target.addEventListener(ev, fn, opts)
    cleanups.push(() => target.removeEventListener(ev, fn, opts))
  }

  // #1 tab switch / minimize
  let hiddenAt: number | null = null
  on(doc, 'visibilitychange', () => {
    if (doc.visibilityState === 'hidden') {
      hiddenAt = Date.now()
      report('tab_hidden')
    } else if (hiddenAt) {
      o.report('visible', { hiddenMs: Date.now() - hiddenAt })
      hiddenAt = null
    }
  })

  // #2 window/app switch, overlays: blur + hasFocus poll (1 s). Reported on regain with its duration so the
  // server can apply focusLostGraceMs; long losses are reported while still ongoing.
  let blurAt: number | null = null
  let longReported = false
  const lostFocus = () => {
    if (doc.visibilityState === 'hidden' || blurAt) return
    blurAt = Date.now()
    longReported = false
  }
  const regained = () => {
    if (!blurAt) return
    const durationMs = Date.now() - blurAt
    blurAt = null
    if (!longReported) report('focus_lost', { durationMs })
  }
  on(win, 'blur', lostFocus)
  on(win, 'focus', regained)
  const poll = setInterval(() => {
    if (doc.visibilityState === 'hidden') return
    if (!doc.hasFocus()) {
      lostFocus()
      if (blurAt && !longReported && Date.now() - blurAt > 5000) {
        longReported = true
        report('focus_lost', { durationMs: Date.now() - blurAt, ongoing: true })
      }
    } else regained()
  }, o.pollMs ?? 1000)
  cleanups.push(() => clearInterval(poll))

  // #3 fullscreen exit (iOS has no Fullscreen API: skipped and logged once)
  if (!doc.fullscreenEnabled || isIOS(win.navigator)) o.report('fullscreen_unsupported', { ios: isIOS(win.navigator) })
  else
    on(doc, 'fullscreenchange', () => {
      if (!doc.fullscreenElement) report('fullscreen_exit')
      else o.report('fullscreen_entered')
    })

  // #4 split screen / PiP / resize: viewport much smaller than the screen
  let shrunk = false
  const checkViewport = () => {
    const w = win.visualViewport?.width ?? win.innerWidth
    const h = win.visualViewport?.height ?? win.innerHeight
    const sw = win.screen.availWidth || win.screen.width
    const sh = win.screen.availHeight || win.screen.height
    if (!sw || !sh) return
    const small = w / sw < 0.85 || h / sh < 0.6
    if (small && !shrunk) report('viewport_shrunk', { w: Math.round(w), h: Math.round(h), sw, sh })
    shrunk = small
  }
  on(win, 'resize', checkViewport)
  if (win.visualViewport) on(win.visualViewport, 'resize', checkViewport)

  // #5 clipboard / drag / select-all — blocked and logged
  for (const ev of ['copy', 'cut', 'paste', 'dragstart', 'drop']) {
    on(doc, ev, (e) => {
      e.preventDefault()
      report('clipboard', { action: ev })
    })
  }
  on(doc, 'selectstart', (e) => {
    const t = e.target as HTMLElement | null
    if (t?.closest?.('input, textarea')) return
    e.preventDefault()
  })

  // #6 right-click
  on(doc, 'contextmenu', (e) => {
    e.preventDefault()
    report('context_menu')
  })

  // #7 screenshot keys, #8 blocked shortcuts (1–4 / A–D stay allowed)
  let screenshotArmed = 0
  on(
    win,
    'keydown',
    (ev) => {
      const e = ev as KeyboardEvent
      const k = e.key.toLowerCase()
      const mod = e.ctrlKey || e.metaKey
      if (e.metaKey && e.shiftKey && ['3', '4', '5', 's'].includes(k)) {
        screenshotArmed = Date.now()
        report('screenshot_attempt', { key: `${e.metaKey ? 'Meta+' : ''}Shift+${e.key}` })
        return
      }
      if (k === 'f12' || (mod && e.shiftKey && DEVTOOLS_COMBOS.has(k))) {
        e.preventDefault()
        report('blocked_key', { key: e.key, devtools: true })
        return
      }
      if (mod && !e.altKey && BLOCKED_COMBOS.has(k)) {
        e.preventDefault()
        report('blocked_key', { key: `${e.ctrlKey ? 'Ctrl' : 'Meta'}+${e.key}` })
      }
    },
    { capture: true },
  )
  on(win, 'keyup', (ev) => {
    const e = ev as KeyboardEvent
    if (e.key === 'PrintScreen') {
      screenshotArmed = Date.now()
      report('screenshot_attempt', { key: 'PrintScreen' })
    }
  })
  void screenshotArmed

  // #9 DevTools (docked) size-gap heuristic
  let devtoolsOpen = false
  const devtoolsPoll = setInterval(() => {
    const gapW = win.outerWidth - win.innerWidth
    const gapH = win.outerHeight - win.innerHeight
    const open = (gapW > 200 || gapH > 260) && win.outerWidth > 0 && !doc.fullscreenElement
    if (open && !devtoolsOpen) report('devtools', { gapW, gapH })
    devtoolsOpen = open
  }, 2000)
  cleanups.push(() => clearInterval(devtoolsPoll))

  // #9 DevTools (undocked/remote too) — two traps that only fire when DevTools is actually open:
  //  · console getter: an open console formats logged elements and reads their `id`; a closed one never does.
  //  · debugger timing: `debugger` is a no-op without DevTools; with DevTools open it pauses, so the gap is large.
  if (o.devtoolsTraps) {
    const now = o.now ?? (() => performance.now())
    const con = o.console ?? console
    const bait = doc.createElement('div')
    Object.defineProperty(bait, 'id', {
      get() {
        report('devtools', { via: 'console' })
        return ''
      },
    })
    const trapPoll = setInterval(() => {
      con.debug(bait)
      con.clear()
      const t = now()
      // eslint-disable-next-line no-debugger
      debugger
      const paused = now() - t
      if (paused > 100) report('devtools', { via: 'debugger', pausedMs: Math.round(paused) })
    }, 3000)
    cleanups.push(() => clearInterval(trapPoll))
  }

  // #10 injected DOM (extensions, AI page readers, overlays). The app only renders inside #root and Radix
  // portals (which carry data-radix/role attributes); scripts/iframes/custom elements elsewhere are flagged.
  const suspicious = (n: Node): string | null => {
    if (!(n instanceof HTMLElement)) return null
    const el = n as HTMLElement
    if (o.appRoot && o.appRoot.contains(el)) return null
    // Nodes our own UI libraries create outside #root (Radix focus guards/portals/live regions, sonner toasts).
    if (
      Array.from(el.attributes).some(
        (a) =>
          a.name.startsWith('data-radix') ||
          a.name.startsWith('data-sonner') ||
          a.name === 'data-state' ||
          a.name === 'data-aria-hidden',
      )
    )
      return null
    const tag = el.tagName.toLowerCase()
    if (tag === 'script' || tag === 'iframe' || tag === 'object' || tag === 'embed') return tag
    if (tag.includes('-')) return tag
    if (el.shadowRoot) return `${tag}#shadow`
    if (tag === 'link' && (el as HTMLLinkElement).rel === 'stylesheet' && !el.hasAttribute('data-vite-dev-id'))
      return 'stylesheet'
    if (
      el.parentElement === doc.body &&
      !el.hasAttribute('data-radix-popper-content-wrapper') &&
      !el.querySelector('[role="dialog"],[data-state],[data-sonner-toaster]') &&
      !el.hasAttribute('data-state') &&
      !el.hasAttribute('data-sonner-toaster') &&
      el.id !== 'root' &&
      !el.hasAttribute('data-app')
    )
      return `${tag}@body`
    return null
  }
  if (typeof MutationObserver !== 'undefined') {
    const mo = new MutationObserver((muts: MutationRecord[]) => {
      for (const m of muts)
        for (const n of Array.from(m.addedNodes)) {
          const why = suspicious(n)
          if (why) report('dom_injection', { node: why })
        }
    })
    mo.observe(doc.documentElement, { childList: true, subtree: true })
    cleanups.push(() => mo.disconnect())
  }

  // #11 automation
  const nav = win.navigator as Navigator & { webdriver?: boolean }
  const automation =
    nav.webdriver === true ||
    'callPhantom' in win ||
    '__nightmare' in win ||
    '__selenium_unwrapped' in doc ||
    'cdc_adoQpoasnfa76pfcZLmcfl_Array' in win
  if (automation) o.report('automation', { webdriver: nav.webdriver === true })

  // #12 VM / remote desktop (flag only)
  try {
    const gl = doc.createElement('canvas').getContext('webgl') as WebGLRenderingContext | null
    const ext = gl?.getExtension('WEBGL_debug_renderer_info')
    const renderer = ext && gl ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : ''
    if (/swiftshader|vmware|virtualbox|llvmpipe|parallels|hyper-v|microsoft basic render/i.test(renderer))
      o.report('vm_suspected', { renderer })
  } catch {
    /* WebGL unavailable */
  }

  return () => cleanups.forEach((c) => c())
}
