import { Router } from 'express';
import { z } from 'zod';
import { requirePerm, requireStaff } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { json } from '../../utils/http.js';
import { listParams, page, uuid, idParam } from '../../utils/schemas.js';
import * as svc from './location.service.js';
import * as q from './location.query.js';

const status = z.enum(['ACTIVE', 'INACTIVE']);
const code = (max) => z.string().trim().min(1).max(max);
const bool = z.enum(['true', 'false']).transform((v) => v === 'true');
const locationBody = z.object({ code: code(30), zone: code(80).optional(), shelf: code(30).optional(), bin: code(30).optional() });
const locationPatch = z
  .object({ code: code(30), zone: code(80).nullable(), shelf: code(30).nullable(), bin: code(30).nullable(), status })
  .partial()
  .refine((d) => Object.keys(d).length > 0, { message: 'Không có thay đổi nào' });
const listQuery = z.object({
  q: code(100).optional(),
  zone: code(80).optional(),
  status: status.optional(),
  hasStock: bool.optional(),
  ...listParams,
});
const stockQuery = z.object({
  q: code(100).optional(),
  isbn: code(20).optional(),
  sku: code(20).optional(),
  editionId: uuid.optional(),
  locationId: uuid.optional(),
  zone: code(80).optional(),
  page,
});
const movesQuery = z.object({ editionId: uuid.optional(), locationId: uuid.optional(), page });
const transferBody = z
  .object({
    editionId: uuid.optional(),
    isbn: code(20).optional(),
    sku: code(20).optional(),
    fromLocationId: uuid.optional(),
    fromLocationCode: code(30).optional(),
    toLocationId: uuid.optional(),
    toLocationCode: code(30).optional(),
    quantity: z.number().int().min(1).max(100_000),
    note: code(255).optional(),
  })
  .refine((d) => d.editionId || d.isbn || d.sku, { message: 'Cần editionId, isbn hoặc sku' });

export const locationRouter = Router();
locationRouter.use(requireStaff);
locationRouter.get(
  '/',
  requirePerm('inventory.read'),
  validate(listQuery, 'query'),
  json((req) => q.listLocations(req.valid.query)),
);
locationRouter.get(
  '/zones',
  requirePerm('inventory.read'),
  json(async () => ({ items: await q.listZones() })),
);
locationRouter.get(
  '/stock',
  requirePerm('inventory.read'),
  validate(stockQuery, 'query'),
  json((req) => q.listLocationStock(req.valid.query)),
);
locationRouter.get(
  '/moves',
  requirePerm('inventory.read'),
  validate(movesQuery, 'query'),
  json((req) => q.listLocationMoves(req.valid.query)),
);
locationRouter.post(
  '/transfers',
  requirePerm('inventory.write'),
  validate(transferBody),
  json((req) => svc.transfer(req.user, req.valid.body), 201),
);
locationRouter.post(
  '/',
  requirePerm('inventory.write'),
  validate(locationBody),
  json((req) => svc.createLocation(req.user, req.valid.body), 201),
);
locationRouter.get(
  '/:locationId',
  requirePerm('inventory.read'),
  validate(idParam('locationId'), 'params'),
  json((req) => q.getLocation(req.valid.params.locationId)),
);
locationRouter.patch(
  '/:locationId',
  requirePerm('inventory.write'),
  validate(idParam('locationId'), 'params'),
  validate(locationPatch),
  json((req) => svc.updateLocation(req.user, req.valid.params.locationId, req.valid.body)),
);
