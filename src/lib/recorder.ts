import { db, getSetting, setSetting, uid, type Trip } from './db';
import {
  ACCURACY_LIMIT_M,
  ACCURACY_TRACK_MAX_M,
  applyFix,
  detectStops,
  emptyState,
  geocodeStops,
  stateFromPoints,
  statsFromState,
  isFiniteNumber,
  type FixReason,
  type IncrementalState,
  type TrackPoint,
  type TripStats
} from './geo';

export interface LivePoint {
  lat: number;
  lng: number;
  speed?: number;
}

export type GpsStatus = 'idle' | 'searching' | 'good' | 'weak' | 'coarse' | 'error';

export interface GpsDiagnostics {
  status: GpsStatus;
  accuracy: number | null;
  lastFixAt: number | null;
  accepted: number;
  rejected: number;
  coarse: number;
  reason: FixReason | null;
  restarts: number;
}

export interface RecorderSnapshot {
  status: 'idle' | 'recording' | 'finishing';
  tripId: string | null;
  startedAt: number | null;
  points: LivePoint[];
  stats: TripStats;
  now: number;
  error: string | null;
  gps: GpsDiagnostics;
}

const zeroStats: TripStats = {
  distanceKm: 0,
  movingS: 0,
  idleS: 0,
  topSpeed: 0,
  avgSpeed: 0,
  movingAvg: 0
};

const zeroGps: GpsDiagnostics = {
  status: 'idle',
  accuracy: null,
  lastFixAt: null,
  accepted: 0,
  rejected: 0,
  coarse: 0,
  reason: null,
  restarts: 0
};

let snap: RecorderSnapshot = {
  status: 'idle',
  tripId: null,
  startedAt: null,
  points: [],
  stats: zeroStats,
  now: Date.now(),
  error: null,
  gps: zeroGps
};

const listeners = new Set<() => void>();

function emit(): void {
  listeners.forEach((fn) => fn());
}

function setSnap(patch: Partial<RecorderSnapshot>): void {
  snap = { ...snap, ...patch };
  emit();
}

let currentTripId: string | null = null;
let startedAt = 0;
let state: IncrementalState = emptyState();
let allPoints: TrackPoint[] = [];
let mapPoints: LivePoint[] = [];
let pending: TrackPoint[] = [];
/** Points handed to the current flush but not yet confirmed persisted. */
let activeBatch: TrackPoint[] = [];
/** A single flush runs at a time; end/discard wait for (or cancel) this promise. */
let flushInFlight: Promise<void> | null = null;
/** Incremented whenever a session ends so a late flush cannot write to it. */
let sessionToken = 0;
let storageError: string | null = null;
let watchId: number | null = null;
let flushTimer: ReturnType<typeof setInterval> | null = null;
let tickTimer: ReturnType<typeof setInterval> | null = null;
let restartTimer: ReturnType<typeof setTimeout> | null = null;
let wake: any = null;
let diag: GpsDiagnostics = { ...zeroGps };
let lastWatchStart = 0;
let lastWakeAttempt = 0;

/** No accepted or rejected fix at all for this long ⇒ the watch has probably
 *  stalled on Android; tear it down and start a fresh one. */
const GPS_STALL_MS = 25000;

function pushPoint(point: TrackPoint): void {
  allPoints.push(point);
  mapPoints.push({ lat: point.lat, lng: point.lng, speed: point.speed * 3.6 });
  pending.push(point);
  if (pending.length >= 40) void flushPoints();
}

function reportStorageError(message: string): void {
  storageError = message;
  setSnap({ error: message });
}

function clearStorageError(): void {
  if (!storageError) return;
  storageError = null;
  setSnap({ error: null });
}

/** Persist one batch. Returns false only when the points themselves failed to
 *  write; a stats-update failure must not requeue points (they are already on
 *  disk), otherwise the next flush would duplicate them. */
