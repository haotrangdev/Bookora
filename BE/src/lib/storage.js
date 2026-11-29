import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { Router } from 'express';
import { S3Client, PutObjectCommand, GetObjectCommand, DeleteObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { config } from '../config.js';
import { forbidden, notFound } from '../utils/errors.js';
import { safeEqual } from '../utils/security.js';

const cfg = config.storage;
const isS3 = () => cfg.driver === 's3';
let client;
const s3 = () =>
  (client ??= new S3Client({
    region: cfg.region,
    endpoint: cfg.endpoint || undefined,
    forcePathStyle: cfg.forcePathStyle,
    credentials: { accessKeyId: cfg.accessKeyId, secretAccessKey: cfg.secretAccessKey },
  }));

const abs = (key) => {
  if (key.split('/').includes('..')) throw notFound('Không tìm thấy tệp');
  return path.resolve(/^(covers|banners)\//.test(key) ? config.uploadDir : cfg.dir, key);
};
const sign = (key, exp, name) => crypto.createHmac('sha256', config.jwtSecret).update(`${key}|${exp}|${name}`).digest('hex');

export async function put(key, buffer, contentType = 'application/octet-stream') {
  if (isS3()) return s3().send(new PutObjectCommand({ Bucket: cfg.bucket, Key: key, Body: buffer, ContentType: contentType }));
  await fs.mkdir(path.dirname(abs(key)), { recursive: true });
  await fs.writeFile(abs(key), buffer);
}

export async function read(key) {
  if (isS3()) return Buffer.from(await (await s3().send(new GetObjectCommand({ Bucket: cfg.bucket, Key: key }))).Body.transformToByteArray());
  return fs.readFile(abs(key));
}

export async function remove(key) {
  if (!key) return;
  if (isS3()) return s3().send(new DeleteObjectCommand({ Bucket: cfg.bucket, Key: key }));
  await fs.rm(abs(key), { force: true });
}

export const publicUrl = (key) => (isS3() ? `${cfg.publicUrl.replace(/\/$/, '')}/${key}` : `/uploads/${key}`);

export async function signedUrl(key, { expires = cfg.urlTtlSeconds, filename = '' } = {}) {
  if (isS3()) {
    const disposition = filename ? `attachment; filename*=UTF-8''${encodeURIComponent(filename)}` : undefined;
    return getSignedUrl(s3(), new GetObjectCommand({ Bucket: cfg.bucket, Key: key, ResponseContentDisposition: disposition }), { expiresIn: expires });
  }
  const exp = Math.floor(Date.now() / 1000) + expires;
  return `/api/files/${key}?exp=${exp}&name=${encodeURIComponent(filename)}&sig=${sign(key, exp, filename)}`;
}

export const filesRouter = Router();
filesRouter.get('/*key', async (req, res) => {
  const key = req.params.key.join('/');
  const { exp, name = '', sig = '' } = req.query;
  if (!(Number(exp) >= Date.now() / 1000) || !safeEqual(sig, sign(key, exp, name))) throw forbidden('Liên kết không hợp lệ hoặc đã hết hạn');
  await fs.access(abs(key)).catch(() => {
    throw notFound('Không tìm thấy tệp');
  });
  name ? res.download(abs(key), name) : res.sendFile(abs(key));
});
