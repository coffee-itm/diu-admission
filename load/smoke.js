// k6 smoke (R-037): N concurrent candidates start, autosave over REST, and submit.
// Prepare: an open exam + pre-registered candidates (tokens in tokens.json: [{token, examId}]) — see docs/runbooks/load-test.md
//   k6 run -e BASE=https://exam.example.edu -e VUS=500 load/smoke.js
import http from 'k6/http'
import crypto from 'k6/crypto'
import encoding from 'k6/encoding'
import { check, sleep } from 'k6'
import { SharedArray } from 'k6/data'

const tokens = new SharedArray('tokens', () => JSON.parse(open('./tokens.json')))
const BASE = __ENV.BASE || 'http://localhost:5173'
export const options = {
  scenarios: {
    exam: { executor: 'per-vu-iterations', vus: Number(__ENV.VUS || 500), iterations: 1, maxDuration: '20m' },
  },
  thresholds: {
    'http_req_duration{name:start}': ['p(95)<2000'],
    'http_req_duration{name:submit}': ['p(95)<1000'],
    'http_req_duration{name:state}': ['p(95)<300'],
    'http_req_duration{name:question}': ['p(95)<300'],
    http_req_failed: ['rate<0.01'],
  },
}
const hdr = (t) => ({
  headers: { authorization: `Bearer ${t}`, 'content-type': 'application/json', 'x-client': 'candidate' },
})

export default function () {
  const { token, examId } = tokens[__VU - 1]
  const start = http.post(
    `${BASE}/v1/sessions`,
    JSON.stringify({ examId, deviceId: `k6-device-${__VU}-xxxx`, declarationAccepted: true }),
    { ...hdr(token), tags: { name: 'start' } },
  )
  check(start, { started: (r) => r.status === 200 })
  if (start.status !== 200) {
    console.warn(`start ${start.status} ${String(start.body).slice(0, 160)}`)
    return
  }
  const s = start.json().data
  const key = encoding.b64decode(s.sessionKey, 'rawurl')
  let seq = s.lastSeq
  const sign = (m) => {
    const p = JSON.stringify({ ...m, seq: ++seq })
    return { p, mac: crypto.hmac('sha256', key, p, 'base64rawurl') }
  }
  for (let i = 0; i < s.items.length; i++) {
    const q = http.get(`${BASE}/v1/sessions/${s.sessionId}/questions/${i}`, {
      ...hdr(token),
      tags: { name: 'question' },
    })
    if (q.status !== 200) continue
    const opt = q.json().data.options[Math.floor(Math.random() * 4)].id
    sleep(2 + Math.random() * 4)
    const r = http.patch(
      `${BASE}/v1/sessions/${s.sessionId}/state`,
      JSON.stringify({
        messages: [
          sign({ t: 'answer', qid: s.items[i].qid, opt, timeMs: 5000 }),
          sign({ t: 'hb', clientTs: Date.now(), focused: true, visible: true, fullscreen: true }),
        ],
      }),
      { ...hdr(token), tags: { name: 'state' } },
    )
    check(r, { saved: (x) => x.status === 200 })
  }
  const sub = http.post(`${BASE}/v1/sessions/${s.sessionId}/submit`, '{}', { ...hdr(token), tags: { name: 'submit' } })
  check(sub, { submitted: (r) => r.status === 200 })
}
