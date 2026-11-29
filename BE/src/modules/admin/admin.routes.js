import { Router } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { requirePerm, requireStaff } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { json } from '../../utils/http.js';
import { unprocessable } from '../../utils/errors.js';
import * as acc from './accounts.service.js';
import * as risk from './risk.service.js';
import * as tax from './taxonomy.service.js';
import { updateBookDetails, saveCover, addImage, reorderImages, deleteImage } from '../catalog/index.js';
import * as sys from './system.service.js';
import * as rep from './report.service.js';
import * as revenue from './revenue.query.js';
import { exportAccounting } from './accounting.export.js';
import {
  page,
  listParams,
  cursor,
  uuid,
  idParam,
  search as q,
  reason,
  phone,
  zEnum,
  rangeQuery,
  slugSchema,
  authorItem,
  dateSchema,
  skuSchema,
} from '../../utils/schemas.js';
import { ROLE, ACCOUNT_STATUS, BOOK_FORMAT } from '../../constants.js';
import * as accountsQ from './accounts.query.js';
import * as taxonomyQ from './taxonomy.query.js';
import * as systemQ from './system.query.js';
import { getTodo } from './todo.query.js';
import * as perm from './permission.service.js';
import { ALL_PERMS, GRANTABLE, JOB_ROLES } from '../../lib/permissions.js';

const uuidParam = (name) => validate(idParam(name), 'params');
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 2 * 1024 * 1024, files: 1 } });

export const todoRouter = Router();
todoRouter.get(
  '/',
  requirePerm('todo.view'),
  json(() => getTodo()),
);

export const adminRouter = Router();
adminRouter.use(requireStaff);

adminRouter.get(
  '/customers',
  requirePerm('customer.read'),
  validate(z.object({ q, status: zEnum(ACCOUNT_STATUS).optional(), risk: z.enum(['1']).optional(), ...listParams }), 'query'),
  json((req) => accountsQ.listCustomers(req.valid.query)),
);
adminRouter.get(
  '/customers/:customerId',
  requirePerm('customer.read'),
  uuidParam('customerId'),
  json((req) => accountsQ.getCustomer(req.valid.params.customerId)),
);
adminRouter.get(
  '/customers-shared-contacts',
  requirePerm('customer.read'),
  validate(z.object({ type: z.enum(['PHONE', 'ADDRESS']).default('PHONE'), minAccounts: z.coerce.number().int().min(2).max(50).default(2) }), 'query'),
  json((req) => risk.sharedContacts(req.valid.query)),
);
adminRouter.put(
  '/customers/:customerId/risk',
  requirePerm('account.lock'),
  uuidParam('customerId'),
  validate(z.object({ riskFlag: z.boolean(), reason })),
  json((req) => risk.setRiskFlag(req.user, req.valid.params.customerId, req.valid.body.riskFlag, req.valid.body.reason)),
);
adminRouter.post(
  '/accounts/:accountId/lock',
  requirePerm('account.lock'),
  uuidParam('accountId'),
  validate(z.object({ reason })),
  json((req) => acc.lockAccount(req.user, req.valid.params.accountId, req.valid.body.reason)),
);
adminRouter.post(
  '/accounts/:accountId/unlock',
  requirePerm('account.lock'),
  uuidParam('accountId'),
  validate(z.object({ reason: reason.optional() })),
  json((req) => acc.unlockAccount(req.user, req.valid.params.accountId, req.valid.body.reason)),
);

