import { useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db, type FuelFill } from '../lib/db';
import { useApp } from '../state';
import { Card, Empty, Icon, Modal, PageHead, Stat } from '../components/UI';
import { ListRow } from '../components/ListRow';
import { computeFuel } from '../lib/fuel';
import { fmtDate, fmtDistance, fmtMileage, fmtMoney, fmtTime, monthStart } from '../lib/format';

export function Fuel() {
  const { vehicle, nav, units } = useApp();
  const vid = vehicle?.id;
  const fills = useLiveQuery(async () => {
    if (!vid) return [];
    return db.fills.where('vehicleId').equals(vid).toArray();
  }, [vid]) ?? [];
  const [toDelete, setToDelete] = useState<FuelFill | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const summary = computeFuel(fills);
  const rows = [...summary.rows].sort((a, b) => b.at - a.at);
  const latestMileage = summary.rows.find((r) => r.kmpl !== null)?.kmpl ?? null;
  const range = vehicle?.tankLitres && latestMileage ? Math.round(vehicle.tankLitres * latestMileage) : null;

  const remove = async () => {
    if (!toDelete) return;
    setBusy(true);
    setError(null);
    try {
      await db.fills.delete(toDelete.id);
      setToDelete(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not delete this fill-up.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="page">
      <PageHead
        eyebrow="Fuel log"
        title="Fill-ups & mileage"
        sub={`${fills.length} fill-up${fills.length === 1 ? '' : 's'} · mileage is measured between full tanks`}
        action={
          <button type="button" className="btn primary" onClick={() => nav({ name: 'addfill' })}>
            <Icon name="plus" size={18} />
            Add fill-up
          </button>
        }
      />

      {fills.length === 0 ? (
        <Empty
          icon="fuel"
          title="No fill-ups logged"
          body="Log two full-tank fill-ups with odometer readings and TrackSide will calculate real mileage, cost per km and range."
        >
          <button type="button" className="btn primary" onClick={() => nav({ name: 'addfill' })}>
            Log first fill-up
          </button>
        </Empty>
      ) : (
        <>
          <div className="stats-grid">
            <Stat label="Overall mileage" value={fmtMileage(summary.overallKmpl, units)} hint={`${summary.fullCount} full tank${summary.fullCount === 1 ? '' : 's'}`} tone="green" />
            <Stat label="Measured distance" value={summary.totalDistance > 0 ? fmtDistance(summary.totalDistance) : '—'} hint="Between full tanks" />
            <Stat label="Fuel spend" value={fmtMoney(summary.totalSpend)} hint={`${summary.totalLitres.toFixed(1)} L`} tone="amber" />
            <Stat label="Cost per km" value={summary.costPerKm !== null ? fmtMoney(summary.costPerKm, 2) : '—'} hint="Fuel only" />
          </div>

          {range !== null && (
            <Card title="Full-tank range estimate">
              <div className="range-row">
                <div>
                  <div className="hero-odo small-hero num">
                    ~{range}
                    <span>km</span>
                  </div>
                  <p className="muted small">
                    Based on {fmtMileage(latestMileage, units)} and a {vehicle?.tankLitres} L tank. Real range drops with traffic, AC and hills.
                  </p>
                </div>
                <div className="range-detail">
                  <div>
                    <span className="stat-label">Avg price</span>
                    <strong className="num">{fmtMoney(summary.avgPricePerL ?? 0, 2)}/L</strong>
                  </div>
                  <div>
                    <span className="stat-label">Fills this month</span>
                    <strong className="num">
                      {fills.filter((f) => f.at >= monthStart()).length}
                    </strong>
                  </div>
                </div>
              </div>
            </Card>
          )}

          <Card title="History">
            <div className="list">
              {rows.map((row) => (
                <ListRow
                  key={row.id}
                  icon="fuel"
                  title={
                    <>
                      {fmtMoney(row.amount, 2)} · {row.litres.toFixed(2)} L
                      <span className={`badge ${row.isFull ? 'green' : 'gray'}`}>{row.isFull ? 'Full' : 'Partial'}</span>
                    </>
                  }
                  sub={`${fmtDate(row.at)} ${fmtTime(row.at)} · ${row.station || 'Fuel station'} · ${fmtMoney(row.pricePerL, 2)}/L · ${Math.round(row.odo).toLocaleString('en-IN')} km`}
                  right={row.kmpl !== null ? fmtMileage(row.kmpl, units) : row.costSince !== null ? `${fmtDistance(row.distanceSince ?? 0)} since full` : '—'}
                  actions={
                    <button
                      type="button"
                      className="icon-btn danger"
                      aria-label={`Delete fill-up of ${fmtMoney(row.amount, 2)} on ${fmtDate(row.at)}`}
                      onClick={() => {
                        setError(null);
                        setToDelete(row);
                      }}
                    >
                      <Icon name="trash" size={16} />
                    </button>
                  }
                />
              ))}
            </div>
          </Card>

          <Card title="How this is measured">
            <p className="muted">
              Mileage only appears after two <strong>full-tank</strong> fill-ups. Partial fills are added to the litres counted at the
              next full tank, so the numbers stay honest. Odometer readings drive the distance — photographing them saves typing.
            </p>
          </Card>
        </>
      )}

      <Modal
        open={toDelete !== null}
        title="Delete this fill-up?"
        onClose={() => {
          setError(null);
          setToDelete(null);
        }}
        footer={
          <>
            <button
              type="button"
              className="btn ghost"
              onClick={() => {
                setError(null);
                setToDelete(null);
              }}
              disabled={busy}
            >
              Cancel
            </button>
            <button
              type="button"
              className="btn danger"
              aria-label={toDelete ? `Delete fill-up of ${fmtMoney(toDelete.amount, 2)} on ${fmtDate(toDelete.at)}` : 'Delete fill-up'}
              onClick={() => void remove()}
              disabled={busy}
            >
              Delete
            </button>
          </>
        }
      >
        <p className="muted">
          {toDelete ? `${fmtMoney(toDelete.amount, 2)} on ${fmtDate(toDelete.at)} will be removed. Mileage for later fills may change.` : ''}
        </p>
        {error && <div className="alert error" role="alert">{error}</div>}
      </Modal>
    </div>
  );
}
