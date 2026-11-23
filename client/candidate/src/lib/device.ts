/** Stable per-browser device id (§10.3 hello.deviceId). */
export function deviceId(): string {
  const make = () => `dev-${crypto.randomUUID().replace(/-/g, '').slice(0, 24)}`
  try {
    let id = localStorage.getItem('diu.device')
    if (!id) {
      id = make()
      localStorage.setItem('diu.device', id)
    }
    return id
  } catch {
    return ((window as unknown as { __diuDevice?: string }).__diuDevice ??= make())
  }
}