const staffBody = z.object({
  fullName: z.string().trim().min(1).max(100),
  phone: phone.nullable().optional(),
  position: z.string().trim().min(1).max(50),
  role: z.enum([ROLE.STAFF, ROLE.ADMIN]),
  jobRole: z.enum(Object.keys(JOB_ROLES)).optional(),
});
adminRouter.get(
  '/staff',
  requirePerm('staff.manage'),
  validate(z.object({ q, page }), 'query'),
  json((req) => accountsQ.listStaff(req.valid.query)),
);
adminRouter.post(
  '/staff',
  requirePerm('staff.manage'),
  validate(staffBody.extend({ email: z.string().trim().email().max(100) })),
  json((req) => acc.createStaff(req.user, req.valid.body), 201),
);
adminRouter.patch(
  '/staff/:staffId',
  requirePerm('staff.manage'),
  uuidParam('staffId'),
  validate(staffBody.omit({ jobRole: true }).partial()),
  json((req) => acc.updateStaff(req.user, req.valid.params.staffId, req.valid.body)),
);
adminRouter.get(
  '/staff/permissions',
  requirePerm('staff.manage'),
  json(() => perm.permissionCatalog()),
);
adminRouter.get(
  '/staff/:staffId/permissions',
  requirePerm('staff.manage'),
  uuidParam('staffId'),
  json((req) => perm.getStaffPermissions(req.valid.params.staffId)),
);
const grantable = z.enum([...GRANTABLE]);
adminRouter.put(
  '/staff/:staffId/permissions',
  requirePerm('staff.manage'),
  uuidParam('staffId'),
  validate(
    z.object({
      jobRole: z.enum(Object.keys(JOB_ROLES)),
      grant: z.array(grantable).max(ALL_PERMS.length).default([]),
      deny: z.array(grantable).max(ALL_PERMS.length).default([]),
    }),
  ),
  json((req) => perm.setStaffPermissions(req.user, req.valid.params.staffId, req.valid.body)),
);
adminRouter.post(
  '/staff/:staffId/reset-2fa',
  requirePerm('staff.manage'),
  uuidParam('staffId'),
  json((req) => acc.resetStaffTotp(req.user, req.valid.params.staffId)),
);
adminRouter.post(
  '/staff/:staffId/resend-password-link',
  requirePerm('staff.manage'),
  uuidParam('staffId'),
  json((req) => acc.resendStaffLink(req.user, req.valid.params.staffId)),
);

const name = z.string().trim().min(1).max(150);
const bodies = {
  categories: z.object({ name: name.max(100), parentId: uuid.nullable().optional(), description: z.string().trim().max(255).nullable().optional() }),
  authors: z.object({ name, biography: z.string().trim().max(10_000).nullable().optional() }),
  publishers: z.object({ name, address: z.string().trim().max(255).nullable().optional(), phone: z.string().trim().max(15).nullable().optional() }),
  series: z.object({ name: name.max(255) }),
};
for (const [path, def] of Object.entries(tax.TAXONOMY)) {
  adminRouter.get(
    `/${path}`,
    requirePerm('catalog.manage'),
    validate(z.object({ q, page }), 'query'),
    json((req) => taxonomyQ.listItems(def, req.valid.query)),
  );
  adminRouter.post(
    `/${path}`,
    requirePerm('catalog.manage'),
    validate(bodies[path]),
    json((req) => tax.createItem(req.user, def, req.valid.body), 201),
  );
  adminRouter.patch(
    `/${path}/:id`,
    requirePerm('catalog.manage'),
    uuidParam('id'),
    validate(bodies[path].partial()),
    json((req) => tax.updateItem(req.user, def, req.valid.params.id, req.valid.body)),
  );
  adminRouter.delete(
    `/${path}/:id`,
    requirePerm('catalog.manage'),
    uuidParam('id'),
    json((req) => tax.deleteItem(req.user, def, req.valid.params.id)),
  );
}

const pos = z.number().int().positive();
const detailsBody = z
  .object({
    isbn: z.string().trim().min(10).max(20),
    sku: skuSchema,
    title: z.string().trim().min(1).max(255),
    subtitle: z.string().trim().max(255).nullable(),
    originalTitle: z.string().trim().max(255).nullable(),
    slug: slugSchema,
    description: z.string().max(20_000).nullable(),
    language: z.string().max(20).nullable(),
    authors: z.array(authorItem).max(20),
    categories: z.array(name.max(100)),
    seriesId: uuid.nullable(),
    volumeNo: pos.nullable(),
    ageMin: z.number().int().min(0).max(120).nullable(),
    ageMax: z.number().int().min(0).max(120).nullable(),
    tags: z.array(z.string().trim().min(1).max(50)).max(20),
    replacedByEditionId: uuid.nullable(),
    publisher: name,
    format: z.enum([BOOK_FORMAT.SOFTCOVER, BOOK_FORMAT.HARDCOVER]),
    pageCount: pos.nullable(),
    weightGram: pos,
    lengthMm: pos.nullable(),
    widthMm: pos.nullable(),
    heightMm: pos.nullable(),
    publishedYear: z.number().int().min(1400).max(2100).nullable(),
    publishedDate: dateSchema.nullable(),
    editionNo: z.number().int().min(1).max(999).nullable(),
    vatRate: z.number().min(0).max(99.99).nullable(),
    translators: z.array(z.string().trim().min(1).max(150)).max(10),
    shelfId: uuid.nullable(),
    shelfTier: z.number().int().min(1).max(50).nullable(),
    shelfSlot: z.number().int().min(1).max(50).nullable(),
    expectedAt: dateSchema.nullable(),
    reason: reason.optional(),
  })
  .partial()
  .refine((d) => Object.keys(d).length > 0, { message: 'Không có thay đổi nào' });
