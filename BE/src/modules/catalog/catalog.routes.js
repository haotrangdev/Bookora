import { Router } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { optionalAuth, requirePerm } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { json } from '../../utils/http.js';
import * as catalog from './catalog.service.js';
import { page, uuid, idParam, bookFormat, zEnum, slugSchema } from '../../utils/schemas.js';
import { BUSINESS_STATUS } from '../../constants.js';
import * as catalogQ from './catalog.query.js';
import * as optionsQ from './options.query.js';
import { recommend } from './recommend.query.js';
import { alsoBought } from './also-bought.query.js';
import { rankings } from './rankings.query.js';
import { lookupIsbn } from './isbn.lookup.js';
import * as recall from './catalog.recall.js';
import * as importer from './catalog.import.js';
import { mergeWorks } from './catalog.merge.js';
import { editionBody } from './catalog.schema.js';
import * as authorQ from './author.query.js';
import * as taxQ from './taxonomy.query.js';
import { deleteEdition } from './catalog.delete.js';

const searchQuery = z.object({
  q: z.string().trim().max(100).optional(),
  categoryId: uuid.optional(),
  publisherId: uuid.optional(),
  authorId: uuid.optional(),
  seriesId: uuid.optional(),
  promotionId: uuid.optional(),
  title: z.string().trim().max(255).optional(),
  translator: z.string().trim().max(150).optional(),
  translatorId: uuid.optional(),
  shelfId: uuid.optional(),
  inStock: z.literal('1').optional(),
  format: bookFormat.optional(),
  language: z.string().trim().toLowerCase().max(20).optional(),
  foreign: z.literal('1').optional(),
  condition: z.enum(['NEW', 'USED']).optional(),
  tag: z.string().trim().toLowerCase().max(50).optional(),
  age: z.coerce.number().int().min(0).max(120).optional(),
  onSale: z.literal('1').optional(),
  minPrice: z.coerce.number().int().min(0, 'Khoảng giá không được âm').optional(),
  maxPrice: z.coerce.number().int().min(0, 'Khoảng giá không được âm').optional(),
  trending: z.literal('1').optional(),
  sort: z.enum(['price_asc', 'price_desc', 'newest', 'bestseller', 'shelf', 'discount']).optional(),
  page,
});

const editionPatch = z
  .object({
    listPrice: z.number().int().positive().optional(),
    salePrice: z.number().int().positive().nullable().optional(),
    businessStatus: zEnum(BUSINESS_STATUS).optional(),
    reason: z.string().trim().min(3, 'Cần nhập lý do').max(255),
  })
  .refine((d) => d.listPrice !== undefined || d.salePrice !== undefined || d.businessStatus !== undefined, { message: 'Không có thay đổi nào' });

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024, files: 1 } });

