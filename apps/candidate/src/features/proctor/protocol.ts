// Messages between the proctor and its detection worker.
export interface DetectResult {
  faces: Array<{ keypoints: Array<{ x: number; y: number }> }>
  /** Scores of detected cell phones (empty when object detection didn't run this frame). */
  phones: number[]
  /** Detection failed for this frame — the analyzer ignores it (never a false "no face"). */
  error?: string
}
export type ToWorker =
  { t: 'init' } | { t: 'frame'; id: number; ts: number; objects: boolean; bitmap: ImageBitmap } | { t: 'close' }
export type FromWorker = { t: 'ready' } | { t: 'error'; message: string } | ({ t: 'result'; id: number } & DetectResult)
