import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { runInNewContext } from 'node:vm'

test('candidate worker preserves missing assets and serves offline deep links', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'diu-pwa-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  mkdirSync(join(root, 'scripts'))
  mkdirSync(join(root, 'dist/assets'), { recursive: true })
  const script = join(root, 'scripts/build-pwa.mjs')
  copyFileSync(new URL('../../client/candidate/scripts/build-pwa.mjs', import.meta.url), script)
  writeFileSync(join(root, 'dist/index.html'), 'landing')
  writeFileSync(join(root, 'dist/app.html'), 'shell')
  writeFileSync(join(root, 'dist/manifest.webmanifest'), '{"icons":[]}')
  execFileSync(process.execPath, [script])

  const origin = 'https://candidate.example.edu'
  const events = {}
  const cached = new Map()
  let online = true
  runInNewContext(readFileSync(join(root, 'dist/sw.js'), 'utf8'), {
    URL,
    Response,
    self: { location: { origin }, addEventListener: (name, handler) => (events[name] = handler), skipWaiting() {} },
    caches: {
      open: async () => ({
        addAll(paths) {
          for (const path of paths) {
            assert.ok(!path.endsWith('.html'), 'Pages redirects .html requests to clean URLs')
            cached.set(path, new Response(path === '/' ? 'landing' : 'shell'))
          }
        },
        match: async (path) => cached.get(path),
      }),
    },
    fetch: async () => {
      if (!online) throw new TypeError('offline')
      return new Response('Missing', { status: 404 })
    },
  })
  let install
  events.install({ waitUntil: (promise) => (install = promise) })
  await install
  function request(path, mode = 'navigate', headers = {}) {
    let response
    events.fetch({
      request: { url: new URL(path, origin).href, method: 'GET', mode, headers: new Headers(headers) },
      respondWith: (promise) => (response = promise),
    })
    return response
  }
  assert.equal(request('/v1/me'), undefined)
  assert.equal(request('https://storage.example.edu/object'), undefined)
  assert.equal(request('/models/file?signature=x', 'cors'), undefined)
  assert.equal(request('/models/file', 'cors', { authorization: 'Bearer test' }), undefined)
  assert.equal((await request('/assets/missing.js')).status, 404)
  online = false
  assert.equal(await (await request('/')).text(), 'landing')
  assert.equal(await (await request('/exam/123/precheck')).text(), 'shell')
})
