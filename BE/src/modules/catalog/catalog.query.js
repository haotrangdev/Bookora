import PQueue from 'p-queue';
import { query } from '../../db.js';
import { badRequest, notFound } from '../../utils/errors.js';
import { escapeLike, foldD, isbn13To10, isbnQuery, isInternalIsbn, removeAccents } from '../../utils/text.js';
import { limitOffset, paged, PAGE_SIZE } from '../../utils/pagination.js';
import { BUSINESS_STATUS } from '../../constants.js';
import { getInt } from '../../lib/params.js';
import { isoDate } from '../../utils/date.js';
import { translatorsOf } from './translator.js';
import { tagsOf } from './tags.js';
import { rankings } from './rankings.query.js';
import { soldByEdition } from './sales.sql.js';
import { AVAILABLE_SQL, COVER_SQL, PRICE_SQL } from '../../utils/sql.js';
import { memo } from '../../lib/memo.js';
import { MINUTE_MS } from '../../utils/date.js';

const SORTS = {
  price_asc: { order: 'price ASC, workId' },
  price_desc: { order: 'price DESC, workId' },
  newest: { order: 'workCreatedAt DESC, workId' },
  bestseller: { order: 'workSold DESC, workCreatedAt DESC, workId' },
  shelf: {
    order: 'shelfCode IS NULL, shelfCode, shelfTier, shelfSlot, title, workId',
    cols: ', w.title, s.code AS shelfCode, e.shelfTier, e.shelfSlot',
    join: 'LEFT JOIN Shelf s ON s.shelfId = e.shelfId',
  },
  discount: { order: '(listPrice - price) / listPrice DESC, workSold DESC, workId', cols: ', e.listPrice' },
};

const SHORT_QUERY = 3;

function textSearchWhere(rawQuery) {
  const q = rawQuery.trim();
  const like = `%${escapeLike(q)}%`;
  const plain = `%${escapeLike(removeAccents(q).toLowerCase())}%`;
  let sql = `w.searchText LIKE ? OR w.title LIKE ? OR e.publisherId IN (SELECT publisherId FROM Publisher WHERE ${foldD('name')} LIKE ?) OR w.workId IN (SELECT wa.workId FROM WorkAuthor wa JOIN Author a ON a.authorId = wa.authorId WHERE a.name LIKE ? OR ${foldD('a.name')} LIKE ?)`;
  const params = [plain, like, plain, like, plain];
  const isbn = isbnQuery(rawQuery);
  if (isbn) {
    sql += isbn.as13 ? ' OR e.isbn LIKE ? OR e.isbn = ?' : ' OR e.isbn LIKE ?';
    params.push(`%${isbn.like}%`, ...(isbn.as13 ? [isbn.as13] : []));
  }
  return { sql: `(${sql})`, params };
}

function textSearchJoin(rawQuery) {
  const q = rawQuery.trim();
  const like = `%${escapeLike(q)}%`;
  const plain = `%${escapeLike(removeAccents(q).toLowerCase())}%`;
  const branches = [
    [`SELECT e2.editionId FROM Edition e2 JOIN Work w2 ON w2.workId = e2.workId WHERE w2.searchText LIKE ? OR w2.title LIKE ?`, [plain, like]],
    [`SELECT editionId FROM Edition WHERE publisherId IN (SELECT publisherId FROM Publisher WHERE ${foldD('name')} LIKE ?)`, [plain]],
    [
      `SELECT e3.editionId FROM WorkAuthor wa JOIN Author a ON a.authorId = wa.authorId JOIN Edition e3 ON e3.workId = wa.workId WHERE a.name LIKE ? OR ${foldD('a.name')} LIKE ?`,
      [like, plain],
    ],
  ];
  const isbn = isbnQuery(rawQuery);
  if (isbn)
    branches.push([`SELECT editionId FROM Edition WHERE isbn LIKE ?${isbn.as13 ? ' OR isbn = ?' : ''}`, [`%${isbn.like}%`, ...(isbn.as13 ? [isbn.as13] : [])]]);
  return { sql: `JOIN (${branches.map((x) => x[0]).join(' UNION ')}) h ON h.editionId = e.editionId`, params: branches.flatMap((x) => x[1]) };
}

