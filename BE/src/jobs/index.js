import PQueue from 'p-queue';
import { withNamedLock } from '../db.js';
import { config } from '../config.js';
import { DAY_MS, HOUR_MS, MINUTE_MS } from '../utils/date.js';
import { processOutbox } from '../lib/mailer.js';
import { cleanupLogs } from './cleanup.js';
import { cleanupAuth } from '../modules/auth/index.js';
import { cleanupNotifications } from '../modules/notification/index.js';
import { cleanupCarts, remindAbandonedCarts } from '../modules/cart/index.js';
import { syncGhnCatalog } from '../modules/geo/index.js';
import { applyPromotions } from '../modules/promotion/index.js';
import { expireDiscountCodes, issueBirthdayCodes } from '../modules/discount/index.js';
import { expireUnpaidOrders, cancelExpiredPickups } from '../modules/order/index.js';
import { retryPendingShipments, syncShipments, flagReturnedAwaitingReceipt } from '../modules/shipment/index.js';
import { runInventoryJobs } from '../modules/inventory/index.js';
import { expireReturns, retryPendingPickups } from '../modules/returns/index.js';
import { remindSupplierDebts } from '../modules/supplier/index.js';
import { reconcileDaily } from '../modules/reconcile/index.js';
import { autoCloseExceptions } from '../modules/exception/index.js';
import { notifyNewEditions } from '../modules/follow/index.js';
import { refreshEditionSold } from '../modules/catalog/index.js';
import { notifyPreorders } from '../modules/preorder/index.js';
import { reviewRisk } from '../modules/admin/index.js';
import { remindReviews } from '../modules/review/index.js';
import { flagOverdueTickets } from '../modules/support/index.js';
import { logger } from '../lib/logger.js';

const ghn = !!config.ghn.token;

const allJobs = [
  ['outbox', 15_000, processOutbox],
  ['cleanup-logs', HOUR_MS, cleanupLogs],
  ['cleanup-auth', HOUR_MS, cleanupAuth],
  ['cleanup-notifications', HOUR_MS, cleanupNotifications],
  ['cleanup-carts', HOUR_MS, cleanupCarts],
  ['abandoned-cart-remind', 10 * MINUTE_MS, remindAbandonedCarts],
  ['ghn-catalog', DAY_MS, syncGhnCatalog, ghn],
  ['promotions', MINUTE_MS, applyPromotions],
  ['discount-expire', MINUTE_MS, expireDiscountCodes],
  ['birthday-codes', HOUR_MS, issueBirthdayCodes],
  ['expire-orders', MINUTE_MS, expireUnpaidOrders],
  ['pickup-expire', HOUR_MS, cancelExpiredPickups],
  ['shipments-retry', MINUTE_MS, retryPendingShipments, ghn && config.ghn.autoCreate],
  ['shipments-sync', 5 * MINUTE_MS, syncShipments, ghn],
  ['returned-flag', HOUR_MS, flagReturnedAwaitingReceipt],
  ['inventory', HOUR_MS, runInventoryJobs],
  ['returns-expire', HOUR_MS, expireReturns],
  ['return-pickups-retry', MINUTE_MS, retryPendingPickups, ghn && config.ghn.autoCreate],
  ['risk-review', HOUR_MS, reviewRisk],
  ['review-remind', 10 * MINUTE_MS, remindReviews],
  ['ticket-overdue', HOUR_MS, flagOverdueTickets],
  ['supplier-debt-remind', HOUR_MS, remindSupplierDebts],
  ['reconcile-daily', 10 * MINUTE_MS, reconcileDaily],
  ['exception-autoclose', HOUR_MS, autoCloseExceptions],
  ['follow-new-editions', 10 * MINUTE_MS, notifyNewEditions],
  ['preorder-notify', 10 * MINUTE_MS, notifyPreorders],
  ['edition-sold', 5 * MINUTE_MS, refreshEditionSold],
].map(([name, every, run, enabled = true]) => ({ name, every, run, enabled }));

export async function runJob(j) {
  const startedAt = Date.now();
  const ran = await withNamedLock(`bookora:job:${j.name}`, async () => {
    try {
      await j.run();
    } finally {
      const ms = Date.now() - startedAt;
      if (ms > 60_000) logger.warn({ scope: `job:${j.name}`, ms }, 'job chạy lâu');
    }
    return true;
  });
  return ran ?? false;
}

export function startJobs() {
  const queue = new PQueue({ concurrency: 3 });
  const pending = new Set();
  const fire = (j) => {
    if (pending.has(j.name)) return;
    pending.add(j.name);
    queue
      .add(() => runJob(j))
      .catch((e) => logger.error({ err: e, scope: `job:${j.name}` }, 'job lỗi'))
      .finally(() => pending.delete(j.name));
  };
  const active = allJobs.filter((j) => j.enabled);
  const timers = active.map((j) => setInterval(() => fire(j), j.every));
  fire(active.find((j) => j.name === 'edition-sold'));
  return () => (timers.forEach(clearInterval), queue.clear());
}
