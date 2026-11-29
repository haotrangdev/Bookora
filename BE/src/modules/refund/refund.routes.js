import { Router } from 'express';
import { z } from 'zod';
import { requireCustomer, requirePerm } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { json } from '../../utils/http.js';
import { exportBatch, confirmBatch } from './refund.batch.js';
import * as svc from './refund.service.js';
import { REFUND_STATUS } from '../../constants.js';
import { zEnum, listParams, dateFilter } from '../../utils/schemas.js';
import * as refundQ from './refund.query.js';

export const refundAdminRouter = Router();
refundAdminRouter.use(requirePerm('finance.refund'));
refundAdminRouter.get(
  '/',
  validate(
    z.object({
      q: z.string().trim().max(100).optional(),
      status: zEnum(REFUND_STATUS).optional(),
      ...dateFilter,
      ...listParams,
    }),
    'query',
  ),
  json((req) => refundQ.listRefunds(req.valid.query)),
);
refundAdminRouter.get('/batch.xlsx', async (req, res) => {
  const buf = await exportBatch(req.user);
  res.type('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet').attachment('hoan-tien-theo-lo.xlsx').send(buf);
});
refundAdminRouter.post(
  '/batch/confirm',
  validate(
    z.object({
      items: z
        .array(z.object({ refundId: z.string().uuid(), bankTxnRef: z.string().trim().min(1).max(100) }))
        .min(1)
        .max(500),
    }),
  ),
  json((req) => confirmBatch(req.user, req.valid.body.items)),
);
refundAdminRouter.post(
  '/:refundId/complete',
  validate(z.object({ refundId: z.string().uuid() }), 'params'),
  validate(z.object({ bankTxnRef: z.string().trim().min(1).max(100), note: z.string().trim().max(255).optional() })),
  json((req) => svc.completeRefund(req.user, req.valid.params.refundId, req.valid.body)),
);

refundAdminRouter.get(
  '/:refundId',
  validate(z.object({ refundId: z.string().uuid() }), 'params'),
  json((req) => refundQ.getRefundForPayout(req.user, req.valid.params.refundId)),
);

export const refundRouter = Router();
refundRouter.use(requireCustomer);
refundRouter.get(
  '/',
  json((req) => refundQ.listMyRefunds(req.user.customerId)),
);
refundRouter.put(
  '/:refundId/account',
  validate(z.object({ refundId: z.string().uuid() }), 'params'),
  validate(
    z.object({
      bankName: z.string().trim().min(2).max(100),
      accountNumber: z
        .string()
        .trim()
        .regex(/^\d{6,20}$/, 'Số tài khoản gồm 6–20 chữ số'),
      accountHolderName: z.string().trim().min(2).max(100),
    }),
  ),
  json((req) => svc.setRefundAccount(req.user.customerId, req.valid.params.refundId, req.valid.body)),
);