async function flushBatch(token: number): Promise<boolean> {
  if (token !== sessionToken || !currentTripId) return true;
  const tripId = currentTripId;
  if (!pending.length && !startedAt) return true;

  const batch = pending;
  pending = [];
  activeBatch = batch;
  try {
    if (batch.length) {
      await db.points.bulkAdd(batch.map((p) => ({ ...p, tripId })));
    }
    activeBatch = [];
    if (token !== sessionToken || currentTripId !== tripId) return true;
    if (startedAt) {
      const stats = statsFromState(state, startedAt);
      await db.trips.update(tripId, {
        distanceKm: stats.distanceKm,
        movingS: stats.movingS,
        idleS: stats.idleS,
        topSpeed: stats.topSpeed,
        avgSpeed: stats.avgSpeed,
        movingAvg: stats.movingAvg
      });
    }
    clearStorageError();
    return true;
  } catch {
    if (activeBatch.length) {
      // Not confirmed persisted: put the whole batch back, ahead of anything
      // that arrived meanwhile, so nothing is lost and nothing is written twice.
      pending = [...activeBatch, ...pending];
      activeBatch = [];
    }
    if (token === sessionToken && currentTripId === tripId) {
      reportStorageError('Could not save GPS points. They will be retried automatically.');
    }
    return false;
  }
}

/** Serialised flush: concurrent/periodic callers share one in-flight promise.
 *  Drains everything queued while a flush was running. */
function flushPoints(): Promise<void> {
  if (flushInFlight) return flushInFlight;
  const token = sessionToken;
  let lastOk = true;
  const run = async (): Promise<void> => {
    let ok = true;
    do {
      ok = await flushBatch(token);
    } while (ok && token === sessionToken && currentTripId !== null && pending.length > 0);
    lastOk = ok;
  };
  flushInFlight = run().finally(() => {
    flushInFlight = null;
    // Only chain another flush if the last one succeeded: a failing store must
    // be retried by the periodic timer, not in a tight loop.
    if (lastOk && snap.status === 'recording' && currentTripId && pending.length >= 40) {
      void flushPoints();
    }
  });
  return flushInFlight;
}

/** Wait until no flush is still writing, e.g. before deleting a trip. */
async function waitForFlush(): Promise<void> {
  while (flushInFlight) {
    const inFlight = flushInFlight;
    await inFlight;
  }
}

function gpsStatusFor(accuracy: number | null): GpsStatus {
  if (accuracy === null) return 'searching';
  if (accuracy > ACCURACY_TRACK_MAX_M) return 'coarse';
  if (accuracy > ACCURACY_LIMIT_M) return 'weak';
  return 'good';
}

function onFix(pos: GeolocationPosition): void {
  const accuracy = isFiniteNumber(pos.coords.accuracy) ? pos.coords.accuracy : null;
  const res = applyFix(state, {
    lat: pos.coords.latitude,
    lng: pos.coords.longitude,
    t: pos.timestamp || Date.now(),
    speed: pos.coords.speed,
    accuracy: accuracy ?? Infinity
  });

  // Use arrival time for diagnostics so the stall watchdog is immune to any
  // clock offset in the reported position timestamp.
  diag.lastFixAt = Date.now();
  diag.accuracy = accuracy;
  diag.reason = res.reason;

  if (res.accepted) {
    diag.accepted += 1;
    // Coarse points are shown but do not change distance/speed state.
    state = res.state;
    if (res.point) pushPoint(res.point);
  } else {
    diag.rejected += 1;
    if (res.reason === 'coarse') diag.coarse += 1;
  }

  diag.status = gpsStatusFor(accuracy);
  // Keep a storage error visible until a later flush succeeds; do not let a
  // fresh GPS fix hide a failure to persist points.
  setSnap({ gps: diag, error: storageError });
}

