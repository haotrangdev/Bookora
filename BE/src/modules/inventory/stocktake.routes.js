import { Router } from 'express';
import { z } from 'zod';
import { requirePerm, requireStaff } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { json } from '../../utils/http.js';
import { listParams, dateFilter, uuid, idParam, reason, zEnum } from '../../utils/schemas.js';
import { STOCKTAKE_STATUS, STOCK_ADJUST } from '../../constants.js';
import * as st from './stocktake.service.js';
import * as stQ from './stocktake.query.js';
import { byEditionOrIsbn, lineRef, locRef, refMsg } from './inventory.schema.js';

const idP = idParam('stockTakeId');
const refLine = z.object(lineRef).refine(byEditionOrIsbn, refMsg);
const listQuery = z.object({ q: z.string().trim().max(100).optional(), status: zEnum(STOCKTAKE_STATUS).optional(), ...dateFilter, ...listParams });
const linesQuery = z.object({ q: z.string().trim().max(100).optional(), filter: z.enum(['uncounted', 'variance', 'problem']).optional(), ...listParams });
const createBody = z.object({ note: z.string().trim().min(3).max(255).optional(), lines: z.array(refLine).min(1).max(5000).optional() });
const countBody = z.object({
  lines: z
    .array(
      z
        .object({
          ...lineRef,
          ...locRef,
          countedQty: z.number().int().min(0).max(1_000_000),
          type: zEnum(STOCK_ADJUST).default('ADJUST'),
          note: z.string().trim().min(1).max(255).optional(),
          countedAt: z.string().datetime().optional(),
        })
        .refine(byEditionOrIsbn, refMsg),
    )
    .min(1)
    .max(2000),
});
const submitBody = z.object({ skipUncounted: z.boolean().default(false) }).default({});
const rejectBody = z.object({ reason, recountEditionIds: z.array(uuid).max(5000).default([]) });
const approveBody = z.object({ note: z.string().trim().min(3).max(255).optional() }).default({});
const cancelBody = z.object({ reason });

export const stockTakeRouter = Router();
stockTakeRouter.use(requireStaff);
stockTakeRouter.get(
  '/',
  requirePerm('inventory.read'),
  validate(listQuery, 'query'),
  json((req) => stQ.listStockTakes(req.valid.query)),
);
stockTakeRouter.post(
  '/',
  requirePerm('inventory.write'),
  validate(createBody),
  json((req) => st.createStockTake(req.user, req.valid.body), 201),
);
stockTakeRouter.get(
  '/:stockTakeId',
  requirePerm('inventory.read'),
  validate(idP, 'params'),
  json((req) => stQ.getStockTake(req.valid.params.stockTakeId)),
);
stockTakeRouter.get(
  '/:stockTakeId/lines',
  requirePerm('inventory.read'),
  validate(idP, 'params'),
  validate(linesQuery, 'query'),
  json((req) => stQ.listStockTakeLines(req.valid.params.stockTakeId, req.valid.query)),
);
stockTakeRouter.put(
  '/:stockTakeId/counts',
  requirePerm('inventory.write'),
  validate(idP, 'params'),
  validate(countBody),
  json((req) => st.recordCounts(req.user, req.valid.params.stockTakeId, req.valid.body)),
);
stockTakeRouter.post(
  '/:stockTakeId/submit',
  requirePerm('inventory.write'),
  validate(idP, 'params'),
  validate(submitBody),
  json((req) => st.submitStockTake(req.user, req.valid.params.stockTakeId, req.valid.body)),
);
stockTakeRouter.post(
  '/:stockTakeId/reject',
  requirePerm('inventory.approve'),
  validate(idP, 'params'),
  validate(rejectBody),
  json((req) => st.rejectStockTake(req.user, req.valid.params.stockTakeId, req.valid.body)),
);
stockTakeRouter.post(
  '/:stockTakeId/approve',
  requirePerm('inventory.approve'),
  validate(idP, 'params'),
  validate(approveBody),
  json((req) => st.approveStockTake(req.user, req.valid.params.stockTakeId, req.valid.body)),
);
stockTakeRouter.post(
  '/:stockTakeId/cancel',
  requirePerm('inventory.write'),
  validate(idP, 'params'),
  validate(cancelBody),
  json((req) => st.cancelStockTake(req.user, req.valid.params.stockTakeId, req.valid.body)),
);
