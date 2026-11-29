import { Router } from 'express';
import { z } from 'zod';
import { requirePerm, requireStaff } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { json } from '../../utils/http.js';
import * as voucher from './voucher.service.js';
import { listParams, uuid, reason, zEnum } from '../../utils/schemas.js';
import { VOUCHER_STATUS } from '../../constants.js';
import * as voucherQ from './voucher.query.js';
import { date, notFuture, byEditionOrIsbn, lineRef, locRef, refMsg, costFields } from './inventory.schema.js';

const importLine = z
  .object({
    ...lineRef,
    quantity: z.number().int().min(1).max(100_000),
    lotCode: z.string().trim().min(1).max(40).optional(),
    ...costFields,
  })
  .refine(byEditionOrIsbn, refMsg);
const linesField = z.array(importLine).min(1, 'Phiếu nhập cần ít nhất một dòng hàng').max(500);

const createVoucherBody = z.object({
  supplierId: uuid,
  voucherCode: z.string().trim().min(1).max(30).optional(),
  importDate: date.refine(notFuture, 'Ngày nhập không được ở tương lai'),
  purchaseOrderId: uuid.optional(),
  dueDate: date.optional(),
  extraCost: z.number().int().min(0).max(1_000_000_000).optional(),
  lines: linesField,
  confirm: z.boolean().default(false),
  acknowledgeCostWarnings: z.boolean().default(false),
  ...locRef,
});
const updateVoucherBody = z
  .object({
    importDate: date.refine(notFuture, 'Ngày nhập không được ở tương lai').optional(),
    purchaseOrderId: uuid.nullable().optional(),
    dueDate: date.nullable().optional(),
    extraCost: z.number().int().min(0).max(1_000_000_000).optional(),
    lines: linesField.optional(),
  })
  .refine((d) => Object.keys(d).length > 0, { message: 'Không có thay đổi nào' });
const previewBody = z.object({
  supplierId: uuid,
  lines: z
    .array(z.object({ ...lineRef, quantity: z.number().int().min(1).max(100_000), ...costFields }).refine(byEditionOrIsbn, refMsg))
    .min(1)
    .max(2000),
});
const confirmBody = z
  .object({
    lines: z
      .array(z.object({ detailId: uuid, receivedQty: z.number().int().min(0).max(100_000), isbn: z.string().trim().max(20).optional(), ...locRef }))
      .min(1)
      .optional(),
    acknowledgeCostWarnings: z.boolean().default(false),
    ...locRef,
  })
  .default({});
const listVoucherQuery = z.object({
  q: z.string().trim().max(100).optional(),
  status: zEnum(VOUCHER_STATUS).optional(),
  supplierId: uuid.optional(),
  sku: z.string().trim().min(1).max(20).optional(),
  from: date.optional(),
  to: date.optional(),
  ...listParams,
});
const costAdjustBody = z.object({
  detailId: uuid,
  newUnitCost: z.number().min(0).max(1_000_000_000),
  reason,
  attachmentUrl: z.string().url().max(500).optional(),
});
const voucherParam = z.object({ voucherId: uuid });

export const importRouter = Router();
importRouter.use(requireStaff);
importRouter.get(
  '/',
  requirePerm('inventory.read'),
  validate(listVoucherQuery, 'query'),
  json((req) => voucherQ.listVouchers(req.valid.query)),
);
importRouter.post(
  '/preview',
  requirePerm('inventory.write'),
  validate(previewBody),
  json((req) => voucher.previewLines(req.valid.body.supplierId, req.valid.body.lines)),
);
importRouter.post(
  '/',
  requirePerm('inventory.write'),
  validate(createVoucherBody),
  json((req) => {
    const { confirm, locationId, locationCode, ...body } = req.valid.body;
    return confirm ? voucher.createAndConfirm(req.user, body, { locationId, locationCode }) : voucher.createDraft(req.user, body);
  }, 201),
);
importRouter.get(
  '/:voucherId',
  requirePerm('inventory.read'),
  validate(voucherParam, 'params'),
  json((req) => voucherQ.getVoucher(req.valid.params.voucherId)),
);
importRouter.patch(
  '/:voucherId',
  requirePerm('inventory.write'),
  validate(voucherParam, 'params'),
  validate(updateVoucherBody),
  json((req) => voucher.updateDraft(req.user, req.valid.params.voucherId, req.valid.body)),
);
importRouter.post(
  '/:voucherId/confirm',
  requirePerm('inventory.write'),
  validate(voucherParam, 'params'),
  validate(confirmBody),
  json((req) => voucher.confirmVoucher(req.user, req.valid.params.voucherId, req.valid.body.lines, req.valid.body, req.valid.body.acknowledgeCostWarnings)),
);
importRouter.post(
  '/:voucherId/cancel',
  requirePerm('inventory.write'),
  validate(voucherParam, 'params'),
  validate(z.object({ reason: reason.optional() }).default({})),
  json((req) => voucher.cancelDraft(req.user, req.valid.params.voucherId, req.valid.body.reason)),
);
importRouter.post(
  '/:voucherId/cost-adjustments',
  requirePerm('inventory.cost'),
  validate(voucherParam, 'params'),
  validate(costAdjustBody),
  json((req) => voucher.adjustCost(req.user, req.valid.params.voucherId, req.valid.body), 201),
);
