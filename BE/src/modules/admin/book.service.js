import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { config } from '../../config.js';
import { query, withTx } from '../../db.js';
import { audit } from '../../lib/audit.js';
import { put, publicUrl } from '../../lib/storage.js';
import { conflict, notFound, unprocessable } from '../../utils/errors.js';
import { INVALID_ISBN_MSG, isValidIsbn13, normalizeIsbn, normalizeSku, removeAccents } from '../../utils/text.js';
import { findOrCreate } from '../../utils/lookup.js';
import { setTranslators, translatorsOf } from '../catalog/translator.js';
import { setAuthors } from '../catalog/contributor.js';
import { setTags, tagsOf } from '../catalog/tags.js';

const COVER_DIR = path.join(config.uploadDir, 'covers');
const DEFAULT_COVER = path.join(COVER_DIR, 'default.webp');
const EDITION_FIELDS = [
  'format',
  'pageCount',
  'weightGram',
  'lengthMm',
  'widthMm',
  'heightMm',
  'publishedYear',
  'publishedDate',
  'editionNo',
  'vatRate',
  'replacedByEditionId',
  'expectedAt',
  'shelfId',
  'shelfTier',
  'shelfSlot',
];
const WORK_FIELDS = ['title', 'subtitle', 'originalTitle', 'description', 'language', 'seriesId', 'volumeNo', 'ageMin', 'ageMax'];

