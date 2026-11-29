import { Router } from 'express';
import { z } from 'zod';
import { requireCustomer, requirePerm, requireStaff } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { json } from '../../utils/http.js';
import { badRequest } from '../../utils/errors.js';
import { buildQuote } from './quote.service.js';
import * as svc from './order.service.js';
import * as read from './order.query.js';
import { staffShipmentRouter } from '../shipment/index.js';
import { reorder } from '../cart/index.js';
import { page, listParams, dateFilter, cursor, phone, idParam, zEnum, reason } from '../../utils/schemas.js';
import { ORDER_STATUS, PAYMENT_STATUS, SHIPPING_STATUS, PAYMENT_METHOD, IDEMPOTENCY_KEY_RE } from '../../constants.js';

const discountCode = z.string().trim().min(1).max(30);
const orderParam = idParam('orderId');

const quoteBody = z.object({
  addressId: z.string().uuid().optional(),
  phone: phone.optional(),
  discountCode: discountCode.optional(),
  shipCode: discountCode.optional(),
  fulfillment: z.enum(['SHIP', 'PICKUP']).optional(),
});
const createBody = quoteBody.extend({
  paymentMethod: zEnum(PAYMENT_METHOD),
  expectedTotal: z.number().int().min(0),
  note: z.string().trim().max(500).optional(),
});

export const checkoutRouter = Router();
checkoutRouter.use(requireCustomer);
checkoutRouter.post(
  '/quote',
  validate(quoteBody),
  json((req) => buildQuote(req.user.customerId, req.valid.body)),
);

export const orderRouter = Router();
orderRouter.use(requireCustomer);

orderRouter.post('/', validate(createBody), async (req, res) => {
  const key = req.get('idempotency-key');
  if (!key || !IDEMPOTENCY_KEY_RE.test(key)) throw badRequest('Thiếu hoặc sai header Idempotency-Key (8–64 ký tự chữ, số, . _ -)', 'IDEMPOTENCY_KEY_REQUIRED');
  const { order, created } = await svc.createOrder(req.user.customerId, { ...req.valid.body, idempotencyKey: key });
  res.status(created ? 201 : 200).json({ ...order, replayed: !created });
});
orderRouter.get(
  '/',
  validate(z.object({ status: zEnum(ORDER_STATUS).optional(), page }), 'query'),
  json((req) => read.listMyOrders(req.user.customerId, req.valid.query)),
);
orderRouter.get(
  '/:orderId',
  validate(orderParam, 'params'),
  json((req) => read.getOrder(req.valid.params.orderId, { customerId: req.user.customerId })),
);
orderRouter.post(
  '/:orderId/reorder',
  validate(orderParam, 'params'),
  json((req) => reorder(req.user.customerId, req.valid.params.orderId)),
);
orderRouter.post(
  '/:orderId/cancel',
  validate(orderParam, 'params'),
  validate(z.object({ reason: z.string().trim().min(1).max(255).optional() })),
  json((req) => svc.cancelOrder(req.valid.params.orderId, { customerId: req.user.customerId }, req.valid.body.reason)),
);

const addressFields = z.object({
  receiverName: z.string().trim().min(1).max(100).optional(),
  phone: phone.optional(),
  detail: z.string().trim().min(1).max(255).optional(),
});
const hasPatch = ({ reason: _r, ...v }) => Object.keys(v).length > 0;
const addressPatch = addressFields.refine(hasPatch, 'Cần nhập ít nhất một trường cần sửa');
orderRouter.patch(
  '/:orderId/address',
  validate(orderParam, 'params'),
  validate(addressPatch),
  json((req) => svc.updateShippingAddress(req.valid.params.orderId, { customerId: req.user.customerId }, req.valid.body)),
);

export const staffOrderRouter = Router();
staffOrderRouter.use(requireStaff);
staffOrderRouter.get(
  '/',
  requirePerm('order.read'),
  validate(
    z.object({
      q: z.string().trim().min(1).max(100).optional(),
      status: zEnum(ORDER_STATUS).optional(),
      paymentStatus: zEnum(PAYMENT_STATUS).optional(),
      shippingStatus: zEnum(SHIPPING_STATUS).optional(),
      ...dateFilter,
      ...listParams,
      cursor,
    }),
    'query',
  ),
  json((req) => read.searchOrders(req.valid.query)),
);
staffOrderRouter.get(
  '/:orderId',
  requirePerm('order.read'),
  validate(orderParam, 'params'),
  json((req) => read.getOrder(req.valid.params.orderId, { staff: true })),
);
staffOrderRouter.get(
  '/:orderId/packing-slip',
  requirePerm('order.read'),
  validate(orderParam, 'params'),
  json((req) => read.packingSlip(req.valid.params.orderId)),
);
staffOrderRouter.post(
  '/:orderId/cancel',
  requirePerm('order.manage'),
  validate(orderParam, 'params'),
  validate(z.object({ reason: z.string().trim().min(3).max(255) })),
  json((req) => svc.cancelOrder(req.valid.params.orderId, { accountId: req.user.accountId, staff: true }, req.valid.body.reason)),
);
staffOrderRouter.patch(
  '/:orderId/address',
  requirePerm('order.manage'),
  validate(orderParam, 'params'),
  validate(addressFields.extend({ reason }).refine(hasPatch, 'Cần nhập ít nhất một trường cần sửa')),
  json((req) => {
    const { reason: why, ...patch } = req.valid.body;
    return svc.updateShippingAddress(req.valid.params.orderId, { accountId: req.user.accountId, staff: true, reason: why }, patch);
  }),
);
staffOrderRouter.use(staffShipmentRouter);
