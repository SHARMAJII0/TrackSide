import { db, type FuelFill, type Setting, type Stop, type Trip, type TripPoint, type Vehicle } from './db';
import { isFiniteNumber } from './geo';

const SUPPORTED_VERSION = 1;
const MAX_BACKUP_BYTES = 64 * 1024 * 1024;
const MAX_PHOTO_BYTES = 8 * 1024 * 1024;
const MAX_RECORDS = 200_000;

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

/** Only small, embedded image data URLs are accepted. Never fetch an arbitrary
 *  URL from a backup file (that would allow http(s) requests or local files). */
async function dataUrlToBlob(url: string): Promise<Blob> {
  if (typeof url !== 'string') {
    throw new Error('Invalid TrackSide backup: photo data must be a data URL.');
  }
  const match = /^data:(image\/[a-zA-Z0-9.+-]+);base64,([A-Za-z0-9+/]*={0,2})$/.exec(url);
  if (!match) {
    throw new Error('Invalid TrackSide backup: a photo is not an embedded image data URL.');
  }
  const mime = match[1];
  const base64 = match[2];
  const padding = base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0;
  const byteLength = Math.floor((base64.length * 3) / 4) - padding;
  if (byteLength <= 0 || byteLength > MAX_PHOTO_BYTES) {
    throw new Error('Invalid TrackSide backup: a photo is missing or too large.');
  }
  let binary: string;
  try {
    binary = atob(base64);
  } catch {
    throw new Error('Invalid TrackSide backup: an embedded photo is corrupt.');
  }
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new Blob([bytes], { type: mime });
}

interface ExportShape {
  app: string;
  version: number;
  exportedAt: string;
  vehicles: Vehicle[];
  trips: Trip[];
  points: TripPoint[];
  stops: Stop[];
  fills: (Omit<FuelFill, 'odoPhoto' | 'billPhoto'> & { odoPhoto?: string; billPhoto?: string })[];
  settings: Setting[];
}

// --- Backup validation -------------------------------------------------------

