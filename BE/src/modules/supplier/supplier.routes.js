import { Router } from 'express';
import { z } from 'zod';
import { requirePerm, requireStaff } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { json } from '../../utils/http.js';
import * as svc from './supplier.service.js';
import { page, listParams, idParam, zEnum, realDate } from '../../utils/schemas.js';
import { SUPPLIER_STATUS, SUPPLIER_PAY_METHOD } from '../../constants.js';
import * as supplierQ from './supplier.query.js';
import * as debt from './supplier.debt.js';
import * as ledger from './supplier.ledger.js';
import * as catalog from './supplier.catalog.js';

const supplierParam = idParam('supplierId');
const phone = z
  .string()
  .trim()
  .regex(/^\+?\d{8,14}$/, 'Số điện thoại không hợp lệ');
const base = {
  name: z.string().trim().min(1).max(150),
  phone,
  email: z.string().trim().email().max(100).nullable().optional(),
  address: z.string().trim().min(1).max(255),
  leadTimeDays: z.number().int().min(1).max(365),
  defaultDiscountPct: z.number().min(0).max(100).nullable().optional(),
  paymentTermDays: z.number().int().min(0).max(365).nullable().optional(),
};
const createBody = z.object({ ...base, leadTimeDays: base.leadTimeDays.default(7) });
const patchBody = z
  .object({ ...base, status: zEnum(SUPPLIER_STATUS) })
  .partial()
  .refine((d) => Object.keys(d).length > 0, { message: 'Không có thay đổi nào' });
const paymentBody = z.object({
  voucherId: z.string().uuid().optional(),
  amount: z.number().int().min(1).max(10_000_000_000),
  paidAt: realDate.optional(),
  method: zEnum(SUPPLIER_PAY_METHOD).optional(),
  reference: z.string().trim().min(1).max(100).optional(),
  note: z.string().trim().max(255).optional(),
});
const paymentParam = z.object({ supplierId: z.string().uuid(), paymentId: z.string().uuid() });
const voidBody = z.object({ reason: z.string().trim().min(3).max(255) });
const statementQuery = z.object({ from: realDate.optional(), to: realDate.optional() });
const editionParam = z.object({ supplierId: z.string().uuid(), editionId: z.string().uuid() });
const priceBody = z
  .object({ discountPct: z.number().min(0).max(100).nullable().optional(), unitCost: z.number().min(0).max(1_000_000_000).nullable().optional() })
  .refine((d) => d.discountPct !== undefined || d.unitCost !== undefined, { message: 'Cần discountPct hoặc unitCost' });
const debtQuery = z.object({ overdueOnly: z.enum(['0', '1']).default('0'), page });
const pageQuery = z.object({ page });
const listQuery = z.object({
  q: z.string().trim().max(100).optional(),
  status: zEnum(SUPPLIER_STATUS).optional(),
  ...listParams,
});

export const supplierRouter = Router();
supplierRouter.use(requireStaff);
supplierRouter.get(
  '/',
  requirePerm('supplier.read'),
  validate(listQuery, 'query'),
  json((req) => supplierQ.listSuppliers(req.valid.query)),
);
supplierRouter.get(
  '/debts',
  requirePerm('supplier.read'),
  validate(debtQuery, 'query'),
  json((req) => debt.debtsBySupplier({ overdueOnly: req.valid.query.overdueOnly === '1', page: req.valid.query.page })),
);
supplierRouter.get(
  '/by-edition/:editionId',
  requirePerm('supplier.read'),
  validate(idParam('editionId'), 'params'),
  json((req) => catalog.listByEdition(req.valid.params.editionId)),
);
supplierRouter.post(
  '/',
  requirePerm('supplier.write'),
  validate(createBody),
  json((req) => svc.createSupplier(req.user, req.valid.body), 201),
);
supplierRouter.get(
  '/:supplierId',
  requirePerm('supplier.read'),
  validate(supplierParam, 'params'),
  json((req) => supplierQ.getSupplier(req.valid.params.supplierId)),
);
supplierRouter.get(
  '/:supplierId/editions',
  requirePerm('supplier.read'),
  validate(supplierParam, 'params'),
  validate(pageQuery, 'query'),
  json((req) => catalog.listBySupplier(req.valid.params.supplierId, req.valid.query.page)),
);
supplierRouter.put(
  '/:supplierId/editions/:editionId',
  requirePerm('supplier.write'),
  validate(editionParam, 'params'),
  validate(priceBody),
  json((req) => catalog.upsert(req.user, req.valid.params.supplierId, req.valid.params.editionId, req.valid.body)),
);
supplierRouter.delete(
  '/:supplierId/editions/:editionId',
  requirePerm('supplier.write'),
  validate(editionParam, 'params'),
  json((req) => catalog.remove(req.user, req.valid.params.supplierId, req.valid.params.editionId)),
);
supplierRouter.get(
  '/:supplierId/debts',
  requirePerm('supplier.read'),
  validate(supplierParam, 'params'),
  json((req) => debt.supplierDebts(req.valid.params.supplierId)),
);
supplierRouter.get(
  '/:supplierId/payments',
  requirePerm('supplier.read'),
  validate(supplierParam, 'params'),
  validate(pageQuery, 'query'),
  json((req) => debt.listPayments(req.valid.params.supplierId, req.valid.query.page)),
);
supplierRouter.get(
  '/:supplierId/statement',
  requirePerm('supplier.read'),
  validate(supplierParam, 'params'),
  validate(statementQuery, 'query'),
  json((req) => ledger.statement(req.valid.params.supplierId, req.valid.query)),
);
supplierRouter.post(
  '/:supplierId/payments/:paymentId/void',
  requirePerm('supplier.pay'),
  validate(paymentParam, 'params'),
  validate(voidBody),
  json((req) => ledger.voidPayment(req.user, req.valid.params.supplierId, req.valid.params.paymentId, req.valid.body.reason)),
);
supplierRouter.post(
  '/:supplierId/payments',
  requirePerm('supplier.pay'),
  validate(supplierParam, 'params'),
  validate(paymentBody),
  json((req) => debt.recordPayment(req.user, req.valid.params.supplierId, req.valid.body), 201),
);
supplierRouter.patch(
  '/:supplierId',
  requirePerm('supplier.write'),
  validate(supplierParam, 'params'),
  validate(patchBody),
  json((req) => svc.updateSupplier(req.user, req.valid.params.supplierId, req.valid.body)),
);
supplierRouter.delete(
  '/:supplierId',
  requirePerm('supplier.write'),
  validate(supplierParam, 'params'),
  json((req) => svc.removeSupplier(req.user, req.valid.params.supplierId)),
);
