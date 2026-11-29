import { PAYMENT_METHOD } from '../../constants.js';
const keyOf = (s) => (s ?? '').trim() || 'Không rõ';
const vi = new Intl.Collator('vi');

export function buildPackingBatch(orders, items) {
  const byOrder = new Map(orders.map((o) => [o.orderId, []]));
  for (const it of items) byOrder.get(it.orderId)?.push({ isbn: it.isbn, title: it.title, quantity: Number(it.quantity) });

  const groups = new Map();
  const pick = new Map();
  let itemCount = 0;

  for (const o of orders) {
    const lines = byOrder.get(o.orderId) ?? [];
    const province = keyOf(o.address?.province);
    const district = keyOf(o.address?.district);
    const gk = `${province}|${district}`;
    if (!groups.has(gk)) groups.set(gk, { province, district, orderCount: 0, orders: [] });
    const g = groups.get(gk);
    g.orderCount++;
    g.orders.push({
      orderId: o.orderId,
      orderCode: o.orderCode,
      status: o.orderStatus,
      confirmedAt: o.confirmedAt,
      receiverName: o.address?.receiverName ?? null,
      ward: o.address?.ward ?? null,
      paymentMethod: o.paymentMethod,
      codAmount: o.paymentMethod === PAYMENT_METHOD.COD ? Number(o.totalAmount) : 0,
      waybill: o.waybill ?? null,
      items: lines,
    });
    for (const l of lines) {
      itemCount += l.quantity;
      const p = pick.get(l.isbn) ?? { isbn: l.isbn, title: l.title, quantity: 0, orderCount: 0 };
      p.quantity += l.quantity;
      p.orderCount++;
      pick.set(l.isbn, p);
    }
  }

  return {
    orderCount: orders.length,
    itemCount,
    groups: [...groups.values()].sort((a, b) => vi.compare(a.province, b.province) || vi.compare(a.district, b.district)),
    pickList: [...pick.values()].sort((a, b) => a.isbn.localeCompare(b.isbn)),
  };
}
