import { query } from '../../db.js';
import { notFound } from '../../utils/errors.js';
import { windowSql } from '../../utils/sql.js';

const PAGE = 'pageId, slug, title, kind, sortOrder, isPublished, updatedAt';
const BANNER = 'bannerId, title, imageUrl, linkUrl, position, sortOrder, startAt, endAt, isActive';
const SITE =
  'sellerName, taxCode, businessAddress, phone, email, businessLicense, tradeNoticeUrl, complaintEmail, complaintPhone, complaintResponseDays, updatedAt';
const live = `isActive = 1 AND ${windowSql()}`;
const flags = (r) => ({
  ...r,
  ...(r.isPublished !== undefined && { isPublished: !!r.isPublished }),
  ...(r.isActive !== undefined && { isActive: !!r.isActive }),
});
const optional = (col, v) => (v ? [`AND ${col} = ?`, [v]] : ['', []]);

export async function listPages({ kind } = {}) {
  const [cond, params] = optional('kind', kind);
  return (await query(`SELECT ${PAGE} FROM ContentPage WHERE isPublished = 1 ${cond} ORDER BY sortOrder, title`, params)).map(flags);
}

export async function getPage(slug) {
  const [p] = await query(`SELECT ${PAGE}, body FROM ContentPage WHERE slug = ? AND isPublished = 1`, [slug]);
  if (!p) throw notFound('Không tìm thấy trang', 'PAGE_NOT_FOUND');
  return flags(p);
}

export async function listBanners({ position } = {}) {
  const [cond, params] = optional('position', position);
  return (await query(`SELECT ${BANNER} FROM Banner WHERE ${live} ${cond} ORDER BY sortOrder, createdAt`, params)).map(flags);
}

export const getSite = async () => (await query(`SELECT ${SITE} FROM SiteInfo WHERE siteId = 1`))[0];

export async function listAllPages() {
  return (await query(`SELECT ${PAGE}, body FROM ContentPage ORDER BY kind, sortOrder, title`)).map(flags);
}

export async function listAllBanners() {
  return (await query(`SELECT ${BANNER} FROM Banner ORDER BY position, sortOrder, createdAt`)).map(flags);
}