function buildFilters(f) {
  const short = f.q && f.q.trim().length < SHORT_QUERY;
  const text = f.q && !short ? textSearchJoin(f.q) : null;
  const where = [];
  const params = [];
  const add = (sql, ...values) => {
    where.push(sql);
    params.push(...values);
  };
  if (f.status !== 'ALL') add('e.businessStatus = ?', f.status ?? BUSINESS_STATUS.ON_SALE);
  if (short) {
    const t = textSearchWhere(f.q);
    add(t.sql, ...t.params);
  }
  if (f.categoryId) {
    add(
      `EXISTS (SELECT 1 FROM WorkCategory wc WHERE wc.workId = w.workId
                  AND wc.categoryId IN (SELECT categoryId FROM Category WHERE categoryId = ? OR parentId = ?))`,
      f.categoryId,
      f.categoryId,
    );
  }
  if (f.publisherId) add('e.publisherId = ?', f.publisherId);
  if (f.seriesId) add('w.seriesId = ?', f.seriesId);
  if (f.promotionId) add('e.salePromotionId = ?', f.promotionId);
  if (f.authorId) add('EXISTS (SELECT 1 FROM WorkAuthor wa WHERE wa.workId = w.workId AND wa.authorId = ?)', f.authorId);
  if (f.title) add('w.title = ?', f.title);
  if (f.translator)
    add(
      'EXISTS (SELECT 1 FROM EditionTranslator et JOIN Author ta ON ta.authorId = et.authorId WHERE et.editionId = e.editionId AND ta.name = ?)',
      f.translator,
    );
  if (f.translatorId) add('EXISTS (SELECT 1 FROM EditionTranslator et WHERE et.editionId = e.editionId AND et.authorId = ?)', f.translatorId);
  if (f.shelfId) add('e.shelfId = ?', f.shelfId);
  if (f.inStock) add('EXISTS (SELECT 1 FROM Inventory iv WHERE iv.editionId = e.editionId AND iv.qtyAvailable > 0)');
  if (f.format) add('e.format = ?', f.format);
  if (f.language) add(`${LANG_SQL} = ?`, f.language);
  if (f.foreign) add(`${LANG_SQL} <> 'vi'`);
  if (f.condition) add('e.conditionType = ?', f.condition);
  if (f.tag) add('EXISTS (SELECT 1 FROM WorkTag wt WHERE wt.workId = w.workId AND wt.tag = ?)', f.tag);
  if (f.age != null)
    add('((w.ageMin IS NOT NULL OR w.ageMax IS NOT NULL) AND (w.ageMin IS NULL OR w.ageMin <= ?) AND (w.ageMax IS NULL OR w.ageMax >= ?))', f.age, f.age);
  if (f.onSale) add('e.salePrice IS NOT NULL AND e.salePrice < e.listPrice');
  if (f.minPrice != null) add(`${PRICE_SQL} >= ?`, f.minPrice);
  if (f.maxPrice != null) add(`${PRICE_SQL} <= ?`, f.maxPrice);
  return {
    whereSql: where.join(' AND ') || '1=1',
    params,
    hint: text ? '/*+ JOIN_ORDER(h, e) */' : '',
    joinSql: text?.sql ?? '',
    joinParams: text?.params ?? [],
  };
}

const LANG_SQL = "COALESCE(NULLIF(LOWER(TRIM(w.language)), ''), 'vi')";

const needsSold = (f) => f.sort === 'bestseller' || f.sort === 'discount' || f.trending;

