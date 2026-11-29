import { Router } from 'express';
import { z } from 'zod';
import { requirePerm, requireStaff } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { json } from '../../utils/http.js';
import * as po from './purchaseOrder.service.js';
import { listParams, uuid, reason, zEnum } from '../../utils/schemas.js';
import { PO_STATUS } from '../../constants.js';
import * as purchaseOrderQ from './purchaseOrder.query.js';
import { byEditionOrIsbn, lineRef, refMsg } from './inventory.schema.js';

const poListQuery = z.object({
  q: z.string().trim().max(100).optional(),
  status: zEnum(PO_STATUS).optional(),
  supplierId: uuid.optional(),
  ...listParams,
});
const poCreateBody = z.object({
  supplierId: uuid,
  lines: z
    .array(z.object({ ...lineRef, quantity: z.number().int().min(1).max(100_000) }).refine(byEditionOrIsbn, refMsg))
    .min(1)
    .max(500),
});
const poParam = z.object({ purchaseOrderId: uuid });

export const purchaseOrderRouter = Router();
purchaseOrderRouter.use(requireStaff);
purchaseOrderRouter.get(
  '/',
  requirePerm('inventory.read'),
  validate(poListQuery, 'query'),
  json((req) => purchaseOrderQ.listPurchaseOrders(req.valid.query)),
);
purchaseOrderRouter.get(
  '/lookup',
  requirePerm('inventory.read'),
  validate(z.object({ isbn: z.string().trim().min(10).max(20) }), 'query'),
  json(async (req) => ({ items: await purchaseOrderQ.findOpenPurchaseOrdersByIsbn(req.valid.query.isbn) })),
);
purchaseOrderRouter.post(
  '/',
  requirePerm('inventory.write'),
  validate(poCreateBody),
  json((req) => po.createPurchaseOrder(req.user, req.valid.body), 201),
);
purchaseOrderRouter.get(
  '/:purchaseOrderId',
  requirePerm('inventory.read'),
  validate(poParam, 'params'),
  json((req) => purchaseOrderQ.getPurchaseOrder(req.valid.params.purchaseOrderId)),
);
purchaseOrderRouter.post(
  '/:purchaseOrderId/close',
  requirePerm('inventory.write'),
  validate(poParam, 'params'),
  validate(z.object({ reason })),
  json((req) => po.shortClosePurchaseOrder(req.user, req.valid.params.purchaseOrderId, req.valid.body.reason)),
);
purchaseOrderRouter.post(
  '/:purchaseOrderId/cancel',
  requirePerm('inventory.write'),
  validate(poParam, 'params'),
  validate(z.object({ reason: reason.optional() }).default({})),
  json((req) => po.cancelPurchaseOrder(req.user, req.valid.params.purchaseOrderId, req.valid.body.reason)),
);
