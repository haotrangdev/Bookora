export function pickGifts(rules, lines, subtotal) {
  const inCart = new Map(lines.map((l) => [l.editionId, l.quantity]));
  const picked = new Map();
  const sorted = [...rules].sort((a, b) => b.minSubtotal - a.minSubtotal);
  for (const r of sorted) {
    if (inCart.has(r.giftEditionId) || picked.has(r.giftEditionId)) continue;
    if (subtotal < r.minSubtotal) continue;
    if (r.triggerEditionId && (inCart.get(r.triggerEditionId) ?? 0) < r.triggerQty) continue;
    picked.set(r.giftEditionId, { giftRuleId: r.giftRuleId, editionId: r.giftEditionId, title: r.title, quantity: r.giftQty });
  }
  return [...picked.values()];
}
