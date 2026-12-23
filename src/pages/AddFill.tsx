import { useEffect, useMemo, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db, uid } from '../lib/db';
import { useApp } from '../state';
import { Card, Field, Icon, PageHead, PhotoField, Spinner } from '../components/UI';
import { CropModal } from '../components/CropModal';
import { fmtDateTime, fmtMileage, fmtMoney } from '../lib/format';
import { readBill, readOdometer, type BillFields } from '../lib/ocr';

const FUEL_LABEL: Record<string, string> = {
  petrol: 'Petrol',
  diesel: 'Diesel',
  cng: 'CNG',
  ev: 'Electric',
  other: 'Other'
};

function toInputValue(ts: number): string {
  const d = new Date(ts);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function plateKey(value: string): string {
  return value.toUpperCase().replace(/[^A-Z0-9]/g, '');
}

/** Generous per-fill jump limit: beyond this we warn, we never block a fill. */
const MAX_ODO_JUMP_KM = 50_000;
const MAX_LITRES = 500;
const MAX_AMOUNT = 10_000_000;

function statusRole(message: string | null): 'status' | 'alert' {
  return message && /could not|failed|error|no values|unable/i.test(message) ? 'alert' : 'status';
}

type DetectedKey = 'odo' | 'litres' | 'amount' | 'price' | 'at' | 'station';

interface Detected {
  odo?: number;
  litres?: number;
  amount?: number;
  price?: number;
  at?: number;
  station?: string;
  fuelType?: 'petrol' | 'diesel' | 'cng' | null;
  vehicleReg?: string | null;
  odoConfidence?: number;
  billConfidence?: number;
}

export function AddFill() {
  const { vehicle, nav, units } = useApp();
  const [at, setAt] = useState(toInputValue(Date.now()));
  const [odo, setOdo] = useState('');
  const [litres, setLitres] = useState('');
  const [amount, setAmount] = useState('');
  const [price, setPrice] = useState('');
  const [priceAuto, setPriceAuto] = useState(true);
  const [station, setStation] = useState('');
  const [isFull, setIsFull] = useState(true);
  const [odoPhoto, setOdoPhoto] = useState<Blob | undefined>();
  const [billPhoto, setBillPhoto] = useState<Blob | undefined>();
  const [busy, setBusy] = useState<{ odo?: boolean; bill?: boolean }>({});
  const [scanMessage, setScanMessage] = useState<string | null>(null);
  const [scanFailed, setScanFailed] = useState(false);
  const [odoStatus, setOdoStatus] = useState<string | null>(null);
  const [billStatus, setBillStatus] = useState<string | null>(null);
  const [detected, setDetected] = useState<Detected | null>(null);
  const [applied, setApplied] = useState<Record<string, boolean>>({});
  const [warnings, setWarnings] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [cropTarget, setCropTarget] = useState<'odo' | 'bill' | null>(null);

  const edited = useRef<Set<string>>(new Set());
  const odoRaw = useRef('');
  const billRaw = useRef('');
  const odoRef = useRef<number | null>(null);
  const billRef = useRef<BillFields | null>(null);
  const odoConfRef = useRef(0);
  const billConfRef = useRef(0);
  // OCR can finish after the user has edited a field; always read current text.
  const litresRef = useRef(litres);
  const amountRef = useRef(amount);

  const ocrBusy = Boolean(busy.odo || busy.bill);
  const hasPhotos = Boolean(odoPhoto || billPhoto);

  const fills = useLiveQuery(async () => {
    if (!vehicle) return [];
    return db.fills.where('vehicleId').equals(vehicle.id).toArray();
  }, [vehicle?.id]) ?? [];

  useEffect(() => {
    litresRef.current = litres;
    amountRef.current = amount;
  }, [litres, amount]);

  useEffect(() => {
    if (!priceAuto) return;
    const l = Number(litres);
    const a = Number(amount);
    if (l > 0 && a > 0) setPrice((a / l).toFixed(2));
    else setPrice('');
  }, [litres, amount, priceAuto]);

  const preview = useMemo(() => {
    const draftOdo = Number(odo);
    const draftLitres = Number(litres);
    if (!isFull || draftOdo <= 0 || draftLitres <= 0) return null;
    const previous = fills
      .filter((f) => f.isFull && f.odo < draftOdo)
      .sort((a, b) => b.odo - a.odo)[0];
    if (!previous) return null;
    const partialLitres = fills
      .filter((f) => f.odo > previous.odo && f.odo <= draftOdo)
      .reduce((sum, f) => sum + f.litres, 0);
    const totalLitres = partialLitres + draftLitres;
    const distance = draftOdo - previous.odo;
    if (totalLitres <= 0 || distance <= 0) return null;
    return { kmpl: distance / totalLitres, distance, totalLitres };
  }, [fills, isFull, odo, litres]);

  // Advisory checks only — none of these block saving a real fill-up.
  const formWarnings = useMemo(() => {
    const list: string[] = [];
    const parsedAt = new Date(at).getTime();
    if (Number.isFinite(parsedAt) && parsedAt > Date.now() + 5 * 60 * 1000) {
      list.push('Date & time is in the future. Check it before saving.');
    }
    const parsedOdo = Number(odo);
    const initial = Math.round(vehicle?.initialOdo ?? 0);
    const previous = fills.reduce((max, f) => Math.max(max, f.odo), initial);
    if (odo.trim() && Number.isFinite(parsedOdo) && parsedOdo >= 0 && previous > 0) {
      if (parsedOdo < previous) {
        list.push(`Odometer is below the last known reading (${previous.toLocaleString('en-IN')} km). Check for a missing digit.`);
      } else if (parsedOdo - previous > MAX_ODO_JUMP_KM) {
        list.push(
          `Odometer jump of ${Math.round(parsedOdo - previous).toLocaleString('en-IN')} km is unusually large. Check for an extra digit.`
        );
      }
    }
    const parsedLitres = Number(litres);
    if (litres.trim() && Number.isFinite(parsedLitres) && parsedLitres > MAX_LITRES) {
      list.push('Litres look unusually high. Check the pump reading.');
    }
    const parsedAmount = Number(amount);
    if (amount.trim() && Number.isFinite(parsedAmount) && parsedAmount > MAX_AMOUNT) {
      list.push('Amount looks unusually high. Check the bill total.');
    }
    return list;
  }, [at, odo, litres, amount, fills, vehicle?.initialOdo]);

  const maxOdo = fills.reduce((max, f) => Math.max(max, f.odo), 0);
  // The last known reading helps the scanner reject a missing leading digit.
  const knownOdo = Math.max(maxOdo, Math.round(vehicle?.initialOdo ?? 0));

  if (!vehicle) return null;

  const noteEdit = (key: DetectedKey) => {
    edited.current.add(key);
    setApplied((prev) => (prev[key] ? { ...prev, [key]: false } : prev));
  };

  const refreshWarnings = () => {
    const list: string[] = [];
    const bill = billRef.current;
    const gauge = odoRef.current;

    if (bill) {
      if (bill.fuelType && vehicle.fuelType !== 'other' && bill.fuelType !== vehicle.fuelType) {
        list.push(
          `The bill mentions ${FUEL_LABEL[bill.fuelType] ?? bill.fuelType}, but ${vehicle.name} is set to ${
            FUEL_LABEL[vehicle.fuelType] ?? vehicle.fuelType
          }.`
        );
      }
      if (bill.vehicleReg && vehicle.plate) {
        const billReg = plateKey(bill.vehicleReg);
        const plate = plateKey(vehicle.plate);
        if (billReg && plate && billReg !== plate && !billReg.endsWith(plate) && !plate.endsWith(billReg)) {
          list.push(`The bill's vehicle looks like ${bill.vehicleReg}, but this vehicle is ${vehicle.plate}.`);
        }
      }
      if (bill.odo !== null && gauge !== null && Math.abs(bill.odo - gauge) > Math.max(25, gauge * 0.01)) {
        list.push(
          `Bill odometer (${bill.odo.toLocaleString('en-IN')} km) does not match the gauge photo (${gauge.toLocaleString(
            'en-IN'
          )} km).`
        );
      }
      if (bill.pricePerL !== null && bill.litres !== null && bill.amount !== null && bill.litres > 0) {
        const computed = bill.amount / bill.litres;
        if (Math.abs(bill.pricePerL - computed) > Math.max(1, computed * 0.04)) {
          list.push(
            `Printed rate ${fmtMoney(bill.pricePerL, 2)}/L does not match total ÷ litres (${fmtMoney(
              computed,
              2
            )}/L). Check the litres and total.`
          );
        }
      }
    }

    const confidences = [odoConfRef.current, billConfRef.current].filter((value) => value > 0);
    if (confidences.length && Math.min(...confidences) < 65) {
      list.push('One photo was hard to read (low confidence). Double-check every detected value.');
    }

    setWarnings(list);
  };

  const applyBillFields = (fields: BillFields): number => {
    let found = 0;
    const nextApplied: Partial<Record<DetectedKey, boolean>> = {};

    if (fields.date !== null) {
      found++;
      if (!edited.current.has('at')) {
        setAt(toInputValue(fields.date));
        nextApplied.at = true;
      } else {
        nextApplied.at = false;
      }
    }
    if (fields.litres !== null) {
      found++;
      if (!edited.current.has('litres')) {
        setLitres(String(fields.litres));
        nextApplied.litres = true;
      } else {
        nextApplied.litres = false;
      }
    }
    if (fields.amount !== null) {
      found++;
      if (!edited.current.has('amount')) {
        setAmount(String(fields.amount));
        nextApplied.amount = true;
      } else {
        nextApplied.amount = false;
      }
    }
    if (fields.station !== null) {
      found++;
      if (!edited.current.has('station')) {
        setStation(fields.station);
        nextApplied.station = true;
      } else {
        nextApplied.station = false;
      }
    }
    if (fields.pricePerL !== null) found++;

    if (!edited.current.has('price')) {
      const knownLitres = nextApplied.litres === false ? Number(litresRef.current) : fields.litres;
      const knownAmount = nextApplied.amount === false ? Number(amountRef.current) : fields.amount;
      if (knownLitres !== null && knownAmount !== null && knownLitres > 0) {
        setPriceAuto(true);
        nextApplied.price = true;
      } else if (fields.pricePerL !== null) {
        setPrice(fields.pricePerL.toFixed(2));
        setPriceAuto(false);
        nextApplied.price = true;
      }
    } else {
      nextApplied.price = false;
    }

    // A bill often prints the odometer too. Prefer a successful gauge scan,
    // but fall back to the bill when the gauge photo could not be read.
    if (fields.odo !== null) {
      found++;
      const gaugeRead = odoRef.current !== null;
      if (!edited.current.has('odo') && (!odoPhoto || !gaugeRead)) {
        setOdo(String(fields.odo));
        nextApplied.odo = true;
      } else if (edited.current.has('odo')) {
        nextApplied.odo = false;
      }
    }

    setApplied((prev) => ({ ...prev, ...nextApplied }));
    return found;
  };

  const scanOdometer = async (photo?: Blob): Promise<boolean> => {
    const blob = photo ?? odoPhoto;
    if (!blob) return false;
    setBusy((prev) => ({ ...prev, odo: true }));
    setOdoStatus('Starting scanner…');
    setScanMessage(null);
    setScanFailed(false);
    try {
      const result = await readOdometer(blob, setOdoStatus, { known: knownOdo });
      const value = result.value;
      odoRaw.current = result.text;
      odoConfRef.current = result.confidence;
      if (value !== null) {
        odoRef.current = value;
        setDetected((prev) => ({
          ...(prev ?? {}),
          odo: value,
          odoConfidence: result.confidence
        }));
        if (!edited.current.has('odo')) {
          setOdo(String(value));
          setApplied((prev) => ({ ...prev, odo: true }));
          setOdoStatus(`Read ${value.toLocaleString('en-IN')} km — check it before saving.`);
        } else {
          setOdoStatus(`Detected ${value.toLocaleString('en-IN')} km, but kept your entry.`);
        }
      } else {
        setOdoStatus('Could not read the digits. Try a closer, straighter photo or type it manually.');
      }
      refreshWarnings();
      return value !== null;
    } catch (err) {
      setOdoStatus(err instanceof Error ? err.message : 'OCR failed.');
      return false;
    } finally {
      setBusy((prev) => ({ ...prev, odo: false }));
    }
  };

  const scanBill = async (photo?: Blob): Promise<boolean> => {
    const blob = photo ?? billPhoto;
    if (!blob) return false;
    setBusy((prev) => ({ ...prev, bill: true }));
    setBillStatus('Starting scanner…');
    setScanMessage(null);
    setScanFailed(false);
    try {
      const { fields, text, confidence } = await readBill(blob, setBillStatus);
      billRaw.current = text;
      billRef.current = fields;
      billConfRef.current = confidence;
      const computedRate =
        fields.pricePerL ??
        (fields.litres !== null && fields.amount !== null && fields.litres > 0
          ? round2(fields.amount / fields.litres)
          : null);
      setDetected((prev) => ({
        ...(prev ?? {}),
        litres: fields.litres ?? prev?.litres,
        amount: fields.amount ?? prev?.amount,
        price: computedRate ?? prev?.price,
        at: fields.date ?? prev?.at,
        station: fields.station ?? prev?.station,
        fuelType: fields.fuelType ?? prev?.fuelType,
        vehicleReg: fields.vehicleReg ?? prev?.vehicleReg,
        // Keep a successful gauge reading; the bill odometer is the fallback.
        odo: prev?.odo ?? fields.odo ?? undefined,
        billConfidence: confidence
      }));

      const found = applyBillFields(fields);
      setBillStatus(
        found > 0
          ? `Read ${found} detail${found === 1 ? '' : 's'} — confirm each value below.`
          : 'Could not read the bill. Enter the values manually or retake the photo.'
      );
      refreshWarnings();
      return found > 0;
    } catch (err) {
      setBillStatus(err instanceof Error ? err.message : 'OCR failed.');
      return false;
    } finally {
      setBusy((prev) => ({ ...prev, bill: false }));
    }
  };

  const scanAll = async () => {
    if (!odoPhoto && !billPhoto) return;
    const results: boolean[] = [];
    if (odoPhoto) results.push(await scanOdometer(odoPhoto));
    if (billPhoto) results.push(await scanBill(billPhoto));
    const total = results.length;
    const read = results.filter(Boolean).length;
    setScanFailed(read === 0);
    setScanMessage(
      read > 0
        ? `Scan finished: ${read} of ${total} photos read. Check every value before saving.`
        : `Scan finished: 0 of ${total} photos read — no values detected. Enter the details manually or retake the photos.`
    );
  };

  const useDetected = (key: DetectedKey) => {
    if (!detected) return;
    if (key === 'odo' && detected.odo !== undefined) setOdo(String(detected.odo));
    if (key === 'litres' && detected.litres !== undefined) setLitres(String(detected.litres));
    if (key === 'amount' && detected.amount !== undefined) setAmount(String(detected.amount));
    if (key === 'price' && detected.price !== undefined) {
      setPrice(detected.price.toFixed(2));
      setPriceAuto(false);
    }
    if (key === 'at' && detected.at !== undefined) setAt(toInputValue(detected.at));
    if (key === 'station' && detected.station) setStation(detected.station);
    setApplied((prev) => ({ ...prev, [key]: true }));
  };

  const dismissDetected = () => {
    setDetected(null);
    setApplied({});
    setWarnings([]);
    setScanMessage(null);
    setScanFailed(false);
    setOdoStatus(null);
    setBillStatus(null);
    setError(null);
  };

  const save = async () => {
    const parsedOdo = Number(odo);
    const parsedLitres = Number(litres);
    const parsedAmount = Number(amount);
    const parsedPrice = Number(price);
    const parsedAt = new Date(at).getTime();
    if (!isFinite(parsedOdo) || parsedOdo <= 0) return setError('Enter a valid odometer reading.');
    if (!isFinite(parsedLitres) || parsedLitres <= 0) return setError('Enter the litres filled.');
    if (!isFinite(parsedAmount) || parsedAmount <= 0) return setError('Enter the amount paid.');
    if (!isFinite(parsedAt)) return setError('Enter a valid date.');
    setError(null);
    setSaving(true);
    try {
      const ocrText = [
        odoRaw.current && `--- Odometer photo ---\n${odoRaw.current}`,
        billRaw.current && `--- Fuel bill ---\n${billRaw.current}`
      ]
        .filter(Boolean)
        .join('\n\n');
      await db.fills.put({
        id: uid(),
        vehicleId: vehicle.id,
        at: parsedAt,
        odo: parsedOdo,
        litres: parsedLitres,
        amount: parsedAmount,
        pricePerL: isFinite(parsedPrice) && parsedPrice > 0 ? parsedPrice : parsedAmount / parsedLitres,
        station: station.trim(),
        isFull,
        odoPhoto,
        billPhoto,
        ocrText: ocrText || undefined,
        createdAt: Date.now()
      });
      nav({ name: 'fuel' });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save this fill-up.');
      setSaving(false);
    }
  };

  const confidence = [detected?.odoConfidence, detected?.billConfidence].filter(
    (value): value is number => typeof value === 'number' && value > 0
  );
  const lowestConfidence = confidence.length ? Math.min(...confidence) : null;

  const detectedRows: {
    key: DetectedKey;
    label: string;
    value: string;
    filled: boolean;
  }[] = [];
  if (detected?.odo !== undefined) {
    detectedRows.push({
      key: 'odo',
      label: 'Odometer',
      value: `${detected.odo.toLocaleString('en-IN')} km`,
      filled: Boolean(applied.odo)
    });
  }
  if (detected?.litres !== undefined) {
    detectedRows.push({ key: 'litres', label: 'Litres', value: `${detected.litres} L`, filled: Boolean(applied.litres) });
  }
  if (detected?.amount !== undefined) {
    detectedRows.push({
      key: 'amount',
      label: 'Total',
      value: fmtMoney(detected.amount, 2),
      filled: Boolean(applied.amount)
    });
  }
  if (detected?.price !== undefined) {
    detectedRows.push({
      key: 'price',
      label: 'Rate',
      value: `${fmtMoney(detected.price, 2)} / L`,
      filled: Boolean(applied.price)
    });
  }
  if (detected?.at !== undefined) {
    detectedRows.push({ key: 'at', label: 'Date & time', value: fmtDateTime(detected.at), filled: Boolean(applied.at) });
  }
  if (detected?.station) {
    detectedRows.push({ key: 'station', label: 'Station', value: detected.station, filled: Boolean(applied.station) });
  }

  return (
    <div className="page">
      <PageHead
        eyebrow="Fuel log"
        title="Add fill-up"
        sub="Photograph the pump display and the bill — TrackSide fills the form, you confirm."
        action={
          <button type="button" className="btn ghost sm" onClick={() => nav({ name: 'fuel' })}>
            <Icon name="back" size={16} />
            Back
          </button>
        }
      />

      <div className="two-col form-layout">
        <div className="stack">
          <Card title="Fuel station">
            <div className="form-grid">
              <Field label="Date & time">
                <input
                  className="input"
                  type="datetime-local"
                  value={at}
                  onChange={(e) => {
                    setAt(e.target.value);
                    noteEdit('at');
                  }}
                />
              </Field>
              <Field label="Station (optional)">
                <input
                  className="input"
                  type="text"
                  placeholder="HP, Indian Oil, Shell…"
                  value={station}
                  onChange={(e) => {
                    setStation(e.target.value);
                    noteEdit('station');
                  }}
                />
              </Field>
            </div>

            <div className="form-grid">
              <Field label="Odometer (km)">
                <input
                  className="input num"
                  type="number"
                  inputMode="numeric"
                  placeholder="e.g. 24530"
                  value={odo}
                  onChange={(e) => {
                    setOdo(e.target.value);
                    noteEdit('odo');
                  }}
                />
              </Field>
              <Field label="Litres">
                <input
                  className="input num"
                  type="number"
                  inputMode="decimal"
                  step="0.01"
                  placeholder="e.g. 12.45"
                  value={litres}
                  onChange={(e) => {
                    setLitres(e.target.value);
                    noteEdit('litres');
                  }}
                />
              </Field>
              <Field label="Amount (₹)">
                <input
                  className="input num"
                  type="number"
                  inputMode="decimal"
                  step="0.01"
                  placeholder="e.g. 1300"
                  value={amount}
                  onChange={(e) => {
                    setAmount(e.target.value);
                    noteEdit('amount');
                  }}
                />
              </Field>
              <Field label="Price per litre" hint={priceAuto ? 'Auto-calculated from amount ÷ litres' : undefined}>
                <input
                  className="input num"
                  type="number"
                  inputMode="decimal"
                  step="0.01"
                  placeholder="Auto"
                  value={price}
                  onChange={(e) => {
                    setPrice(e.target.value);
                    setPriceAuto(false);
                    noteEdit('price');
                  }}
                />
              </Field>
            </div>

            <label className="toggle">
              <input type="checkbox" checked={isFull} onChange={(e) => setIsFull(e.target.checked)} />
              <span>
                <strong>Full tank</strong>
                <small>Required for real mileage — untick for partial fills.</small>
              </span>
            </label>

            {formWarnings.map((warning) => (
              <div key={warning} className="alert warn" role="status">
                {warning}
              </div>
            ))}
            {error && <div className="alert error" role="alert">{error}</div>}

            <div className="save-bar">
              <button type="button" className="btn primary block lg" onClick={() => void save()} disabled={saving}>
                <Icon name="check" size={18} />
                {saving ? 'Saving…' : 'Save fill-up'}
              </button>
            </div>
          </Card>
        </div>

        <div className="stack">
          <Card
            title="Photo scan"
            action={<span className="badge gray">Free · on-device</span>}
          >
            <p className="muted small">
              Take one photo of the odometer and one of the bill. The scanner reads the date and time, litres, total,
              rate, station, vehicle number and odometer, then fills the form. It starts automatically when you add a
              photo.
            </p>
            <button
              type="button"
              className="btn primary block lg"
              onClick={() => void scanAll()}
              disabled={!hasPhotos || ocrBusy}
            >
              <Icon name="camera" size={18} />
              {ocrBusy ? 'Scanning…' : 'Scan both photos'}
            </button>
            {scanMessage && (
              <div className="ocr-status" role={scanFailed ? 'alert' : 'status'}>
                {scanMessage}
              </div>
            )}
            <p className="muted small">
              First scan needs internet to download the OCR engine; after that it works offline. Photos never leave this
              device.
            </p>
          </Card>

          {detected && (detectedRows.length > 0 || detected.fuelType || detected.vehicleReg) && (
            <Card
              title="Detected from photos"
              action={
                <button type="button" className="btn ghost sm" onClick={dismissDetected}>
                  Dismiss
                </button>
              }
            >
              <div className="detected-list">
                {detectedRows.map((row) => (
                  <div key={row.key} className={`detected-row ${row.filled ? 'filled' : ''}`}>
                    <span className="detected-label">{row.label}</span>
                    <span className="detected-value">{row.value}</span>
                    {row.filled ? (
                      <span className="badge green">Filled</span>
                    ) : (
                      <button type="button" className="btn sm ghost" onClick={() => useDetected(row.key)}>
                        Use
                      </button>
                    )}
                  </div>
                ))}
              </div>

              {(detected.fuelType || detected.vehicleReg) && (
                <p className="detected-meta muted small">
                  {detected.fuelType ? `Fuel: ${FUEL_LABEL[detected.fuelType] ?? detected.fuelType}` : null}
                  {detected.fuelType && detected.vehicleReg ? ' · ' : null}
                  {detected.vehicleReg ? `Vehicle on bill: ${detected.vehicleReg}` : null}
                </p>
              )}

              {lowestConfidence !== null && (
                <p className="detected-meta muted small">
                  Scan confidence {Math.round(lowestConfidence)}%
                  {lowestConfidence < 65 ? ' — low, check every value.' : '.'}
                </p>
              )}

              {warnings.map((warning) => (
                <div key={warning} className="alert warn" role="status">
                  {warning}
                </div>
              ))}

              <p className="muted small">
                OCR can misread. Values you typed yourself are never overwritten; tap <strong>Use</strong> to replace
                them. Confirm everything before saving.
              </p>
            </Card>
          )}

          <Card title="Odometer photo" action={<span className="badge gray">Auto-read</span>}>
            <PhotoField
              label="Odometer"
              blob={odoPhoto}
              disabled={ocrBusy}
              onChange={(blob) => {
                setOdoPhoto(blob);
                if (blob) {
                  void scanOdometer(blob);
                } else {
                  setOdoStatus(null);
                }
              }}
            />
            <div className="scan-actions">
              <button
                type="button"
                className="btn ghost sm"
                onClick={() => void scanOdometer()}
                disabled={!odoPhoto || Boolean(busy.odo)}
              >
                <Icon name="camera" size={16} />
                Read again
              </button>
              <button
                type="button"
                className="btn ghost sm"
                onClick={() => setCropTarget('odo')}
                disabled={!odoPhoto || ocrBusy}
              >
                <Icon name="crop" size={16} />
                Crop
              </button>
            </div>
            <p className="muted small">
              Fill the frame with the digits, or tap Crop to select just the odometer. Straight-on and well lit reads best.
            </p>
            {odoStatus && (
              <div className="ocr-status" role={statusRole(odoStatus)}>
                {busy.odo ? <Spinner label={odoStatus} /> : <span>{odoStatus}</span>}
              </div>
            )}
            {odoRaw.current && (
              <details className="ocr-details">
                <summary>What the scanner saw</summary>
                <pre className="ocr-raw">{odoRaw.current}</pre>
              </details>
            )}
          </Card>

          <Card title="Fuel bill" action={<span className="badge gray">Auto-read</span>}>
            <PhotoField
              label="Fuel bill"
              blob={billPhoto}
              disabled={ocrBusy}
              onChange={(blob) => {
                setBillPhoto(blob);
                if (blob) {
                  void scanBill(blob);
                } else {
                  setBillStatus(null);
                }
              }}
            />
            <div className="scan-actions">
              <button
                type="button"
                className="btn ghost sm"
                onClick={() => void scanBill()}
                disabled={!billPhoto || Boolean(busy.bill)}
              >
                <Icon name="camera" size={16} />
                Read again
              </button>
              <button
                type="button"
                className="btn ghost sm"
                onClick={() => setCropTarget('bill')}
                disabled={!billPhoto || ocrBusy}
              >
                <Icon name="crop" size={16} />
                Crop
              </button>
            </div>
            <p className="muted small">
              Keep the bill flat and in frame. If a value is missed, tap Crop and select just the bill table.
            </p>
            {billStatus && (
              <div className="ocr-status" role={statusRole(billStatus)}>
                {busy.bill ? <Spinner label={billStatus} /> : <span>{billStatus}</span>}
              </div>
            )}
            {billRaw.current && (
              <details className="ocr-details">
                <summary>What the scanner saw</summary>
                <pre className="ocr-raw">{billRaw.current}</pre>
              </details>
            )}
          </Card>

          {preview && (
            <Card title="Mileage preview" className="preview-card">
              <div className="preview-value num">
                {fmtMileage(preview.kmpl, units)}
                <span className="preview-note">since last full tank</span>
              </div>
              <p className="muted small">
                {preview.distance.toFixed(0)} km ÷ {preview.totalLitres.toFixed(2)} L (including partial fills)
              </p>
            </Card>
          )}
        </div>
      </div>

      <CropModal
        open={cropTarget === 'odo'}
        blob={odoPhoto}
        title="Crop odometer photo"
        onClose={() => setCropTarget(null)}
        onApply={(cropped) => {
          setOdoPhoto(cropped);
          void scanOdometer(cropped);
        }}
      />
      <CropModal
        open={cropTarget === 'bill'}
        blob={billPhoto}
        title="Crop fuel bill"
        onClose={() => setCropTarget(null)}
        onApply={(cropped) => {
          setBillPhoto(cropped);
          void scanBill(cropped);
        }}
      />
    </div>
  );
}
