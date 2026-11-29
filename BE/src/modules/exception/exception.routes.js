import { Router } from 'express';
import { z } from 'zod';
import { requirePerm } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { json } from '../../utils/http.js';
import { idParam, listParams, dateFilter, reason } from '../../utils/schemas.js';
import * as svc from './exception.service.js';
import * as q from './exception.query.js';

export const exceptionAdminRouter = Router();
exceptionAdminRouter.use(requirePerm('exception.manage'));
exceptionAdminRouter.get(
  '/',
  validate(
    z.object({
      status: z.enum(['OPEN', 'IN_PROGRESS', 'RESOLVED', 'AUTO_RESOLVED']).optional(),
      type: z.string().trim().max(40).optional(),
      ...dateFilter,
      ...listParams,
    }),
    'query',
  ),
  json((req) => q.listExceptions(req.valid.query)),
);
exceptionAdminRouter.post(
  '/:exceptionId/resolve',
  validate(idParam('exceptionId'), 'params'),
  validate(z.object({ resolution: reason })),
  json((req) => svc.resolveException(req.user, req.valid.params.exceptionId, req.valid.body.resolution)),
);
exceptionAdminRouter.post(
  '/:exceptionId/note',
  validate(idParam('exceptionId'), 'params'),
  validate(z.object({ note: reason })),
  json((req) => svc.noteException(req.user, req.valid.params.exceptionId, req.valid.body.note)),
);

exceptionAdminRouter.get(
  '/:exceptionId/candidates',
  validate(idParam('exceptionId'), 'params'),
  json((req) => q.listCandidates(req.valid.params.exceptionId)),
);
exceptionAdminRouter.post(
  '/:exceptionId/assign',
  validate(idParam('exceptionId'), 'params'),
  validate(z.object({ type: z.literal('ORDER'), refId: z.string().uuid() })),
  json((req) => svc.assignException(req.user, req.valid.params.exceptionId, req.valid.body)),
);
exceptionAdminRouter.post(
  '/:exceptionId/refund',
  validate(idParam('exceptionId'), 'params'),
  validate(
    z.object({
      bankName: z.string().trim().min(2).max(100).optional(),
      accountNumber: z
        .string()
        .trim()
        .regex(/^\d{6,20}$/, 'Số tài khoản gồm 6–20 chữ số')
        .optional(),
      accountHolderName: z.string().trim().min(2).max(100).optional(),
    }),
  ),
  json((req) => svc.refundException(req.user, req.valid.params.exceptionId, req.valid.body)),
);
