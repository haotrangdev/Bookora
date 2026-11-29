import { Router } from 'express';
import { z } from 'zod';
import { requirePerm } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { json } from '../../utils/http.js';
import { idParam } from '../../utils/schemas.js';
import * as q from './group.query.js';
import * as svc from './group.service.js';

const code = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z0-9_]{2,20}$/, 'Mã nhóm gồm chữ, số, gạch dưới (2–20 ký tự)');
const percent = z.number().min(0.01).max(99);

export const customerGroupAdminRouter = Router();
customerGroupAdminRouter.use(requirePerm('marketing.manage'));
customerGroupAdminRouter.get(
  '/',
  json(() => q.listGroups()),
);
customerGroupAdminRouter.post(
  '/',
  validate(z.object({ groupCode: code, name: z.string().trim().min(1).max(100), discountPercent: percent })),
  json((req) => svc.createGroup(req.user, req.valid.body), 201),
);
customerGroupAdminRouter.patch(
  '/:groupCode',
  validate(z.object({ groupCode: code }), 'params'),
  validate(
    z.object({ name: z.string().trim().min(1).max(100).optional(), discountPercent: percent.optional(), status: z.enum(['ACTIVE', 'INACTIVE']).optional() }),
  ),
  json((req) => svc.updateGroup(req.user, req.valid.params.groupCode, req.valid.body)),
);
customerGroupAdminRouter.put(
  '/customers/:customerId',
  validate(idParam('customerId'), 'params'),
  validate(z.object({ groupCode: code.nullable() })),
  json((req) => svc.assignGroup(req.user, req.valid.params.customerId, req.valid.body.groupCode)),
);