const findListRows = async ({ whereSql, params, hint, joinSql, joinParams }, f) => {
  const sold = needsSold(f);
  const { order, cols = '', join = '' } = SORTS[f.sort || 'newest'];
  const picked = await query(
    `WITH pick AS (
       SELECT ${hint} e.editionId, w.workId, w.createdAt AS workCreatedAt, ${PRICE_SQL} AS price${cols},
              ${sold ? 'SUM(COALESCE(bs.sold, 0)) OVER (PARTITION BY w.workId)' : '0'} AS workSold,
              ROW_NUMBER() OVER (PARTITION BY w.workId ORDER BY (e.conditionType = 'USED'), ${PRICE_SQL}, e.editionId) AS rn
         FROM Edition e
         JOIN Work w ON w.workId = e.workId
         ${joinSql}
         ${join}
         ${sold ? `LEFT JOIN ${soldByEdition(30)} bs ON bs.editionId = e.editionId` : ''}
        WHERE ${whereSql})
     SELECT editionId FROM pick WHERE rn = 1 ${f.trending ? 'AND workSold > 0' : ''} ORDER BY ${order} LIMIT ? OFFSET ?`,
    [...joinParams, ...params, ...limitOffset(f.page, PAGE_SIZE.DEFAULT)],
  );
  if (!picked.length) return [];
  const ids = picked.map((r) => r.editionId);
  const rows = await query(
    `SELECT w.workId, w.title, w.subtitle, w.slug, e.editionId, e.format, e.businessStatus, ${COVER_SQL} AS coverImageUrl, e.listPrice, e.salePrice, e.conditionType, e.conditionNote,
            ${PRICE_SQL} AS price, s.shelfId, s.code AS shelfCode, s.zone AS shelfZone, s.floor AS shelfFloor, e.shelfTier, e.shelfSlot, ${AVAILABLE_SQL} AS qtyAvailable
       FROM Edition e
       JOIN Work w ON w.workId = e.workId
       LEFT JOIN Inventory i ON i.editionId = e.editionId
       LEFT JOIN Shelf s ON s.shelfId = e.shelfId
      WHERE e.editionId IN (?)`,
    [ids],
  );
  const byId = new Map(rows.map((r) => [r.editionId, r]));
  return ids.map((id) => byId.get(id));
};

async function countWorks({ whereSql, params, hint, joinSql, joinParams }) {
  const [{ total }] = await query(
    `SELECT ${hint} COUNT(DISTINCT w.workId) AS total FROM Edition e JOIN Work w ON w.workId = e.workId ${joinSql} WHERE ${whereSql}`,
    [...joinParams, ...params],
  );
  return total;
}

async function authorsByWork(workIds) {
  const map = new Map();
  if (!workIds.length) return map;
  const rows = await query(
    `SELECT wa.workId, a.name FROM WorkAuthor wa JOIN Author a ON a.authorId = wa.authorId WHERE wa.workId IN (?) ORDER BY wa.sortOrder, a.name`,
    [workIds],
  );
  for (const a of rows) {
    const cur = map.get(a.workId) || [];
    if (!cur.includes(a.name)) map.set(a.workId, [...cur, a.name]);
  }
  return map;
}

const toListItem = (r, authors) => ({
  workId: r.workId,
  slug: r.slug,
  title: r.title,
  subtitle: r.subtitle,
  authors: authors.get(r.workId) || [],
  editionId: r.editionId,
  format: r.format,
  businessStatus: r.businessStatus,
  coverImageUrl: r.coverImageUrl,
  listPrice: r.listPrice,
  salePrice: r.salePrice,
  price: r.price,
  condition: { type: r.conditionType, note: r.conditionNote },
  shelf: r.shelfId ? { shelfId: r.shelfId, code: r.shelfCode, zone: r.shelfZone, floor: r.shelfFloor, tier: r.shelfTier, slot: r.shelfSlot } : null,
  inStock: r.qtyAvailable > 0,
});

export async function searchBooks(f) {
  if (f.minPrice != null && f.maxPrice != null && f.minPrice > f.maxPrice)
    throw badRequest('Giá thấp nhất không được lớn hơn giá cao nhất', 'INVALID_PRICE_RANGE');

  const flt = buildFilters(f);
  const [rows, total] = await Promise.all([findListRows(flt, f), countWorks(flt)]);
  const authors = await authorsByWork(rows.map((r) => r.workId));
  const items = rows.map((r) => toListItem(r, authors));

  let suggestions;
  if (!items.length && !f.noSuggest) {
    suggestions = (await searchBooks({ sort: 'bestseller', page: 1, noSuggest: true })).items.slice(0, 8);
  }
  return { ...paged(items, total, f.page, PAGE_SIZE.DEFAULT), ...(suggestions ? { suggestions } : {}) };
}