function invalid(detail: string): never {
  throw new Error(`Invalid TrackSide backup: ${detail}`);
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function objectAt(value: unknown, label: string): Record<string, unknown> {
  if (!isObject(value)) invalid(`${label} must be an object.`);
  return value;
}

function reqString(value: unknown, label: string): string {
  if (typeof value !== 'string') invalid(`${label} must be a string.`);
  return value;
}

function optString(value: unknown, label: string): string | undefined {
  if (value === undefined || value === null) return undefined;
  return reqString(value, label);
}

function reqId(value: unknown, label: string): string {
  const id = reqString(value, label);
  if (!id) invalid(`${label} must not be empty.`);
  return id;
}

function reqNum(value: unknown, label: string, limits: { min?: number; max?: number } = {}): number {
  if (!isFiniteNumber(value)) invalid(`${label} must be a finite number.`);
  if (limits.min !== undefined && value < limits.min) invalid(`${label} is out of range.`);
  if (limits.max !== undefined && value > limits.max) invalid(`${label} is out of range.`);
  return value;
}

function optNum(value: unknown, label: string, limits: { min?: number; max?: number } = {}): number | undefined {
  if (value === undefined || value === null) return undefined;
  return reqNum(value, label, limits);
}

function reqBool(value: unknown, label: string): boolean {
  if (typeof value !== 'boolean') invalid(`${label} must be a boolean.`);
  return value;
}

function optBool(value: unknown, label: string): boolean | undefined {
  if (value === undefined || value === null) return undefined;
  return reqBool(value, label);
}

function reqArray(value: unknown, label: string): unknown[] {
  if (!Array.isArray(value)) invalid(`${label} must be an array.`);
  if (value.length > MAX_RECORDS) invalid(`${label} contains too many records.`);
  return value;
}

function stringArray(value: unknown, label: string): string[] {
  return reqArray(value, label).map((item, i) => reqString(item, `${label}[${i}]`));
}

function uniqueIds(ids: string[], label: string): void {
  const seen = new Set<string>();
  for (const id of ids) {
    if (seen.has(id)) invalid(`duplicate ${label} id "${id}".`);
    seen.add(id);
  }
}

function validateVehicle(value: unknown, i: number): Vehicle {
  const label = `vehicles[${i}]`;
  const o = objectAt(value, label);
  const type = reqString(o.type, `${label}.type`);
  if (type !== 'car' && type !== 'bike' && type !== 'other') invalid(`${label}.type is unsupported.`);
  const fuelType = reqString(o.fuelType, `${label}.fuelType`);
  if (fuelType !== 'petrol' && fuelType !== 'diesel' && fuelType !== 'cng' && fuelType !== 'ev' && fuelType !== 'other') {
    invalid(`${label}.fuelType is unsupported.`);
  }
  const tankLitres = optNum(o.tankLitres, `${label}.tankLitres`, { min: 0 });
  return {
    id: reqId(o.id, `${label}.id`),
    name: reqString(o.name, `${label}.name`),
    type,
    fuelType,
    plate: reqString(o.plate, `${label}.plate`),
    initialOdo: reqNum(o.initialOdo, `${label}.initialOdo`, { min: 0 }),
    ...(tankLitres !== undefined ? { tankLitres } : {}),
    createdAt: reqNum(o.createdAt, `${label}.createdAt`)
  };
}

function validateTrip(value: unknown, i: number): Trip {
  const label = `trips[${i}]`;
  const o = objectAt(value, label);
  const endedAt = optNum(o.endedAt, `${label}.endedAt`);
  const odoStart = optNum(o.odoStart, `${label}.odoStart`);
  const odoEnd = optNum(o.odoEnd, `${label}.odoEnd`);
  const recovered = optBool(o.recovered, `${label}.recovered`);
  return {
    id: reqId(o.id, `${label}.id`),
    vehicleId: reqId(o.vehicleId, `${label}.vehicleId`),
    startedAt: reqNum(o.startedAt, `${label}.startedAt`),
    ...(endedAt !== undefined ? { endedAt } : {}),
    distanceKm: reqNum(o.distanceKm, `${label}.distanceKm`, { min: 0 }),
    movingS: reqNum(o.movingS, `${label}.movingS`, { min: 0 }),
    idleS: reqNum(o.idleS, `${label}.idleS`, { min: 0 }),
    avgSpeed: reqNum(o.avgSpeed, `${label}.avgSpeed`, { min: 0 }),
    movingAvg: reqNum(o.movingAvg, `${label}.movingAvg`, { min: 0 }),
    topSpeed: reqNum(o.topSpeed, `${label}.topSpeed`, { min: 0 }),
    ...(odoStart !== undefined ? { odoStart } : {}),
    ...(odoEnd !== undefined ? { odoEnd } : {}),
    tags: stringArray(o.tags, `${label}.tags`),
    notes: reqString(o.notes, `${label}.notes`),
    ...(recovered !== undefined ? { recovered } : {})
  };
}

function validatePoint(value: unknown, i: number): TripPoint {
  const label = `points[${i}]`;
  const o = objectAt(value, label);
  const id = optNum(o.id, `${label}.id`, { min: 0 });
  // JSON.stringify converts the NaN speed of a coarse GPS fix to null.
  const speed = o.speed === null ? Number.NaN : reqNum(o.speed, `${label}.speed`, { min: 0 });
  return {
    ...(id !== undefined ? { id } : {}),
    tripId: reqId(o.tripId, `${label}.tripId`),
    t: reqNum(o.t, `${label}.t`),
    lat: reqNum(o.lat, `${label}.lat`, { min: -90, max: 90 }),
    lng: reqNum(o.lng, `${label}.lng`, { min: -180, max: 180 }),
    speed,
    accuracy: reqNum(o.accuracy, `${label}.accuracy`, { min: 0 })
  };
}

function validateStop(value: unknown, i: number): Stop {
  const label = `stops[${i}]`;
  const o = objectAt(value, label);
  return {
    tripId: reqId(o.tripId, `${label}.tripId`),
    place: reqString(o.place, `${label}.place`),
    arriveAt: reqNum(o.arriveAt, `${label}.arriveAt`),
    departAt: reqNum(o.departAt, `${label}.departAt`),
    lat: reqNum(o.lat, `${label}.lat`, { min: -90, max: 90 }),
    lng: reqNum(o.lng, `${label}.lng`, { min: -180, max: 180 }),
    dwellS: reqNum(o.dwellS, `${label}.dwellS`, { min: 0 })
  };
}

function validateFill(value: unknown, i: number): ExportShape['fills'][number] {
  const label = `fills[${i}]`;
  const o = objectAt(value, label);
  const odoPhoto = optString(o.odoPhoto, `${label}.odoPhoto`);
  const billPhoto = optString(o.billPhoto, `${label}.billPhoto`);
  const ocrText = optString(o.ocrText, `${label}.ocrText`);
  return {
    id: reqId(o.id, `${label}.id`),
    vehicleId: reqId(o.vehicleId, `${label}.vehicleId`),
    at: reqNum(o.at, `${label}.at`),
    odo: reqNum(o.odo, `${label}.odo`, { min: 0 }),
    litres: reqNum(o.litres, `${label}.litres`, { min: 0 }),
    amount: reqNum(o.amount, `${label}.amount`, { min: 0 }),
    pricePerL: reqNum(o.pricePerL, `${label}.pricePerL`, { min: 0 }),
    station: reqString(o.station, `${label}.station`),
    isFull: reqBool(o.isFull, `${label}.isFull`),
    ...(odoPhoto !== undefined ? { odoPhoto } : {}),
    ...(billPhoto !== undefined ? { billPhoto } : {}),
    ...(ocrText !== undefined ? { ocrText } : {}),
    createdAt: reqNum(o.createdAt, `${label}.createdAt`)
  };
}

function validateSetting(value: unknown, i: number): Setting {
  const label = `settings[${i}]`;
  const o = objectAt(value, label);
  if (!('value' in o)) invalid(`${label} is missing a value.`);
  return { key: reqId(o.key, `${label}.key`), value: o.value };
}

function checkRelations(
  vehicles: Vehicle[],
  trips: Trip[],
  points: TripPoint[],
  stops: Stop[],
  fills: FuelFill[],
  settings: Setting[]
): void {
  const vehicleIds = new Set(vehicles.map((v) => v.id));
  const tripIds = new Set(trips.map((t) => t.id));
  trips.forEach((t, i) => {
    if (!vehicleIds.has(t.vehicleId)) invalid(`trips[${i}].vehicleId references an unknown vehicle.`);
  });
  points.forEach((p, i) => {
    if (!tripIds.has(p.tripId)) invalid(`points[${i}].tripId references an unknown trip.`);
  });
  stops.forEach((s, i) => {
    if (!tripIds.has(s.tripId)) invalid(`stops[${i}].tripId references an unknown trip.`);
  });
  fills.forEach((f, i) => {
    if (!vehicleIds.has(f.vehicleId)) invalid(`fills[${i}].vehicleId references an unknown vehicle.`);
  });
  uniqueIds(vehicles.map((v) => v.id), 'vehicle');
  uniqueIds(trips.map((t) => t.id), 'trip');
  uniqueIds(fills.map((f) => f.id), 'fill');
  uniqueIds(settings.map((s) => s.key), 'setting');
}

// --- Export / import ---------------------------------------------------------

export async function exportData(): Promise<Blob> {
  const fills = await db.fills.toArray();
  const encodedFills: ExportShape['fills'] = [];
  for (const fill of fills) {
    encodedFills.push({
      ...fill,
      odoPhoto: fill.odoPhoto ? await blobToDataUrl(fill.odoPhoto) : undefined,
      billPhoto: fill.billPhoto ? await blobToDataUrl(fill.billPhoto) : undefined
    });
  }
  const payload: ExportShape = {
    app: 'trackside',
    version: 1,
    exportedAt: new Date().toISOString(),
    vehicles: await db.vehicles.toArray(),
    trips: await db.trips.toArray(),
    points: await db.points.toArray(),
    stops: await db.stops.toArray(),
    fills: encodedFills,
    settings: await db.settings.toArray()
  };
  return new Blob([JSON.stringify(payload)], { type: 'application/json' });
}

export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

export async function importData(file: File): Promise<{ vehicles: number; trips: number; fills: number }> {
  if (file.size > MAX_BACKUP_BYTES) invalid('the file is too large.');
  const text = await file.text();
  if (text.length > MAX_BACKUP_BYTES) invalid('the file is too large.');

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error('Invalid TrackSide backup: the file is not valid JSON.');
  }
  if (!isObject(parsed)) invalid('the file must contain a JSON object.');
  if (parsed.app !== 'trackside') invalid('this is not a TrackSide backup.');
  if (parsed.version !== SUPPORTED_VERSION) {
    invalid(`unsupported backup version (expected ${SUPPORTED_VERSION}).`);
  }

  const vehicles = reqArray(parsed.vehicles, 'vehicles').map(validateVehicle);
  const trips = reqArray(parsed.trips, 'trips').map(validateTrip);
  const points = reqArray(parsed.points, 'points').map(validatePoint);
  const stops = reqArray(parsed.stops, 'stops').map(validateStop);
  const encodedFills = reqArray(parsed.fills, 'fills').map(validateFill);
  const settings = reqArray(parsed.settings, 'settings').map(validateSetting);

  const fills: FuelFill[] = [];
  for (const f of encodedFills) {
    fills.push({
      ...f,
      odoPhoto: f.odoPhoto ? await dataUrlToBlob(f.odoPhoto) : undefined,
      billPhoto: f.billPhoto ? await dataUrlToBlob(f.billPhoto) : undefined
    });
  }

  checkRelations(vehicles, trips, points, stops, fills, settings);

  await db.transaction(
    'rw',
    [db.vehicles, db.trips, db.points, db.stops, db.fills, db.settings],
    async () => {
      await Promise.all([
        db.vehicles.clear(),
        db.trips.clear(),
        db.points.clear(),
        db.stops.clear(),
        db.fills.clear(),
        db.settings.clear()
      ]);
      await db.vehicles.bulkPut(vehicles);
      await db.trips.bulkPut(trips);
      if (points.length) await db.points.bulkAdd(points.map(({ id: _id, ...p }) => p));
      if (stops.length) await db.stops.bulkAdd(stops);
      await db.fills.bulkPut(fills);
      for (const s of settings) {
        // Never restore an active trip: the app must choose/resume one itself.
        if (s.key === 'activeTripId') continue;
        await db.settings.put(s);
      }
    }
  );

  return {
    vehicles: vehicles.length,
    trips: trips.length,
    fills: fills.length
  };
}

export async function clearAllData(): Promise<void> {
  await db.delete();
}
