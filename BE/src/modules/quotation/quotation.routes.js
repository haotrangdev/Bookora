import { Router } from 'express';
import { z } from 'zod';
import { requirePerm } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { json } from '../../utils/http.js';
import { listParams, dateFilter, idParam, email } from '../../utils/schemas.js';
import * as svc from './quotation.service.js';
import * as q from './quotation.query.js';

const line = z.object({
  editionId: z.string().uuid(),
  quantity: z.number().int().min(1).max(100_000),
  unitPrice: z.number().int().min(0).optional(),
});
const createBody = z
  .object({
    customerId: z.string().uuid().optional(),
    buyerName: z.string().trim().min(1).max(150).optional(),
    buyerEmail: email.optional(),
    taxCode: z.string().trim().max(20).optional(),
    validDays: z.number().int().min(1).max(90).default(14),
    note: z.string().trim().max(500).optional(),
    lines: z.array(line).min(1).max(200),
  })
  .refine((d) => d.customerId || d.buyerName, { message: 'Cần chọn khách hàng hoặc nhập tên người mua' });

export const quotationRouter = Router();
quotationRouter.use(requirePerm('quote.manage'));
quotationRouter.get(
  '/',
  validate(
    z.object({
      q: z.string().trim().max(100).optional(),
      status: z.enum(['DRAFT', 'SENT', 'ACCEPTED', 'REJECTED', 'CANCELLED']).optional(),
      customerId: z.string().uuid().optional(),
      ...dateFilter,
      ...listParams,
    }),
    'query',
  ),
  json((req) => q.listQuotations(req.valid.query)),
);
quotationRouter.post(
  '/',
  validate(createBody),
  json((req) => svc.createQuotation(req.user, req.valid.body), 201),
);
const params = validate(idParam('quotationId'), 'params');
quotationRouter.get(
  '/:quotationId',
  params,
  json((req) => q.getQuotation(req.valid.params.quotationId)),
);
quotationRouter.get('/:quotationId/export.xlsx', params, async (req, res) => {
  const f = await q.exportQuotation(req.valid.params.quotationId);
  res.type('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet').attachment(`${f.code}.xlsx`).send(f.buffer);
});
quotationRouter.post(
  '/:quotationId/send',
  params,
  json((req) => svc.sendQuotation(req.user, req.valid.params.quotationId)),
);
quotationRouter.post(
  '/:quotationId/decision',
  params,
  validate(z.object({ accept: z.boolean() })),
  json((req) => svc.decideQuotation(req.user, req.valid.params.quotationId, req.valid.body.accept)),
);
quotationRouter.post(
  '/:quotationId/cancel',
  params,
  json((req) => svc.cancelQuotation(req.user, req.valid.params.quotationId)),
);
