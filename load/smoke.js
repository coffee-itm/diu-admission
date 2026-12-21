// One fresh candidate per VU. See docs/load-test.md for preparation and staging controls.
import { check, sleep } from 'k6'
import crypto from 'k6/crypto'
import { SharedArray } from 'k6/data'
import encoding from 'k6/encoding'
import http from 'k6/http'
import { Counter, Trend } from 'k6/metrics'
import ws from 'k6/ws'

const base = __ENV.BASE ?? 'http://127.0.0.1:3000'
const local = /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:[0-9]{1,5})?$/
const secure = /^https:\/\/(?:[a-z0-9][a-z0-9-]*\.)+[a-z]{2,63}$/
const origin = __ENV.CANDIDATE_ORIGIN
if (!local.test(base)) {
  if (!secure.test(base) || base !== `https://${__ENV.AUTHORIZED_STAGING_HOST}` || !secure.test(origin))
    throw new Error('Remote runs require HTTPS, matching AUTHORIZED_STAGING_HOST and HTTPS CANDIDATE_ORIGIN')
} else if (origin && !local.test(origin)) throw new Error('Expected loopback CANDIDATE_ORIGIN')

const mode = __ENV.MODE ?? 'rest'
const vus = Number(__ENV.VUS ?? 1)
if (!['rest', 'ws'].includes(mode) || !Number.isInteger(vus) || vus < 1 || vus > 2000)
  throw new Error('Expected MODE=rest|ws and VUS=1..2000')
const tokens = new SharedArray('tokens', () => {
  let rows
  try {
    rows = JSON.parse(open(__ENV.TOKENS ?? './tokens.json'))
  } catch {
    throw new Error('Cannot read TOKENS JSON')
  }
  if (
    !Array.isArray(rows) ||
    rows.length < vus ||
    rows.some((r) => !r?.token || typeof r.token !== 'string' || !r.examId || r.examId !== rows[0].examId) ||
    new Set(rows.map((r) => r.token)).size !== rows.length
  )
    throw new Error('Expected distinct candidate tokens for one exam and at least VUS rows')
  return rows
})

const ackTime = new Trend('ws_answer_ack_ms', true)
const acknowledged = new Counter('answers_acknowledged')
const reconciled = new Counter('answers_reconciled')
const completed = new Counter('sessions_reconciled')
export const options = {
  maxRedirects: 0,
  scenarios: { exam: { executor: 'per-vu-iterations', vus, iterations: 1, maxDuration: '20m' } },
  thresholds: {
    checks: ['rate==1'],
    sessions_reconciled: [`count==${vus}`],
    http_req_failed: ['rate==0'],
    'http_req_duration{name:start}': ['p(95)<2000'],
    'http_req_duration{name:submit}': ['p(95)<1000'],
    'http_req_duration{name:question}': ['p(95)<300'],
    'http_req_duration{name:current}': ['p(95)<300'],
    http_req_duration: ['p(95)<300'],
    ...(mode === 'ws' ? { ws_answer_ack_ms: ['p(95)<150'] } : { 'http_req_duration{name:state}': ['p(95)<150'] }),
  },
}

