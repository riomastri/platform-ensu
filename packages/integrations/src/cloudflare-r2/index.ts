import {
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3'
import { getSignedUrl } from '@aws-sdk/s3-request-presigner'

export interface R2Config {
  accountId: string
  accessKeyId: string
  secretAccessKey: string
  publicBucket: string
  privateBucket: string
}

export function getR2ConfigFromEnv(): R2Config {
  return {
    accountId: process.env.CLOUDFLARE_ACCOUNT_ID ?? '',
    accessKeyId: process.env.R2_ACCESS_KEY_ID ?? '',
    secretAccessKey: process.env.R2_SECRET_ACCESS_KEY ?? '',
    publicBucket: process.env.R2_BUCKET_PUBLIC ?? 'ensu-public',
    privateBucket: process.env.R2_BUCKET_PRIVATE ?? 'ensu-private',
  }
}

export function createR2Client(
  config: R2Config = getR2ConfigFromEnv(),
): S3Client {
  return new S3Client({
    region: 'auto',
    endpoint: `https://${config.accountId}.r2.cloudflarestorage.com`,
    credentials: {
      accessKeyId: config.accessKeyId,
      secretAccessKey: config.secretAccessKey,
    },
  })
}

export async function uploadPrivateR2Object(input: {
  key: string
  body: Uint8Array | Buffer | string
  contentType: string
  config?: R2Config
}): Promise<{ bucket: string; key: string }> {
  const config = input.config ?? getR2ConfigFromEnv()
  const client = createR2Client(config)

  await client.send(
    new PutObjectCommand({
      Bucket: config.privateBucket,
      Key: input.key,
      Body: input.body,
      ContentType: input.contentType,
    }),
  )

  return { bucket: config.privateBucket, key: input.key }
}

export async function createPrivateR2PresignedUrl(input: {
  key: string
  expiresInSeconds?: number
  config?: R2Config
}): Promise<string> {
  const config = input.config ?? getR2ConfigFromEnv()
  const client = createR2Client(config)

  return getSignedUrl(
    client,
    new GetObjectCommand({
      Bucket: config.privateBucket,
      Key: input.key,
    }),
    { expiresIn: input.expiresInSeconds ?? 300 },
  )
}
