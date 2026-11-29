import { Router } from 'express';
import { z } from 'zod';
import { requirePerm } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { json } from '../../utils/http.js';
import * as svc from './shipment.service.js';
import { scanPacking } from './packing.service.js';
import { readyForPickup, completePickup } from './shipment.pickup.js';
import { confirmReturnedToWarehouse } from './shipment.return.js';
import { idParam } from '../../utils/schemas.js';
import { config } from '../../config.js';
import { getPackingBatch, PACKING_LIMIT_DEFAULT, PACKING_LIMIT_MAX } from './packing.query.js';

export const ghnWebhookRouter = Router();
ghnWebhookRouter.post('/ghn', async (req, res) => {
  await svc.handleGhnWebhook(req.get('x-webhook-token') ?? (config.ghn.allowQueryToken ? req.query.token : undefined), req.body);
  res.json({ success: true });
});

const orderParam = validate(idParam('orderId'), 'params');
export const staffShipmentRouter = Router();
staffShipmentRouter.use(requirePerm('order.manage'));
staffShipmentRouter.post(
  '/:orderId/packing',
  orderParam,
  validate(z.object({ isbns: z.array(z.string().trim().min(10).max(20)).min(1).max(200) })),
  json((req) => scanPacking(req.user, req.valid.params.orderId, req.valid.body.isbns)),
);
staffShipmentRouter.post(
  '/:orderId/shipment',
  orderParam,
  json((req) => svc.ensureShipment(req.valid.params.orderId)),
);
staffShipmentRouter.post(
  '/:orderId/pickup-ready',
  orderParam,
  json((req) => readyForPickup(req.user, req.valid.params.orderId)),
);
staffShipmentRouter.post(
  '/:orderId/pickup',
  orderParam,
  json((req) => completePickup(req.user, req.valid.params.orderId)),
);
staffShipmentRouter.post(
  '/:orderId/returned-received',
  orderParam,
  json((req) => confirmReturnedToWarehouse(req.user, req.valid.params.orderId)),
);

export const packingRouter = Router();
packingRouter.use(requirePerm('order.manage'));
packingRouter.get(
  '/batch',
  validate(z.object({ limit: z.coerce.number().int().min(1).max(PACKING_LIMIT_MAX).default(PACKING_LIMIT_DEFAULT) }), 'query'),
  json((req) => getPackingBatch(req.valid.query)),
);
