import { api } from '../../lib/api'
import type { DetectResult, FromWorker } from './protocol'

// Webcam proctoring (§12.6, detector #15): on-device MediaPipe face + object detection at 2 fps on 320×240 frames,
// in a Web Worker (main-thread fallback). Only FLAGS leave the device as events; a low-res snapshot is uploaded every
// 60 s and on every flag.
export type ProctorFlag = 'no_face' | 'multi_face' | 'phone' | 'looking_away'

export async function openCamera() {
  return navigator.mediaDevices.getUserMedia({
    video: { width: 320, height: 240, facingMode: 'user', frameRate: { max: 10 } },
    audio: false,
  })
}

export interface ProctorHandle {
  stop(): void
  backend: 'worker' | 'main'
}

/**
 * Turns per-frame detections into flags: no face > 5 s, more than one face, head turned (nose far off the eye
 * midline) > 3 s, phone seen. Each flag type at most once per 10 s. Pure (clock injected) → unit-tested.
 */
export class ProctorAnalyzer {
  private noFaceSince = 0
  private awaySince = 0
  private lastFlag = new Map<ProctorFlag, number>()
  constructor(private readonly onFlag: (f: ProctorFlag, data: Record<string, unknown>) => void) {}

  private flag(f: ProctorFlag, now: number, data: Record<string, unknown> = {}) {
    if (now - (this.lastFlag.get(f) ?? -Infinity) < 10_000) return
    this.lastFlag.set(f, now)
    this.onFlag(f, data)
  }

  push(r: DetectResult, now: number) {
    if (r.error) return
    const faces = r.faces
    if (faces.length === 0) {
      this.noFaceSince ||= now
      if (now - this.noFaceSince > 5000)
        this.flag('no_face', now, { seconds: Math.round((now - this.noFaceSince) / 1000) })
    } else this.noFaceSince = 0
    if (faces.length > 1) this.flag('multi_face', now, { faces: faces.length })
    // Keypoints: 0 right eye, 1 left eye, 2 nose tip.
    const k = faces[0]?.keypoints
    if (faces.length === 1 && k && k.length >= 3) {
      const mid = (k[0]!.x + k[1]!.x) / 2
      const eyeDist = Math.abs(k[0]!.x - k[1]!.x) || 1
      const off = Math.abs(k[2]!.x - mid) / eyeDist
      if (off > 0.6) {
        this.awaySince ||= now
        if (now - this.awaySince > 3000) this.flag('looking_away', now, { ratio: Math.round(off * 100) / 100 })
      } else this.awaySince = 0
    } else this.awaySince = 0
    if (r.phones.length) this.flag('phone', now, { score: Math.round(r.phones[0]! * 100) / 100 })
  }
}

type Detect = (video: HTMLVideoElement, ts: number, objects: boolean) => Promise<DetectResult>
interface Backend {
  kind: 'worker' | 'main'
  detect: Detect
  close(): void
}

/** Detection in a classic Web Worker; frames are transferred as ImageBitmaps. Rejects if the worker can't start. */
async function workerBackend(): Promise<Backend> {
  const worker = new Worker(new URL('./proctor.worker.ts', import.meta.url))
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('proctor worker init timeout')), 30_000)
    worker.onerror = (e) => {
      clearTimeout(timer)
      reject(new Error(e.message || 'proctor worker failed'))
    }
    worker.onmessage = (e: MessageEvent<FromWorker>) => {
      if (e.data.t === 'ready') {
        clearTimeout(timer)
        resolve()
      } else if (e.data.t === 'error') {
        clearTimeout(timer)
        reject(new Error(e.data.message))
      }
    }
    worker.postMessage({ t: 'init' })
  }).catch((err) => {
    worker.terminate()
    throw err
  })
  let nextId = 0
  const pending = new Map<number, (r: DetectResult) => void>()
  worker.onmessage = (e: MessageEvent<FromWorker>) => {
    if (e.data.t !== 'result') return
    const { id, t: _t, ...r } = e.data
    void _t
    pending.get(id)?.(r)
    pending.delete(id)
  }
  return {
    kind: 'worker',
    async detect(video, ts, objects) {
      const bitmap = await createImageBitmap(video, { resizeWidth: 320, resizeHeight: 240 })
      const id = ++nextId
      return new Promise<DetectResult>((resolve) => {
        pending.set(id, resolve)
        worker.postMessage({ t: 'frame', id, ts, objects, bitmap }, [bitmap])
      })
    },
    close() {
      worker.postMessage({ t: 'close' })
      setTimeout(() => worker.terminate(), 100)
    },
  }
}