export const catalogRouter = Router();
catalogRouter.get(
  '/books',
  validate(searchQuery, 'query'),
  json((req) => catalogQ.searchBooks(req.valid.query)),
);
catalogRouter.get(
  '/books/facets',
  validate(searchQuery, 'query'),
  json((req) => catalogQ.getFacets(req.valid.query)),
);
catalogRouter.get(
  '/shelves',
  json(() => catalogQ.listShelves()),
);
catalogRouter.get(
  '/books/recommendations',
  optionalAuth,
  validate(z.object({ limit: z.coerce.number().int().min(1).max(30).default(10) }), 'query'),
  json((req) => recommend(req.user?.customerId, req.valid.query.limit)),
);
catalogRouter.get(
  '/books/suggest',
  validate(z.object({ q: z.string().trim().min(2).max(100), limit: z.coerce.number().int().min(1).max(10).default(6) }), 'query'),
  json((req) => catalogQ.suggestBooks(req.valid.query.q, req.valid.query.limit)),
);
catalogRouter.get(
  '/books/rankings',
  validate(
    z.object({
      categoryId: uuid.optional(),
      period: z.enum(['week', 'month', 'year']).default('month'),
      limit: z.coerce.number().int().min(1).max(100).default(20),
    }),
    'query',
  ),
  json((req) => rankings(req.valid.query)),
);
catalogRouter.get(
  '/books/slug/:slug',
  validate(z.object({ slug: slugSchema }), 'params'),
  json(async (req) => catalogQ.getWorkDetail(await catalogQ.getWorkIdBySlug(req.valid.params.slug))),
);
catalogRouter.get(
  '/books/:workId/also-bought',
  validate(idParam('workId'), 'params'),
  validate(z.object({ limit: z.coerce.number().int().min(1).max(20).default(8) }), 'query'),
  json((req) => alsoBought(req.valid.params.workId, req.valid.query.limit)),
);
catalogRouter.get(
  '/books/:workId',
  validate(idParam('workId'), 'params'),
  json((req) => catalogQ.getWorkDetail(req.valid.params.workId)),
);
catalogRouter.get(
  '/books/:workId/options',
  validate(idParam('workId'), 'params'),
  json((req) => optionsQ.getOptions(req.valid.params.workId)),
);
catalogRouter.get(
  '/books/:workId/editions',
  validate(idParam('workId'), 'params'),
  json((req) => optionsQ.compareEditions(req.valid.params.workId)),
);
catalogRouter.get(
  '/authors',
  validate(z.object({ q: z.string().trim().max(100).optional(), role: z.enum(['author', 'translator']).optional(), page }), 'query'),
  json((req) => authorQ.searchAuthors(req.valid.query)),
);
catalogRouter.get(
  '/authors/:authorId',
  validate(idParam('authorId'), 'params'),
  json((req) => authorQ.getAuthor(req.valid.params.authorId)),
);
catalogRouter.get(
  '/authors/:authorId/books',
  validate(idParam('authorId'), 'params'),
  validate(
    searchQuery.omit({ authorId: true, translatorId: true, translator: true }).extend({ as: z.enum(['author', 'translator']).default('author') }),
    'query',
  ),
  json(async (req) => {
    const { as, ...filters } = req.valid.query;
    await authorQ.getAuthor(req.valid.params.authorId);
    return catalogQ.searchBooks({ ...filters, [as === 'author' ? 'authorId' : 'translatorId']: req.valid.params.authorId });
  }),
);
catalogRouter.get(
  '/categories',
  json(() => catalogQ.listCategories()),
);

const nameList = z.object({ q: z.string().trim().max(100).optional(), page });
const booksOf = (key, check) => async (req) => {
  const id = req.valid.params[key];
  await check(id);
  return catalogQ.searchBooks({ ...req.valid.query, [key]: id });
};
catalogRouter.get(
  '/publishers',
  validate(nameList, 'query'),
  json((req) => taxQ.listPublishers(req.valid.query)),
);
catalogRouter.get(
  '/publishers/:publisherId',
  validate(idParam('publisherId'), 'params'),
  json((req) => taxQ.getPublisher(req.valid.params.publisherId)),
);
catalogRouter.get(
  '/publishers/:publisherId/books',
  validate(idParam('publisherId'), 'params'),
  validate(searchQuery.omit({ publisherId: true }), 'query'),
  json(booksOf('publisherId', taxQ.getPublisher)),
);
catalogRouter.get(
  '/series',
  validate(nameList, 'query'),
  json((req) => taxQ.listSeries(req.valid.query)),
);
catalogRouter.get(
  '/series/:seriesId',
  validate(idParam('seriesId'), 'params'),
  json((req) => taxQ.getSeries(req.valid.params.seriesId)),
);
catalogRouter.get(
  '/series/:seriesId/books',
  validate(idParam('seriesId'), 'params'),
  validate(searchQuery.omit({ seriesId: true }), 'query'),
  json(booksOf('seriesId', taxQ.getSeries)),
);
catalogRouter.get(
  '/tags',
  validate(z.object({ q: z.string().trim().max(50).optional(), limit: z.coerce.number().int().min(1).max(200).default(50) }), 'query'),
  json((req) => taxQ.listTags(req.valid.query)),
);

