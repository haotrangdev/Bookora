import { Router } from 'express';
import { z } from 'zod';
import { requirePerm, requireStaff } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { json } from '../../utils/http.js';
import { listParams, dateFilter, uuid, idParam, reason, zEnum } from '../../utils/schemas.js';
import { VOUCHER_STATUS } from '../../constants.js';
import * as sret from './supplierReturn.service.js';
import * as sretQ from './supplierReturn.query.js';
import { byEditionOrIsbn, lineRef, refMsg, date } from './inventory.schema.js';

const returnParam = idParam('returnId');
const returnListQuery = z.object({
  q: z.string().trim().max(100).optional(),
  status: zEnum(VOUCHER_STATUS).optional(),
  supplierId: uuid.optional(),
  ...dateFilter,
  ...listParams,
});
const refundBody = z.object({ amount: z.number().positive().max(1_000_000_000_000), receivedAt: date.optional(), note: z.string().trim().max(255).optional() });
const returnBody = z.object({
  supplierId: uuid,
  voucherId: uuid.optional(),
  reason,
  lines: z
    .array(
      z
        .object({ ...lineRef, quantity: z.number().int().min(1).max(100_000), unitCost: z.number().min(0).max(1_000_000_000).optional() })
        .refine(byEditionOrIsbn, refMsg),
    )
    .min(1)
    .max(500),
});

export const supplierReturnRouter = Router();
supplierReturnRouter.use(requireStaff);
supplierReturnRouter.get(
  '/',
  requirePerm('inventory.read'),
  validate(returnListQuery, 'query'),
  json((req) => sretQ.listReturns(req.valid.query)),
);
supplierReturnRouter.post(
  '/',
  requirePerm('inventory.write'),
  validate(returnBody),
  json((req) => sret.createReturn(req.user, req.valid.body), 201),
);
supplierReturnRouter.get(
  '/:returnId',
  requirePerm('inventory.read'),
  validate(returnParam, 'params'),
  json((req) => sretQ.getReturn(req.valid.params.returnId)),
);
supplierReturnRouter.post(
  '/:returnId/confirm',
  requirePerm('inventory.write'),
  validate(returnParam, 'params'),
  json((req) => sret.confirmReturn(req.user, req.valid.params.returnId)),
);
supplierReturnRouter.post(
  '/:returnId/cancel',
  requirePerm('inventory.write'),
  validate(returnParam, 'params'),
  validate(z.object({ reason: reason.optional() }).default({})),
  json((req) => sret.cancelReturn(req.user, req.valid.params.returnId, req.valid.body.reason)),
);
supplierReturnRouter.post(
  '/:returnId/refunds',
  requirePerm('supplier.pay'),
  validate(returnParam, 'params'),
  validate(refundBody),
  json((req) => sret.recordRefund(req.user, req.valid.params.returnId, req.valid.body), 201),
);
