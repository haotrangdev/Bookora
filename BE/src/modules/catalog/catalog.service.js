import { query, withTx } from '../../db.js';
import { audit } from '../../lib/audit.js';
import { conflict, notFound, unprocessable } from '../../utils/errors.js';
import { uuid } from '../../utils/security.js';
import { saveCover } from './book.service.js';
import { downloadCover } from './cover.download.js';
import { findOrCreate } from '../../utils/lookup.js';
import { setTranslators } from './translator.js';
import { normAuthors, setAuthors } from './contributor.js';
import { uniqueSlug } from './slug.js';
import { setTags } from './tags.js';
import { INVALID_ISBN_MSG, internalIsbn, isValidIsbn13, normalizeIsbn, normalizeSku, removeAccents } from '../../utils/text.js';
import { BUSINESS_STATUS } from '../../constants.js';

function assertSalePrice(d) {
  if (d.salePrice != null && d.salePrice >= d.listPrice) throw unprocessable('Giá khuyến mãi phải nhỏ hơn giá niêm yết', 'INVALID_SALE_PRICE');
}

async function allocateIsbn(conn, given) {
  if (given) {
    const [dup] = await query('SELECT editionId FROM Edition WHERE isbn = ?', [given], conn);
    if (dup) throw conflict('ISBN đã tồn tại', 'ISBN_TAKEN');
    return given;
  }
  let isbn;
  do isbn = internalIsbn();
  while ((await query('SELECT 1 FROM Edition WHERE isbn = ?', [isbn], conn)).length);
  return isbn;
}

async function allocateSku(conn, rawSku) {
  const sku = rawSku ? normalizeSku(rawSku) : null;
  if (sku && (await query('SELECT 1 FROM Edition WHERE sku = ?', [sku], conn)).length) throw conflict('SKU đã tồn tại', 'SKU_TAKEN');
  return sku;
}

async function createWork(conn, d) {
  const workId = uuid();
  const authors = normAuthors(d.authors);
  await query(
    `INSERT INTO Work (workId, title, subtitle, originalTitle, slug, description, language, seriesId, volumeNo, ageMin, ageMax, searchText) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
    [
      workId,
      d.title.trim(),
      d.subtitle ?? null,
      d.originalTitle ?? null,
      await uniqueSlug(conn, d.title),
      d.description ?? null,
      d.language ?? null,
      d.seriesId ?? null,
      d.volumeNo ?? null,
      d.ageMin ?? null,
      d.ageMax ?? null,
      removeAccents(`${d.title} ${authors.map((a) => a.name).join(' ')}`).toLowerCase(),
    ],
    conn,
  );
  await setAuthors(conn, workId, authors);
  await setTags(conn, workId, d.tags ?? []);
  for (const name of [...new Set(d.categories.map((c) => c.trim()).filter(Boolean))]) {
    const categoryId = await findOrCreate(conn, 'Category', 'categoryId', name);
    await query('INSERT IGNORE INTO WorkCategory (workId, categoryId) VALUES (?,?)', [workId, categoryId], conn);
  }
  return workId;
}

async function resolveWork(conn, d) {
  if (!d.workId) return createWork(conn, d);
  const [w] = await query('SELECT workId FROM Work WHERE workId = ?', [d.workId], conn);
  if (!w) throw notFound('Không tìm thấy tác phẩm', 'WORK_NOT_FOUND');
  return d.workId;
}

async function insertEdition(conn, { d, workId, publisherId, isbn, sku }) {
  const editionId = uuid();
  await query(
    `INSERT INTO Edition (editionId, workId, publisherId, isbn, sku, format, listPrice, salePrice, pageCount, weightGram,
                            lengthMm, widthMm, heightMm, coverImageUrl, businessStatus, publishedYear, publishedDate, editionNo, vatRate)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    [
      editionId,
      workId,
      publisherId,
      isbn,
      sku,
      d.format,
      d.listPrice,
      d.salePrice ?? null,
      d.pageCount ?? null,
      d.weightGram,
      d.lengthMm ?? null,
      d.widthMm ?? null,
      d.heightMm ?? null,
      d.coverImageUrl ?? null,
      d.businessStatus,
      d.publishedDate ? Number(d.publishedDate.slice(0, 4)) : (d.publishedYear ?? null),
      d.publishedDate ?? null,
      d.editionNo ?? null,
      d.vatRate ?? null,
    ],
    conn,
  );
  await setTranslators(conn, editionId, d.translators);
  await query('INSERT INTO Inventory (editionId) VALUES (?)', [editionId], conn);
  return editionId;
}

