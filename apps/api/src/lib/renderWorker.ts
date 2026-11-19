import { parentPort } from 'node:worker_threads'
import { renderQuestionPng } from './renderQuestion'

// Worker thread entry (see renderPool.ts): one render per message; the PNG's ArrayBuffer is transferred back.
parentPort!.on('message', async ({ id, q }: { id: number; q: Parameters<typeof renderQuestionPng>[0] }) => {
  try {
    const png = await renderQuestionPng(q)
    const buf = new Uint8Array(png).buffer as ArrayBuffer // a copy: Resvg's native buffer can't be transferred itself
    parentPort!.postMessage({ id, png: buf }, [buf])
  } catch (err) {
    parentPort!.postMessage({ id, error: err instanceof Error ? err.message : String(err) })
  }
})
