import { db } from './db';

/** Strict finite-number check shared by the import, fuel and recorder paths.
 *  Unlike the global isFinite() it does not coerce strings or null. */
export function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

export interface TrackPoint {
  t: number;
  lat: number;
  lng: number;
  speed: number;
  accuracy: number;
}

export interface DetectedStop {
  lat: number;
  lng: number;
  arriveAt: number;
  departAt: number;
  dwellS: number;
}

export interface TripStats {
  distanceKm: number;
  movingS: number;
  idleS: number;
  topSpeed: number;
  avgSpeed: number;
  movingAvg: number;
}

/** Accuracy (metres) that is good enough to add to distance and speed. */
export const ACCURACY_LIMIT_M = 45;
/** Accuracy (metres) that is still worth showing on the map. Beyond this the
 *  fix is almost certainly a coarse/network location and is thrown away. */
export const ACCURACY_TRACK_MAX_M = 1000;
export const MAX_SPEED_KMH = 250;
export const MOVING_SPEED_MS = 1.4;
export const STOP_SPEED_MS = 1.5;
export const STOP_MIN_S = 45;
export const STOP_RADIUS_M = 120;

export function haversineM(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const R = 6371000;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);
  const h =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function median(values: number[]): number {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

export interface IncrementalState {
  distanceKm: number;
  movingS: number;
  idleS: number;
  topSpeed: number;
  last: TrackPoint | null;
  recentSpeeds: number[];
}

export function emptyState(): IncrementalState {
  return { distanceKm: 0, movingS: 0, idleS: 0, topSpeed: 0, last: null, recentSpeeds: [] };
}

export interface FixInput {
  lat: number;
  lng: number;
  t: number;
  speed: number | null;
  accuracy: number;
}

export type FixReason = 'ok' | 'invalid' | 'coarse' | 'stale' | 'spike';

export interface FixResult {
  /** True when the point should be stored/shown (it may still be too coarse to count). */
  accepted: boolean;
  /** True when the fix contributed to distance, time and speed stats. */
  counted: boolean;
  point: TrackPoint | null;
  state: IncrementalState;
  reason: FixReason;
}

export function applyFix(state: IncrementalState, fix: FixInput): FixResult {
  if (!isFiniteNumber(fix.lat) || !isFiniteNumber(fix.lng)) {
    return { accepted: false, counted: false, point: null, state, reason: 'invalid' };
  }

  const accuracy = isFiniteNumber(fix.accuracy) && fix.accuracy >= 0 ? fix.accuracy : Infinity;

  // Coarse location (e.g. "Precise location" turned off) or garbage. Drop it so
  // the route does not jump around, but report the reason so the UI can warn.
  if (accuracy > ACCURACY_TRACK_MAX_M) {
    return { accepted: false, counted: false, point: null, state, reason: 'coarse' };
  }

  // NaN speed keeps coarse points out of stop detection while still letting
  // them appear on the map. They are never fed into distance or speed stats.
  const point: TrackPoint = {
    t: fix.t,
    lat: fix.lat,
    lng: fix.lng,
    speed: Number.NaN,
    accuracy
  };

  if (accuracy > ACCURACY_LIMIT_M) {
    return { accepted: true, counted: false, point, state, reason: 'coarse' };
  }

  const last = state.last;
  let distM = 0;
  let dtS = 0;

  if (last) {
    distM = haversineM(last, fix);
    dtS = (fix.t - last.t) / 1000;
    if (dtS <= 0) {
      return { accepted: true, counted: false, point, state, reason: 'stale' };
    }

    const uncertainty = Math.max(accuracy, last.accuracy);
    const impliedMs = distM / dtS;

    // Stationary GPS jitter: ignore small wobble that is inside the reported
    // accuracy, otherwise a parked phone slowly "drives" a few hundred metres.
    if (impliedMs < MOVING_SPEED_MS && distM < uncertainty) distM = 0;

    // Teleport / bad fix. Keep the point on the map, but do not add the jump to
    // distance. Re-anchor here so the next fix can be counted normally.
    if (impliedMs > MAX_SPEED_KMH / 3.6 && distM > uncertainty * 2) {
      return {
        accepted: true,
        counted: false,
        point,
        state: { ...state, last: { ...point, speed: 0 }, recentSpeeds: [] },
        reason: 'spike'
      };
    }
  }

  const derivedMs = dtS > 0 ? distM / dtS : 0;
  let speedMs =
    fix.speed !== null && isFiniteNumber(fix.speed) && fix.speed >= 0 ? fix.speed : derivedMs;
  if (speedMs > MAX_SPEED_KMH / 3.6) speedMs = derivedMs;

  const recent = [...state.recentSpeeds, speedMs].slice(-5);
  const smoothed = median(recent);

  point.speed = speedMs;
  const next: IncrementalState = {
    distanceKm: state.distanceKm + distM / 1000,
    movingS: state.movingS + (last ? (speedMs > MOVING_SPEED_MS ? dtS : 0) : 0),
    idleS: state.idleS + (last ? (speedMs <= MOVING_SPEED_MS ? dtS : 0) : 0),
    topSpeed: Math.max(state.topSpeed, smoothed * 3.6),
    last: { t: point.t, lat: point.lat, lng: point.lng, speed: speedMs, accuracy },
    recentSpeeds: recent
  };
  return { accepted: true, counted: true, point, state: next, reason: 'ok' };
}

export function statsFromState(state: IncrementalState, startedAt: number, endedAt = Date.now()): TripStats {
  const elapsedS = Math.max(0, (endedAt - startedAt) / 1000);
  const hours = elapsedS / 3600;
  const movingHours = state.movingS / 3600;
  return {
    distanceKm: state.distanceKm,
    movingS: state.movingS,
    idleS: state.idleS,
    topSpeed: state.topSpeed,
    avgSpeed: hours > 0 ? state.distanceKm / hours : 0,
    movingAvg: movingHours > 0 ? state.distanceKm / movingHours : 0
  };
}

export function stateFromPoints(points: TrackPoint[]): IncrementalState {
  let state = emptyState();
  for (const p of points) {
    const res = applyFix(state, {
      lat: p.lat,
      lng: p.lng,
      t: p.t,
      speed: p.speed,
      accuracy: p.accuracy
    });
    if (res.accepted) state = res.state;
  }
  return state;
}

export function detectStops(points: TrackPoint[]): DetectedStop[] {
  const sorted = [...points].sort((a, b) => a.t - b.t);
  const stops: DetectedStop[] = [];
  let run: TrackPoint[] = [];
  const flush = () => {
    if (run.length < 2) {
      run = [];
      return;
    }
    const first = run[0];
    const last = run[run.length - 1];
    const dwellS = (last.t - first.t) / 1000;
    if (dwellS >= STOP_MIN_S) {
      const lat = run.reduce((sum, p) => sum + p.lat, 0) / run.length;
      const lng = run.reduce((sum, p) => sum + p.lng, 0) / run.length;
      const near = stops.find((s) => haversineM(s, { lat, lng }) < STOP_RADIUS_M);
      if (near) {
        near.departAt = last.t;
        near.dwellS = (near.departAt - near.arriveAt) / 1000;
      } else {
        stops.push({ lat, lng, arriveAt: first.t, departAt: last.t, dwellS });
      }
    }
    run = [];
  };
  for (const p of sorted) {
    if (p.speed <= STOP_SPEED_MS) run.push(p);
    else flush();
  }
  flush();
  return stops;
}

const GEOCODE_DELAY_MS = 1100;
const GEOCODE_MAX_ATTEMPTS = 2;
const HTML_ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;'
};

