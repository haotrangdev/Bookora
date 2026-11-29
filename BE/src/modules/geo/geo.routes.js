import { Router } from 'express';
import { z } from 'zod';
import { requirePerm } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { json } from '../../utils/http.js';
import { config } from '../../config.js';
import { AppError } from '../../utils/errors.js';
import * as geo from './geo.service.js';
import { logger } from '../../lib/logger.js';

const id = (name) => z.object({ [name]: z.coerce.number().int().positive() });

export const geoRouter = Router();
geoRouter.get(
  '/provinces',
  json(async () => ({ items: await geo.listProvinces() })),
);
geoRouter.get(
  '/provinces/:provinceId/districts',
  validate(id('provinceId'), 'params'),
  json(async (req) => ({ items: await geo.listDistricts(req.valid.params.provinceId) })),
);
geoRouter.get(
  '/districts/:districtId/wards',
  validate(id('districtId'), 'params'),
  json(async (req) => ({ items: await geo.listWards(req.valid.params.districtId) })),
);

geoRouter.get(
  '/v2/provinces',
  json(async () => ({ items: await geo.listProvincesV2() })),
);
geoRouter.get(
  '/v2/provinces/:provinceId/wards',
  validate(id('provinceId'), 'params'),
  json(async (req) => ({ items: await geo.listWardsV2(req.valid.params.provinceId) })),
);

export const geoAdminRouter = Router();
geoAdminRouter.use(requirePerm('system.manage'));
geoAdminRouter.post('/sync', async (req, res) => {
  if (!config.ghn.token) throw new AppError(503, 'GHN_NOT_CONFIGURED', 'Chưa cấu hình GHN (GHN_TOKEN)');
  if (geo.isSyncRunning()) return res.status(202).json({ started: false, running: true });
  geo.syncGhnCatalog(req.user).catch((e) => logger.error({ err: e, scope: 'geo:sync' }, 'geo:sync'));
  res.status(202).json({ started: true });
});
geoAdminRouter.post('/sync-v2', async (req, res) => {
  if (!config.ghn.token) throw new AppError(503, 'GHN_NOT_CONFIGURED', 'Chưa cấu hình GHN (GHN_TOKEN)');
  if (geo.isSyncRunning()) return res.status(202).json({ started: false, running: true });
  geo.syncGhnCatalogV2(req.user).catch((e) => logger.error({ err: e, scope: 'geo:sync-v2' }, 'geo:sync-v2'));
  res.status(202).json({ started: true });
});
geoAdminRouter.get('/status', (_req, res) => res.json({ running: geo.isSyncRunning(), ...geo.syncState }));
