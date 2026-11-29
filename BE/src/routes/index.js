import { limiter } from '../middleware/rateLimit.js';
import { config } from '../config.js';
import { cachePublic } from '../middleware/cache.js';
import { adminRouter, todoRouter } from '../modules/admin/index.js';
import { authRouter } from '../modules/auth/index.js';
import { catalogRouter, adminCatalogRouter } from '../modules/catalog/index.js';
import { posRouter, posAdminRouter } from '../modules/pos/index.js';
import { cartRouter } from '../modules/cart/index.js';
import { addressRouter } from '../modules/address/index.js';
import { followRouter } from '../modules/follow/index.js';
import { preorderRouter } from '../modules/preorder/index.js';
import { geoRouter, geoAdminRouter } from '../modules/geo/index.js';
import { promotionAdminRouter, promotionPublicRouter } from '../modules/promotion/index.js';
import { discountAdminRouter, discountCustomerRouter } from '../modules/discount/index.js';
import { bundleRouter, bundleAdminRouter } from '../modules/bundle/index.js';
import { giftRouter, giftAdminRouter } from '../modules/gift/index.js';
import { customerGroupAdminRouter } from '../modules/customergroup/index.js';
import { supplierRouter } from '../modules/supplier/index.js';
import { checkoutRouter, orderRouter, staffOrderRouter, guestRouter } from '../modules/order/index.js';
import {
  importRouter,
  purchaseOrderRouter,
  inventoryRouter,
  supplierReturnRouter,
  stockIssueRouter,
  stockTakeRouter,
  locationRouter,
  lotRouter,
} from '../modules/inventory/index.js';
import { orderPaymentRouter, sepayWebhookRouter } from '../modules/payment/index.js';
import { ghnWebhookRouter, packingRouter } from '../modules/shipment/index.js';
import { bookReviewRouter, reviewRouter, reviewAdminRouter } from '../modules/review/index.js';
import { refundAdminRouter, refundRouter } from '../modules/refund/index.js';
import { returnRouter, staffReturnRouter } from '../modules/returns/index.js';
import { exceptionAdminRouter } from '../modules/exception/index.js';
import { reconcileAdminRouter } from '../modules/reconcile/index.js';
import { quotationRouter } from '../modules/quotation/index.js';
import { supportRouter, staffSupportRouter } from '../modules/support/index.js';
import { contentRouter, contentAdminRouter } from '../modules/content/index.js';
import { notificationRouter } from '../modules/notification/index.js';

export function mountRoutes(app) {
  app.get(['/api/categories', '/api/shelves'], cachePublic(60));
  app.use('/api/auth', authRouter);
  app.use('/api', catalogRouter);
  app.use('/api/books', bookReviewRouter);
  app.use('/api/reviews', reviewRouter);
  app.use('/api/cart', cartRouter);
  app.use('/api/staff/pos', posRouter);
  const checkoutLimiter = limiter(config.checkoutRateLimit);
  app.use('/api/checkout', checkoutLimiter, checkoutRouter);
  app.use('/api/orders', (req, res, next) => (req.method === 'GET' ? next() : checkoutLimiter(req, res, next)), orderRouter);
  app.use('/api/guest', checkoutLimiter, guestRouter);
  app.use('/api/orders', orderPaymentRouter);
  app.use('/api/webhooks', sepayWebhookRouter, ghnWebhookRouter);
  app.use('/api/support', limiter(config.checkoutRateLimit), supportRouter);
  app.use('/api/staff/support', staffSupportRouter);
  app.use('/api/staff/quotations', quotationRouter);
  app.use('/api/content', cachePublic(60), contentRouter);
  app.use('/api/notifications', notificationRouter);
  app.use('/api/staff/orders', staffOrderRouter);
  app.use('/api/staff/packing', packingRouter);
  app.use('/api/suppliers', supplierRouter);
  app.use('/api/import-vouchers', importRouter);
  app.use('/api/supplier-returns', supplierReturnRouter);
  app.use('/api/stock-issues', stockIssueRouter);
  app.use('/api/stocktakes', stockTakeRouter);
  app.use('/api/locations', locationRouter);
  app.use('/api/lots', lotRouter);
  app.use('/api/purchase-orders', purchaseOrderRouter);
  app.use('/api/inventory', inventoryRouter);
  app.use('/api/addresses', addressRouter);
  app.use('/api/follows', followRouter);
  app.use('/api/preorders', preorderRouter);
  app.use('/api/geo', cachePublic(300), geoRouter);
  app.use('/api/discount-codes', discountCustomerRouter);
  app.use('/api/promotions', promotionPublicRouter);
  app.use('/api/bundles', bundleRouter);
  app.use('/api/admin/bundles', bundleAdminRouter);
  app.use('/api/admin/customer-groups', customerGroupAdminRouter);
  app.use('/api/gifts', giftRouter);
  app.use('/api/admin/gifts', giftAdminRouter);
  app.use('/api/admin/promotions', promotionAdminRouter);
  app.use('/api/admin/discount-codes', discountAdminRouter);
  app.use('/api/returns', returnRouter);
  app.use('/api/staff/returns', staffReturnRouter);
  app.use('/api/refunds', refundRouter);
  app.use('/api/admin/pos', posAdminRouter);
  app.use('/api/admin/refunds', refundAdminRouter);
  app.use('/api/admin/exceptions', exceptionAdminRouter);
  app.use('/api/admin/reconcile', reconcileAdminRouter);
  app.use('/api/admin/todo', todoRouter);
  app.use('/api/admin/reviews', reviewAdminRouter);
  app.use('/api/admin/content', contentAdminRouter);
  app.use('/api/admin/geo', geoAdminRouter);
  app.use('/api/admin', adminRouter);
  app.use('/api/admin', adminCatalogRouter);
}
