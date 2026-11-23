import { useEffect, useRef, useState } from 'react'
import { api } from './api'

export interface Alert {
  t: string
  kind: string
  sessionId: string
  type?: string
  action?: string
  riskLevel?: string
  at: string
  detail?: string | null
}

/** Console channel `console:exam:{id}` with auto-reconnect; calls onAlert for every event. */
export function useConsoleSocket(examId: string | null, onAlert: (a: Alert) => void) {
  const [connected, setConnected] = useState(false)
  const cb = useRef(onAlert)
  useEffect(() => {
    cb.current = onAlert
  })
  useEffect(() => {
    if (!examId) return
    let ws: WebSocket | null = null
    let stop = false
    let timer: ReturnType<typeof setTimeout>
    const base = ((import.meta.env.VITE_WS_BASE ?? import.meta.env.VITE_API_BASE) as string | undefined) ?? '/v1'
    const url = base.startsWith('http')
      ? `${base.replace(/^http/, 'ws')}/ws/console`
      : `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}${base}/ws/console`
    const connect = () => {
      if (stop) return
      ws = new WebSocket(url)
      ws.onopen = () => ws?.send(JSON.stringify({ t: 'hello', token: api.accessToken, examId }))
      ws.onmessage = (e) => {
        const m = JSON.parse(String(e.data)) as Alert
        if (m.t === 'welcome') setConnected(true)
        else if (m.t === 'alert') cb.current(m)
      }
      ws.onclose = () => {
        setConnected(false)
        if (!stop) timer = setTimeout(async () => (await api.refresh(), connect()), 3000)
      }
    }
    connect()
    return () => {
      stop = true
      clearTimeout(timer)
      ws?.close()
    }
  }, [examId])
  return connected
}
