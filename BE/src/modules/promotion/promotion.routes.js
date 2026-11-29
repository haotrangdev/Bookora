import { Router } from 'express';
import { z } from 'zod';
import { requirePerm } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { json } from '../../utils/http.js';
import * as svc from './promotion.service.js';
import { idParam, zEnum, dateTime, discountValueIssues, windowIssues } from '../../utils/schemas.js';
import { CODE_STATUS, DISCOUNT_TYPE, PROMO_SCOPE, PHASE } from '../../constants.js';
import * as promotionQ from './promotion.query.js';

const promotionParam = idParam('promotionId');

const base = {
  name: z.string().trim().min(1).max(150),
  scopeType: zEnum(PROMO_SCOPE),
  discountType: zEnum(DISCOUNT_TYPE),
  discountValue: z.number().positive().max(1_000_000_000),
  startAt: dateTime,
  endAt: dateTime,
  targets: z.array(z.string().trim().min(1).max(36)).min(1, 'Chưa chọn đối tượng áp dụng').max(500),
  allowBelowCost: z.boolean(),
  maxQty: z.number().int().positive().max(1_000_000).nullable().optional(),
  belowCostReason: z.string().trim().min(1).max(255).nullable().optional(),
};

function crossCheck(d, ctx, opts) {
  discountValueIssues(ctx, 'discountValue', d.discountType, d.discountValue);
  windowIssues(d, ctx, opts);
  if (d.scopeType === 'ISBN_LIST' && d.targets?.some((t) => !/^\d{13}$/.test(t))) {
    ctx.addIssue({ code: 'custom', path: ['targets'], message: 'ISBN phải gồm đúng 13 chữ số' });
  } else if (d.scopeType && d.scopeType !== 'ISBN_LIST' && d.targets?.some((t) => !z.string().uuid().safeParse(t).success)) {
    ctx.addIssue({ code: 'custom', path: ['targets'], message: 'Mã đối tượng không hợp lệ' });
  }
  if (d.allowBelowCost === true && !d.belowCostReason) ctx.addIssue({ code: 'custom', path: ['belowCostReason'], message: 'Bán lỗ phải kèm lý do' });
}

const createBody = z.object({ ...base, allowBelowCost: base.allowBelowCost.default(false) }).superRefine((d, ctx) => {
  crossCheck(d, ctx, { future: true });
});

const patchBody = z
  .object({ ...base, status: z.enum([CODE_STATUS.ACTIVE, CODE_STATUS.INACTIVE]) })
  .partial()
  .superRefine((d, ctx) => {
    if (!Object.keys(d).length) ctx.addIssue({ code: 'custom', message: 'Không có thay đổi nào' });
    crossCheck(d, ctx);
  });

const listQuery = z.object({
  q: z.string().trim().max(100).optional(),
  phase: z.enum([PHASE.SCHEDULED, PHASE.RUNNING, PHASE.ENDED, PHASE.PAUSED]).optional(),
  page: z.coerce.number().int().min(1).default(1),
});

export const promotionAdminRouter = Router();
promotionAdminRouter.use(requirePerm('marketing.manage'));
promotionAdminRouter.get(
  '/',
  validate(listQuery, 'query'),
  json((req) => promotionQ.listPromotions(req.valid.query)),
);
promotionAdminRouter.post(
  '/',
  validate(createBody),
  json((req) => svc.createPromotion(req.user, req.valid.body), 201),
);
promotionAdminRouter.get(
  '/:promotionId',
  validate(promotionParam, 'params'),
  json((req) => promotionQ.getPromotion(req.valid.params.promotionId)),
);
promotionAdminRouter.patch(
  '/:promotionId',
  validate(promotionParam, 'params'),
  validate(patchBody),
  json((req) => svc.updatePromotion(req.user, req.valid.params.promotionId, req.valid.body)),
);
promotionAdminRouter.delete(
  '/:promotionId',
  validate(promotionParam, 'params'),
  json((req) => svc.removePromotion(req.user, req.valid.params.promotionId)),
);

export const promotionPublicRouter = Router();
promotionPublicRouter.get(
  '/running',
  json(() => promotionQ.listRunning()),
);
