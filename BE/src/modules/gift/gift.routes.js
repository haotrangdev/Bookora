import { Router } from 'express';
import { z } from 'zod';
import { requirePerm } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { json } from '../../utils/http.js';
import { idParam, uuid, dateTime } from '../../utils/schemas.js';
import * as q from './gift.query.js';
import * as svc from './gift.service.js';

const param = idParam('giftRuleId');
const base = {
  name: z.string().trim().min(1).max(150),
  giftEditionId: uuid,
  giftQty: z.number().int().min(1).max(100),
  triggerEditionId: uuid.nullable().optional(),
  triggerQty: z.number().int().min(1).max(1000),
  minSubtotal: z.number().int().min(0),
  maxGifts: z.number().int().positive().nullable().optional(),
  startAt: dateTime.nullable().optional(),
  endAt: dateTime.nullable().optional(),
};
const itemBody = z.object({
  name: z.string().trim().min(1).max(150),
  listPrice: z.number().int().positive(),
  weightGram: z.number().int().positive(),
  vatRate: z.number().min(0).max(99.99).nullable().optional(),
});
const timeOk = (d) => !d.startAt || !d.endAt || d.startAt < d.endAt;
const createBody = z
  .object({ ...base, triggerQty: base.triggerQty.default(1), minSubtotal: base.minSubtotal.default(0), giftQty: base.giftQty.default(1) })
  .refine((d) => d.triggerEditionId || d.minSubtotal > 0, { message: 'Cần sách điều kiện hoặc giá trị đơn tối thiểu', path: ['minSubtotal'] })
  .refine(timeOk, { message: 'Thời gian kết thúc phải sau thời gian bắt đầu', path: ['endAt'] });
const patchBody = z.object({
  ...Object.fromEntries(Object.entries(base).map(([k, v]) => [k, v.optional()])),
  status: z.enum(['ACTIVE', 'INACTIVE']).optional(),
});

export const giftRouter = Router();
giftRouter.get(
  '/running',
  json(() => q.listRunningGifts()),
);

export const giftAdminRouter = Router();
giftAdminRouter.use(requirePerm('marketing.manage'));
giftAdminRouter.get(
  '/',
  json(() => q.listAllGifts()),
);
giftAdminRouter.post(
  '/items',
  validate(itemBody),
  json((req) => svc.createGiftItem(req.user, req.valid.body), 201),
);
giftAdminRouter.post(
  '/',
  validate(createBody),
  json((req) => svc.createGift(req.user, req.valid.body), 201),
);
giftAdminRouter.patch(
  '/:giftRuleId',
  validate(param, 'params'),
  validate(patchBody),
  json((req) => svc.updateGift(req.user, req.valid.params.giftRuleId, req.valid.body)),
);
