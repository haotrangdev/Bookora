import { Router } from 'express';
import { z } from 'zod';
import { config } from '../../config.js';
import { requireCustomer, requirePerm } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { json } from '../../utils/http.js';
import * as svc from './discount.service.js';
import { limiter } from '../../middleware/rateLimit.js';
import { idParam, zEnum, dateTime, discountValueIssues, windowIssues } from '../../utils/schemas.js';
import { CODE_STATUS, DISCOUNT_TYPE, PHASE } from '../../constants.js';
import * as discountQ from './discount.query.js';

const codeParam = idParam('discountCodeId');
const money = z.number().int().positive().max(1_000_000_000);

const base = {
  code: z
    .string()
    .trim()
    .min(4, 'Mã tối thiểu 4 ký tự')
    .max(30)
    .regex(/^[A-Za-z0-9_-]+$/, 'Mã chỉ gồm chữ, số, gạch ngang và gạch dưới'),
  type: zEnum(DISCOUNT_TYPE),
  value: z.number().positive().max(1_000_000_000),
  minOrderValue: money.nullable().optional(),
  maxDiscount: money.nullable().optional(),
  totalUsageLimit: z.number().int().positive().max(10_000_000).nullable().optional(),
  perCustomerLimit: z.number().int().positive().max(1000).nullable().optional(),
  perPhoneLimit: z.number().int().positive().max(1000).nullable().optional(),
  excludeOnSale: z.boolean(),
  startAt: dateTime,
  endAt: dateTime,
  categoryIds: z.array(z.string().uuid()).max(200).optional(),
};

const crossCheck = (d, ctx, opts) => {
  discountValueIssues(ctx, 'value', d.type, d.value);
  windowIssues(d, ctx, opts);
};

const createBody = z.object({ ...base, excludeOnSale: base.excludeOnSale.default(false) }).superRefine((d, ctx) => {
  crossCheck(d, ctx, { future: true });
});
const { code: _code, ...patchable } = base;
const patchBody = z
  .object({ ...patchable, status: z.enum([CODE_STATUS.ACTIVE, CODE_STATUS.INACTIVE]) })
  .partial()
  .superRefine((d, ctx) => {
    if (!Object.keys(d).length) ctx.addIssue({ code: 'custom', message: 'Không có thay đổi nào' });
    crossCheck(d, ctx);
  });
const listQuery = z.object({
  q: z.string().trim().max(50).optional(),
  phase: zEnum(PHASE).optional(),
  page: z.coerce.number().int().min(1).default(1),
});

export const discountAdminRouter = Router();
discountAdminRouter.use(requirePerm('marketing.manage'));
discountAdminRouter.get(
  '/',
  validate(listQuery, 'query'),
  json((req) => discountQ.listCodes(req.valid.query)),
);
discountAdminRouter.post(
  '/',
  validate(createBody),
  json((req) => svc.createCode(req.user, req.valid.body), 201),
);
discountAdminRouter.get(
  '/:discountCodeId',
  validate(codeParam, 'params'),
  json((req) => discountQ.getCode(req.valid.params.discountCodeId)),
);
discountAdminRouter.patch(
  '/:discountCodeId',
  validate(codeParam, 'params'),
  validate(patchBody),
  json((req) => svc.updateCode(req.user, req.valid.params.discountCodeId, req.valid.body)),
);
discountAdminRouter.delete(
  '/:discountCodeId',
  validate(codeParam, 'params'),
  json((req) => svc.removeCode(req.user, req.valid.params.discountCodeId)),
);

const codeLimiter = limiter(config.codeRateLimit, 'Quá nhiều lần thử mã, vui lòng thử lại sau');
export const discountCustomerRouter = Router();
discountCustomerRouter.post(
  '/validate',
  codeLimiter,
  requireCustomer,
  validate(z.object({ code: z.string().trim().min(1).max(30) })),
  json((req) => svc.previewForCart(req.user.customerId, req.valid.body.code)),
);
