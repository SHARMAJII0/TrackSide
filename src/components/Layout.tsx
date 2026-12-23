import { useEffect, type ReactNode } from 'react';
import { Icon } from './UI';
import { useApp, type Route, type RouteName } from '../state';
import type { Vehicle } from '../lib/db';
import { useRecorder } from '../lib/useRecorder';

const tabs: { name: RouteName; label: string; icon: string }[] = [
  { name: 'home', label: 'Home', icon: 'home' },
  { name: 'drive', label: 'Drive', icon: 'drive' },
  { name: 'history', label: 'Trips', icon: 'list' },
  { name: 'fuel', label: 'Fuel', icon: 'fuel' },
  { name: 'insights', label: 'Stats', icon: 'chart' }
];

export function Layout({
  children,
  vehicles
}: {
  children: ReactNode;
  vehicles: Vehicle[];
}) {
  const { route, nav, activeVehicleId, setActiveVehicle } = useApp();
  const recorder = useRecorder();
  const recording = recorder.status === 'recording';
  const activeName = route.name === 'trip' ? 'history' : route.name;

  useEffect(() => {
    const items = Array.from(document.querySelectorAll<HTMLElement>('.main .page > *'));
    if (!items.length) return;

    items.forEach((item, index) => {
      item.classList.add('reveal');
      item.style.setProperty('--reveal-delay', `${Math.min(index * 60, 360)}ms`);
    });

    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (!entry.isIntersecting) return;
          entry.target.classList.add('is-visible');
          observer.unobserve(entry.target);
        });
      },
      { threshold: 0.08 }
    );
    items.forEach((item) => observer.observe(item));
    return () => observer.disconnect();
  }, [route.name, route.name === 'trip' ? route.id : '']);

  const onSelect = (value: string) => {
    if (value === '__add') {
      nav({ name: 'vehicles' });
      return;
    }
    setActiveVehicle(value);
  };

  return (
    <div className="app">
      <a
        href="#main"
        className="skip-link"
        style={{ position: 'absolute', left: '-9999px', top: 'auto', width: '1px', height: '1px', overflow: 'hidden' }}
        onFocus={(e) => {
          Object.assign(e.currentTarget.style, {
            left: '12px',
            top: '12px',
            width: 'auto',
            height: 'auto',
            padding: '10px 14px',
            overflow: 'visible',
            background: 'var(--bg-1)',
            color: 'var(--ink)',
            border: '1px solid var(--focus)',
            borderRadius: '10px',
            zIndex: '10000'
          });
        }}
        onBlur={(e) => {
          Object.assign(e.currentTarget.style, {
            position: 'absolute',
            left: '-9999px',
            top: 'auto',
            width: '1px',
            height: '1px',
            padding: '',
            overflow: 'hidden',
            background: '',
            color: '',
            border: '',
            borderRadius: '',
            zIndex: ''
          });
        }}
      >
        Skip to content
      </a>
      <header className="topbar">
        <button type="button" className="brand" onClick={() => nav({ name: 'home' })}>
          <span className="brand-mark">
            <Icon name="drive" size={17} />
          </span>
          <span className="brand-text">
            TRACK<span>SIDE</span>
          </span>
        </button>
        <div className="topbar-right">
          <label className="vehicle-select-wrap" style={{ minWidth: 0 }}>
            <span className="sr-only" style={{ position: 'absolute', width: 1, height: 1, padding: 0, margin: -1, overflow: 'hidden', clip: 'rect(0,0,0,0)', whiteSpace: 'nowrap', border: 0 }}>
              Active vehicle
            </span>
            <select
              className="vehicle-select"
              value={activeVehicleId ?? ''}
              onChange={(e) => onSelect(e.target.value)}
              aria-label="Active vehicle"
              title={vehicles.find((v) => v.id === activeVehicleId)?.name ?? 'Active vehicle'}
              style={{ maxWidth: 'min(42vw, 240px)', textOverflow: 'ellipsis' }}
            >
              {vehicles.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.name}
                </option>
              ))}
              <option value="__add">+ Add vehicle</option>
            </select>
          </label>
          <button
            type="button"
            className={`icon-btn ${route.name === 'settings' ? 'active' : ''}`}
            aria-label="Settings"
            aria-current={route.name === 'settings' ? 'page' : undefined}
            onClick={() => nav({ name: 'settings' })}
          >
            <Icon name="gear" />
          </button>
        </div>
      </header>

      <nav className="nav" aria-label="Main">
        {tabs.map((tab) => (
          <button
            key={tab.name}
            type="button"
            className={`nav-item ${activeName === tab.name ? 'active' : ''}`}
            onClick={() => nav({ name: tab.name } as Route)}
          >
            <Icon name={tab.icon} size={18} />
            <span>{tab.label}</span>
            {tab.name === 'drive' && recording && <span className="live-dot" />}
          </button>
        ))}
      </nav>

      <main className="main">{children}</main>

      <nav className="bottom-nav" aria-label="Main">
        {tabs.map((tab) => (
          <button
            key={tab.name}
            type="button"
            className={`bottom-item ${activeName === tab.name ? 'active' : ''}`}
            onClick={() => nav({ name: tab.name } as Route)}
          >
            <span className="bottom-icon">
              <Icon name={tab.icon} size={21} />
              {tab.name === 'drive' && recording && <span className="live-dot" />}
            </span>
            <span>{tab.label}</span>
          </button>
        ))}
      </nav>
    </div>
  );
}
