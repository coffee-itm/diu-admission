import { writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import { createAdminCli, openSlotNow, publishExam, signUpCandidate, sql, staffApi, uniq } from '../utils'

// J5 — webcam proctoring (R-046, §12.6): consent + camera check → exam → MediaPipe in a Web Worker on the camera
// stream → flags become server events and snapshots land in object storage.
// The camera is a generated uniform grey Y4M clip (Chromium's default fake pattern is detected as a face by BlazeFace),
// so `proctor_no_face` is the correct result after > 5 s.
const blank = join(tmpdir(), 'diu-e2e-blank-320x240.y4m')
{
  const w = 320,
    h = 240,
    frames = 10
  const frame = Buffer.concat([
    Buffer.from('FRAME\n'),
    Buffer.alloc(w * h, 128),
    Buffer.alloc((w / 2) * (h / 2) * 2, 128),
  ])
  writeFileSync(
    blank,
    Buffer.concat([
      Buffer.from(`YUV4MPEG2 W${w} H${h} F10:1 Ip A1:1 C420jpeg\n`),
      ...Array.from({ length: frames }, () => frame),
    ]),
  )
}
test.use({
  permissions: ['camera'],
  launchOptions: {
    args: [
      '--disable-blink-features=AutomationControlled',
      '--use-fake-ui-for-media-stream',
      '--use-fake-device-for-media-stream',
      `--use-file-for-fake-video-capture=${blank}`,
    ],
  },
})

test.describe('J5 webcam proctoring', () => {
  let exam: { examId: string; slotId: string }
  test.beforeAll(async () => {
    const admin = uniq('admin')
    createAdminCli(admin)
    const { api, token } = await staffApi(admin)
    exam = await publishExam(api, token, `E2E webcam ${Date.now()}`)
    await sql`update app.exams set webcam_required = true where id = ${exam.examId}`
  })

  test('camera check gates the start; on-device flags and snapshots reach the server', async ({ page }) => {
    test.setTimeout(120_000)
    await signUpCandidate(page)
    await sql`update app.exam_slots set start_at = now() + interval '2 minutes' where id = ${exam.slotId}`
    await page.reload()
    const card = page.getByTestId(`exam-${exam.examId}`)
    await card.getByTestId('slot-select').selectOption(exam.slotId)
    await card.getByTestId('register-slot').click()
    await expect(card.getByText('Registered', { exact: true })).toBeVisible()
    await openSlotNow(exam.slotId)
    await page.reload()
    await page.getByTestId(`exam-${exam.examId}`).getByTestId('start-exam').click()

    // Consent text + camera test are required before the exam can begin.
    await expect(page.getByTestId('camera-check')).toContainText('analysed on this device only')
    await page.getByTestId('declaration').check()
    await expect(page.getByTestId('begin-exam')).toBeDisabled()
    await page.getByTestId('camera-test').click()
    await expect(page.getByTestId('camera-test')).toHaveText(/Camera working/)
    await page.getByTestId('begin-exam').click()
    await expect(page.getByTestId('exam-screen')).toBeVisible()

    // Detection runs in the Web Worker (not the main thread) in the production build.
    await expect(page.getByTestId('proctor-video')).toHaveAttribute('data-proctor-backend', 'worker', {
      timeout: 45_000,
    })

    // Frames are being analysed (diagnostics on the element), with no detection errors.
    const video = page.getByTestId('proctor-video')
    await expect
      .poll(async () => Number((await video.getAttribute('data-proctor-frames')) ?? 0), { timeout: 30_000 })
      .toBeGreaterThan(4)
    const diag = await video.evaluate((v) => ({ ...(v as HTMLVideoElement).dataset }))
    expect(diag).not.toHaveProperty('proctorError')
    expect(diag.proctorFaces).toBe('0')
    const [s] = await sql<
      { id: string }[]
    >`select s.id from app.sessions s join app.registrations r on r.id = s.registration_id where r.exam_id = ${exam.examId} order by s.started_at desc limit 1`
    expect(s).toBeTruthy()
    await expect
      .poll(
        async () =>
          (
            await sql`select count(*)::int as n from app.session_events where session_id = ${s!.id} and type = 'proctor_no_face'`
          )[0]!.n,
        { timeout: 45_000 },
      )
      .toBeGreaterThan(0)
    // Snapshots: one at start + one per flag, uploaded through presigned URLs.
    await expect
      .poll(
        async () => (await sql`select count(*)::int as n from app.proctor_snapshots where session_id = ${s!.id}`)[0]!.n,
        { timeout: 30_000 },
      )
      .toBeGreaterThan(0)
    await expect
      .poll(
        async () =>
          (
            await sql`select count(*)::int as n from app.proctor_snapshots where session_id = ${s!.id} and 'no_face' = any(flags)`
          )[0]!.n,
        { timeout: 30_000 },
      )
      .toBeGreaterThan(0)
  })
})