export async function suggestBooks(q, limit) {
  const { whereSql, params, hint, joinSql, joinParams } = buildFilters({ q });
  const rows = await query(
    `SELECT ${hint} w.workId, w.title, MIN(${PRICE_SQL}) AS price, ANY_VALUE(${COVER_SQL}) AS coverImageUrl
       FROM Edition e JOIN Work w ON w.workId = e.workId JOIN Publisher p ON p.publisherId = e.publisherId ${joinSql}
      WHERE ${whereSql} GROUP BY w.workId, w.title ORDER BY (w.searchText LIKE ?) DESC, w.title LIMIT ?`,
    [...joinParams, ...params, `${removeAccents(q).toLowerCase()}%`, limit],
  );
  const authors = await authorsByWork(rows.map((r) => r.workId));
  return rows.map((r) => ({ ...r, authors: authors.get(r.workId) || [] }));
}

const FACET_DEFS = {
  titles: { omit: 'title', value: 'w.title', label: 'w.title', joins: '', only: (f) => !!(f.q || f.title) },
  authors: {
    omit: 'authorId',
    value: 'a.authorId',
    label: 'a.name',
    joins: 'JOIN WorkAuthor wa ON wa.workId = w.workId JOIN Author a ON a.authorId = wa.authorId',
  },
  translators: {
    omit: 'translator',
    value: 'ta.name',
    label: 'ta.name',
    joins: 'JOIN EditionTranslator et ON et.editionId = e.editionId JOIN Author ta ON ta.authorId = et.authorId',
  },
  publishers: { omit: 'publisherId', value: 'p.publisherId', label: 'p.name', joins: '' },
  categories: {
    omit: 'categoryId',
    value: 'pc.categoryId',
    label: 'pc.name',
    joins:
      'JOIN WorkCategory wc ON wc.workId = w.workId JOIN Category c ON c.categoryId = wc.categoryId JOIN Category pc ON pc.categoryId = COALESCE(c.parentId, c.categoryId)',
  },
  languages: { omit: 'language', value: LANG_SQL, label: LANG_SQL, joins: '' },
  formats: { omit: 'format', value: 'e.format', label: 'e.format', joins: '' },
  shelves: {
    omit: 'shelfId',
    value: 's.shelfId',
    label: 's.code',
    select: 's.zone AS zone, s.floor AS floor',
    joins: 'JOIN Shelf s ON s.shelfId = e.shelfId',
    order: 's.floor, s.code',
  },
};

async function loadFacets(f) {
  const base = (omit) => buildFilters({ ...f, [omit]: undefined });
  const group = async (def) => {
    if (def.only && !def.only(f)) return [];
    const { whereSql, params, hint, joinSql, joinParams } = base(def.omit);
    const where = [whereSql, def.extra].filter(Boolean).join(' AND ') || '1=1';
    const rows = await query(
      `SELECT ${hint} ${def.value} AS value, ${def.label} AS label, ${def.select ? `${def.select}, ` : ''}COUNT(DISTINCT w.workId) AS count
         FROM Edition e JOIN Work w ON w.workId = e.workId JOIN Publisher p ON p.publisherId = e.publisherId ${joinSql} ${def.joins}
        WHERE ${where} GROUP BY ${def.value}, ${def.label}${def.select ? ', s.zone, s.floor' : ''}
        ORDER BY ${def.order ?? 'count DESC, label'} LIMIT 60`,
      [...joinParams, ...params],
    );
    return rows.map((r) => ({ ...r, count: Number(r.count) }));
  };
  const price = async () => {
    const { whereSql: w2, params: p2, hint, joinSql, joinParams } = buildFilters({ ...f, minPrice: undefined, maxPrice: undefined });
    const [r] = await query(
      `SELECT ${hint} MIN(${PRICE_SQL}) AS min, MAX(${PRICE_SQL}) AS max
         FROM Edition e JOIN Work w ON w.workId = e.workId JOIN Publisher p ON p.publisherId = e.publisherId ${joinSql} WHERE ${w2 || '1=1'}`,
      [...joinParams, ...p2],
    );
    return { min: r.min == null ? null : Number(r.min), max: r.max == null ? null : Number(r.max) };
  };
  const names = Object.keys(FACET_DEFS);
  const queue = new PQueue({ concurrency: 3 });
  const [lists, priceRange] = await Promise.all([Promise.all(names.map((n) => queue.add(() => group(FACET_DEFS[n])))), queue.add(price)]);
  return { ...Object.fromEntries(names.map((n, i) => [n, lists[i]])), price: priceRange };
}

