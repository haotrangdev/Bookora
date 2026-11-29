import { Router } from 'express';
import { z } from 'zod';
import { requirePerm, requireStaff } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { json } from '../../utils/http.js';
import * as inv from './inventory.service.js';
import { page, listParams, cursor, uuid, idParam, reason, zEnum } from '../../utils/schemas.js';
import { STOCK_ADJUST, BUSINESS_STATUS } from '../../constants.js';
import * as inventoryQ from './inventory.query.js';
import { byEditionOrIsbn, lineRef, locRef, refMsg } from './inventory.schema.js';

const invListQuery = z.object({
  q: z.string().trim().max(100).optional(),
  filter: z.enum(['below_min', 'out_of_stock', 'unassigned', 'reserved', 'in_stock', 'pending_inspection']).optional(),
  supplierId: uuid.optional(),
  publisherId: uuid.optional(),
  businessStatus: zEnum(BUSINESS_STATUS).optional(),
  locationId: uuid.optional(),
  zone: z.string().trim().min(1).max(80).optional(),
  ...listParams,
});
const editionParam = idParam('editionId');
const settingsBody = z
  .object({
    minStockLevel: z.number().int().min(0).max(1_000_000).optional(),
    reorderQty: z.number().int().min(1).max(1_000_000).optional(),
    defaultSupplierId: uuid.nullable().optional(),
    resetToAuto: z.boolean().optional(),
  })
  .refine((d) => Object.values(d).some((v) => v !== undefined), { message: 'Không có thay đổi nào' });
const adjustBody = z.object({
  reason,
  countedAt: z.string().datetime().optional(),
  lines: z
    .array(
      z
        .object({ ...lineRef, ...locRef, actualQty: z.number().int().min(0).max(1_000_000), type: zEnum(STOCK_ADJUST).default('ADJUST') })
        .refine(byEditionOrIsbn, refMsg),
    )
    .min(1)
    .max(2000),
});
const inspectBody = z
  .object({
    goodQty: z.number().int().min(0).max(100_000),
    damagedQty: z.number().int().min(0).max(100_000),
    reason: reason.optional(),
  })
  .refine((d) => d.goodQty + d.damagedQty > 0, { message: 'Cần nhập số lượng cần kiểm' });

export const inventoryRouter = Router();
inventoryRouter.use(requireStaff);
inventoryRouter.get(
  '/',
  requirePerm('inventory.read'),
  validate(invListQuery, 'query'),
  json((req) => inventoryQ.listInventory(req.valid.query)),
);
inventoryRouter.get(
  '/forecast',
  requirePerm('inventory.read'),
  validate(
    z.object({
      horizonDays: z.coerce.number().int().min(1).max(365).optional(),
      supplierId: uuid.optional(),
      limit: z.coerce.number().int().min(1).max(500).default(200),
    }),
    'query',
  ),
  json((req) => inventoryQ.getReorderForecast(req.valid.query)),
);
inventoryRouter.post(
  '/adjustments',
  requirePerm('inventory.write'),
  validate(adjustBody),
  json((req) => inv.adjustStock(req.user, req.valid.body), 201),
);
inventoryRouter.get(
  '/:editionId',
  requirePerm('inventory.read'),
  validate(editionParam, 'params'),
  json((req) => inventoryQ.getInventory(req.valid.params.editionId)),
);
inventoryRouter.get(
  '/:editionId/movements',
  requirePerm('inventory.read'),
  validate(editionParam, 'params'),
  validate(z.object({ page, cursor }), 'query'),
  json((req) => inventoryQ.listMovements(req.valid.params.editionId, req.valid.query)),
);
inventoryRouter.patch(
  '/:editionId/settings',
  requirePerm('inventory.write'),
  validate(editionParam, 'params'),
  validate(settingsBody),
  json((req) => inv.updateSettings(req.user, req.valid.params.editionId, req.valid.body)),
);
inventoryRouter.post(
  '/:editionId/inspections',
  requirePerm('inventory.write'),
  validate(editionParam, 'params'),
  validate(inspectBody),
  json((req) => inv.inspectPending(req.user, req.valid.params.editionId, req.valid.body), 201),
);
