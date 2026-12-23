import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../lib/db';
import { useApp } from '../state';
import { Card, Icon, Modal, PageHead, Stat } from '../components/UI';
import { MapView } from '../components/MapView';
import { fmtDistance, fmtDuration } from '../lib/format';
import { discardTrip, endTrip, startTrip, type GpsStatus } from '../lib/recorder';
import { useRecorder } from '../lib/useRecorder';
import { lastOdometer } from '../lib/fuel';

interface GpsMeta {
  tone: 'ok' | 'warn' | 'err';
  label: string;
  hint: string;
}

function describeGps(status: GpsStatus): GpsMeta {
  switch (status) {
    case 'good':
      return { tone: 'ok', label: 'GPS locked', hint: 'Strong signal — distance and speed are recording.' };
    case 'weak':
      return {
        tone: 'warn',
        label: 'Weak GPS',
        hint: 'Low accuracy. Fixes this poor are skipped so distance stays honest — move away from roofs and tall buildings.'
      };
    case 'coarse':
      return {
        tone: 'err',
        label: 'Approximate location only',
        hint: 'Your phone is sharing an approximate position. Turn on Precise Location for TrackSide to record a real route.'
      };
    case 'error':
      return { tone: 'err', label: 'No GPS signal', hint: 'Retrying automatically. Keep the phone in open sky.' };
    case 'searching':
      return { tone: 'warn', label: 'Searching for GPS…', hint: 'Getting the first fix can take 10–30 seconds outdoors.' };
    default:
      return { tone: 'warn', label: 'GPS idle', hint: 'Start a recording to begin tracking.' };
  }
}

function GpsStrip({ gps, fixAgeS }: { gps: ReturnType<typeof useRecorder>['gps']; fixAgeS: number | null }) {
  const meta = describeGps(gps.status);
  return (
    <div className={`gps-strip ${meta.tone}`} role="status" aria-live="polite">
      <span className="gps-dot" aria-hidden="true" />
      <div className="gps-copy">
        <div className="gps-line">
          <strong>{meta.label}</strong>
          {gps.accuracy !== null && <span className="gps-chip">±{Math.round(gps.accuracy)} m</span>}
          {gps.accepted > 0 && <span className="gps-chip">{gps.accepted} pts</span>}
          {gps.restarts > 0 && <span className="gps-chip">restarted {gps.restarts}×</span>}
        </div>
        <span className="gps-hint">
          {fixAgeS === null
            ? 'Waiting for the first fix.'
            : fixAgeS <= 1
              ? 'Fix just now.'
              : `Last fix ${fixAgeS}s ago.`}{' '}
          {meta.hint}
        </span>
      </div>
    </div>
  );
}