function onGeoError(err: GeolocationPositionError): void {
  if (err.code === err.PERMISSION_DENIED) {
    diag.status = 'error';
    setSnap({
      gps: { ...diag, status: 'error' },
      error: 'Location permission denied. Allow location access for TrackSide, then start again.'
    });
    return;
  }

  const now = Date.now();
  const sinceFix = diag.lastFixAt === null ? Infinity : now - diag.lastFixAt;

  // Android providers frequently emit a transient POSITION_UNAVAILABLE or
  // TIMEOUT between good fixes. Restarting the watch on every one of those
  // caused constant churn, so ignore anything while fixes are still flowing.
  if (sinceFix < 10000) return;

  diag.status = diag.lastFixAt === null ? 'error' : diag.status;
  setSnap({
    gps: { ...diag },
    error:
      err.code === err.TIMEOUT
        ? 'No GPS fix yet. Keep the phone in open sky — retrying…'
        : 'GPS position unavailable. Move to an open area — retrying…'
  });
  // Only tear down the watch if the signal really is gone.
  scheduleRestart(8000);
}

function watchOptions(): PositionOptions {
  // Fresh fixes only. maximumAge 0 avoids "teleporting" from a cached position
  // when the app resumes after being backgrounded.
  return { enableHighAccuracy: true, maximumAge: 0, timeout: 20000 };
}

function beginWatch(): void {
  if (!('geolocation' in navigator)) {
    setSnap({ error: 'This browser does not support geolocation.' });
    return;
  }
  lastWatchStart = Date.now();
  watchId = navigator.geolocation.watchPosition(onFix, onGeoError, watchOptions());
}

function scheduleRestart(delay: number): void {
  if (restartTimer) return;
  restartTimer = setTimeout(() => {
    restartTimer = null;
    if (snap.status !== 'recording') return;
    // Recovered in the meantime — no need to reset a healthy watch.
    if (diag.lastFixAt !== null && Date.now() - diag.lastFixAt < 8000) return;
    restartWatch();
  }, delay);
}

/** Tear down the current watch and start a new one. Android occasionally stops
 *  delivering callbacks after a screen-off/screen-on cycle or a GPS timeout. */
function restartWatch(): void {
  if (snap.status !== 'recording') return;
  if (watchId !== null) {
    navigator.geolocation.clearWatch(watchId);
    watchId = null;
  }
  diag.restarts += 1;
  beginWatch();
  setSnap({ gps: { ...diag } });
}

function startTimers(): void {
  flushTimer = setInterval(() => {
    void flushPoints();
  }, 8000);
  tickTimer = setInterval(() => {
    if (snap.status !== 'recording') return;

    // Watchdog: a stalled Android geolocation watch produces no callbacks at
    // all. If nothing has arrived since we started the current watch, restart.
    const now = Date.now();
    const lastSignal = diag.lastFixAt ?? lastWatchStart;
    if (now - lastSignal > GPS_STALL_MS && now - lastWatchStart > GPS_STALL_MS) {
      restartWatch();
    }

    // Re-acquire the wake lock if the OS dropped it (common on Samsung after a
    // screen-off or when battery saver kicks in).
    if (
      document.visibilityState === 'visible' &&
      !wake &&
      now - lastWakeAttempt > 5000
    ) {
      void requestWake();
    }

    setSnap({
      now,
      stats: statsFromState(state, startedAt),
      points: mapPoints.slice(),
      gps: diag
    });
  }, 1000);
}

async function requestWake(): Promise<void> {
  if (wake) return;
  lastWakeAttempt = Date.now();
  try {
    if ('wakeLock' in navigator) {
      const lock = await (navigator as any).wakeLock.request('screen');
      wake = lock;
      if (lock && typeof lock.addEventListener === 'function') {
        lock.addEventListener('release', () => {
          if (wake === lock) wake = null;
          if (snap.status === 'recording' && document.visibilityState === 'visible') {
            setTimeout(() => void requestWake(), 1000);
          }
        });
      }
    }
  } catch {
    wake = null;
  }
}

async function releaseWake(): Promise<void> {
  try {
    if (wake && typeof wake.release === 'function') await wake.release();
  } catch {
    /* ignore */
  }
  wake = null;
}