/** Nominatim strings are untrusted: they end up in map tooltips as HTML. Keep
 *  ordinary names untouched but neutralise markup and HTML special characters. */
function escapePlaceName(value: string): string {
  return value
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .trim()
    .replace(/[&<>"']/g, (ch) => HTML_ESCAPES[ch] ?? ch);
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function geocodeStops(tripId: string): Promise<void> {
  const stops = await db.stops.where('tripId').equals(tripId).toArray();
  for (const stop of stops) {
    if (stop.place) continue;
    // One short retry for a transient network/server error, then move on to the
    // remaining stops. No unbounded retry loop.
    for (let attempt = 0; attempt < GEOCODE_MAX_ATTEMPTS; attempt++) {
      if (attempt > 0) await delay(GEOCODE_DELAY_MS * (attempt + 1));
      try {
        const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${stop.lat}&lon=${stop.lng}&zoom=16`;
        const res = await fetch(url, { headers: { Accept: 'application/json' } });
        if (!res.ok) continue;
        const json = (await res.json()) as { name?: unknown; display_name?: unknown };
        const name = typeof json.name === 'string' ? json.name.trim() : '';
        const display = typeof json.display_name === 'string' ? json.display_name : '';
        const label = name || display.split(',').slice(0, 2).join(',').trim();
        const safe = label ? escapePlaceName(label) : '';
        if (safe && stop.id !== undefined) {
          await db.stops.update(stop.id, { place: safe });
        }
        break;
      } catch {
        // Try this stop once more, then continue with the next one.
      }
    }
    // Nominatim's usage policy asks for no more than one request per second.
    await delay(GEOCODE_DELAY_MS);
  }
}
