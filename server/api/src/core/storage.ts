import {
  CreateBucketCommand,
  DeleteObjectsCommand,
  HeadBucketCommand,
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3'
import { getSignedUrl } from '@aws-sdk/s3-request-presigner'
import type { Config } from '../config'
import { AppError } from '../lib/errors'

// Object storage (§6.3): Cloudflare R2 in production, any S3-compatible server in dev. Optional — features that
// need it report "storage not configured" instead of failing the exam path.
export interface Storage {
  enabled: boolean
  presignPut(key: string, contentType: string, ttlSec?: number): Promise<string>
  presignGet(key: string, ttlSec?: number): Promise<string>
  put(key: string, body: string | Buffer, contentType: string): Promise<void>
  get(key: string): Promise<Buffer | null>
  remove(keys: string[]): Promise<void>
  ensureBucket(): Promise<void>
}

export function createStorage(config: Config): Storage {
  const enabled = !!(config.S3_ENDPOINT && config.S3_BUCKET && config.S3_ACCESS_KEY_ID && config.S3_SECRET_ACCESS_KEY)
  const make = (endpoint?: string) =>
    new S3Client({
      region: config.S3_REGION,
      endpoint,
      forcePathStyle: config.S3_FORCE_PATH_STYLE,
      credentials: enabled
        ? { accessKeyId: config.S3_ACCESS_KEY_ID!, secretAccessKey: config.S3_SECRET_ACCESS_KEY! }
        : undefined,
    })
  const s3 = make(config.S3_ENDPOINT)
  const pub = config.S3_PUBLIC_ENDPOINT ? make(config.S3_PUBLIC_ENDPOINT) : s3
  const need = () => {
    if (!enabled) throw new AppError('CONFLICT', 'File storage is not configured (S3_* settings)')
  }
  const Bucket = config.S3_BUCKET ?? ''
  return {
    enabled,
    async presignPut(key, contentType, ttlSec = 300) {
      need()
      return getSignedUrl(pub, new PutObjectCommand({ Bucket, Key: key, ContentType: contentType }), {
        expiresIn: ttlSec,
      })
    },
    async presignGet(key, ttlSec = 300) {
      need()
      return getSignedUrl(pub, new GetObjectCommand({ Bucket, Key: key }), { expiresIn: ttlSec })
    },
    async put(key, body, contentType) {
      need()
      await s3.send(new PutObjectCommand({ Bucket, Key: key, Body: body, ContentType: contentType }))
    },
    async get(key) {
      need()
      try {
        const r = await s3.send(new GetObjectCommand({ Bucket, Key: key }))
        return Buffer.from(await r.Body!.transformToByteArray())
      } catch (e) {
        if ((e as { name?: string }).name === 'NoSuchKey') return null
        throw e
      }
    },
    async ensureBucket() {
      if (!enabled) return
      try {
        await s3.send(new HeadBucketCommand({ Bucket }))
      } catch {
        await s3.send(new CreateBucketCommand({ Bucket })).catch(() => undefined)
      }
    },
    async remove(keys) {
      need()
      for (let i = 0; i < keys.length; i += 1000)
        await s3.send(
          new DeleteObjectsCommand({ Bucket, Delete: { Objects: keys.slice(i, i + 1000).map((Key) => ({ Key })) } }),
        )
    },
  }
}
