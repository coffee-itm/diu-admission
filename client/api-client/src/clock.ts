/**
 * Server clock offset (§11.3): offset = serverTime − midpoint(request), median of the last 5 samples.
 * Display time = Date.now() + offset. The server deadline stays authoritative.
 */
export class ServerClock {
  private samples: number[] = []
  constructor(private readonly size = 5) {}
  record(serverTimeIso: string, sentAt: number, receivedAt: number) {
    const server = Date.parse(serverTimeIso)
    if (Number.isNaN(server)) return
    this.samples.push(server - (sentAt + receivedAt) / 2)
    if (this.samples.length > this.size) this.samples.shift()
  }
  get offset(): number {
    if (this.samples.length === 0) return 0
    const s = [...this.samples].sort((a, b) => a - b)
    const mid = Math.floor(s.length / 2)
    return s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2
  }
  now() {
    return Date.now() + this.offset
  }
}