export const getFacets = (f) => memo(`facets:${JSON.stringify(f)}`, MINUTE_MS, () => loadFacets(f), { wide: true });

export const listShelves = () => query('SELECT shelfId, code, zone, floor, tiers, slots FROM Shelf ORDER BY floor, code');

const RELATED_LIMIT = 8;
const relatedBy = (join, workId, exclude, limit) =>
  query(
    `SELECT w.workId, w.title, MIN(${PRICE_SQL}) AS price, ANY_VALUE(${COVER_SQL}) AS coverImageUrl
       FROM ${join} JOIN Work w ON w.workId = x.workId JOIN Edition e ON e.workId = w.workId AND e.businessStatus = 'ON_SALE'
      WHERE m.workId = ? AND w.workId NOT IN (?) GROUP BY w.workId, w.title ORDER BY w.createdAt DESC, w.workId LIMIT ?`,
    [workId, exclude, limit],
  );

async function relatedWorks(workId) {
  const byAuthor = await relatedBy('WorkAuthor m JOIN WorkAuthor x ON x.authorId = m.authorId', workId, [workId], RELATED_LIMIT);
  if (byAuthor.length >= RELATED_LIMIT) return byAuthor;
  const byCategory = await relatedBy(
    'WorkCategory m JOIN WorkCategory x ON x.categoryId = m.categoryId',
    workId,
    [workId, ...byAuthor.map((r) => r.workId)],
    RELATED_LIMIT - byAuthor.length,
  );
  return [...byAuthor, ...byCategory];
}