function stopTimers(): void {
  if (watchId !== null) {
    navigator.geolocation.clearWatch(watchId);
    watchId = null;
  }
  if (restartTimer) {
    clearTimeout(restartTimer);
    restartTimer = null;
  }
  if (flushTimer) {
    clearInterval(flushTimer);
    flushTimer = null;
  }
  if (tickTimer) {
    clearInterval(tickTimer);
    tickTimer = null;
  }
}

function beginSession(tripId: string, startTs: number, points: TrackPoint[], initialState: IncrementalState): void {
  sessionToken += 1;
  currentTripId = tripId;
  startedAt = startTs;
  allPoints = [...points];
  mapPoints = points.map((p) => ({ lat: p.lat, lng: p.lng, speed: p.speed * 3.6 }));
  pending = [];
  activeBatch = [];
  storageError = null;
  state = initialState;
  diag = { ...zeroGps, status: 'searching' };
  lastWatchStart = Date.now();
  setSnap({
    status: 'recording',
    tripId,
    startedAt: startTs,
    points: mapPoints.slice(),
    stats: statsFromState(initialState, startTs),
    now: Date.now(),
    error: null,
    gps: diag
  });
  beginWatch();
  startTimers();
  void requestWake();
}

export async function startTrip(vehicleId: string, odoStart?: number): Promise<string> {
  if (snap.status === 'recording' && currentTripId) return currentTripId;
  const id = uid();
  const startTs = Date.now();
  const trip: Trip = {
    id,
    vehicleId,
    startedAt: startTs,
    distanceKm: 0,
    movingS: 0,
    idleS: 0,
    avgSpeed: 0,
    movingAvg: 0,
    topSpeed: 0,
    odoStart: odoStart && odoStart > 0 ? odoStart : undefined,
    tags: [],
    notes: ''
  };
  await db.trips.put(trip);
  await setSetting('activeTripId', id);
  beginSession(id, startTs, [], emptyState());
  return id;
}

export interface EndTripOptions {
  odoEnd?: number;
  notes?: string;
}

export async function endTrip(options: EndTripOptions = {}): Promise<string | null> {
  if (!currentTripId || !startedAt) return null;
  const tripId = currentTripId;
  const trip = await db.trips.get(tripId);
  setSnap({ status: 'finishing' });
  stopTimers();
  await releaseWake();
  // Wait for any periodic flush already in flight, then drain the rest.
  await flushPoints();
  if (pending.length) {
    // A transient storage failure must not lose GPS points. Retry briefly
    // before giving up on ending the trip.
    for (let attempt = 0; attempt < 2 && pending.length; attempt++) {
      await new Promise((resolve) => setTimeout(resolve, 250));
      await flushPoints();
    }
  }
  if (pending.length) {
    // Still unsaved: keep the trip recording so the points remain queued and
    // can be retried. Never finish a trip with unpersisted fixes outstanding.
    setSnap({ status: 'recording' });
    beginWatch();
    startTimers();
    void requestWake();
    throw new Error('Could not save all GPS points. The drive is still recording — please try again.');
  }

  // No flush may write to this trip from here on: the token change makes any
  // late callback a no-op and the trip row update below uses the saved id.
  currentTripId = null;
  sessionToken += 1;
  activeBatch = [];
  pending = [];

  const endedAt = Date.now();
  const stats = statsFromState(state, startedAt, endedAt);
  const odoStart = trip?.odoStart;
  const odoEnd = options.odoEnd && options.odoEnd > 0 ? options.odoEnd : undefined;
  let distanceKm = stats.distanceKm;
  if (odoStart !== undefined && odoEnd !== undefined && odoEnd > odoStart) {
    distanceKm = odoEnd - odoStart;
  }
  const elapsedHours = Math.max(0, (endedAt - startedAt) / 3600000);
  const movingHours = stats.movingS / 3600;

  try {
    await db.trips.update(tripId, {
      endedAt,
      distanceKm,
      movingS: stats.movingS,
      idleS: stats.idleS,
      topSpeed: stats.topSpeed,
      avgSpeed: elapsedHours > 0 ? distanceKm / elapsedHours : 0,
      movingAvg: movingHours > 0 ? distanceKm / movingHours : 0,
      odoEnd,
      notes: options.notes ?? trip?.notes ?? ''
    });

    const stops = detectStops(allPoints);
    if (stops.length) {
      await db.stops.bulkAdd(
        stops.map((s) => ({
          tripId,
          place: '',
          lat: s.lat,
          lng: s.lng,
          arriveAt: s.arriveAt,
          departAt: s.departAt,
          dwellS: s.dwellS
        }))
      );
    }

    await setSetting('activeTripId', null);
  } catch (err) {
    // Points are already persisted. Put the session back into a usable state
    // instead of leaving the UI stuck in "finishing" with an orphaned trip.
    sessionToken += 1;
    currentTripId = tripId;
    setSnap({ status: 'recording' });
    beginWatch();
    startTimers();
    void requestWake();
    throw err;
  }
  startedAt = 0;
  state = emptyState();
  allPoints = [];
  mapPoints = [];
  diag = { ...zeroGps };
  storageError = null;
  setSnap({
    status: 'idle',
    tripId: null,
    startedAt: null,
    points: [],
    stats: zeroStats,
    now: Date.now(),
    error: null,
    gps: zeroGps
  });
  void geocodeStops(tripId);
  return tripId;
}