export async function ensureDefaultCover() {
  await fs.mkdir(COVER_DIR, { recursive: true });
  if (
    await fs.access(DEFAULT_COVER).then(
      () => true,
      () => false,
    )
  )
    return;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="560"><rect width="400" height="560" fill="#e5e7eb"/><rect x="40" y="40" width="320" height="480" fill="none" stroke="#9ca3af" stroke-width="6"/><text x="200" y="300" font-size="40" text-anchor="middle" fill="#6b7280" font-family="sans-serif">No cover</text></svg>`;
  await sharp(Buffer.from(svg)).webp().toFile(DEFAULT_COVER);
}

async function snapshot(conn, editionId) {
  const [e] = await query(
    `SELECT e.editionId, e.workId, e.isbn, e.sku, e.format, e.pageCount, e.weightGram, e.lengthMm, e.widthMm, e.heightMm, e.publishedYear, DATE_FORMAT(e.publishedDate, '%Y-%m-%d') AS publishedDate, e.editionNo, e.vatRate, e.replacedByEditionId, e.expectedAt, e.shelfId, e.shelfTier, e.shelfSlot, p.name AS publisher,
            w.title, w.subtitle, w.originalTitle, w.slug, w.ageMin, w.ageMax, w.description, w.language, w.seriesId, w.volumeNo
       FROM Edition e JOIN Work w ON w.workId = e.workId JOIN Publisher p ON p.publisherId = e.publisherId WHERE e.editionId = ?`,
    [editionId],
    conn,
  );
  if (!e) return null;
  e.authors = (
    await query(
      'SELECT a.name, wa.role FROM WorkAuthor wa JOIN Author a ON a.authorId = wa.authorId WHERE wa.workId = ? ORDER BY wa.sortOrder, a.name',
      [e.workId],
      conn,
    )
  ).map((r) => ({ name: r.name, role: r.role }));
  e.contributors = e.authors;
  e.authors = e.authors.map((a) => a.name);
  e.tags = await tagsOf(e.workId, conn);
  e.translators = (await translatorsOf([editionId], conn)).get(editionId).map((t) => t.name);
  e.categories = (
    await query('SELECT c.name FROM WorkCategory wc JOIN Category c ON c.categoryId = wc.categoryId WHERE wc.workId = ? ORDER BY c.name', [e.workId], conn)
  ).map((r) => r.name);
  return e;
}

async function validateShelf(conn, cur, d, editionId) {
  if (d.shelfId) {
    const [sh] = await query('SELECT shelfId FROM Shelf WHERE shelfId = ?', [d.shelfId], conn);
    if (!sh) throw notFound('Không tìm thấy kệ');
  }
  if (d.shelfId === null || (d.shelfId && d.shelfId !== cur.shelfId && d.shelfTier === undefined)) Object.assign(d, { shelfTier: null, shelfSlot: null });
  const shelfId = d.shelfId === undefined ? cur.shelfId : d.shelfId;
  const tier = d.shelfTier === undefined ? cur.shelfTier : d.shelfTier;
  const slot = d.shelfSlot === undefined ? cur.shelfSlot : d.shelfSlot;
  if ((tier == null) !== (slot == null)) throw unprocessable('Phải nhập cả tầng và ô', 'SHELF_POSITION_INCOMPLETE');
  if (tier == null) return;
  const [sh] = await query('SELECT tiers, slots FROM Shelf WHERE shelfId = ?', [shelfId], conn);
  if (!sh) throw unprocessable('Hãy chọn kệ trước khi nhập tầng và ô', 'SHELF_REQUIRED');
  if (tier > sh.tiers || slot > sh.slots) throw unprocessable(`Kệ này có ${sh.tiers} tầng, mỗi tầng ${sh.slots} ô`, 'SHELF_POSITION_OUT_OF_RANGE');
  const [taken] = await query(
    'SELECT editionId FROM Edition WHERE shelfId = ? AND shelfTier = ? AND shelfSlot = ? AND editionId <> ?',
    [shelfId, tier, slot, editionId],
    conn,
  );
  if (taken) throw conflict('Ô này đã có sách khác', 'SHELF_SLOT_TAKEN');
}

function assertAgeRange(before, d) {
  const lo = d.ageMin !== undefined ? d.ageMin : before.ageMin;
  const hi = d.ageMax !== undefined ? d.ageMax : before.ageMax;
  if (lo != null && hi != null && lo > hi) throw unprocessable('Tuổi tối thiểu không được lớn hơn tuổi tối đa', 'INVALID_AGE_RANGE');
}

async function assertReplacement(conn, cur, d, editionId) {
  if (!d.replacedByEditionId) return;
  const [nx] = await query('SELECT workId FROM Edition WHERE editionId = ?', [d.replacedByEditionId], conn);
  if (!nx) throw notFound('Không tìm thấy ấn bản thay thế');
  if (d.replacedByEditionId === editionId) throw unprocessable('Ấn bản không thể tự thay thế chính nó', 'REPLACED_BY_SELF');
  if (nx.workId !== cur.workId) throw unprocessable('Ấn bản thay thế phải cùng tác phẩm', 'REPLACED_BY_OTHER_WORK');
}

async function applySlug(conn, cur, d) {
  if (d.slug === undefined) return;
  const [dupSlug] = await query('SELECT workId FROM Work WHERE slug = ? AND workId <> ?', [d.slug, cur.workId], conn);
  if (dupSlug) throw conflict('Slug đã tồn tại', 'SLUG_TAKEN');
  await query('UPDATE Work SET slug = ? WHERE workId = ?', [d.slug, cur.workId], conn);
}

async function applyIsbn(conn, editionId, d) {
  if (d.isbn === undefined) return;
  const isbn = normalizeIsbn(d.isbn);
  if (!isValidIsbn13(isbn)) throw unprocessable(INVALID_ISBN_MSG, 'INVALID_ISBN');
  const [dup] = await query('SELECT editionId FROM Edition WHERE isbn = ? AND editionId <> ?', [isbn, editionId], conn);
  if (dup) throw conflict('ISBN đã tồn tại', 'ISBN_TAKEN');
  await query('UPDATE Edition SET isbn = ? WHERE editionId = ?', [isbn, editionId], conn);
}

async function applySku(conn, editionId, d) {
  if (d.sku === undefined) return;
  const sku = normalizeSku(d.sku);
  const [{ sku: currentSku }] = await query('SELECT sku FROM Edition WHERE editionId = ?', [editionId], conn);
  if (sku === currentSku) return;
  const [dup] = await query('SELECT editionId FROM Edition WHERE sku = ? AND editionId <> ?', [sku, editionId], conn);
  if (dup) throw conflict('SKU đã tồn tại', 'SKU_TAKEN');
  const [used] = await query('SELECT 1 FROM StockMovement WHERE editionId = ? LIMIT 1', [editionId], conn);
  if (used) throw conflict('Sách đã có phát sinh nhập/xuất kho, không đổi SKU được (tem và chứng từ đang dùng mã này)', 'SKU_IN_USE');
  await query('UPDATE Edition SET sku = ? WHERE editionId = ?', [sku, editionId], conn);
}

async function applyColumns(conn, d, { editionId, workId }) {
  const set = (table, idCol, id, fields) => {
    const cols = fields.filter((f) => d[f] !== undefined);
    return cols.length ? query(`UPDATE ${table} SET ${cols.map((c) => `${c} = ?`).join(', ')} WHERE ${idCol} = ?`, [...cols.map((c) => d[c]), id], conn) : null;
  };
  if (d.publisher)
    await query('UPDATE Edition SET publisherId = ? WHERE editionId = ?', [await findOrCreate(conn, 'Publisher', 'publisherId', d.publisher), editionId], conn);
  await set('Edition', 'editionId', editionId, EDITION_FIELDS);
  await set('Work', 'workId', workId, WORK_FIELDS);
}

async function applyRelations(conn, d, { editionId, workId }) {
  if (d.translators) await setTranslators(conn, editionId, d.translators);
  if (d.authors) await setAuthors(conn, workId, d.authors);
  if (d.tags) await setTags(conn, workId, d.tags);
  if (d.categories) {
    await query('DELETE FROM WorkCategory WHERE workId = ?', [workId], conn);
    for (const n of [...new Set(d.categories)])
      await query('INSERT INTO WorkCategory (workId, categoryId) VALUES (?,?)', [workId, await findOrCreate(conn, 'Category', 'categoryId', n)], conn);
  }
}

export async function updateBookDetails(actor, editionId, d) {
  return withTx(async (conn) => {
    const [cur] = await query('SELECT workId, format, shelfId, shelfTier, shelfSlot FROM Edition WHERE editionId = ? FOR UPDATE', [editionId], conn);
    if (!cur) throw notFound('Không tìm thấy ấn bản');
    await validateShelf(conn, cur, d, editionId);
    const before = await snapshot(conn, editionId);
    assertAgeRange(before, d);
    await assertReplacement(conn, cur, d, editionId);
    if (d.publishedDate) d.publishedYear = Number(d.publishedDate.slice(0, 4));
    await applySlug(conn, cur, d);
    await applyIsbn(conn, editionId, d);
    await applySku(conn, editionId, d);
    const ids = { editionId, workId: cur.workId };
    await applyColumns(conn, d, ids);
    await applyRelations(conn, d, ids);
    const after = await snapshot(conn, editionId);
    await query(
      'UPDATE Work SET searchText = ? WHERE workId = ?',
      [removeAccents(`${after.title} ${after.authors.join(' ')}`).toLowerCase(), cur.workId],
      conn,
    );
    await audit(conn, {
      actorId: actor.accountId,
      action: 'UPDATE_DETAILS',
      entityType: 'EDITION',
      entityId: editionId,
      oldValue: before,
      newValue: after,
      reason: d.reason ?? null,
    });
    return after;
  });
}

export async function saveCover(actor, editionId, buffer) {
  const [e] = await query('SELECT editionId FROM Edition WHERE editionId = ?', [editionId]);
  if (!e) throw notFound('Không tìm thấy ấn bản');
  let meta;
  try {
    meta = await sharp(buffer).metadata();
  } catch {
    throw unprocessable('Tệp không phải hình ảnh hợp lệ', 'INVALID_IMAGE');
  }
  if (!['jpeg', 'png', 'webp'].includes(meta.format)) throw unprocessable('Chỉ chấp nhận ảnh JPG, PNG hoặc WebP', 'INVALID_IMAGE');
  const img = (width, quality) => sharp(buffer).rotate().resize({ width, withoutEnlargement: true }).webp({ quality }).toBuffer();
  await put(`covers/${editionId}.webp`, await img(800, 85), 'image/webp');
  await put(`covers/${editionId}.thumb.webp`, await img(200, 80), 'image/webp');
  const url = `${publicUrl(`covers/${editionId}.webp`)}?v=${Date.now()}`;
  await withTx(async (conn) => {
    const [old] = await query('SELECT coverImageUrl FROM Edition WHERE editionId = ?', [editionId], conn);
    await query('UPDATE Edition SET coverImageUrl = ? WHERE editionId = ?', [url, editionId], conn);
    await audit(conn, {
      actorId: actor.accountId,
      action: 'UPDATE_COVER',
      entityType: 'EDITION',
      entityId: editionId,
      oldValue: { coverImageUrl: old.coverImageUrl },
      newValue: { coverImageUrl: url },
    });
  });
  return { editionId, coverImageUrl: url, thumbnailUrl: publicUrl(`covers/${editionId}.thumb.webp`) };
}
