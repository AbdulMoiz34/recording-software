import { useState } from 'react';
import Icon from '../components/Icon.jsx';
import { BYTES_PER_HOUR, cabinLabel as label, dmy, hm, hms, mb, todayKey } from '../lib/format.js';
import { get } from '../lib/api.js';
import { Alert } from '../components/index.js';
import { useRefresh } from '../hooks/useRefresh.js';

export default function Admin() {
  const [storage, setStorage] = useState(null);
  const [day, setDay] = useState({ date: todayKey(), cabins: [] });
  const [live, setLive] = useState([]);
  const [plan, setPlan] = useState({ cabins: 10, hours: 6 });
  const [offline, setOffline] = useState(false);

  async function load() {
    try {
      const [s, l, d] = await Promise.all([
        get('/api/recordings/storage'),
        get('/api/recordings/live'),
        get('/api/recordings/day'),
      ]);
      setStorage(s);
      setLive(l);
      setDay(d);
      setOffline(false);
    } catch (e) {
      if (e.status === 503) {
        setStorage((s) => ({ ...s, driveMissing: true }));
        setOffline(false);
      } else if (e.status !== 401) {
        setOffline(true);
      }
    }
  }

  useRefresh(load, 3000);

  const bph = storage?.bytesPerHour || BYTES_PER_HOUR.class;
  const perDay = plan.cabins * plan.hours * bph;
  const days = storage?.capacity ? (storage.freeOnDisk) / perDay : null;
  const used = storage?.capacity ? storage.capacity - storage.freeOnDisk : null; // everything on the drive, the trash too
  const recordingNow = new Set(live.map((l) => l.cabin));

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <span className="crumb">Admin</span>
          <h1>Dashboard</h1>
          <p>Recordings folder: <code>{storage?.root || '…'}</code></p>
        </div>
        <div className="head-live">
          {offline
            ? <span className="badge warn"><Icon name="wifiOff" size={14} />Server not reachable</span>
            : <span className="badge ok"><i className="pulse" />Live · refreshes every 3 s</span>}
        </div>
      </header>

      {storage?.driveMissing && (
        <Alert icon="drive">
          The recordings drive is not connected. The server is looking for <code>{storage.root}</code> and picks it up by itself a few seconds after it appears in File Explorer, even under another drive letter. Meanwhile the cabins&apos; recordings wait on their Chromebooks. If the recordings are now in another folder, choose it in Settings → Storage.
        </Alert>
      )}
      {storage?.indexing && (
        <Alert kind="info">Building the list of recordings from the drive. It fills in by itself in a moment.</Alert>
      )}
      {storage?.capacity && storage.freeOnDisk / storage.capacity < 0.1 && (
        <Alert icon="drive">
          The recordings drive is almost full ({mb(storage.freeOnDisk)} left). Use a bigger drive (Settings → Storage), or delete old recordings and then empty the <code>trash</code> folder on the drive in File Explorer: deleted recordings stay there for 30 days and take the same space.
        </Alert>
      )}

      {live.length > 0 && (
        <section className="card live-now">
          <div className="card-head">
            <h3 className="card-title"><span className="live-dot on" />Live now</h3>
            <span className="muted small">{live.length} cabin{live.length === 1 ? '' : 's'} recording</span>
          </div>
          <div className="live-now-grid">
            {live.map((l) => (
              <div key={l.cabin} className={'live-now-cabin' + (l.secondsSinceLastChunk > 12 ? ' warn' : '')}>
                <b>{label(l.cabin)}</b>
                <span className="live-now-elapsed">{hms(l.elapsedSec)}</span>
                {l.secondsSinceLastChunk > 12
                  ? <small className="warn-text">no data for {l.secondsSinceLastChunk}s</small>
                  : <small>recording</small>}
              </div>
            ))}
          </div>
        </section>
      )}

      <div className="kpis">
        <Kpi icon="video" tone="emerald" label="Recordings saved" value={storage?.count?.toLocaleString() ?? '—'} />
        <Kpi icon="clock" tone="sky" label="Hours recorded" value={storage ? storage.recordedHours.toLocaleString('en-US', { maximumFractionDigits: 1 }) : '—'} />
        <Kpi icon="users" tone="violet" label="Cabins" value={storage?.cabins ?? '—'} />
        <Kpi icon="drive" tone="rose" label="Drive days remaining" value={days == null ? '—' : `≈ ${Math.max(0, Math.round(days)).toLocaleString()}`} />
      </div>

      <section className="card">
        <div className="card-head">
          <h3 className="card-title"><span className={'live-dot' + (live.length ? ' on' : '')} />Today by cabin</h3>
          <span className="muted small">{dmy(day.date)} · click a cabin to see its recordings</span>
        </div>
        {day.cabins.length === 0 && live.length === 0 ? (
          <div className="empty">
            <div className="empty-ic"><Icon name="video" size={22} /></div>
            <b>Nothing recorded today yet</b>
            <span>A cabin appears here as soon as its teacher presses Start.</span>
          </div>
        ) : (
          <div className="cabins">
            {[...new Set([...day.cabins.map((c) => c.cabin), ...recordingNow])].sort().map((cabin) => {
              const c = day.cabins.find((x) => x.cabin === cabin) || { files: 0, seconds: 0 };
              const on = recordingNow.has(cabin);
              const l = live.find((x) => x.cabin === cabin);
              return (
                <button
                  key={cabin}
                  className={'cabin' + (on ? ' on' : '')}
                  onClick={() => { location.hash = '#/recordings?cabin=' + cabin + '&date=' + day.date; }}
                >
                  <b>{label(cabin)}</b>
                  <span className="big">{hm(c.seconds)}</span>
                  <small>{c.files} file{c.files === 1 ? '' : 's'} today</small>
                  {on && (
                    <em className={l && l.secondsSinceLastChunk > 12 ? 'warn-text' : ''}>
                      <i />{l && l.secondsSinceLastChunk > 12 ? `recording · no data ${l.secondsSinceLastChunk}s` : 'recording now'}
                    </em>
                  )}
                </button>
              );
            })}
          </div>
        )}
      </section>

      <section className="card storage">
        <div className="card-head">
          <h3 className="card-title">Storage · recordings drive</h3>
          <span className="muted small">{storage?.bytesPerHour ? 'based on real recordings' : 'estimate'}</span>
        </div>
        <div className="storage-body">
          <Ring pct={used ? (used / storage.capacity) * 100 : 0} label={mb(used)} sub={`of ${mb(storage?.capacity)}`} />
          <div className="planner">
            <div className="two tight">
              <label className="num">Cabins<input type="number" min="1" value={plan.cabins} onChange={(e) => setPlan({ ...plan, cabins: Math.max(1, +e.target.value || 1) })} /></label>
              <label className="num">Hours / day<input type="number" min="1" max="16" value={plan.hours} onChange={(e) => setPlan({ ...plan, hours: Math.max(1, +e.target.value || 1) })} /></label>
            </div>
            <ul className="calc">
              <li><span>One hour of class</span><b>{mb(bph)}</b></li>
              <li><span>New recordings per day</span><b>{mb(perDay)}</b></li>
            </ul>
            <div className="full-in"><span>Drive full in</span><b>{days == null ? '—' : `≈ ${Math.max(0, Math.round(days)).toLocaleString()} days`}</b></div>
          </div>
        </div>
      </section>
    </div>
  );
}

function Kpi({ icon, tone: t, label: text, value, hot }) {
  return (
    <div className={'kpi' + (hot ? ' hot' : '')}>
      <div className={'ic tone-' + t}><Icon name={icon} size={19} /></div>
      <div><small>{text}</small><b>{value}</b></div>
    </div>
  );
}

function Ring({ pct, label: text, sub }) {
  const R = 52, C = 2 * Math.PI * R;
  const shown = Math.max(pct, pct > 0 ? 1.2 : 0);
  return (
    <div className="ring">
      <svg viewBox="0 0 128 128" width="150" height="150">
        <circle cx="64" cy="64" r={R} className="ring-bg" />
        <circle cx="64" cy="64" r={R} className="ring-fg" strokeDasharray={`${(shown / 100) * C} ${C}`} transform="rotate(-90 64 64)" />
      </svg>
      <div className="ring-txt"><b>{text}</b><small>{sub}</small><small>{pct.toFixed(pct < 1 ? 2 : 1)}% used</small></div>
    </div>
  );
}
