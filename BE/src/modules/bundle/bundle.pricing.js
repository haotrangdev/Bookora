export function applyBundles(lines, bundles) {
  const left = new Map(lines.map((l) => [l.editionId, l.quantity]));
  const price = new Map(lines.map((l) => [l.editionId, l.unitPrice]));
  const ranked = bundles
    .filter((b) => b.items.every((i) => price.has(i.editionId)))
    .map((b) => ({ b, perSet: b.items.reduce((s, i) => s + price.get(i.editionId) * i.quantity, 0) - b.bundlePrice }))
    .filter((x) => x.perSet > 0)
    .sort((a, b) => b.perSet - a.perSet);
  const applied = [];
  for (const { b, perSet } of ranked) {
    const sets = Math.min(...b.items.map((i) => Math.floor((left.get(i.editionId) ?? 0) / i.quantity)));
    if (!(sets > 0)) continue;
    for (const i of b.items) left.set(i.editionId, left.get(i.editionId) - sets * i.quantity);
    applied.push({ bundleId: b.bundleId, name: b.name, sets, amount: perSet * sets });
  }
  return { amount: applied.reduce((s, a) => s + a.amount, 0), applied };
}
