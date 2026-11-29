const GOODS = `(SELECT SUM(oi.unitPrice * ri.quantity - FLOOR(oi.discountAllocated * ri.quantity / oi.quantity)) FROM ReturnItem ri JOIN OrderItem oi ON oi.orderItemId = ri.orderItemId WHERE ri.returnId = f.returnId)`;
const refunded = (expr, source) =>
  `(SELECT COALESCE(SUM(${expr}), 0) FROM Refund f WHERE f.orderId = o.orderId AND f.status = 'REFUNDED' AND f.source = '${source}')`;

export const RETURN_GOODS = refunded(`LEAST(f.amount, COALESCE(${GOODS}, f.amount))`, 'RETURN');
export const RETURN_SHIP = `(${refunded(`GREATEST(0, f.amount - COALESCE(${GOODS}, f.amount))`, 'RETURN')} + ${refunded('f.amount', 'RETURN_SHIPBACK')} + (SELECT COALESCE(SUM(s.shippingFee), 0) FROM Shipment s WHERE s.orderId = o.orderId AND s.direction = 'RETURN_PICKUP' AND s.status <> 'CANCELLED'))`;
