import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { Injectable, Logger } from '@nestjs/common';
import { config } from '../config.js';

/** Private file storage: AWS S3, Supabase Storage, or anything else that speaks S3. Files are only ever served through the API. */
@Injectable()
export class StorageService {
  private readonly log = new Logger('Storage');
  private readonly s3 = config.S3_BUCKET
    ? new S3Client({
        region: config.S3_REGION, endpoint: config.S3_ENDPOINT, forcePathStyle: !!config.S3_ENDPOINT,
        credentials: { accessKeyId: config.S3_ACCESS_KEY_ID!, secretAccessKey: config.S3_SECRET_ACCESS_KEY! },
      })
    : null;
  readonly enabled = !!this.s3;

  private client() {
    if (!this.s3) throw new Error('This file is in S3, but S3 is not configured');
    return { s3: this.s3, Bucket: config.S3_BUCKET! };
  }
  async put(Key: string, Body: Buffer, ContentType: string) {
    const { s3, Bucket } = this.client();
    await s3.send(new PutObjectCommand({ Bucket, Key, Body, ContentType }));
  }
  async get(Key: string): Promise<Buffer> {
    const { s3, Bucket } = this.client();
    const res = await s3.send(new GetObjectCommand({ Bucket, Key }));
    return Buffer.from(await res.Body!.transformToByteArray());
  }
  /** A leftover file is harmless, so a failure here is logged and not raised. */
  async remove(Key: string) {
    try {
      const { s3, Bucket } = this.client();
      await s3.send(new DeleteObjectCommand({ Bucket, Key }));
    } catch (e) {
      this.log.warn(`Could not remove ${Key}: ${e instanceof Error ? e.message : e}`);
    }
  }
}
