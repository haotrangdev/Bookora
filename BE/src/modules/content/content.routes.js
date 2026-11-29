import { Router } from 'express';
import multer from 'multer';
import sharp from 'sharp';
import { z } from 'zod';
import { put, publicUrl } from '../../lib/storage.js';
import { unprocessable } from '../../utils/errors.js';
import { uuid } from '../../utils/security.js';
import { requirePerm } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { json } from '../../utils/http.js';
import { idParam, text, dateTime } from '../../utils/schemas.js';
import * as q from './content.query.js';
import * as svc from './content.service.js';

const nullable = (max) =>
  z
    .string()
    .trim()
    .max(max)
    .nullable()
    .transform((v) => v || null);
const url = z
  .string()
  .trim()
  .url()
  .max(500)
  .refine((v) => /^https?:\/\//.test(v), 'Chỉ nhận liên kết http(s)');
const imageUrl = z
  .string()
  .trim()
  .max(500)
  .refine((v) => /^\/uploads\//.test(v) || url.safeParse(v).success, 'Chỉ nhận liên kết http(s) hoặc ảnh đã tải lên');
const link = z
  .string()
  .trim()
  .max(500)
  .refine((v) => /^\/(?!\/)/.test(v) || url.safeParse(v).success, 'Chỉ nhận liên kết http(s) hoặc đường dẫn nội bộ bắt đầu bằng /');
const slug = z
  .string()
  .trim()
  .toLowerCase()
  .max(80)
  .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, 'Slug chỉ gồm chữ thường, số và dấu gạch ngang');
const KIND = z.enum(['POLICY', 'FAQ', 'INFO']);
const POSITION = z.enum(['HOME_HERO', 'HOME_STRIP']);
const partial = (shape) => z.object(shape).partial();
const range = (d) => !d.startAt || !d.endAt || d.startAt < d.endAt;
const rangeMsg = { message: 'Thời gian kết thúc phải sau thời gian bắt đầu', path: ['endAt'] };

const pageShape = { slug, title: text(200), kind: KIND, body: text(100_000), sortOrder: z.number().int().min(-1000).max(1000), isPublished: z.boolean() };
const pageCreate = z.object({ ...pageShape, kind: KIND.default('INFO'), sortOrder: pageShape.sortOrder.default(0), isPublished: z.boolean().default(false) });
const bannerShape = {
  title: text(150),
  imageUrl,
  linkUrl: link.nullable(),
  position: POSITION,
  sortOrder: z.number().int().min(-1000).max(1000),
  startAt: dateTime.nullable(),
  endAt: dateTime.nullable(),
  isActive: z.boolean(),
};
const bannerCreate = z
  .object({
    ...bannerShape,
    linkUrl: bannerShape.linkUrl.optional(),
    position: POSITION.default('HOME_HERO'),
    sortOrder: bannerShape.sortOrder.default(0),
    isActive: z.boolean().default(true),
  })
  .partial({ startAt: true, endAt: true })
  .refine(range, rangeMsg);
const bannerPatch = partial(bannerShape).refine(range, rangeMsg);
const siteBody = z
  .object({
    sellerName: nullable(200),
    taxCode: nullable(20),
    businessAddress: nullable(300),
    phone: nullable(30),
    email: nullable(100),
    businessLicense: nullable(200),
    tradeNoticeUrl: url.nullable(),
    complaintEmail: nullable(100),
    complaintPhone: nullable(30),
    complaintResponseDays: z.number().int().min(1).max(60),
  })
  .partial();

const pageParam = idParam('pageId');
const bannerParam = idParam('bannerId');

export const contentRouter = Router();
contentRouter.get(
  '/pages',
  validate(z.object({ kind: KIND.optional() }), 'query'),
  json((req) => q.listPages(req.valid.query)),
);
contentRouter.get(
  '/pages/:slug',
  validate(z.object({ slug }), 'params'),
  json((req) => q.getPage(req.valid.params.slug)),
);
contentRouter.get(
  '/banners',
  validate(z.object({ position: POSITION.optional() }), 'query'),
  json((req) => q.listBanners(req.valid.query)),
);
contentRouter.get(
  '/site',
  json(() => q.getSite()),
);

export const contentAdminRouter = Router();
contentAdminRouter.use(requirePerm('content.manage'));
contentAdminRouter.get(
  '/pages',
  json(() => q.listAllPages()),
);
contentAdminRouter.post(
  '/pages',
  validate(pageCreate),
  json((req) => svc.create('page', req.user, req.valid.body), 201),
);
contentAdminRouter.patch(
  '/pages/:pageId',
  validate(pageParam, 'params'),
  validate(partial(pageShape)),
  json((req) => svc.update('page', req.user, req.valid.params.pageId, req.valid.body)),
);
contentAdminRouter.delete(
  '/pages/:pageId',
  validate(pageParam, 'params'),
  json((req) => svc.remove('page', req.user, req.valid.params.pageId)),
);
const bannerUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024, files: 1 } });
contentAdminRouter.post('/banners/image', bannerUpload.single('image'), async (req, res) => {
  if (!req.file) throw unprocessable('Thiếu tệp ảnh (trường "image")', 'INVALID_IMAGE');
  let meta;
  try {
    meta = await sharp(req.file.buffer).metadata();
  } catch {
    throw unprocessable('Tệp không phải hình ảnh hợp lệ', 'INVALID_IMAGE');
  }
  if (!['jpeg', 'png', 'webp'].includes(meta.format)) throw unprocessable('Chỉ chấp nhận ảnh JPG, PNG hoặc WebP', 'INVALID_IMAGE');
  const key = `banners/${uuid()}.webp`;
  await put(key, await sharp(req.file.buffer).rotate().resize({ width: 1600, withoutEnlargement: true }).webp({ quality: 85 }).toBuffer(), 'image/webp');
  res.status(201).json({ url: publicUrl(key) });
});
contentAdminRouter.get(
  '/banners',
  json(() => q.listAllBanners()),
);
contentAdminRouter.post(
  '/banners',
  validate(bannerCreate),
  json((req) => svc.create('banner', req.user, req.valid.body), 201),
);
contentAdminRouter.patch(
  '/banners/:bannerId',
  validate(bannerParam, 'params'),
  validate(bannerPatch),
  json((req) => svc.update('banner', req.user, req.valid.params.bannerId, req.valid.body)),
);
contentAdminRouter.delete(
  '/banners/:bannerId',
  validate(bannerParam, 'params'),
  json((req) => svc.remove('banner', req.user, req.valid.params.bannerId)),
);
contentAdminRouter.put(
  '/site',
  validate(siteBody),
  json((req) => svc.updateSite(req.user, req.valid.body)),
);
