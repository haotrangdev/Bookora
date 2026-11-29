import { parseArgs } from 'node:util';
import { pool, query } from '../src/db.js';
import { call, clearCart, listBooks, login, pay, placeOrder } from './lib/http.js';

const { values: opt } = parseArgs({ options: { orders: { type: 'string', default: '60' }, force: { type: 'boolean', default: false } } });
const EMAILS = Array.from({ length: 8 }, (_, i) => `khach${i + 1}@demo.vn`);
const COMMENTS = {
  5: ['Sách rất hay, đáng đọc.', 'Nội dung cuốn hút, giao hàng nhanh.', 'Chất lượng in đẹp, rất hài lòng.', 'Đọc một mạch không dừng được.'],
  4: ['Nội dung tốt, bìa đẹp.', 'Khá hay, đóng gói cẩn thận.', 'Sách ổn, đúng như mô tả.'],
  3: ['Nội dung tạm được.', 'Sách ổn nhưng giấy hơi mỏng.'],
  2: ['Nội dung chưa như kỳ vọng.'],
  1: ['Không hợp với mình.'],
};
const rnd = (n) => Math.floor(Math.random() * n);
const pick = (a) => a[rnd(a.length)];
const weighted = (pairs) => {
  let r = Math.random() * pairs.reduce((s, [, w]) => s + w, 0);
  return pairs.find(([, w]) => (r -= w) < 0)[0];
};
const sql = (d) => new Date(Date.now() - d * 864e5).toISOString().slice(0, 19).replace('T', ' ');
const log = (name, ok, extra = '') => console.log(`  ${ok ? '✔' : '✘'} ${name}${extra ? ` — ${extra}` : ''}`);

async function loadCatalog() {
  const items = [];
  for (let page = 1; page <= 6; page++) items.push(...(await listBooks({ sort: 'newest', page })));
  return items.filter((b) => b.inStock);
}

async function seedOrders(tokens, catalog) {
  const done = [];
  const stats = { COMPLETED: 0, CONFIRMED: 0, PENDING_PAYMENT: 0, CANCELLED: 0, failed: 0 };
  for (let n = 0; n < Number(opt.orders); n++) {
    const token = pick(tokens);
    const picked = new Map();
    for (let k = 0; k < 1 + rnd(3); k++) picked.set(catalog[Math.floor(catalog.length * Math.random() ** 2)].editionId, 1 + rnd(2));
    const outcome = weighted([
      ['COMPLETED', 60],
      ['CONFIRMED', 15],
      ['PENDING_PAYMENT', 12],
      ['CANCELLED', 13],
    ]);
    try {
      await clearCart(token);
      const order = await placeOrder(token, { items: [...picked], note: 'seed-demo' });
      if (outcome === 'CANCELLED') await call('POST', `/api/orders/${order.orderId}/cancel`, { token, body: { reason: 'Đổi ý, không cần mua nữa' } });
      if (outcome === 'COMPLETED' || outcome === 'CONFIRMED') {
        const paid = await pay(order);
        if (paid.status !== 200) throw new Error(`webhook SePay ${paid.status}: ${JSON.stringify(paid.data)}`);
      }
      if (outcome === 'COMPLETED') {
        const age = 1 + rnd(28);
        await query(`UPDATE Orders SET orderStatus = 'COMPLETED', createdAt = ?, confirmedAt = ?, deliveredAt = ?, completedAt = ? WHERE orderId = ?`, [
          sql(age + 1),
          sql(age + 1),
          sql(age),
          sql(age),
          order.orderId,
        ]);
        await query(
          'UPDATE OrderItem oi JOIN Edition e ON e.editionId = oi.editionId SET oi.costPrice = e.costPrice WHERE oi.orderId = ? AND oi.costPrice IS NULL',
          [order.orderId],
        );
        done.push({ token, editionIds: [...picked.keys()] });
      } else if (outcome === 'CONFIRMED') await query('UPDATE Orders SET createdAt = ? WHERE orderId = ?', [sql(rnd(3)), order.orderId]);
      stats[outcome]++;
    } catch (e) {
      stats.failed++;
      if (stats.failed <= 3) console.error('   ', e.message.slice(0, 200));
    }
  }
  log('Đơn hàng', stats.failed < Number(opt.orders), JSON.stringify(stats));
  return done;
}

async function seedReviews(done) {
  let created = 0;
  for (const { token, editionIds } of done)
    for (const editionId of editionIds) {
      if (Math.random() > 0.65) continue;
      const rating = weighted([
        [5, 45],
        [4, 30],
        [3, 15],
        [2, 6],
        [1, 4],
      ]);
      const r = await call('POST', '/api/reviews', { token, body: { editionId, rating, comment: pick(COMMENTS[rating]) } });
      if (r.status === 201) created++;
    }
  log('Đánh giá', true, `${created} đánh giá`);
}

try {
  const [{ n }] = await query("SELECT COUNT(*) AS n FROM Orders WHERE note = 'seed-demo'");
  if (n > 0 && !opt.force) {
    console.log(`Đã có ${n} đơn demo, bỏ qua (dùng --force để tạo thêm)`);
  } else {
    console.log('Nạp dữ liệu demo qua API');
    const tokens = await Promise.all(EMAILS.map((e) => login(e)));
    const catalog = await loadCatalog();
    if (!catalog.length) throw new Error('Chưa có sách giấy còn hàng, hãy chạy npm run db:up trước');
    await seedReviews(await seedOrders(tokens, catalog));
  }
} finally {
  await pool.end();
}