export async function getWorkDetail(workId, { admin = false } = {}) {
  const [work] = await query(
    'SELECT workId, slug, title, subtitle, originalTitle, description, language, seriesId, volumeNo, ageMin, ageMax, createdAt FROM Work WHERE workId = ?',
    [workId],
  );
  if (!work) throw notFound('Không tìm thấy sách');

  const editions = await query(
    `SELECT e.editionId, ${admin ? 'e.sku,' : ''} e.isbn, e.format, e.listPrice, e.salePrice, e.pageCount, e.publishedYear, ${COVER_SQL} AS coverImageUrl, e.businessStatus,
            e.weightGram, e.lengthMm, e.widthMm, e.heightMm, e.editionNo, e.replacedByEditionId, DATE_FORMAT(e.publishedDate, '%Y-%m-%d') AS publishedDate, ${admin ? 'e.vatRate,' : ''} e.expectedAt, e.conditionType, e.conditionNote, p.publisherId, p.name AS publisherName, ${AVAILABLE_SQL} AS qtyAvailable,
            s.shelfId, s.code AS shelfCode, s.zone AS shelfZone, s.floor AS shelfFloor, e.shelfTier, e.shelfSlot
       FROM Edition e JOIN Publisher p ON p.publisherId = e.publisherId LEFT JOIN Inventory i ON i.editionId = e.editionId LEFT JOIN Shelf s ON s.shelfId = e.shelfId
      WHERE e.workId = ? ${admin ? '' : "AND e.businessStatus IN ('ON_SALE','DISCONTINUED')"} ORDER BY e.listPrice`,
    [workId],
  );
  if (!editions.length) throw notFound('Không tìm thấy sách');

  const editionIds = editions.map((e) => e.editionId);
  const [maxPerLine, translators, tags, imageRows, supplierRows, authors, categories, rating, series, related] = await Promise.all([
    getInt('CART_MAX_QTY_PER_LINE'),
    translatorsOf(editionIds),
    tagsOf(workId),
    query('SELECT editionId, imageId, url, sortOrder FROM EditionImage WHERE editionId IN (?) ORDER BY sortOrder, createdAt', [editionIds]),
    query(
      `SELECT se.editionId, s.name FROM SupplierEdition se JOIN Supplier s ON s.supplierId = se.supplierId WHERE se.editionId IN (?) ORDER BY (s.status = 'ACTIVE') DESC, s.name`,
      [editionIds],
    ),
    query(
      'SELECT a.authorId, a.name, a.biography, wa.role FROM WorkAuthor wa JOIN Author a ON a.authorId = wa.authorId WHERE wa.workId = ? ORDER BY wa.sortOrder, a.name',
      [workId],
    ),
    query('SELECT c.categoryId, c.name FROM WorkCategory wc JOIN Category c ON c.categoryId = wc.categoryId WHERE wc.workId = ?', [workId]),
    query(
      `SELECT ROUND(AVG(r.rating), 1) AS average, COUNT(*) AS count FROM Review r JOIN Edition e ON e.editionId = r.editionId
            WHERE e.workId = ? AND r.status = 'VISIBLE'`,
      [workId],
    ),
    work.seriesId
      ? query(
          `SELECT w.workId, w.title, w.volumeNo FROM Work w WHERE w.seriesId = ? AND w.workId <> ?
                 AND EXISTS (SELECT 1 FROM Edition e WHERE e.workId = w.workId AND e.businessStatus IN ('ON_SALE','DISCONTINUED'))
                ORDER BY w.volumeNo`,
          [work.seriesId, workId],
        )
      : [],
    relatedWorks(workId),
  ]);
  const images = new Map(editionIds.map((id) => [id, []]));
  for (const { editionId, ...img } of imageRows) images.get(editionId).push(img);
  const supplierOf = new Map();
  for (const r of supplierRows) if (!supplierOf.has(r.editionId)) supplierOf.set(r.editionId, r.name);

  const ranks = await Promise.all(
    categories.map(async (c) => {
      const r = await rankings({ categoryId: c.categoryId, period: 'month', limit: 100 });
      const i = r.items.findIndex((x) => x.workId === workId);
      return i < 0 ? null : { rank: i + 1, category: c.name, period: 'month' };
    }),
  );
  const bestseller = ranks.filter(Boolean).sort((a, b) => a.rank - b.rank)[0] ?? null;

  return {
    ...work,
    bestseller,
    authors,
    tags,
    categories,
    rating: { average: rating[0].average, count: rating[0].count },
    editions: editions.map(({ qtyAvailable, businessStatus, shelfId, shelfCode, shelfZone, shelfFloor, shelfTier, shelfSlot, ...e }) => {
      const available = qtyAvailable > 0;
      return {
        ...e,
        translators: translators.get(e.editionId),
        supplierName: supplierOf.get(e.editionId) ?? null,
        images: images.get(e.editionId),
        isbn10: isbn13To10(e.isbn),
        isbnInternal: isInternalIsbn(e.isbn),
        expectedAt: e.expectedAt ? isoDate(e.expectedAt) : null,
        ...(admin ? { vatRate: e.vatRate == null ? null : Number(e.vatRate) } : {}),
        shelf: shelfId ? { shelfId, code: shelfCode, zone: shelfZone, floor: shelfFloor, tier: shelfTier, slot: shelfSlot } : null,
        maxQty: Math.max(0, Math.min(maxPerLine, qtyAvailable)),
        price: e.salePrice ?? e.listPrice,
        businessStatus,
        discontinued: businessStatus === BUSINESS_STATUS.DISCONTINUED,
        inStock: businessStatus === BUSINESS_STATUS.ON_SALE && available,
        canBuy: businessStatus === BUSINESS_STATUS.ON_SALE && available,
      };
    }),
    seriesVolumes: series,
    related,
  };
}

export async function getWorkIdBySlug(slug) {
  const [w] = await query('SELECT workId FROM Work WHERE slug = ? UNION ALL SELECT workId FROM WorkSlugAlias WHERE slug = ? LIMIT 1', [slug, slug]);
  if (!w) throw notFound('Không tìm thấy sách');
  return w.workId;
}

export const listCategories = () => query('SELECT categoryId, name, parentId, description FROM Category ORDER BY name');
