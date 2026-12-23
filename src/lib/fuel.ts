import type { FuelFill } from './db';
import { isFiniteNumber } from './geo';

export interface FillRow extends FuelFill {
  kmpl: number | null;
  distanceSince: number | null;
  litresSince: number | null;
  costSince: number | null;
  costPerKm: number | null;
}

export interface FuelSummary {
  rows: FillRow[];
  overallKmpl: number | null;
  totalSpend: number;
  totalLitres: number;
  totalDistance: number;
  costPerKm: number | null;
  avgPricePerL: number | null;
  fullCount: number;
  best: FillRow | null;
  worst: FillRow | null;
}

const byOdo = (a: FuelFill, b: FuelFill) => (a.odo !== b.odo ? a.odo - b.odo : a.at - b.at);

export function computeFuel(fills: FuelFill[]): FuelSummary {
  const sorted = [...fills].sort(byOdo);
  const rows: FillRow[] = sorted.map((f) => ({
    ...f,
    kmpl: null,
    distanceSince: null,
    litresSince: null,
    costSince: null,
    costPerKm: null
  }));

  for (let i = 0; i < sorted.length; i++) {
    if (!sorted[i].isFull) continue;
    let prev = -1;
    for (let j = i - 1; j >= 0; j--) {
      if (sorted[j].isFull) {
        prev = j;
        break;
      }
    }
    if (prev < 0) continue;
    const distance = sorted[i].odo - sorted[prev].odo;
    if (distance <= 0) continue;
    let litres = 0;
    let cost = 0;
    for (let k = prev + 1; k <= i; k++) {
      litres += sorted[k].litres;
      cost += sorted[k].amount;
    }
    if (litres <= 0) continue;
    rows[i].distanceSince = distance;
    rows[i].litresSince = litres;
    rows[i].costSince = cost;
    rows[i].kmpl = isFiniteNumber(distance) && isFiniteNumber(litres) ? distance / litres : null;
    rows[i].costPerKm =
      isFiniteNumber(cost) && isFiniteNumber(distance) ? cost / distance : null;
  }

  const fullIdx = sorted.map((f, i) => (f.isFull ? i : -1)).filter((i) => i >= 0);
  let overallKmpl: number | null = null;
  if (fullIdx.length >= 2) {
    const first = fullIdx[0];
    const last = fullIdx[fullIdx.length - 1];
    const distance = sorted[last].odo - sorted[first].odo;
    let litres = 0;
    for (let k = first + 1; k <= last; k++) litres += sorted[k].litres;
    if (isFiniteNumber(distance) && isFiniteNumber(litres) && distance > 0 && litres > 0) {
      overallKmpl = distance / litres;
    }
  }

  const totalSpend = sorted.reduce((s, f) => s + f.amount, 0);
  const totalLitres = sorted.reduce((s, f) => s + f.litres, 0);
  // Fuel-measured distance only (first full tank to last full tank). GPS trip
  // distance is deliberately not mixed into fuel economy figures.
  const measuredDistance =
    fullIdx.length >= 2 ? sorted[fullIdx[fullIdx.length - 1]].odo - sorted[fullIdx[0]].odo : 0;
  const totalDistance = isFiniteNumber(measuredDistance) && measuredDistance > 0 ? measuredDistance : 0;
  const measured = rows.filter((r) => r.kmpl !== null) as FillRow[];
  let best: FillRow | null = null;
  let worst: FillRow | null = null;
  for (const r of measured) {
    if (!best || (r.kmpl ?? 0) > (best.kmpl ?? 0)) best = r;
    if (!worst || (r.kmpl ?? 0) < (worst.kmpl ?? 0)) worst = r;
  }

  return {
    rows: rows.reverse(),
    overallKmpl,
    totalSpend,
    totalLitres,
    totalDistance,
    costPerKm:
      isFiniteNumber(totalSpend) && totalDistance > 0 ? totalSpend / totalDistance : null,
    avgPricePerL:
      isFiniteNumber(totalSpend) && isFiniteNumber(totalLitres) && totalLitres > 0
        ? totalSpend / totalLitres
        : null,
    fullCount: fullIdx.length,
    best,
    worst
  };
}

export function fillMileage(fills: FuelFill[], fillId: string): number | null {
  return computeFuel(fills).rows.find((r) => r.id === fillId)?.kmpl ?? null;
}

export function lastOdometer(fills: FuelFill[], initialOdo: number): number {
  if (!fills.length) return initialOdo;
  return fills.reduce((max, f) => Math.max(max, f.odo), initialOdo);
}
