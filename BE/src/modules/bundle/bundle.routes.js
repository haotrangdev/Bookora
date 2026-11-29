import { Router } from 'express';
import { z } from 'zod';
import { requirePerm } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { json } from '../../utils/http.js';
import { idParam, uuid, dateTime } from '../../utils/schemas.js';
import { QTY_CEILING } from '../../constants.js';
import * as q from './bundle.query.js';
import * as svc from './bundle.service.js';

const param = idParam('bundleId');
const items = z
  .array(z.object({ editionId: uuid, quantity: z.number().int().min(1).max(QTY_CEILING).default(1) }))
  .min(2, 'Combo cần ít nhất 2 ấn bản')
  .max(20);
const base = {
  name: z.string().trim().min(1).max(150),
  description: z.string().trim().max(500).nullable().optional(),
  bundlePrice: z.number().int().positive(),
  startAt: dateTime.nullable().optional(),
  endAt: dateTime.nullable().optional(),
};
const createBody = z
  .object({ ...base, items })
  .refine((d) => !d.startAt || !d.endAt || d.startAt < d.endAt, { message: 'Thời gian kết thúc phải sau thời gian bắt đầu', path: ['endAt'] });
const patchBody = z.object({
  ...Object.fromEntries(Object.entries(base).map(([k, v]) => [k, v.optional()])),
  status: z.enum(['ACTIVE', 'INACTIVE']).optional(),
  items: items.optional(),
});

export const bundleRouter = Router();
bundleRouter.get(
  '/',
  validate(z.object({ workId: uuid.optional() }), 'query'),
  json((req) => q.listActive(req.valid.query)),
);
bundleRouter.get(
  '/:bundleId',
  validate(param, 'params'),
  json((req) => q.getBundle(req.valid.params.bundleId)),
);

export const bundleAdminRouter = Router();
bundleAdminRouter.use(requirePerm('marketing.manage'));
bundleAdminRouter.get(
  '/',
  json(() => q.listAll()),
);
bundleAdminRouter.post(
  '/',
  validate(createBody),
  json((req) => svc.createBundle(req.user, req.valid.body), 201),
);
bundleAdminRouter.patch(
  '/:bundleId',
  validate(param, 'params'),
  validate(patchBody),
  json((req) => svc.updateBundle(req.user, req.valid.params.bundleId, req.valid.body)),
);
bundleAdminRouter.delete(
  '/:bundleId',
  validate(param, 'params'),
  json((req) => svc.removeBundle(req.user, req.valid.params.bundleId)),
);