export async function discardTrip(): Promise<void> {
  if (!currentTripId) return;
  const tripId = currentTripId;
  stopTimers();
  await releaseWake();
  // Cancel (token bump) and then wait for any in-flight flush before deleting,
  // so a late batch cannot resurrect points for a discarded trip.
  currentTripId = null;
  sessionToken += 1;
  await waitForFlush();
  activeBatch = [];
  pending = [];
  await db.points.where('tripId').equals(tripId).delete();
  await db.stops.where('tripId').equals(tripId).delete();
  await db.trips.delete(tripId);
  await setSetting('activeTripId', null);
  startedAt = 0;
  state = emptyState();
  allPoints = [];
  mapPoints = [];
  diag = { ...zeroGps };
  storageError = null;
  setSnap({
    status: 'idle',
    tripId: null,
    startedAt: null,
    points: [],
    stats: zeroStats,
    now: Date.now(),
    error: null,
    gps: zeroGps
  });
}

let resuming = false;

export async function resumeIfNeeded(): Promise<void> {
  if (resuming) return;
  if (snap.status === 'recording' && currentTripId) return;
  resuming = true;
  try {
    const savedId = await getSetting<string | null>('activeTripId', null);
    if (!savedId) return;
    const trip = await db.trips.get(savedId);
    if (!trip || trip.endedAt) {
      await setSetting('activeTripId', null);
      return;
    }
    const rows = await db.points.where('tripId').equals(savedId).toArray();
    const points: TrackPoint[] = rows
      .sort((a, b) => a.t - b.t)
      .map((p) => ({ t: p.t, lat: p.lat, lng: p.lng, speed: p.speed, accuracy: p.accuracy }));
    const recovered = stateFromPoints(points);
    beginSession(savedId, trip.startedAt, points, recovered);
  } finally {
    resuming = false;
  }
}

export function subscribeRecorder(fn: () => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

export function getRecorderSnapshot(): RecorderSnapshot {
  return snap;
}

if (typeof document !== 'undefined') {
  const onVisible = () => {
    if (document.visibilityState !== 'visible' || snap.status !== 'recording') return;
    void requestWake();
    // Android may stop delivering watchPosition callbacks after the screen was
    // off or the app was backgrounded. Force a clean watch when we come back.
    const now = Date.now();
    const lastSignal = diag.lastFixAt ?? lastWatchStart;
    if (now - lastSignal > 5000) restartWatch();
  };
  document.addEventListener('visibilitychange', onVisible);
  window.addEventListener('pageshow', onVisible);
  window.addEventListener('focus', onVisible);
}
