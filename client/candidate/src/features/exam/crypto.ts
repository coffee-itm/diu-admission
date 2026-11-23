const b64urlToBytes = (s: string) => {
  const b = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4))
  return Uint8Array.from(b, (c) => c.charCodeAt(0))
}
const bytesToB64url = (buf: ArrayBuffer) =>
  btoa(String.fromCharCode(...new Uint8Array(buf)))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '')

/** HMAC-SHA256(sessionKey, payload) → base64url (§10.3, §13.4). */
export async function hmacSigner(sessionKeyB64url: string) {
  const key = await crypto.subtle.importKey(
    'raw',
    b64urlToBytes(sessionKeyB64url),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  return async (payload: string) =>
    bytesToB64url(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(payload)))
}
