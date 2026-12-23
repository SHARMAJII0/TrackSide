import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../lib/db';
import { useApp } from '../state';
import { Card, Empty, Icon, PageHead, Stat } from '../components/UI';
import { fmtDate, fmtDateTime, fmtDistance, fmtDuration, fmtMileage, fmtMoney, fmtSpeed, monthStart, relativeDay, startOfWeek } from '../lib/format';
import { computeFuel, lastOdometer } from '../lib/fuel';
import { useRecorder } from '../lib/useRecorder';
import { ListRow } from '../components/ListRow';

export function Dashboard() {
  const { vehicle, nav, units } = useApp();
  const rec = useRecorder();
  const vid = vehicle?.id;

  const trips = useLiveQuery(async () => {
    if (!vid) return [];
    const rows = await db.trips.where('vehicleId').equals(vid).toArray();
    return rows.filter((t) => t.endedAt).sort((a, b) => b.startedAt - a.startedAt);
  }, [vid]) ?? [];

  const fills = useLiveQuery(async () => {
    if (!vid) return [];
    return db.fills.where('vehicleId').equals(vid).toArray();
  }, [vid]) ?? [];

  const summary = computeFuel(fills);
  const weekStart = startOfWeek();
  const weekTrips = trips.filter((t) => t.startedAt >= weekStart);
  const weekKm = weekTrips.reduce((sum, t) => sum + t.distanceKm, 0);
  const monthStartTs = monthStart();
  const monthTrips = trips.filter((t) => t.startedAt >= monthStartTs);
  const monthFills = fills.filter((f) => f.at >= monthStartTs);
  const monthSpend = monthFills.reduce((sum, f) => sum + f.amount, 0);
  const latestFill = [...fills].sort((a, b) => b.at - a.at || b.createdAt - a.createdAt)[0];
  const odo = fills.length
    ? lastOdometer(fills, vehicle?.initialOdo ?? 0)
    : (vehicle?.initialOdo ?? 0) + trips.reduce((sum, t) => sum + t.distanceKm, 0);
  const elapsed = rec.startedAt ? Math.max(0, (rec.now - rec.startedAt) / 1000) : 0;

  if (!vehicle) return null;

  return (
    <div className="page">
      <PageHead
        eyebrow="Your logbook"
        title={vehicle.name}
        sub={`${vehicle.plate || 'No plate'} · ${vehicle.fuelType.toUpperCase()} · ${vehicle.type}`}
        action={
          <button type="button" className="btn ghost" onClick={() => nav({ name: 'vehicles' })}>
            <Icon name="car" size={17} />
            Garage
          </button>
        }
      />

      {rec.status === 'recording' && (
        <button type="button" className="banner-live" onClick={() => nav({ name: 'drive' })}>
          <span className="live-dot" />
          <span className="banner-live-text">
            Drive in progress · {fmtDistance(rec.stats.distanceKm)} · {fmtDuration(elapsed)}
          </span>
          <span className="banner-live-cta">Resume</span>
        </button>
      )}

      <section className="hero-card">
        <div className="hero-top">
          <div>
            <div className="eyebrow">Odometer</div>
            <div className="hero-odo num">
              {Math.round(odo).toLocaleString('en-IN')}
              <span>km</span>
            </div>
            {!fills.length && <div className="hero-note">Estimated from {trips.length} drives — add a fuel bill to calibrate.</div>}
          </div>
          <div className="hero-actions">
            <button type="button" className="btn primary" onClick={() => nav({ name: 'drive' })}>
              <Icon name="drive" size={18} />
              Start drive
            </button>
            <button type="button" className="btn ghost" onClick={() => nav({ name: 'addfill' })}>
              <Icon name="fuel" size={18} />
              Add fill-up
            </button>
          </div>
        </div>
      </section>

      <div className="stats-grid">
        <Stat label="This week" value={weekKm.toFixed(weekKm < 10 ? 1 : 0)} unit="km" hint={`${weekTrips.length} drive${weekTrips.length === 1 ? '' : 's'}`} />
        <Stat label="Latest full-tank mileage" value={fmtMileage(summary.rows.find((r) => r.kmpl !== null)?.kmpl, units)} hint="Between full tanks" />
        <Stat label="Fuel this month" value={fmtMoney(monthSpend)} hint={`${monthFills.length} fill-ups`} tone="amber" />
        <Stat label="Cost per km" value={summary.costPerKm !== null ? fmtMoney(summary.costPerKm, 2) : '—'} hint="Fuel only" />
      </div>

      <div className="two-col">
        <Card
          title="Recent drives"
          action={
            trips.length > 0 && (
              <button type="button" className="link-btn" onClick={() => nav({ name: 'history' })}>
                View all
              </button>
            )
          }
        >
          {trips.length === 0 ? (
            <Empty icon="drive" title="No drives yet" body="Tap Start drive to record your first route.">
              <button type="button" className="btn primary" onClick={() => nav({ name: 'drive' })}>
                Start drive
              </button>
            </Empty>
          ) : (
            <div className="list">
              {trips.slice(0, 3).map((trip) => (
                <ListRow
                  key={trip.id}
                  icon="drive"
                  title={`${fmtDistance(trip.distanceKm)} · ${fmtDuration(((trip.endedAt ?? trip.startedAt) - trip.startedAt) / 1000)}`}
                  sub={`${relativeDay(trip.startedAt)} · avg ${fmtSpeed(trip.movingAvg)}`}
                  right={`${Math.round(trip.topSpeed)} km/h`}
                  onClick={() => nav({ name: 'trip', id: trip.id })}
                />
              ))}
            </div>
          )}
        </Card>

        <Card
          title="Latest fuel"
          action={
            latestFill && (
              <button type="button" className="link-btn" onClick={() => nav({ name: 'fuel' })}>
                Fuel log
              </button>
            )
          }
        >
          {!latestFill ? (
            <Empty icon="fuel" title="No fuel data" body="Photograph the odometer and bill to start measuring mileage.">
              <button type="button" className="btn primary" onClick={() => nav({ name: 'addfill' })}>
                Add fill-up
              </button>
            </Empty>
          ) : (
            <div className="fill-spotlight">
              <div className="fill-spotlight-main">
                <div className="fill-amount num">{fmtMoney(latestFill.amount, 2)}</div>
                <div className="muted">
                  {latestFill.litres.toFixed(2)} L · {fmtMoney(latestFill.pricePerL, 2)}/L
                </div>
                <div className="muted small">{fmtDateTime(latestFill.at)}</div>
              </div>
              <div className="fill-spotlight-side">
                <div className="eyebrow">Odometer</div>
                <div className="num strong">{Math.round(latestFill.odo).toLocaleString('en-IN')} km</div>
                <span className={`badge ${latestFill.isFull ? 'green' : 'gray'}`}>{latestFill.isFull ? 'Full tank' : 'Partial'}</span>
              </div>
            </div>
          )}
        </Card>
      </div>

      <Card title="This month at a glance">
        <div className="mini-grid">
          <div>
            <div className="stat-label">Distance</div>
            <div className="num strong">{fmtDistance(monthTrips.reduce((s, t) => s + t.distanceKm, 0))}</div>
          </div>
          <div>
            <div className="stat-label">Fuel spend</div>
            <div className="num strong">{fmtMoney(monthSpend)}</div>
          </div>
          <div>
            <div className="stat-label">Fills</div>
            <div className="num strong">{monthFills.length}</div>
          </div>
          <div>
            <div className="stat-label">Best mileage</div>
            <div className="num strong">{fmtMileage(summary.best?.kmpl, units)}</div>
            <div className="muted small">{summary.best ? fmtDate(summary.best.at) : '—'}</div>
          </div>
        </div>
      </Card>
    </div>
  );
}
