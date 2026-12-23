import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../lib/db';
import { useApp } from '../state';
import { Card, Empty, PageHead, Stat } from '../components/UI';
import { BarChart, LineChart, type ChartDatum } from '../components/Charts';
import { computeFuel } from '../lib/fuel';
import { fmtDate, fmtDistance, fmtMileage, fmtMoney, mileageUnit } from '../lib/format';

export function Insights() {
  const { vehicle, nav, units } = useApp();
  const vid = vehicle?.id;
  const fills = useLiveQuery(async () => {
    if (!vid) return [];
    return db.fills.where('vehicleId').equals(vid).toArray();
  }, [vid]) ?? [];
  const trips = useLiveQuery(async () => {
    if (!vid) return [];
    const rows = await db.trips.where('vehicleId').equals(vid).toArray();
    return rows.filter((t) => t.endedAt);
  }, [vid]) ?? [];

  const summary = computeFuel(fills);
  const convert = (kmpl: number) => (units === 'l100' ? 100 / kmpl : units === 'mpg' ? kmpl * 2.352 : kmpl);
  const measured = [...summary.rows]
    .filter((r) => r.kmpl !== null)
    .sort((a, b) => a.at - b.at);

  const mileageData: ChartDatum[] = measured.map((r) => ({
    label: fmtDate(r.at).slice(0, 6),
    value: convert(r.kmpl as number)
  }));

  const priceData: ChartDatum[] = [...fills]
    .filter((f) => f.pricePerL > 0)
    .sort((a, b) => a.at - b.at)
    .map((f) => ({ label: fmtDate(f.at).slice(0, 6), value: f.pricePerL }));

  const now = new Date();
  const spendData: ChartDatum[] = [];
  for (let i = 5; i >= 0; i--) {
    const start = new Date(now.getFullYear(), now.getMonth() - i, 1).getTime();
    const end = new Date(now.getFullYear(), now.getMonth() - i + 1, 1).getTime();
    spendData.push({
      label: new Date(start).toLocaleDateString('en-IN', { month: 'short' }),
      value: fills.filter((f) => f.at >= start && f.at < end).reduce((s, f) => s + f.amount, 0)
    });
  }

  const tripKm = trips.reduce((s, t) => s + t.distanceKm, 0);
  // Keep the denominator fuel-based: GPS distance is a different, incomplete measure.
  const costPerKm = summary.totalDistance > 0 ? summary.totalSpend / summary.totalDistance : null;
  const latestKmpl = measured.length ? (measured[measured.length - 1].kmpl as number) : null;
  const range = vehicle?.tankLitres && latestKmpl !== null ? Math.round(vehicle.tankLitres * latestKmpl) : null;

  return (
    <div className="page">
      <PageHead eyebrow="Telemetry" title="Insights" sub="Mileage, spend and range — built only from your own fill-ups." />

      {fills.length === 0 && trips.length === 0 ? (
        <div role="status" aria-live="polite">
          <Empty icon="chart" title="No data yet" body="Log drives and full-tank fill-ups and this page turns into your pit wall.">
            <div className="row-actions">
              <button type="button" className="btn primary" onClick={() => nav({ name: 'addfill' })}>
                Add fill-up
              </button>
              <button type="button" className="btn ghost" onClick={() => nav({ name: 'drive' })}>
                Start drive
              </button>
            </div>
          </Empty>
        </div>
      ) : (
        <>
          <div className="stats-grid">
            <Stat label="Overall mileage" value={fmtMileage(summary.overallKmpl, units)} tone="green" hint={`${summary.fullCount} full tanks`} />
            <Stat label="Total fuel spend" value={fmtMoney(summary.totalSpend)} hint={`${summary.totalLitres.toFixed(1)} L`} tone="amber" />
            <Stat label="Cost per km" value={costPerKm !== null ? fmtMoney(costPerKm, 2) : '—'} hint="Measured between full tanks" />
            <Stat
              label="Full-tank range"
              value={range !== null ? `~${range}` : '—'}
              unit={range !== null ? 'km' : undefined}
              hint={latestKmpl !== null ? fmtMileage(latestKmpl, units) : 'Add a full tank'}
            />
          </div>

          {mileageData.length >= 2 ? (
            <Card title={`Mileage trend (${mileageUnit(units)})`}>
              <LineChart data={mileageData} format={(v) => v.toFixed(1)} color="var(--success)" />
              <p className="muted small">Each point is one full tank. Partial fills are folded into the next full tank.</p>
            </Card>
          ) : (
            <Card title="Mileage trend">
              {measured.length === 1 ? (
                <p className="muted">
                  One interval measured so far: <strong>{fmtMileage(measured[0].kmpl, units)}</strong> over{' '}
                  {fmtDistance(measured[0].distanceSince ?? 0)}. Add another full-tank fill-up to see the trend line.
                </p>
              ) : (
                <p className="muted">Log at least two full-tank fill-ups to unlock the trend line.</p>
              )}
            </Card>
          )}

          <div className="two-col">
            <Card title="Fuel spend (last 6 months)">
              <BarChart data={spendData} format={(v) => (v >= 1000 ? `${Math.round(v / 1000)}k` : String(Math.round(v)))} />
            </Card>
            <Card title="Price per litre">
              {priceData.length >= 2 ? (
                <LineChart data={priceData} format={(v) => `₹${v.toFixed(0)}`} color="#f59e0b" />
              ) : (
                <p className="muted">Needs at least two fill-ups with a price.</p>
              )}
            </Card>
          </div>

          <div className="two-col">
            <Card title="Best fill">
              {summary.best ? (
                <div className="spotlight">
                  <div className="spotlight-value num">{fmtMileage(summary.best.kmpl, units)}</div>
                  <p className="muted small">
                    {fmtDate(summary.best.at)} · {summary.best.litres.toFixed(2)} L · {fmtDistance(summary.best.distanceSince ?? 0)}
                  </p>
                </div>
              ) : (
                <p className="muted">Not enough full tanks yet.</p>
              )}
            </Card>
            <Card title="Worst fill">
              {summary.worst ? (
                <div className="spotlight">
                  <div className="spotlight-value num red">{fmtMileage(summary.worst.kmpl, units)}</div>
                  <p className="muted small">
                    {fmtDate(summary.worst.at)} · {fmtMoney(summary.worst.amount, 2)} · {fmtMoney(summary.worst.pricePerL, 2)}/L
                  </p>
                </div>
              ) : (
                <p className="muted">Not enough full tanks yet.</p>
              )}
            </Card>
          </div>

          <Card title="Distance">
            <div className="mini-grid">
              <div>
                <div className="stat-label">Recorded drives</div>
                <div className="num strong">{fmtDistance(tripKm)}</div>
              </div>
              <div>
                <div className="stat-label">Measured by fuel</div>
                <div className="num strong">{summary.totalDistance > 0 ? fmtDistance(summary.totalDistance) : '—'}</div>
              </div>
              <div>
                <div className="stat-label">Drives</div>
                <div className="num strong">{trips.length}</div>
              </div>
              <div>
                <div className="stat-label">Avg fill</div>
                <div className="num strong">
                  {fills.length ? `${(summary.totalLitres / fills.length).toFixed(1)} L` : '—'}
                </div>
              </div>
            </div>
          </Card>
        </>
      )}
    </div>
  );
}
