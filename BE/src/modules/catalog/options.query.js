import { query } from '../../db.js';
import { getList, isOn } from '../../lib/params.js';
import { isoDate } from '../../utils/date.js';
import { notFound } from '../../utils/errors.js';
import { isbn13To10 } from '../../utils/text.js';
import { BUSINESS_STATUS } from '../../constants.js';
import { translatorsOf } from './translator.js';
import { AVAILABLE_SQL } from '../../utils/sql.js';

async function loadEditions(workId) {
  const rows = await query(
    `SELECT e.editionId, e.isbn, e.format, e.listPrice, e.salePrice, e.pageCount, e.publishedYear, e.editionNo, e.expectedAt, e.conditionType, e.conditionNote, e.businessStatus,
            p.publisherId, p.name AS publisherName, ${AVAILABLE_SQL} AS qtyAvailable
       FROM Edition e JOIN Publisher p ON p.publisherId = e.publisherId LEFT JOIN Inventory i ON i.editionId = e.editionId
      WHERE e.workId = ? AND e.businessStatus IN ('ON_SALE','DISCONTINUED') ORDER BY e.listPrice`,
    [workId],
  );
  if (!rows.length) throw notFound('Không tìm thấy sách');
  const translators = await translatorsOf(rows.map((r) => r.editionId));
  return rows.map((r) => ({ ...r, translators: translators.get(r.editionId) }));
}

export async function getOptions(workId) {
  const eds = await loadEditions(workId);
  const [minDays, maxDays] = (await getList('ETA_PAPER_DAYS')).map(Number);
  const paperEta = { minDays, maxDays };
  const preorderOn = await isOn('PREORDER_ENABLED');
  return eds.map((e) => {
    const sellable = e.businessStatus === BUSINESS_STATUS.ON_SALE;
    const inStock = e.qtyAvailable > 0;
    return {
      editionId: e.editionId,
      format: e.format,
      condition: { type: e.conditionType, note: e.conditionNote },
      listPrice: Number(e.listPrice),
      price: Number(e.salePrice ?? e.listPrice),
      buy: {
        available: sellable && inStock,
        inStock,
        eta: paperEta,
        preorder: preorderOn && sellable && !inStock,
        expectedAt: e.expectedAt ? isoDate(e.expectedAt) : null,
      },
    };
  });
}

export async function compareEditions(workId) {
  return (await loadEditions(workId)).map((e) => ({
    editionId: e.editionId,
    isbn: e.isbn,
    isbn10: isbn13To10(e.isbn),
    format: e.format,
    condition: { type: e.conditionType, note: e.conditionNote },
    publisherId: e.publisherId,
    publisherName: e.publisherName,
    publishedYear: e.publishedYear,
    editionNo: e.editionNo,
    translators: e.translators,
    pageCount: e.pageCount,
    listPrice: Number(e.listPrice),
    price: Number(e.salePrice ?? e.listPrice),
    discontinued: e.businessStatus === BUSINESS_STATUS.DISCONTINUED,
  }));
}