export function Drive() {
  const { vehicle, nav } = useApp();
  const rec = useRecorder();
  const [odoStart, setOdoStart] = useState('');
  const [busy, setBusy] = useState(false);
  const [finishOpen, setFinishOpen] = useState(false);
  const [discardOpen, setDiscardOpen] = useState(false);
  const [odoEnd, setOdoEnd] = useState('');
  const [notes, setNotes] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [discardError, setDiscardError] = useState<string | null>(null);
  const [permission, setPermission] = useState<PermissionState | 'unknown'>('unknown');

  const fills = useLiveQuery(async () => {
    if (!vehicle) return [];
    return db.fills.where('vehicleId').equals(vehicle.id).toArray();
  }, [vehicle?.id]) ?? [];

  useEffect(() => {
    let status: PermissionStatus | null = null;
    if (navigator.permissions?.query) {
      navigator.permissions
        .query({ name: 'geolocation' })
        .then((s) => {
          status = s;
          setPermission(s.state);
          s.onchange = () => setPermission(s.state);
        })
        .catch(() => setPermission('unknown'));
    }
    return () => {
      if (status) status.onchange = null;
    };
  }, []);

  if (!vehicle) return null;

  const recording = rec.status === 'recording' || rec.status === 'finishing';
  const elapsed = rec.startedAt ? Math.max(0, (rec.now - rec.startedAt) / 1000) : 0;
  const liveAvg = elapsed > 0 ? rec.stats.distanceKm / (elapsed / 3600) : 0;
  const estimatedOdo = lastOdometer(fills, vehicle.initialOdo) + rec.stats.distanceKm;
  const gps = rec.gps;
  const fixAgeS = gps.lastFixAt ? Math.max(0, Math.round((rec.now - gps.lastFixAt) / 1000)) : null;
  const waitTooLong = fixAgeS === null && elapsed > 12;

  const begin = async () => {
    setFormError(null);
    const raw = odoStart.trim();
    let startValue: number | undefined;
    if (raw) {
      const parsed = Number(raw);
      if (!Number.isFinite(parsed) || parsed < 0) {
        setFormError('Starting odometer must be a number of at least 0.');
        return;
      }
      startValue = parsed;
    }
    setBusy(true);
    try {
      await startTrip(vehicle.id, startValue);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Could not start recording.');
    } finally {
      setBusy(false);
    }
  };

  const finish = async () => {
    setFormError(null);
    const raw = odoEnd.trim();
    let endValue: number | undefined;
    if (raw) {
      const parsed = Number(raw);
      if (!Number.isFinite(parsed) || parsed < 0) {
        setFormError('Ending odometer must be a number of at least 0.');
        return;
      }
      endValue = parsed;
    }
    setBusy(true);
    try {
      const current = rec.tripId ? await db.trips.get(rec.tripId) : undefined;
      const startValue = current?.odoStart;
      if (endValue !== undefined && startValue !== undefined && endValue < startValue) {
        setFormError('Ending odometer cannot be lower than the starting odometer.');
        return;
      }
      const id = await endTrip({ odoEnd: endValue, notes });
      setFinishOpen(false);
      setNotes('');
      setOdoEnd('');
      if (id) nav({ name: 'trip', id });
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Could not save this drive.');
    } finally {
      setBusy(false);
    }
  };

  const discard = async () => {
    setBusy(true);
    setDiscardError(null);
    try {
      await discardTrip();
      setDiscardOpen(false);
    } catch (err) {
      setDiscardError(err instanceof Error ? err.message : 'Could not discard this recording.');
    } finally {
      setBusy(false);
    }
  };

  if (!recording) {
    return (
      <div className="page">
        <PageHead
          eyebrow="Telemetry"
          title="Ready to roll"
          sub="TrackSide records GPS points every few seconds and turns them into distance, speed and stops."
        />

        {rec.error && (
          <div className="alert error" role="alert">
            {rec.error}
          </div>
        )}
        {permission === 'denied' && (
          <div className="alert warn" role="alert">
            Location is blocked for this site. Open your browser settings, allow location for TrackSide, then reload.
          </div>
        )}

        <div className="start-grid">
          <Card title="Before you start">
            <ul className="check-list">
              <li>
                <Icon name="check" size={16} /> Allow <strong>Precise Location</strong> for TrackSide. Approximate-only location cannot record a usable route.
              </li>
              <li>
                <Icon name="check" size={16} /> On Samsung/Android set TrackSide battery usage to <strong>Unrestricted</strong> and turn off battery saver.
              </li>
              <li>
                <Icon name="check" size={16} /> Keep the phone mounted and the screen on — TrackSide asks the browser to hold a wake lock.
              </li>
              <li>
                <Icon name="check" size={16} /> Keep TrackSide in the foreground with a clear view of the sky; a metal roof or magnet mount can block GPS.
              </li>
              <li>
                <Icon name="check" size={16} /> First fix can take 10–30 seconds outdoors. Points with poor accuracy are skipped.
              </li>
            </ul>
          </Card>

          <Card title="Start a recording">
            <label className="field">
              <span className="field-label">Starting odometer (optional)</span>
              <input
                className="input num"
                type="number"
                inputMode="numeric"
                placeholder={`e.g. ${Math.round(lastOdometer(fills, vehicle.initialOdo))}`}
                value={odoStart}
                onChange={(e) => setOdoStart(e.target.value)}
              />
              <span className="field-hint">Enter it now and the end reading later for odometer-accurate distance.</span>
            </label>
            {formError && <div className="alert error" role="alert">{formError}</div>}
            <button type="button" className="btn primary block lg" onClick={() => void begin()} disabled={busy}>
              <Icon name="drive" size={19} />
              {busy ? 'Starting…' : 'Start recording'}
            </button>
            <p className="muted small center">Recording continues while you browse other tabs in TrackSide.</p>
          </Card>
        </div>
      </div>
    );
  }

  return (
    <div className="page live-page">
      <PageHead
        eyebrow="Recording"
        title="Drive in progress"
        sub={`${fmtDuration(elapsed)} elapsed · ${rec.points.length} GPS points${gps.accuracy !== null ? ` · ±${Math.round(gps.accuracy)} m` : ''}`}
        action={
          <span className="pill live">
            <span className="live-dot" />
            LIVE
          </span>
        }
      />

      <GpsStrip gps={gps} fixAgeS={fixAgeS} />

      {rec.error && (
        <div className="alert error" role="alert">
          {rec.error}
        </div>
      )}

      {gps.status === 'coarse' && (
        <div className="alert warn" role="alert">
          <strong>Precise location is off.</strong> Open Android Settings → Apps → TrackSide → Permissions →
          Location and choose <strong>Precise</strong> (or “Use precise location”). TrackSide is receiving only an
          approximate position, so the route and distance cannot be recorded.
        </div>
      )}

      {waitTooLong && gps.status !== 'coarse' && (
        <div className="alert info" role="status">
          Still waiting for the first GPS fix. Go outdoors, make sure location is on, and keep TrackSide open.
          It retries automatically.
        </div>
      )}

      {gps.status === 'weak' && (
        <div className="alert warn" role="status">
          GPS accuracy is low (±{gps.accuracy !== null ? Math.round(gps.accuracy) : '?'} m). Poor fixes are being
          skipped, so distance may lag until the signal improves.
          {gps.accuracy !== null && gps.accuracy > 100 && (
            <>
              {' '}If this stays high, check that TrackSide is allowed <strong>Precise Location</strong> in Android
              Settings → Apps → TrackSide → Permissions → Location.
            </>
          )}
        </div>
      )}

      <MapView points={rec.points} follow height={300} className="card-padless" />

      <div className="stats-grid hero-stats">
        <Stat label="Distance" value={rec.stats.distanceKm.toFixed(2)} unit="km" tone="red" />
        <Stat label="Top speed" value={Math.round(rec.stats.topSpeed)} unit="km/h" />
        <Stat label="Live avg" value={Math.round(liveAvg)} unit="km/h" />
        <Stat label="Moving avg" value={Math.round(rec.stats.movingAvg)} unit="km/h" />
        <Stat label="Moving time" value={fmtDuration(rec.stats.movingS)} />
        <Stat label="Stopped" value={fmtDuration(rec.stats.idleS)} />
      </div>

      <div className="row-actions sticky-actions">
        <button
          type="button"
          className="btn danger"
          onClick={() => {
            setDiscardError(null);
            setDiscardOpen(true);
          }}
          disabled={busy}
        >
          Discard
        </button>
        <button
          type="button"
          className="btn primary"
          onClick={() => {
            setFormError(null);
            setFinishOpen(true);
          }}
          disabled={busy || rec.status === 'finishing'}
        >
          <Icon name="check" size={18} />
          Finish drive
        </button>
      </div>

      <Modal
        open={finishOpen}
        title="Finish this drive"
        onClose={() => {
          setFormError(null);
          setFinishOpen(false);
        }}
        footer={
          <>
            <button type="button" className="btn ghost" onClick={() => setFinishOpen(false)} disabled={busy}>
              Cancel
            </button>
            <button type="button" className="btn primary" onClick={() => void finish()} disabled={busy}>
              {busy ? 'Saving…' : 'Save drive'}
            </button>
          </>
        }
      >
        <div className="summary-strip">
          <div>
            <span className="stat-label">Distance</span>
            <strong className="num">{fmtDistance(rec.stats.distanceKm)}</strong>
          </div>
          <div>
            <span className="stat-label">Duration</span>
            <strong className="num">{fmtDuration(elapsed)}</strong>
          </div>
          <div>
            <span className="stat-label">Top speed</span>
            <strong className="num">{Math.round(rec.stats.topSpeed)} km/h</strong>
          </div>
        </div>
        {formError && <div className="alert error" role="alert">{formError}</div>}
        <label className="field">
          <span className="field-label">Ending odometer (optional)</span>
          <input
            className="input num"
            type="number"
            inputMode="numeric"
            placeholder={`≈ ${Math.round(estimatedOdo)}`}
            value={odoEnd}
            onChange={(e) => setOdoEnd(e.target.value)}
          />
          <span className="field-hint">If entered (and a start reading exists), odometer distance replaces GPS distance.</span>
        </label>
        <label className="field">
          <span className="field-label">Notes</span>
          <textarea
            className="input"
            rows={3}
            placeholder="Anything worth remembering about this drive…"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
          />
        </label>
      </Modal>

      <Modal
        open={discardOpen}
        title="Discard this recording?"
        onClose={() => {
          setDiscardError(null);
          setDiscardOpen(false);
        }}
        footer={
          <>
            <button
              type="button"
              className="btn ghost"
              onClick={() => {
                setDiscardError(null);
                setDiscardOpen(false);
              }}
              disabled={busy}
            >
              Keep recording
            </button>
            <button type="button" className="btn danger" onClick={() => void discard()} disabled={busy}>
              Discard
            </button>
          </>
        }
      >
        <p className="muted">The GPS points and stats will be deleted. This cannot be undone.</p>
        {discardError && <div className="alert error" role="alert">{discardError}</div>}
      </Modal>
    </div>
  );
}
