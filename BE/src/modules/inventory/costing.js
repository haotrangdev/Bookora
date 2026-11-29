import { toCents } from '../../utils/format.js';

export const round2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;

export function weightedAverageCost({ onHand, currentCost, qty, unitCost }) {
  if (!(qty > 0)) throw new Error('qty phải > 0');
  if (onHand <= 0 || !(currentCost > 0)) return round2(unitCost);
  return round2((onHand * currentCost + qty * unitCost) / (onHand + qty));
}

export function landedUnitCosts(extraCost, lines) {
  const cents = lines.map((l) => l.quantity * toCents(l.unitCost));
  const total = cents.reduce((a, b) => a + b, 0);
  let left = Math.round(extraCost) * 100;
  return lines.map((l, i) => {
    const share = i === lines.length - 1 ? left : Math.min(left, total ? Math.floor((Math.round(extraCost) * 100 * cents[i]) / total) : 0);
    left -= share;
    return round2(Number(l.unitCost) + share / 100 / l.quantity);
  });
}

export function costAfterAdjustment({ onHand, currentCost, oldUnitCost, newUnitCost, lotQty }) {
  if (onHand <= 0) return round2(currentCost);
  const affected = Math.min(lotQty, onHand);
  return round2(Math.max(0, currentCost + ((newUnitCost - oldUnitCost) * affected) / onHand));
}

export function computeStockLevels({ sold, days, leadTimeDays, safetyStock, horizonDays, floor = 0, cap = 0 }) {
  const avgDaily = days > 0 ? sold / days : 0;
  const raw = sold > 0 ? Math.max(0, Math.ceil((sold * leadTimeDays) / days - 1e-9)) + safetyStock : 0;
  const minStockLevel = Math.max(floor, cap > 0 ? Math.min(raw, cap) : raw);
  const demand = Math.ceil(avgDaily * horizonDays - 1e-9);
  return { avgDaily, minStockLevel, reorderQty: Math.max(minStockLevel, demand, 1) };
}

export function forecastReorder({ sold, days, qtyAvailable, onOrder = 0, leadTimeDays, safetyStock, horizonDays }) {
  const avgDaily = days > 0 ? sold / days : 0;
  const position = qtyAvailable + onOrder;
  const reorderPoint = Math.ceil(avgDaily * leadTimeDays - 1e-9) + safetyStock;
  const target = Math.ceil(avgDaily * (leadTimeDays + horizonDays) - 1e-9) + safetyStock;
  const suggestedQty = avgDaily > 0 ? Math.max(0, target - position) : 0;
  const daysOfCover = avgDaily > 0 ? round2(qtyAvailable / avgDaily) : null;
  let urgency = 'OK';
  if (avgDaily > 0 && daysOfCover < leadTimeDays) urgency = 'CRITICAL';
  else if (avgDaily > 0 && position < reorderPoint) urgency = 'SOON';
  return { avgDaily: round2(avgDaily), daysOfCover, reorderPoint, target, suggestedQty, urgency };
}
