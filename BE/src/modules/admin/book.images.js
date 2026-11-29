import sharp from 'sharp';
import { query, withTx } from '../../db.js';
import { audit } from '../../lib/audit.js';
import { logger } from '../../lib/logger.js';
import { put, remove, publicUrl } from '../../lib/storage.js';
import { uuid } from '../../utils/security.js';
import { conflict, notFound, unprocessable } from '../../utils/errors.js';

const MAX_IMAGES = 10;
const key = (editionId, imageId) => `covers/${editionId}/${imageId}.webp`;

export const listImages = (editionId, conn) =>
  query('SELECT imageId, url, sortOrder FROM EditionImage WHERE editionId = ? ORDER BY sortOrder, createdAt', [editionId], conn);

export async function addImage(actor, editionId, buffer) {
  const [e] = await query('SELECT editionId FROM Edition WHERE editionId = ?', [editionId]);
  if (!e) throw notFound('Không tìm thấy ấn bản');
  const [{ n, top }] = await query('SELECT COUNT(*) AS n, COALESCE(MAX(sortOrder), -1) AS top FROM EditionImage WHERE editionId = ?', [editionId]);
  if (n >= MAX_IMAGES) throw conflict(`Mỗi ấn bản tối đa ${MAX_IMAGES} ảnh phụ`, 'IMAGE_LIMIT');
  let meta;
  try {
    meta = await sharp(buffer).metadata();
  } catch {
    throw unprocessable('Tệp không phải hình ảnh hợp lệ', 'INVALID_IMAGE');
  }
  if (!['jpeg', 'png', 'webp'].includes(meta.format)) throw unprocessable('Chỉ chấp nhận ảnh JPG, PNG hoặc WebP', 'INVALID_IMAGE');
  const imageId = uuid();
  await put(
    key(editionId, imageId),
    await sharp(buffer).rotate().resize({ width: 1200, withoutEnlargement: true }).webp({ quality: 85 }).toBuffer(),
    'image/webp',
  );
  const url = publicUrl(key(editionId, imageId));
  await withTx(async (conn) => {
    await query('INSERT INTO EditionImage (imageId, editionId, url, sortOrder) VALUES (?,?,?,?)', [imageId, editionId, url, top + 1], conn);
    await audit(conn, { actorId: actor.accountId, action: 'ADD_IMAGE', entityType: 'EDITION', entityId: editionId, newValue: { imageId, url } });
  });
  return { imageId, url, sortOrder: top + 1 };
}

export async function deleteImage(actor, editionId, imageId) {
  await withTx(async (conn) => {
    const [img] = await query('SELECT imageId, url FROM EditionImage WHERE imageId = ? AND editionId = ? FOR UPDATE', [imageId, editionId], conn);
    if (!img) throw notFound('Không tìm thấy ảnh');
    await query('DELETE FROM EditionImage WHERE imageId = ?', [imageId], conn);
    await audit(conn, { actorId: actor.accountId, action: 'DELETE_IMAGE', entityType: 'EDITION', entityId: editionId, oldValue: img });
  });
  await remove(key(editionId, imageId)).catch((err) => logger.warn({ err, editionId, imageId }, 'không xóa được file ảnh'));
  return { deleted: true };
}

export async function reorderImages(actor, editionId, imageIds) {
  return withTx(async (conn) => {
    const cur = await listImages(editionId, conn);
    if (cur.length !== imageIds.length || !cur.every((i) => imageIds.includes(i.imageId)) || new Set(imageIds).size !== imageIds.length)
      throw unprocessable('Danh sách ảnh phải gồm đúng các ảnh hiện có', 'IMAGE_SET_MISMATCH');
    for (const [i, id] of imageIds.entries()) await query('UPDATE EditionImage SET sortOrder = ? WHERE imageId = ?', [i, id], conn);
    await audit(conn, {
      actorId: actor.accountId,
      action: 'REORDER_IMAGES',
      entityType: 'EDITION',
      entityId: editionId,
      oldValue: cur.map((i) => i.imageId),
      newValue: imageIds,
    });
    return listImages(editionId, conn);
  });
}