/** Fallback (dev server, browsers without worker/ImageBitmap support): same models on the main thread. */
async function mainBackend(): Promise<Backend> {
  const { FilesetResolver, FaceDetector, ObjectDetector } = await import('@mediapipe/tasks-vision')
  const fileset = await FilesetResolver.forVisionTasks('/mediapipe')
  const face = await FaceDetector.createFromOptions(fileset, {
    baseOptions: { modelAssetPath: '/models/blaze_face_short_range.tflite', delegate: 'CPU' },
    runningMode: 'VIDEO',
    minDetectionConfidence: 0.5,
  })
  const objects = await ObjectDetector.createFromOptions(fileset, {
    baseOptions: { modelAssetPath: '/models/efficientdet_lite0.tflite', delegate: 'CPU' },
    runningMode: 'VIDEO',
    scoreThreshold: 0.45,
    categoryAllowlist: ['cell phone'],
    maxResults: 2,
  })
  return {
    kind: 'main',
    async detect(video, ts, withObjects) {
      const faces = face
        .detectForVideo(video, ts)
        .detections.map((d) => ({ keypoints: (d.keypoints ?? []).map((k) => ({ x: k.x, y: k.y })) }))
      const phones = withObjects
        ? objects
            .detectForVideo(video, ts)
            .detections.filter((d) => d.categories.some((c) => c.categoryName === 'cell phone'))
            .map((d) => d.categories[0]?.score ?? 0)
        : []
      return { faces, phones }
    },
    close() {
      face.close()
      objects.close()
    },
  }
}

export async function startProctor(o: {
  stream: MediaStream
  video: HTMLVideoElement
  sessionId: string
  report: (type: string, data?: Record<string, unknown>) => void
}): Promise<ProctorHandle> {
  const canWorker = typeof Worker !== 'undefined' && typeof createImageBitmap === 'function'
  const backend = canWorker ? await workerBackend().catch(() => mainBackend()) : await mainBackend()
  o.video.dataset.proctorBackend = backend.kind
  o.video.srcObject = o.stream
  o.video.muted = true
  await o.video.play().catch(() => undefined)

  const canvas = document.createElement('canvas')
  canvas.width = 320
  canvas.height = 240
  const snap = async (flags: ProctorFlag[]) => {
    try {
      canvas.getContext('2d')!.drawImage(o.video, 0, 0, 320, 240)
      const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/jpeg', 0.6))
      if (!blob) return
      const { url } = await api.post<{ url: string }>(`/sessions/${o.sessionId}/snapshots/presign`, { flags })
      await fetch(url, { method: 'PUT', body: blob, headers: { 'content-type': 'image/jpeg' } })
    } catch {
      /* best effort; flags are still reported as events */
    }
  }

  const analyzer = new ProctorAnalyzer((f, data) => {
    o.report(`proctor_${f}`, data)
    void snap([f])
  })
  let frame = 0
  let busy = false
  // 2 fps; object detection (heavier) every other frame. A slow device skips frames instead of queueing them.
  const tick = setInterval(() => {
    if (busy || o.video.readyState < 2) return
    busy = true
    backend
      .detect(o.video, performance.now(), ++frame % 2 === 0)
      .then((r) => {
        // Diagnostics on the element (E2E + support): frames analysed, faces in the last frame, last error.
        o.video.dataset.proctorFrames = String(frame)
        o.video.dataset.proctorFaces = String(r.faces.length)
        if (r.error) o.video.dataset.proctorError = r.error.slice(0, 120)
        analyzer.push(r, Date.now())
      })
      .catch((err: Error) => (o.video.dataset.proctorError = String(err?.message ?? err).slice(0, 120)))
      .finally(() => (busy = false))
  }, 500)
  const periodic = setInterval(() => void snap([]), 60_000)
  void snap([])
  const onEnded = () => o.report('proctor_no_face', { cameraStopped: true })
  o.stream.getVideoTracks()[0]?.addEventListener('ended', onEnded)
  return {
    backend: backend.kind,
    stop() {
      clearInterval(tick)
      clearInterval(periodic)
      o.stream.getTracks().forEach((t) => t.stop())
      backend.close()
    },
  }
}
