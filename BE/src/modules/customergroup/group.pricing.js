export function groupDiscount(lines, percent) {
  if (!(percent > 0)) return 0;
  return lines.reduce((s, l) => s + Math.max(0, l.unitPrice - Math.floor((l.listPrice * (100 - percent)) / 100)) * l.quantity, 0);
}
