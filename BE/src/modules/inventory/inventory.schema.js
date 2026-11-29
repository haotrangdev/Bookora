import { z } from 'zod';
import { isoDateVN } from '../../utils/date.js';
import { uuid, realDate } from '../../utils/schemas.js';

export const date = realDate;
export const notFuture = (d) => d <= isoDateVN();
export const byEditionOrIsbn = (d) => !!(d.editionId || d.isbn || d.sku);
export const lineRef = { editionId: uuid.optional(), isbn: z.string().trim().min(10).max(20).optional(), sku: z.string().trim().min(1).max(20).optional() };
export const locRef = { locationId: uuid.optional(), locationCode: z.string().trim().min(1).max(30).optional() };
export const refMsg = { message: 'Cần editionId, isbn hoặc sku' };

export const costFields = {
  unitCost: z.number().min(0).max(1_000_000_000).optional(),
  discountPercent: z.number().min(0).max(100).optional(),
};
