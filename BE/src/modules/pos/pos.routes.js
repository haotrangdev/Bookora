import { Router } from 'express';
import { z } from 'zod';
import { requirePerm } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { json } from '../../utils/http.js';
import { page, uuid, idParam, reason, zEnum } from '../../utils/schemas.js';
import * as svc from './pos.service.js';
import { SALE_PAYMENT } from '../../constants.js';
import * as posQ from './pos.query.js';
import * as shift from './pos.shift.js';
import { rangeQuery } from '../../utils/schemas.js';

const cash = z.number().int().min(0).max(1_000_000_000);
const shiftNote = z.string().trim().max(255).optional();

const line = z
  .object({ editionId: uuid.optional(), isbn: z.string().trim().min(10).max(20).optional(), quantity: z.number().int().min(1).max(1000) })
  .refine((l) => l.editionId || l.isbn, { message: 'Cần editionId hoặc isbn' });
const saleBody = z
  .object({
    customerId: uuid.optional(),
    paymentMethod: zEnum(SALE_PAYMENT).optional(),
    payments: z
      .array(z.object({ method: zEnum(SALE_PAYMENT), amount: z.number().int().min(0).max(1_000_000_000) }))
      .min(1)
      .max(3)
      .optional(),
    discount: z.object({ amount: z.number().int().min(1).max(1_000_000_000), reason: z.string().trim().min(3).max(255) }).optional(),
    note: z.string().trim().max(255).optional(),
    quotationId: uuid.optional(),
    lines: z.array(line).min(1).max(100).optional(),
  })
  .refine((b) => Boolean(b.lines) !== Boolean(b.quotationId), { message: 'Gửi lines hoặc quotationId (không cả hai)' })
  .refine((b) => Boolean(b.paymentMethod) !== Boolean(b.payments), { message: 'Chỉ gửi một trong paymentMethod hoặc payments' })
  .refine((b) => !b.payments || new Set(b.payments.map((p) => p.method)).size === b.payments.length, { message: 'Mỗi phương thức chỉ xuất hiện một lần' });

export const posRouter = Router();
posRouter.use(requirePerm('pos.sell'));
posRouter.post(
  '/shifts/open',
  validate(z.object({ openingCash: cash, note: shiftNote })),
  json((req) => shift.openShift(req.user, req.valid.body), 201),
);
posRouter.post(
  '/shifts/close',
  validate(z.object({ countedCash: cash, note: shiftNote })),
  json((req) => shift.closeShift(req.user, req.valid.body)),
);
posRouter.get(
  '/shifts/current',
  json((req) => shift.currentShift(req.user)),
);
posRouter.get(
  '/shifts',
  validate(z.object({ staffId: uuid.optional(), page }), 'query'),
  json((req) => shift.listShifts(req.user, req.valid.query)),
);
posRouter.get(
  '/shifts/:shiftId',
  validate(idParam('shiftId'), 'params'),
  json((req) => shift.getShift(req.user, req.valid.params.shiftId)),
);
posRouter.get(
  '/lookup',
  validate(z.object({ isbn: z.string().trim().min(10).max(20) }), 'query'),
  json((req) => posQ.lookup(req.valid.query.isbn)),
);
posRouter.get(
  '/search',
  validate(z.object({ q: z.string().trim().max(50).optional() }), 'query'),
  json((req) => posQ.search(req.valid.query)),
);
posRouter.get(
  '/customers',
  validate(z.object({ q: z.string().trim().min(2).max(50) }), 'query'),
  json((req) => posQ.findCustomers(req.valid.query)),
);
posRouter.get(
  '/discount-policy',
  requirePerm('pos.discount'),
  json((req) => svc.discountPolicy(req.user)),
);
posRouter.post(
  '/sales',
  validate(saleBody),
  json((req) => svc.createSale(req.user, req.valid.body), 201),
);
posRouter.get(
  '/sales',
  validate(z.object({ q: z.string().trim().min(1).max(30).optional(), page }), 'query'),
  json((req) => posQ.listSales(req.valid.query)),
);
posRouter.get(
  '/sales/:saleId',
  validate(idParam('saleId'), 'params'),
  json((req) => posQ.getSale(req.valid.params.saleId)),
);
posRouter.post(
  '/sales/:saleId/return',
  validate(idParam('saleId'), 'params'),
  validate(
    z.object({
      reason,
      lines: z
        .array(z.object({ editionId: uuid, quantity: z.number().int().min(1).max(1000) }))
        .min(1)
        .max(100),
    }),
  ),
  json((req) => svc.returnSaleItems(req.user, req.valid.params.saleId, req.valid.body)),
);
posRouter.post(
  '/sales/:saleId/void',
  validate(idParam('saleId'), 'params'),
  validate(z.object({ reason })),
  json((req) => svc.voidSale(req.user, req.valid.params.saleId, req.valid.body.reason)),
);

export const posAdminRouter = Router();
posAdminRouter.use(requirePerm('pos.report'));
posAdminRouter.get(
  '/shift-report',
  validate(rangeQuery, 'query'),
  json((req) => shift.shiftReport(req.valid.query)),
);