export async function createEdition(actor, d) {
  const given = d.isbn ? normalizeIsbn(d.isbn) : null;
  if (given && !isValidIsbn13(given)) throw unprocessable(INVALID_ISBN_MSG, 'INVALID_ISBN');
  assertSalePrice(d);

  const created = await withTx(async (conn) => {
    const isbn = await allocateIsbn(conn, given);
    const sku = await allocateSku(conn, d.sku);
    const publisherId = await findOrCreate(conn, 'Publisher', 'publisherId', d.publisher.trim());
    const workId = await resolveWork(conn, d);
    const editionId = await insertEdition(conn, { d, workId, publisherId, isbn, sku });
    const [{ sku: finalSku }] = await query('SELECT sku FROM Edition WHERE editionId = ?', [editionId], conn);
    await audit(conn, {
      actorId: actor.accountId,
      action: 'CREATE',
      entityType: 'EDITION',
      entityId: editionId,
      newValue: { isbn, sku: finalSku, listPrice: d.listPrice, businessStatus: d.businessStatus },
    });
    return { editionId, workId, isbn, sku: finalSku };
  });
  return { ...created, coverImported: await importCover(actor, created.editionId, d.coverImageUrl) };
}

export async function createUsedEdition(actor, sourceId, d) {
  assertSalePrice(d);
  return withTx(async (conn) => {
    const [src] = await query('SELECT * FROM Edition WHERE editionId = ? FOR UPDATE', [sourceId], conn);
    if (!src) throw notFound('Không tìm thấy ấn bản', 'EDITION_NOT_FOUND');
    if (src.conditionType === 'USED') throw unprocessable('Hãy chọn ấn bản mới làm gốc', 'USED_SOURCE_MUST_BE_NEW');
    const editionId = uuid();
    for (let attempt = 0; ; attempt++) {
      try {
        await query(
          `INSERT INTO Edition (editionId, workId, publisherId, isbn, format, listPrice, salePrice, pageCount, weightGram, lengthMm, widthMm, heightMm,
                                coverImageUrl, businessStatus, publishedYear, shelfId, conditionType, conditionNote)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?, 'ON_SALE', ?,?, 'USED', ?)`,
          [
            editionId,
            src.workId,
            src.publisherId,
            internalIsbn(),
            src.format,
            d.listPrice,
            d.salePrice ?? null,
            src.pageCount,
            src.weightGram,
            src.lengthMm,
            src.widthMm,
            src.heightMm,
            src.coverImageUrl,
            src.publishedYear,
            d.shelfId ?? src.shelfId,
            d.conditionNote,
          ],
          conn,
        );
        break;
      } catch (e) {
        if (e.code === 'ER_DUP_ENTRY' && /uq_edition_isbn/.test(e.message) && attempt < 4) continue;
        throw e;
      }
    }
    await query('INSERT INTO Inventory (editionId) VALUES (?)', [editionId], conn);
    await query(
      'INSERT INTO EditionTranslator (editionId, authorId, sortOrder) SELECT ?, authorId, sortOrder FROM EditionTranslator WHERE editionId = ?',
      [editionId, sourceId],
      conn,
    );
    const [{ isbn, sku }] = await query('SELECT isbn, sku FROM Edition WHERE editionId = ?', [editionId], conn);
    await audit(conn, {
      actorId: actor.accountId,
      action: 'CREATE',
      entityType: 'EDITION',
      entityId: editionId,
      newValue: { usedFrom: sourceId, isbn, sku, ...d },
    });
    return { editionId, workId: src.workId, isbn, sku };
  });
}

