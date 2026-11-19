import { BlockList, isIP } from 'node:net'

/** LAB IP allowlist (§12.1): CIDR list → matcher. Empty list allows everything. */
export function ipAllowed(ip: string, cidrs: readonly string[]): boolean {
  if (cidrs.length === 0) return true
  const clean = ip.startsWith('::ffff:') ? ip.slice(7) : ip
  const fam = isIP(clean)
  if (!fam) return false
  const bl = new BlockList()
  for (const c of cidrs) {
    const [net, bits] = c.trim().split('/')
    const f = isIP(net ?? '')
    if (!f) continue
    const type = f === 6 ? 'ipv6' : 'ipv4'
    bl.addSubnet(net!, Number(bits ?? (f === 6 ? 128 : 32)), type)
  }
  return bl.check(clean, fam === 6 ? 'ipv6' : 'ipv4')
}

export function validCidr(c: string) {
  const [net, bits] = c.trim().split('/')
  const f = isIP(net ?? '')
  const b = Number(bits ?? (f === 6 ? 128 : 32))
  return !!f && Number.isInteger(b) && b >= 0 && b <= (f === 6 ? 128 : 32)
}
