import { query, withTx } from '../../db.js';
import { audit } from '../../lib/audit.js';
import { uuid } from '../../utils/security.js';
import { conflict, notFound } from '../../utils/errors.js';
import { getSite } from './content.query.js';

const TYPES = {
  page: { table: 'ContentPage', id: 'pageId', entity: 'CONTENT_PAGE', cols: ['slug', 'title', 'kind', 'body', 'sortOrder', 'isPublished'] },
  banner: {
    table: 'Banner',
    id: 'bannerId',
    entity: 'BANNER',
    cols: ['title', 'imageUrl', 'linkUrl', 'position', 'sortOrder', 'startAt', 'endAt', 'isActive'],
  },
};
const SITE_COLS = [
  'sellerName',
  'taxCode',
  'businessAddress',
  'phone',
  'email',
  'businessLicense',
  'tradeNoticeUrl',
  'complaintEmail',
  'complaintPhone',
  'complaintResponseDays',
];
const pick = (cols, d) => cols.filter((c) => d[c] !== undefined);
const row = async (t, id, conn) => (await query(`SELECT * FROM ${t.table} WHERE ${t.id} = ?`, [id], conn))[0];

const guardSlug = (e) => {
  if (e.code === 'ER_DUP_ENTRY') throw conflict('Slug đã được dùng', 'PAGE_SLUG_TAKEN');
  throw e;
};

export async function create(kind, actor, d) {
  const t = TYPES[kind];
  const id = uuid();
  const cols = pick(t.cols, d);
  try {
    await withTx(async (conn) => {
      await query(`INSERT INTO ${t.table} (${t.id}, ${cols.join(', ')}) VALUES (?${', ?'.repeat(cols.length)})`, [id, ...cols.map((c) => d[c])], conn);
      await audit(conn, { actorId: actor.accountId, action: 'CREATE', entityType: t.entity, entityId: id, newValue: d });
    });
  } catch (e) {
    guardSlug(e);
  }
  return row(t, id);
}

export async function update(kind, actor, id, d) {
  const t = TYPES[kind];
  const cols = pick(t.cols, d);
  try {
    return await withTx(async (conn) => {
      const cur = await row(t, id, conn);
      if (!cur) throw notFound('Không tìm thấy nội dung', 'CONTENT_NOT_FOUND');
      if (cols.length) await query(`UPDATE ${t.table} SET ${cols.map((c) => `${c} = ?`).join(', ')} WHERE ${t.id} = ?`, [...cols.map((c) => d[c]), id], conn);
      await audit(conn, { actorId: actor.accountId, action: 'UPDATE', entityType: t.entity, entityId: id, oldValue: cur, newValue: d });
      return row(t, id, conn);
    });
  } catch (e) {
    guardSlug(e);
  }
}

export async function remove(kind, actor, id) {
  const t = TYPES[kind];
  return withTx(async (conn) => {
    const cur = await row(t, id, conn);
    if (!cur) throw notFound('Không tìm thấy nội dung', 'CONTENT_NOT_FOUND');
    await query(`DELETE FROM ${t.table} WHERE ${t.id} = ?`, [id], conn);
    await audit(conn, { actorId: actor.accountId, action: 'DELETE', entityType: t.entity, entityId: id, oldValue: cur });
    return { removed: true };
  });
}

export async function updateSite(actor, d) {
  const cols = pick(SITE_COLS, d);
  await withTx(async (conn) => {
    const [cur] = await query('SELECT * FROM SiteInfo WHERE siteId = 1 FOR UPDATE', [], conn);
    if (cols.length)
      await query(
        `UPDATE SiteInfo SET ${cols.map((c) => `${c} = ?`).join(', ')} WHERE siteId = 1`,
        cols.map((c) => d[c]),
        conn,
      );
    await audit(conn, { actorId: actor.accountId, action: 'UPDATE', entityType: 'SITE_INFO', oldValue: cur, newValue: d });
  });
  return getSite();
}
