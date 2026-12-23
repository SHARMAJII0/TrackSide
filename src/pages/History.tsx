import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../lib/db';
import { useApp } from '../state';
import { Empty, PageHead } from '../components/UI';
import { ListRow } from '../components/ListRow';
import { fmtDistance, fmtDuration, fmtSpeed, relativeDay } from '../lib/format';

export function History() {
  const { vehicle, nav } = useApp();
  const vid = vehicle?.id;

  const trips = useLiveQuery(async () => {
    if (!vid) return [];
    const rows = await db.trips.where('vehicleId').equals(vid).toArray();
    return rows.filter((t) => t.endedAt).sort((a, b) => b.startedAt - a.startedAt);
  }, [vid]) ?? [];

  const groups: { label: string; items: typeof trips }[] = [];
  for (const trip of trips) {
    const label = relativeDay(trip.startedAt);
    const last = groups[groups.length - 1];
    if (last && last.label === label) last.items.push(trip);
    else groups.push({ label, items: [trip] });
  }

  return (
    <div className="page">
      <PageHead eyebrow="Logbook" title="Trips" sub={`${trips.length} recorded drive${trips.length === 1 ? '' : 's'}`} />
      {trips.length === 0 ? (
        <div role="status" aria-live="polite">
          <Empty icon="drive" title="Nothing on the board yet" body="Record a drive and it will show up here with distance, timing and top speed.">
            <button type="button" className="btn primary" onClick={() => nav({ name: 'drive' })}>
              Start drive
            </button>
          </Empty>
        </div>
      ) : (
        <div className="trip-groups">
          {groups.map((group) => (
            <section key={group.label} className="trip-group">
              <h2 className="group-label">{group.label}</h2>
              <div className="list card tight">
                {group.items.map((trip) => (
                  <ListRow
                    key={trip.id}
                    icon="drive"
                    title={`${fmtDistance(trip.distanceKm)} · ${fmtDuration(((trip.endedAt ?? trip.startedAt) - trip.startedAt) / 1000)}`}
                    sub={`Start ${new Date(trip.startedAt).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })} · avg ${fmtSpeed(trip.movingAvg)} · moving ${fmtDuration(trip.movingS)}`}
                    right={`${Math.round(trip.topSpeed)} km/h`}
                    onClick={() => nav({ name: 'trip', id: trip.id })}
                  />
                ))}
              </div>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