adminRouter.patch(
  '/editions/:editionId/details',
  requirePerm('catalog.manage'),
  uuidParam('editionId'),
  validate(detailsBody),
  json((req) => updateBookDetails(req.user, req.valid.params.editionId, req.valid.body)),
);
adminRouter.post(
  '/editions/:editionId/cover',
  requirePerm('catalog.manage'),
  uuidParam('editionId'),
  upload.single('cover'),
  json((req) => {
    if (!req.file) throw unprocessable('Thiếu tệp ảnh (trường "cover")', 'INVALID_IMAGE');
    return saveCover(req.user, req.valid.params.editionId, req.file.buffer);
  }),
);

adminRouter.post(
  '/editions/:editionId/images',
  requirePerm('catalog.manage'),
  uuidParam('editionId'),
  upload.single('image'),
  json((req) => {
    if (!req.file) throw unprocessable('Thiếu tệp ảnh (trường "image")', 'INVALID_IMAGE');
    return addImage(req.user, req.valid.params.editionId, req.file.buffer);
  }, 201),
);
adminRouter.put(
  '/editions/:editionId/images/order',
  requirePerm('catalog.manage'),
  uuidParam('editionId'),
  validate(z.object({ imageIds: z.array(uuid).max(10) })),
  json((req) => reorderImages(req.user, req.valid.params.editionId, req.valid.body.imageIds)),
);
adminRouter.delete(
  '/editions/:editionId/images/:imageId',
  requirePerm('catalog.manage'),
  validate(z.object({ editionId: uuid, imageId: uuid }), 'params'),
  json((req) => deleteImage(req.user, req.valid.params.editionId, req.valid.params.imageId)),
);

adminRouter.get(
  '/parameters',
  requirePerm('system.manage'),
  json(() => systemQ.listParams()),
);
adminRouter.patch(
  '/parameters/:key',
  requirePerm('system.manage'),
  validate(z.object({ key: z.string().regex(/^[A-Z0-9_]{2,50}$/) }), 'params'),
  validate(z.object({ value: z.union([z.string(), z.number()]), reason })),
  json((req) => sys.updateParam(req.user, req.valid.params.key, req.valid.body.value, req.valid.body.reason)),
);
adminRouter.get(
  '/audit-logs',
  requirePerm('audit.read'),
  validate(
    z.object({
      actorId: uuid.optional(),
      entityType: z.string().max(50).optional(),
      entityId: uuid.optional(),
      action: z.string().max(50).optional(),
      from: z.coerce.date().optional(),
      to: z.coerce.date().optional(),
      page,
      cursor,
    }),
    'query',
  ),
  json((req) => systemQ.listAuditLogs(req.valid.query)),
);

adminRouter.get(
  '/reports/revenue',
  requirePerm('finance.report'),
  validate(rangeQuery.extend({ groupBy: z.enum(['day', 'month', 'category', 'publisher']).default('day') }), 'query'),
  json((req) => rep.revenueReport(req.valid.query)),
);
adminRouter.get('/reports/accounting.xlsx', requirePerm('finance.report'), validate(rangeQuery, 'query'), async (req, res) => {
  const buf = await exportAccounting(req.valid.query);
  res.type('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet').attachment('ke-toan.xlsx').send(buf);
});
adminRouter.get(
  '/reports/revenue-summary',
  requirePerm('finance.report'),
  validate(rangeQuery.extend({ groupBy: z.enum(['day', 'month']).default('day') }), 'query'),
  json((req) => revenue.revenueSummary(req.valid.query)),
);
adminRouter.get(
  '/reports/best-sellers',
  requirePerm('finance.report'),
  validate(rangeQuery.extend({ limit: z.coerce.number().int().min(1).max(100).default(10) }), 'query'),
  json((req) => rep.bestSellers(req.valid.query)),
);
adminRouter.get(
  '/reports/stock-aging',
  requirePerm('finance.report'),
  validate(
    z.object({
      limit: z.coerce.number().int().min(1).max(500).default(50),
      tier: z.enum(['DEAD', 'SLOW', 'OK']).optional(),
      minValue: z.coerce.number().min(0).default(0),
    }),
    'query',
  ),
  json((req) => rep.stockAging(req.valid.query)),
);
adminRouter.get(
  '/reports/returns',
  requirePerm('finance.report'),
  validate(rangeQuery.extend({ limit: z.coerce.number().int().min(1).max(100).default(20) }), 'query'),
  json((req) => rep.returnsReport(req.valid.query)),
);
adminRouter.get(
  '/reports/overview',
  requirePerm('finance.report'),
  validate(rangeQuery, 'query'),
  json((req) => rep.overview(req.valid.query)),
);
