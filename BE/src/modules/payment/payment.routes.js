import { Router } from 'express';
import { z } from 'zod';
import { requireCustomer } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { json } from '../../utils/http.js';
import * as svc from './payment.service.js';

export const orderPaymentRouter = Router();
orderPaymentRouter.get(
  '/:orderId/payment',
  requireCustomer,
  validate(z.object({ orderId: z.string().uuid() }), 'params'),
  json((req) => svc.paymentInfo(req.user.customerId, req.valid.params.orderId)),
);

export const sepayWebhookRouter = Router();
sepayWebhookRouter.post('/sepay', async (req, res) => {
  await svc.sepayWebhook(req);
  res.json({ success: true });
});
