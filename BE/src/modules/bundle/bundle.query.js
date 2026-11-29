import { pool, query } from '../../db.js';
import { notFound } from '../../utils/errors.js';
import { AVAILABLE_SQL, COVER_SQL, PRICE_SQL, windowSql } from '../../utils/sql.js';

const live = `b.status = 'ACTIVE' AND ${windowSql('b.')}`;

async function attachItems(bundles, conn = pool) {
  if (!bundles.length) return [];
  const rows = await query(
    `SELECT bi.bundleId, bi.quantity, e.editionId, e.format, e.listPrice, ${PRICE_SQL} AS price, w.workId, w.title,
            ${COVER_SQL} AS coverImageUrl, ${AVAILABLE_SQL} AS qtyAvailable
       FROM BundleItem bi JOIN Edition e ON e.editionId = bi.editionId JOIN Work w ON w.workId = e.workId LEFT JOIN Inventory i ON i.editionId = e.editionId
      WHERE bi.bundleId IN (?) AND e.businessStatus = 'ON_SALE' ORDER BY w.title`,
    [bundles.map((b) => b.bundleId)],
    conn,
  );
  const counts = new Map(
    (await query('SELECT bundleId, COUNT(*) AS n FROM BundleItem WHERE bundleId IN (?) GROUP BY bundleId', [bundles.map((b) => b.bundleId)], conn)).map((r) => [
      r.bundleId,
      r.n,
    ]),
  );
  return bundles
    .map((b) => {
      const items = rows
        .filter((r) => r.bundleId === b.bundleId)
        .map((r) => ({
          editionId: r.editionId,
          workId: r.workId,
          title: r.title,
          coverImageUrl: r.coverImageUrl,
          quantity: r.quantity,
          listPrice: Number(r.listPrice),
          price: Number(r.price),
          qtyAvailable: Number(r.qtyAvailable),
        }));
      const regularPrice = items.reduce((s, i) => s + i.price * i.quantity, 0);
      const listTotal = items.reduce((s, i) => s + i.listPrice * i.quantity, 0);
      const bundlePrice = Number(b.bundlePrice);
      const maxSets = Math.min(...items.map((i) => Math.floor(i.qtyAvailable / i.quantity)));
      return {
        bundleId: b.bundleId,
        name: b.name,
        description: b.description,
        status: b.status,
        startAt: b.startAt,
        endAt: b.endAt,
        bundlePrice,
        regularPrice,
        listTotal,
        saving: Math.max(0, regularPrice - bundlePrice),
        complete: items.length === counts.get(b.bundleId),
        inStock: maxSets > 0,
        maxSets,
        items,
      };
    })
    .filter((b) => b.complete && b.items.length >= 2);
}

export const listActive = async ({ workId } = {}) =>
  attachItems(
    await query(
      `SELECT b.* FROM Bundle b WHERE ${live} ${workId ? 'AND EXISTS (SELECT 1 FROM BundleItem bi JOIN Edition e ON e.editionId = bi.editionId WHERE bi.bundleId = b.bundleId AND e.workId = ?)' : ''} ORDER BY b.createdAt DESC LIMIT 50`,
      workId ? [workId] : [],
    ),
  );

export async function getBundle(bundleId, { onlyLive = true } = {}) {
  const [b] = await query(`SELECT b.* FROM Bundle b WHERE b.bundleId = ? ${onlyLive ? `AND ${live}` : ''}`, [bundleId]);
  const [out] = b ? await attachItems([b]) : [];
  if (!out) throw notFound('Combo không tồn tại hoặc đã kết thúc', 'BUNDLE_NOT_FOUND');
  return out;
}

export const listAll = async () => attachItems(await query('SELECT b.* FROM Bundle b ORDER BY b.createdAt DESC LIMIT 200'));

export async function loadLiveBundles(conn = pool) {
  const full = await attachItems(await query(`SELECT b.* FROM Bundle b WHERE ${live}`, [], conn), conn);
  return full.map((b) => ({
    bundleId: b.bundleId,
    name: b.name,
    bundlePrice: b.bundlePrice,
    items: b.items.map((i) => ({ editionId: i.editionId, quantity: i.quantity })),
  }));
}
