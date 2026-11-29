import { Router } from 'express';
import { z } from 'zod';
import { requirePerm } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { json } from '../../utils/http.js';
import { dateSchema } from '../../utils/schemas.js';
import * as read from './reconcile.query.js';
import * as svc from './reconcile.service.js';
import { codOutstanding, listRemittances } from './cod.query.js';
import { recordCodRemittance } from './cod.service.js';

const statement = z.object({
  transactions: z
    .array(
      z
        .object({
          id: z.union([z.string(), z.number()]),
          transferAmount: z.number().positive(),
          transactionDate: z.string().min(10).max(30),
          transferType: z.string().optional(),
          content: z.string().max(500).optional(),
        })
        .passthrough(),
    )
    .min(1)
    .max(2000),
});

export const reconcileAdminRouter = Router();
reconcileAdminRouter.use(requirePerm('finance.reconcile'));
reconcileAdminRouter.get(
  '/summary',
  validate(z.object({ from: dateSchema, to: dateSchema }), 'query'),
  json((req) => read.summary(req.valid.query)),
);
reconcileAdminRouter.get(
  '/anomalies',
  json(() => read.anomalies()),
);
reconcileAdminRouter.post(
  '/sepay/compare',
  validate(statement),
  json((req) => read.compareStatement(req.valid.body)),
);
reconcileAdminRouter.post(
  '/sepay/replay',
  requirePerm('finance.replay'),
  validate(statement),
  json((req) => svc.replayMissing(req.user, req.valid.body)),
);

reconcileAdminRouter.get(
  '/cod/outstanding',
  json(() => codOutstanding()),
);
reconcileAdminRouter.get(
  '/cod/remittances',
  validate(z.object({ page: z.coerce.number().int().min(1).default(1) }), 'query'),
  json((req) => listRemittances(req.valid.query.page)),
);
reconcileAdminRouter.post(
  '/cod/remittances',
  validate(
    z.object({
      refCode: z.string().trim().min(1).max(50),
      receivedAt: dateSchema,
      amount: z.number().int().min(0),
      feeAmount: z.number().int().min(0).default(0),
      ghnOrderCodes: z.array(z.string().trim().min(1).max(50)).min(1).max(500),
      note: z.string().max(255).optional(),
    }),
  ),
  json((req) => recordCodRemittance(req.user, req.valid.body), 201),
);