export const adminCatalogRouter = Router();
const manageCatalog = requirePerm('catalog.manage');
adminCatalogRouter.post(
  '/shelves',
  manageCatalog,
  validate(
    z.object({
      code: z.string().trim().min(1).max(20),
      zone: z.string().trim().min(1).max(80),
      floor: z.number().int().min(0).max(50).default(1),
      tiers: z.number().int().min(1).max(50).default(4),
      slots: z.number().int().min(1).max(50).default(8),
    }),
  ),
  json((req) => catalog.createShelf(req.user, req.valid.body)),
);
adminCatalogRouter.get(
  '/books',
  manageCatalog,
  validate(searchQuery.extend({ status: z.enum(['ALL', ...Object.values(BUSINESS_STATUS)]).default('ALL') }), 'query'),
  json((req) => catalogQ.searchBooks({ ...req.valid.query, noSuggest: true })),
);
adminCatalogRouter.get(
  '/books/:workId',
  manageCatalog,
  validate(idParam('workId'), 'params'),
  json((req) => catalogQ.getWorkDetail(req.valid.params.workId, { admin: true })),
);
adminCatalogRouter.post(
  '/editions',
  manageCatalog,
  validate(editionBody),
  json((req) => catalog.createEdition(req.user, req.valid.body), 201),
);
adminCatalogRouter.get('/editions/import/template.xlsx', manageCatalog, async (req, res) => {
  res
    .type('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
    .attachment('mau-nhap-sach.xlsx')
    .send(await importer.templateXlsx());
});
adminCatalogRouter.post(
  '/editions/import',
  manageCatalog,
  upload.single('file'),
  validate(z.object({ commit: z.enum(['true', 'false']).default('false') }), 'query'),
  json((req) => importer.importEditions(req.user, req.file, req.valid.query.commit === 'true')),
);
adminCatalogRouter.post(
  '/books/:workId/merge',
  manageCatalog,
  validate(idParam('workId'), 'params'),
  validate(z.object({ sourceWorkId: uuid, reason: z.string().trim().min(3, 'Cần nhập lý do').max(255) })),
  json((req) => mergeWorks(req.user, req.valid.params.workId, req.valid.body.sourceWorkId, req.valid.body.reason)),
);
adminCatalogRouter.get(
  '/editions/lookup',
  manageCatalog,
  validate(z.object({ isbn: z.string().trim().min(10).max(20) }), 'query'),
  json((req) => lookupIsbn(req.valid.query.isbn)),
);
const usedBody = z.object({
  conditionNote: z.string().trim().min(3).max(100),
  listPrice: z.number().int().positive(),
  salePrice: z.number().int().positive().nullable().optional(),
  shelfId: uuid.optional(),
});
adminCatalogRouter.post(
  '/editions/:editionId/used',
  manageCatalog,
  validate(idParam('editionId'), 'params'),
  validate(usedBody),
  json((req) => catalog.createUsedEdition(req.user, req.valid.params.editionId, req.valid.body), 201),
);
const recallBody = z.object({ reason: z.string().trim().min(3, 'Cần nhập lý do').max(255) });
adminCatalogRouter.post(
  '/editions/:editionId/recall',
  manageCatalog,
  validate(idParam('editionId'), 'params'),
  validate(recallBody),
  json((req) => recall.recallEdition(req.user, req.valid.params.editionId, req.valid.body.reason)),
);
adminCatalogRouter.post(
  '/editions/:editionId/recall/lift',
  manageCatalog,
  validate(idParam('editionId'), 'params'),
  validate(recallBody),
  json((req) => recall.liftRecall(req.user, req.valid.params.editionId, req.valid.body.reason)),
);
adminCatalogRouter.delete(
  '/editions/:editionId',
  manageCatalog,
  validate(idParam('editionId'), 'params'),
  validate(recallBody, 'query'),
  json((req) => deleteEdition(req.user, req.valid.params.editionId, req.valid.query.reason)),
);
adminCatalogRouter.patch(
  '/editions/:editionId',
  manageCatalog,
  validate(idParam('editionId'), 'params'),
  validate(editionPatch),
  json((req) => {
    const { reason, ...patch } = req.valid.body;
    return catalog.updateEdition(req.user, req.valid.params.editionId, patch, reason);
  }),
);
