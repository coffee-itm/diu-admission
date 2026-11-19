// Valkey key layout. Everything is prefixed so a shared Valkey stays tidy.
export const K = {
  meta: (id: string) => `diu:sess:${id}`,
  answers: (id: string) => `diu:sess:${id}:ans`,
  counts: (id: string) => `diu:sess:${id}:cnt`,
  paper: (id: string) => `diu:sess:${id}:paper`,
  socket: (id: string) => `diu:sess:${id}:sock`,
  allow: (id: string) => `diu:sess:${id}:allow`,
  lock: (id: string) => `diu:sess:${id}:lock`,
  finLock: (id: string) => `diu:sess:${id}:fin`,
  pendingFinal: (id: string) => `diu:sess:${id}:pendfin`,
  qrate: (id: string, minute: number) => `diu:sess:${id}:qrate:${minute}`,
  dirty: 'diu:sess:dirty',
  served: 'diu:served',
  active: 'diu:sess:active',
  question: (qid: string, v: number) => `diu:q:${qid}:v${v}`,
  sessChannel: (id: string) => `diu:ch:sess:${id}`,
  consoleChannel: (examId: string) => `diu:ch:console:${examId}`,
  otpCooldown: (userId: string, purpose: string) => `diu:otp:cool:${userId}:${purpose}`,
  otpRate: (userId: string) => `diu:otp:rate:${userId}`,
  idem: (actorId: string, method: string, route: string, params: string, key: string) =>
    `diu:idem:${actorId}:${method}:${route}:${params}:${key}`,
  rl: 'diu:rl:',
}
