export function allocate(total, weights) {
  const sum = weights.reduce((a, b) => a + b, 0);
  if (!Number.isInteger(total) || total < 0 || total > sum) throw new RangeError('total phải là số nguyên trong [0, tổng trọng số]');
  const out = weights.map((w) => (sum ? Math.floor((total * w) / sum) : 0));
  let rest = total - out.reduce((a, b) => a + b, 0);
  for (let i = out.length - 1; i >= 0 && rest > 0; i--) {
    const add = Math.min(rest, weights[i] - out[i]);
    out[i] += add;
    rest -= add;
  }
  return out;
}

export function allocateDiscounts(lines, { codeAmount = 0, eligibleEditionIds = null, otherAmount = 0 } = {}) {
  const totals = lines.map((l) => l.lineTotal);
  const eligible = eligibleEditionIds ? new Set(eligibleEditionIds) : null;
  if (!eligible || lines.every((l) => l.lineTotal <= 0 || eligible.has(l.editionId))) return allocate(codeAmount + otherAmount, totals);
  const code = allocate(
    codeAmount,
    lines.map((l) => (eligible.has(l.editionId) ? l.lineTotal : 0)),
  );
  const other = allocate(
    otherAmount,
    totals.map((t, i) => t - code[i]),
  );
  return code.map((c, i) => c + other[i]);
}
