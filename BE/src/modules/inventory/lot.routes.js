import { Router } from 'express';
import { z } from 'zod';
import { requirePerm, requireStaff } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { json } from '../../utils/http.js';
import { listParams, uuid, idParam, dateFilter, text } from '../../utils/schemas.js';
import * as q from './lot.query.js';

const listQuery = z.object({
  q: text(100).optional(),
  isbn: text(20).optional(),
  editionId: uuid.optional(),
  supplierId: uuid.optional(),
  voucherId: uuid.optional(),
  lotCode: text(40).optional(),
  status: z.enum(['OPEN', 'DEPLETED']).optional(),
  ...dateFilter,
  ...listParams,
});

export const lotRouter = Router();
lotRouter.use(requireStaff);
lotRouter.get(
  '/',
  requirePerm('inventory.read'),
  validate(listQuery, 'query'),
  json((req) => q.listLots(req.valid.query)),
);
lotRouter.get(
  '/:lotId',
  requirePerm('inventory.read'),
  validate(idParam('lotId'), 'params'),
  json((req) => q.getLot(req.valid.params.lotId)),
);
