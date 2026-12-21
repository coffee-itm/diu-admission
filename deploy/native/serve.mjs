import { createServer } from 'node:http'
import { createReadStream, readFileSync, statSync } from 'node:fs'
import { extname, join } from 'node:path'
const [, , portal, port] = process.argv
const root = join(process.env.DIU_NATIVE_STATE, 'build', portal)
const read = (file) => readFileSync(join(root, file), 'utf8').trim().split('\n')
const routes = read('_redirects').map((line) => line.split(' '))
const lines = read('_headers')
const headers = Object.fromEntries(
  lines.slice(1, lines.indexOf('/assets/*')).map((line) => {
    const i = line.indexOf(': ')
    return [line.slice(0, i).trim(), line.slice(i + 2)]
  }),
)
const mime = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css',
  '.js': 'text/javascript',
  '.wasm': 'application/wasm',
  '.webmanifest': 'application/manifest+json',
  '.json': 'application/json',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.ico': 'image/x-icon',
}
createServer((req, res) => {
  const path = req.url.split('?')[0]
  if (
    req.headers.host !== `127.0.0.1:${port}` ||
    !['GET', 'HEAD'].includes(req.method) ||
    !/^\/[\w./-]*$/.test(path) ||
    path.includes('..')
  )
    return res.writeHead(400).end()
  const route = routes.find(([pattern]) =>
    pattern.endsWith('*') ? path.startsWith(pattern.slice(0, -1)) : pattern === path,
  )
  const target = route?.[1] ?? path
  const file = join(root, target === '/' ? 'index.html' : target === '/app' ? 'app.html' : target)
  if (!statSync(file, { throwIfNoEntry: false })?.isFile()) return res.writeHead(404).end()
  res.writeHead(200, {
    ...headers,
    'Cache-Control': path.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache',
    'Content-Type': mime[extname(file)] ?? 'application/octet-stream',
  })
  createReadStream(file)
    .on('error', () => res.destroy())
    .pipe(res)
}).listen(Number(port), '127.0.0.1')
