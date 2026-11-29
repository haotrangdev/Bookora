import { Router } from 'express';
import { z } from 'zod';
import { requireCustomer, requirePerm } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { json } from '../../utils/http.js';
import { idParam, listParams, dateFilter, uuid, reason } from '../../utils/schemas.js';
import { QTY_CEILING } from '../../constants.js';
import * as svc from './returns.service.js';
import { RETURN_REASONS } from './returns.service.js';
import * as q from './returns.query.js';

const returnParam = idParam('returnId');

export const returnRouter = Router();
returnRouter.use(requireCustomer);
returnRouter.get(
  '/',
  json((req) => q.listMyReturns(req.user.customerId)),
);
returnRouter.post(
  '/',
  validate(
    z.object({
      orderId: uuid,
      reason: z.enum(RETURN_REASONS),
      resolution: z.enum(['REFUND', 'EXCHANGE']).optional(),
      imageUrls: z.array(z.string().url().max(255)).min(1).max(5).optional(),
      items: z
        .array(z.object({ orderItemId: uuid, quantity: z.number().int().min(1).max(QTY_CEILING) }))
        .min(1)
        .max(20)
        .optional(),
    }),
  ),
  json((req) => svc.createReturn(req.user.customerId, req.valid.body), 201),
);

export const staffReturnRouter = Router();
staffReturnRouter.use(requirePerm('return.manage'));
staffReturnRouter.get(
  '/',
  validate(
    z.object({
      q: z.string().trim().max(100).optional(),
      status: z.enum(['PENDING', 'APPROVED', 'REJECTED', 'COMPLETED', 'EXPIRED']).optional(),
      ...dateFilter,
      ...listParams,
    }),
    'query',
  ),
  json((req) => q.listReturns(req.valid.query)),
);
staffReturnRouter.get(
  '/:returnId',
  validate(returnParam, 'params'),
  json((req) => q.getReturn(req.valid.params.returnId)),
);
staffReturnRouter.post(
  '/:returnId/approve',
  validate(returnParam, 'params'),
  json((req) => svc.approveReturn(req.user, req.valid.params.returnId)),
);
staffReturnRouter.post(
  '/:returnId/reject',
  validate(returnParam, 'params'),
  validate(z.object({ note: reason })),
  json((req) => svc.rejectReturn(req.user, req.valid.params.returnId, req.valid.body.note)),
);
staffReturnRouter.post(
  '/:returnId/receive',
  validate(returnParam, 'params'),
  validate(
    z.object({
      note: z.string().trim().max(500).optional(),
      shipBackFee: z.number().int().min(0).max(1_000_000).optional(),
      resolution: z.enum(['REFUND', 'EXCHANGE']).optional(),
    }),
  ),
  json((req) => svc.receiveReturn(req.user, req.valid.params.returnId, req.valid.body)),
);