export async function createShelf(actor, d) {
  return withTx(async (conn) => {
    const [dup] = await query('SELECT shelfId FROM Shelf WHERE code = ?', [d.code], conn);
    if (dup) throw conflict('Mã kệ đã tồn tại', 'SHELF_CODE_TAKEN');
    const shelfId = uuid();
    await query(
      'INSERT INTO Shelf (shelfId, code, zone, floor, tiers, slots) VALUES (?,?,?,?,?,?)',
      [shelfId, d.code, d.zone, d.floor, d.tiers, d.slots],
      conn,
    );
    await audit(conn, { actorId: actor.accountId, action: 'CREATE', entityType: 'SHELF', entityId: shelfId, newValue: d });
    return { shelfId, ...d };
  });
}

async function importCover(actor, editionId, url) {
  const buf = url && (await downloadCover(url));
  if (!buf) return false;
  try {
    await saveCover(actor, editionId, buf);
    return true;
  } catch {
    return false;
  }
}

export async function updateEdition(actor, editionId, patch, reason) {
  return withTx(async (conn) => {
    const [cur] = await query(
      'SELECT listPrice, salePrice, salePromotionId, costPrice, businessStatus, recalledAt, itemType FROM Edition WHERE editionId = ? FOR UPDATE',
      [editionId],
      conn,
    );
    if (!cur) throw notFound('Không tìm thấy ấn bản');
    if (cur.recalledAt && patch.businessStatus === BUSINESS_STATUS.ON_SALE)
      throw conflict('Ấn bản đang bị thu hồi, hãy gỡ thu hồi trước khi mở bán', 'EDITION_RECALLED');
    if (cur.itemType === 'GIFT' && patch.businessStatus === BUSINESS_STATUS.ON_SALE) throw unprocessable('Quà tặng không bán lẻ', 'GIFT_NOT_FOR_SALE');
    const { salePromotionId: curPromo, recalledAt: _r, itemType: _t, ...curPrices } = cur;
    const next = { ...curPrices, ...Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined)) };
    let salePromotionId = curPromo;
    if (patch.salePrice !== undefined) salePromotionId = null;
    else if (curPromo && patch.listPrice !== undefined && patch.listPrice !== cur.listPrice) {
      next.salePrice = null;
      salePromotionId = null;
    }
    assertSalePrice(next);
    await query(
      'UPDATE Edition SET listPrice=?, salePrice=?, salePromotionId=?, businessStatus=?, onSaleAt=IF(?, NOW(), onSaleAt) WHERE editionId=?',
      [
        next.listPrice,
        next.salePrice,
        salePromotionId,
        next.businessStatus,
        next.businessStatus === BUSINESS_STATUS.ON_SALE && cur.businessStatus !== BUSINESS_STATUS.ON_SALE,
        editionId,
      ],
      conn,
    );
    await audit(conn, {
      actorId: actor.accountId,
      action: 'UPDATE',
      entityType: 'EDITION',
      entityId: editionId,
      oldValue: { listPrice: cur.listPrice, salePrice: cur.salePrice, businessStatus: cur.businessStatus },
      newValue: { listPrice: next.listPrice, salePrice: next.salePrice, businessStatus: next.businessStatus },
      reason,
    });
    const warnings = [];
    if (cur.costPrice > 0 && (next.salePrice ?? next.listPrice) < cur.costPrice) warnings.push('Giá bán thấp hơn giá vốn bình quân');
    return { editionId, ...next, warnings };
  });
}
