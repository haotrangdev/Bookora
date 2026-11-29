import { Router } from 'express';
import { z } from 'zod';
import { requireCustomer } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { json } from '../../utils/http.js';
import * as svc from './follow.service.js';

const target = z.object({ type: z.enum(['AUTHOR', 'SERIES']), targetId: z.string().uuid() });

export const followRouter = Router();
followRouter.use(requireCustomer);
followRouter.get(
  '/',
  json((req) => svc.listFollows(req.user.customerId)),
);
followRouter.put(
  '/:type/:targetId',
  validate(target, 'params'),
  json((req) => svc.follow(req.user.customerId, req.valid.params.type, req.valid.params.targetId)),
);
followRouter.delete(
  '/:type/:targetId',
  validate(target, 'params'),
  json((req) => svc.unfollow(req.user.customerId, req.valid.params.type, req.valid.params.targetId)),
);
