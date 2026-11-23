// MediaPipe detection off the main thread (§12.6). A CLASSIC worker on purpose: tasks-vision loads its wasm runtime
// with importScripts(), which module workers don't support. Frames arrive as 320×240 ImageBitmaps (transferred).
import { FaceDetector, FilesetResolver, ObjectDetector } from '@mediapipe/tasks-vision'
import type { DetectResult, ToWorker } from './protocol'

const scope = self as unknown as {
  location: Location
  postMessage(m: unknown): void
  onmessage: ((e: MessageEvent<ToWorker>) => void) | null
  trustedTypes?: { createPolicy: (n: string, p: Record<string, (s: string) => string>) => unknown }
}

// The worker script gets the candidate CSP too (require-trusted-types-for 'script'): only same-origin
// /mediapipe/ scripts may be imported.
try {
  scope.trustedTypes?.createPolicy('default', {
    createScriptURL: (s) => {
      const u = new URL(s, scope.location.href)
      if (u.origin === scope.location.origin && u.pathname.startsWith('/mediapipe/')) return u.href
      throw new TypeError('Script URL blocked')
    },
  })
} catch {
  /* policy already exists */
}

let face: FaceDetector | null = null
let objects: ObjectDetector | null = null

scope.onmessage = async (e) => {
  const m = e.data
  if (m.t === 'init') {
    try {
      const fileset = await FilesetResolver.forVisionTasks('/mediapipe')
      face = await FaceDetector.createFromOptions(fileset, {
        baseOptions: { modelAssetPath: '/models/blaze_face_short_range.tflite', delegate: 'CPU' },
        runningMode: 'VIDEO',
        minDetectionConfidence: 0.5,
      })
      objects = await ObjectDetector.createFromOptions(fileset, {
        baseOptions: { modelAssetPath: '/models/efficientdet_lite0.tflite', delegate: 'CPU' },
        runningMode: 'VIDEO',
        scoreThreshold: 0.45,
        categoryAllowlist: ['cell phone'],
        maxResults: 2,
      })
      scope.postMessage({ t: 'ready' })
    } catch (err) {
      scope.postMessage({ t: 'error', message: (err as Error).message ?? String(err) })
    }
    return
  }
  if (m.t === 'frame') {
    try {
      const result: DetectResult = { faces: [], phones: [] }
      if (face)
        result.faces = face
          .detectForVideo(m.bitmap, m.ts)
          .detections.map((d) => ({ keypoints: (d.keypoints ?? []).map((k) => ({ x: k.x, y: k.y })) }))
      if (objects && m.objects)
        result.phones = objects
          .detectForVideo(m.bitmap, m.ts)
          .detections.filter((d) => d.categories.some((c) => c.categoryName === 'cell phone'))
          .map((d) => d.categories[0]?.score ?? 0)
      scope.postMessage({ t: 'result', id: m.id, ...result })
    } catch (err) {
      scope.postMessage({ t: 'result', id: m.id, faces: [], phones: [], error: (err as Error).message })
    } finally {
      m.bitmap.close()
    }
    return
  }
  if (m.t === 'close') {
    face?.close()
    objects?.close()
  }
}
