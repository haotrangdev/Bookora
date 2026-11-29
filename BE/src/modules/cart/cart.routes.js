import { Router } from 'express';
import { z } from 'zod';
import { optionalAuth } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { json } from '../../utils/http.js';
import { uuid } from '../../utils/security.js';
import { idParam } from '../../utils/schemas.js';
import { config } from '../../config.js';
import { DAY_MS } from '../../utils/date.js';
import { QTY_CEILING } from '../../constants.js';
import * as cart from './cart.service.js';
import * as cartQ from './cart.query.js';

export const CART_COOKIE = 'cart_sid';
const THIRTY_DAYS = 30 * DAY_MS;

const resolveOwner = (req, res, next) => {
  if (req.user?.customerId) {
    req.owner = { customerId: req.user.customerId };
    return next();
  }
  let sid = req.cookies?.[CART_COOKIE];
  if (!sid) {
    sid = uuid();
    res.cookie(CART_COOKIE, sid, { httpOnly: true, sameSite: 'lax', secure: config.isProd, maxAge: THIRTY_DAYS });
  }
  req.owner = { sessionId: sid };
  next();
};

const editionParam = idParam('editionId');
const addBody = z.object({ editionId: z.string().uuid(), quantity: z.number().int().min(1).max(QTY_CEILING).default(1) });
const bundleParam = z.object({ bundleId: z.string().uuid() });
const bundleBody = z.object({ sets: z.number().int().min(1).max(QTY_CEILING).default(1) });
const qtyBody = z.object({ quantity: z.number().int().min(1).max(QTY_CEILING) });

export const cartRouter = Router();
cartRouter.use(optionalAuth, resolveOwner);

cartRouter.get(
  '/',
  json((req) => cartQ.getCart(req.owner)),
);
cartRouter.post(
  '/items',
  validate(addBody),
  json((req) => cart.addItem(req.owner, req.valid.body.editionId, req.valid.body.quantity), 201),
);
cartRouter.post(
  '/bundles/:bundleId',
  validate(bundleParam, 'params'),
  validate(bundleBody),
  json((req) => cart.addBundle(req.owner, req.valid.params.bundleId, req.valid.body.sets), 201),
);
cartRouter.patch(
  '/items/:editionId',
  validate(editionParam, 'params'),
  validate(qtyBody),
  json((req) => cart.updateItem(req.owner, req.valid.params.editionId, req.valid.body.quantity)),
);
cartRouter.delete(
  '/items/:editionId',
  validate(editionParam, 'params'),
  json((req) => cart.removeItem(req.owner, req.valid.params.editionId)),
);
