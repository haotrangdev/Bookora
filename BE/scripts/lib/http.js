const BASE = process.env.BASE_URL || 'http://localhost:3000';

const parse = (text) => {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
};

export async function call(method, path, opts = {}, attempt = 0) {
  const { body, token, headers } = opts;
  const res = await fetch(BASE + path, {
    method,
    headers: { ...(body && { 'content-type': 'application/json' }), ...(token && { authorization: `Bearer ${token}` }), ...headers },
    body: body && JSON.stringify(body),
  });
  if (res.status === 429 && attempt < 3) {
    await new Promise((r) => setTimeout(r, (Number(res.headers.get('retry-after')) || 30) * 1000));
    return call(method, path, opts, attempt + 1);
  }
  return { status: res.status, data: parse(await res.text()) };
}

export const login = async (email, password = 'Demo12345') => {
  const r = await call('POST', '/api/auth/login', { body: { email, password } });
  if (r.status !== 200) throw new Error(`Đăng nhập ${email} thất bại (${r.status}): ${JSON.stringify(r.data)}`);
  return r.data.token;
};

export const placeOrder = async (token, { paymentMethod = 'SEPAY', fulfillment = 'PICKUP', items, note }) => {
  for (const [editionId, quantity] of items) {
    const r = await call('POST', '/api/cart/items', { token, body: { editionId, quantity } });
    if (r.status >= 300) throw new Error(`Thêm giỏ lỗi ${r.status}: ${JSON.stringify(r.data)}`);
  }
  const q = await call('POST', '/api/checkout/quote', { token, body: { fulfillment } });
  if (q.status !== 200) throw new Error(`Báo giá lỗi ${q.status}: ${JSON.stringify(q.data)}`);
  const o = await call('POST', '/api/orders', {
    token,
    headers: { 'idempotency-key': `seed-${crypto.randomUUID()}` },
    body: { paymentMethod, fulfillment, expectedTotal: q.data.total, ...(note && { note }) },
  });
  if (o.status !== 201) throw new Error(`Đặt đơn lỗi ${o.status}: ${JSON.stringify(o.data)}`);
  return o.data;
};

export const clearCart = async (token) => {
  const cart = await call('GET', '/api/cart', { token });
  for (const i of cart.data.items ?? []) await call('DELETE', `/api/cart/items/${i.editionId}`, { token });
};

export const listBooks = async (params) => {
  const r = await call('GET', `/api/books?${new URLSearchParams(params)}`);
  return r.data.items ?? [];
};

export const pay = (order) =>
  call('POST', '/api/webhooks/sepay', {
    headers: { authorization: `Apikey ${process.env.SEPAY_API_KEY || 'demo-sepay-key'}` },
    body: {
      id: Date.now() * 1000 + Math.floor(Math.random() * 1000),
      transferType: 'in',
      transferAmount: order.totalAmount,
      content: `MBVCB.1.${order.orderCode}.CT`,
      transactionDate: new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 19).replace('T', ' '),
    },
  });
