import { Router } from 'express';
import { z } from 'zod';
import { requireCustomer } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { json } from '../../utils/http.js';
import { uuid } from '../../utils/schemas.js';
import * as svc from './preorder.service.js';

export const preorderRouter = Router();
preorderRouter.use(requireCustomer);
preorderRouter.get(
  '/',
  json((req) => svc.listPreorders(req.user.customerId)),
);
preorderRouter.post(
  '/',
  validate(z.object({ editionId: uuid, quantity: z.number().int().min(1).max(100).default(1) })),
  json((req) => svc.createPreorder(req.user.customerId, req.valid.body), 201),
);
preorderRouter.delete(
  '/:preorderId',
  validate(z.object({ preorderId: uuid }), 'params'),
  json((req) => svc.cancelPreorder(req.user.customerId, req.valid.params.preorderId)),
);