function runSocket(hello, items, question, sign, heartbeat) {
  let index = 0
  let pending = null
  let ready = false
  let done = false
  const headers = origin ? { Origin: origin } : {}
  const response = ws.connect(base.replace(/^http/, 'ws') + '/v1/ws', { headers }, (socket) => {
    socket.setTimeout(() => socket.close(), 180000)
    socket.on('open', () => socket.send(JSON.stringify(hello)))
    socket.on('error', () => socket.close())
    function next() {
      if (index === items.length) {
        done = true
        return socket.close()
      }
      const answer = question(index)
      if (!answer) return socket.close()
      socket.setTimeout(() => {
        const frame = JSON.stringify(sign(answer))
        pending = { seq: hello.lastSeq + index * 2 + 1, start: Date.now(), answer: true }
        socket.send(frame)
      }, answer.timeMs)
    }
    socket.on('message', (raw) => {
      const now = Date.now()
      const msg = JSON.parse(raw)
      if (msg.t === 'welcome' && !ready && msg.lastSeq === hello.lastSeq) {
        ready = true
        return next()
      }
      if (msg.t === 'time' || msg.t === 'warning') return
      if (msg.t !== 'ack' || !pending || msg.seq !== pending.seq) return socket.close()
      if (pending.answer) {
        ackTime.add(now - pending.start)
        acknowledged.add(1)
        pending = { seq: msg.seq + 1, answer: false }
        socket.send(JSON.stringify(sign(heartbeat())))
      } else {
        pending = null
        index++
        next()
      }
    })
  })
  return check(response, { 'WS upgraded and all sequences acknowledged': (r) => r?.status === 101 && done })
}

export default function () {
  completed.add(0)
  const { token, examId } = tokens[__VU - 1]
  const deviceId = `k6-device-${__VU}-xxxx`
  const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json', 'x-client': 'candidate' }
  function request(name, method, path, body) {
    const r = http.request(method, `${base}/v1/sessions${path}`, body ? JSON.stringify(body) : null, {
      headers,
      tags: { name },
      redirects: 0,
    })
    if (!check(r, { [`${name} OK`]: (x) => x.status === 200 })) return null
    return r.json().data
  }
  const s = request('start', 'POST', '', { examId, deviceId, declarationAccepted: true })
  if (!s || !check(s, { 'fresh paper': (x) => !x.resumed && x.examId === examId && x.items.length > 0 })) return
  const key = encoding.b64decode(s.sessionKey, 'rawurl')
  let seq = s.lastSeq
  const sign = (m) => {
    const p = JSON.stringify({ ...m, seq: ++seq })
    return { p, mac: crypto.hmac('sha256', key, p, 'base64rawurl') }
  }
  const heartbeat = () => ({ t: 'hb', clientTs: Date.now(), focused: true, visible: true, fullscreen: true })
  const expected = new Map()
  function question(i) {
    const q = request('question', 'GET', `/${s.sessionId}/questions/${i}`)
    if (!q || q.qid !== s.items[i].qid || !q.options.length) return null
    const opt = q.options[Math.floor(Math.random() * q.options.length)].id
    expected.set(q.qid, opt)
    return { t: 'answer', qid: q.qid, opt, timeMs: 2000 + Math.floor(Math.random() * 4000) }
  }
  if (mode === 'ws') {
    const hello = { t: 'hello', sessionId: s.sessionId, token, deviceId, lastSeq: seq }
    if (!runSocket(hello, s.items, question, sign, heartbeat)) return
  } else {
    for (let i = 0; i < s.items.length; i++) {
      const answer = question(i)
      if (!answer) return
      sleep(answer.timeMs / 1000)
      const messages = [sign(answer), sign(heartbeat())]
      const saved = request('state', 'PATCH', `/${s.sessionId}/state`, { messages })
      if (!check(saved, { saved: (x) => x?.acks.includes(seq - 1) && x.acks.includes(seq) })) return
      acknowledged.add(1)
    }
  }
  const sub = request('submit', 'POST', `/${s.sessionId}/submit`, {})
  if (!check(sub, { submitted: (x) => x?.submitted && x.status === 'submitted' })) return
  const state = request('current', 'GET', `/current?exam=${encodeURIComponent(examId)}`)
  if (!state || state.sessionId !== s.sessionId || state.status !== 'submitted') return
  const actual = new Map(state.items.map((item) => [item.qid, item.optionId]))
  let matches = 0
  for (const [qid, opt] of expected) if (actual.get(qid) === opt) matches++
  reconciled.add(matches)
  if (check(state, { 'all answers match': (x) => x.items.length === s.items.length && matches === s.items.length }))
    completed.add(1)
}
