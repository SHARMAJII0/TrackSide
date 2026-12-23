import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../lib/db';
import { useApp } from '../state';
import { Card, Empty, Icon, Modal, PageHead, Stat } from '../components/UI';
import { MapView } from '../components/MapView';
import { fmtDateTime, fmtDistance, fmtDuration, fmtSpeed } from '../lib/format';

const tagOptions = ['Commute', 'Business', 'Personal', 'Road trip'];

export function TripDetail({ id }: { id: string }) {
  const { nav } = useApp();
  const trip = useLiveQuery(() => db.trips.get(id), [id]);
  const points = useLiveQuery(async () => {
    const rows = await db.points.where('tripId').equals(id).toArray();
    return rows
      .sort((a, b) => a.t - b.t)
      .filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lng))
      .map((p) => ({ lat: p.lat, lng: p.lng, speed: p.speed * 3.6, t: p.t }));
  }, [id]) ?? [];
  const stops = useLiveQuery(async () => {
    const rows = await db.stops.where('tripId').equals(id).toArray();
    return rows.sort((a, b) => a.arriveAt - b.arriveAt);
  }, [id]) ?? [];
  const [notes, setNotes] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [copied, setCopied] = useState(false);
  const [saveStatus, setSaveStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const tripId = trip?.id;
  useEffect(() => {
    if (trip) setNotes(trip.notes);
  }, [tripId]);

  if (trip === undefined) {
    return (
      <div className="page">
        <div className="skeleton-block" />
      </div>
    );
  }
  if (trip === null) {
    return (
      <div className="page">
        <Empty icon="info" title="Trip not found" body="It may have been deleted.">
          <button type="button" className="btn ghost" onClick={() => nav({ name: 'history' })}>
            Back to trips
          </button>
        </Empty>
      </div>
    );
  }

  const duration = ((trip.endedAt ?? Date.now()) - trip.startedAt) / 1000;
  const toggleTag = async (tag: string) => {
    const tags = trip.tags.includes(tag) ? trip.tags.filter((t) => t !== tag) : [...trip.tags, tag];
    setError(null);
    try {
      await db.trips.update(id, { tags });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update this tag.');
    }
  };

  const saveNotes = async () => {
    setError(null);
    try {
      await db.trips.update(id, { notes });
      setSaveStatus('Saved');
      setTimeout(() => setSaveStatus(null), 1600);
    } catch (err) {
      setSaveStatus(null);
      setError(err instanceof Error ? err.message : 'Could not save notes.');
    }
  };

  const share = async () => {
    const text = `TrackSide drive · ${fmtDistance(trip.distanceKm)} in ${fmtDuration(duration)} · avg ${fmtSpeed(trip.movingAvg)} · top ${Math.round(trip.topSpeed)} km/h`;
    try {
      if (navigator.share) {
        await navigator.share({ title: 'TrackSide drive', text });
        return;
      }
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch (err) {
      // Cancelling the native share sheet is not a failure.
      if (err && typeof err === 'object' && 'name' in err && (err as { name?: string }).name === 'AbortError') return;
      setError('Could not share on this device.');
    }
  };

  const remove = async () => {
    setError(null);
    try {
      await db.transaction('rw', db.points, db.stops, db.trips, async () => {
        await db.points.where('tripId').equals(id).delete();
        await db.stops.where('tripId').equals(id).delete();
        await db.trips.delete(id);
      });
      setConfirmDelete(false);
      nav({ name: 'history' });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not delete this drive.');
    }
  };

  return (
    <div className="page">
      <PageHead
        eyebrow="Drive"
        title={fmtDateTime(trip.startedAt)}
        sub={`${fmtDistance(trip.distanceKm)} · ${fmtDuration(duration)} · top ${Math.round(trip.topSpeed)} km/h`}
        action={
          <div className="head-actions">
            <button type="button" className="btn ghost sm" onClick={() => nav({ name: 'history' })}>
              <Icon name="back" size={16} />
              Back
            </button>
            <button type="button" className="btn ghost sm" onClick={share}>
              <Icon name="share" size={16} />
              {copied ? 'Copied' : 'Share'}
            </button>
          </div>
        }
      />

      {error && <div className="alert error" role="alert">{error}</div>}

      {points.length > 0 ? (
        <MapView
          points={points}
          stops={stops.map((s) => ({ lat: s.lat, lng: s.lng, label: s.place || 'Stop', dwellS: s.dwellS }))}
          height={340}
          className="card-padless"
          overlay={
            <div className="map-stats">
              <div>
                <span>Distance</span>
                <strong>{fmtDistance(trip.distanceKm)}</strong>
              </div>
              <div>
                <span>Moving</span>
                <strong>{fmtDuration(trip.movingS)}</strong>
              </div>
              <div>
                <span>Avg</span>
                <strong>{Math.round(trip.movingAvg)} km/h</strong>
              </div>
            </div>
          }
        />
      ) : (
        <Card>
          <Empty icon="pin" title="No route recorded" body="This drive was saved without GPS points, but the stats below still count." />
        </Card>
      )}

      <div className="stats-grid">
        <Stat label="Distance" value={trip.distanceKm.toFixed(trip.distanceKm < 10 ? 2 : 1)} unit="km" />
        <Stat label="Moving avg" value={Math.round(trip.movingAvg)} unit="km/h" />
        <Stat label="Overall avg" value={Math.round(trip.avgSpeed)} unit="km/h" />
        <Stat label="Top speed" value={Math.round(trip.topSpeed)} unit="km/h" tone="red" />
        <Stat label="Moving time" value={fmtDuration(trip.movingS)} />
        <Stat label="Stopped time" value={fmtDuration(trip.idleS)} />
        <Stat label="Start" value={new Date(trip.startedAt).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })} hint="Departure" />
        <Stat label="End" value={trip.endedAt ? new Date(trip.endedAt).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }) : '—'} hint="Arrival" />
      </div>

      {(trip.odoStart || trip.odoEnd) && (
        <Card title="Odometer">
          <div className="odo-row">
            <div>
              <div className="stat-label">Start</div>
              <div className="num strong">{trip.odoStart ? `${trip.odoStart.toLocaleString('en-IN')} km` : '—'}</div>
            </div>
            <div>
              <div className="stat-label">End</div>
              <div className="num strong">{trip.odoEnd ? `${trip.odoEnd.toLocaleString('en-IN')} km` : '—'}</div>
            </div>
            <div>
              <div className="stat-label">Odo distance</div>
              <div className="num strong">
                {trip.odoStart && trip.odoEnd ? `${(trip.odoEnd - trip.odoStart).toFixed(1)} km` : '—'}
              </div>
            </div>
          </div>
        </Card>
      )}

      <Card title={`Stops${stops.length ? ` (${stops.length})` : ''}`}>
        {stops.length === 0 ? (
          <p className="muted">No stops longer than 45 seconds were detected.</p>
        ) : (
          <div className="list">
            {stops.map((stop) => (
              <div key={stop.id} className="list-row static">
                <span className="list-icon amber">
                  <Icon name="pin" size={18} />
                </span>
                <span className="list-main">
                  <span className="list-title">{stop.place || `${stop.lat.toFixed(4)}, ${stop.lng.toFixed(4)}`}</span>
                  <span className="list-sub">
                    {new Date(stop.arriveAt).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })} →{' '}
                    {new Date(stop.departAt).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}
                  </span>
                </span>
                <span className="list-right">{fmtDuration(stop.dwellS)}</span>
              </div>
            ))}
          </div>
        )}
      </Card>

      <div className="two-col">
        <Card title="Tags">
          <div className="chip-row">
            {tagOptions.map((tag) => (
              <button
                key={tag}
                type="button"
                className={`chip ${trip.tags.includes(tag) ? 'active' : ''}`}
                aria-pressed={trip.tags.includes(tag)}
                onClick={() => void toggleTag(tag)}
              >
                {tag}
              </button>
            ))}
          </div>
          <p className="muted small">Tags help you separate business drives from personal ones.</p>
        </Card>

        <Card title="Notes">
          <label className="field">
            <span className="field-label">Notes</span>
            <textarea
              className="input"
              rows={4}
              placeholder="Toll, traffic, passengers, anything worth remembering…"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
            />
          </label>
          <div className="row-between">
            <span className="status ok" role="status">{saveStatus ?? ''}</span>
            <button type="button" className="btn primary sm" onClick={() => void saveNotes()}>
              Save notes
            </button>
          </div>
        </Card>
      </div>

      <div className="danger-row">
        <button type="button" className="btn danger sm" onClick={() => setConfirmDelete(true)}>
          <Icon name="trash" size={16} />
          Delete this drive
        </button>
      </div>

      <Modal
        open={confirmDelete}
        title="Delete this drive?"
        onClose={() => {
          setError(null);
          setConfirmDelete(false);
        }}
        footer={
          <>
            <button
              type="button"
              className="btn ghost"
              onClick={() => {
                setError(null);
                setConfirmDelete(false);
              }}
            >
              Cancel
            </button>
            <button type="button" className="btn danger" onClick={() => void remove()}>
              Delete
            </button>
          </>
        }
      >
        <p className="muted">This removes the route, stops and stats permanently. It cannot be undone.</p>
      </Modal>
    </div>
  );
}
