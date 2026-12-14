import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import Icon from './icons.jsx';
import { mb, hms } from './format.js';
import { get, post as apiPost } from './api.js';

const DEFAULT_BPH = ((250_000 + 48_000) * 3600) / 8; // class mode estimate, bytes per hour
const PAGE = 50; // recordings per page: the server sends one page, never the whole list
const EMPTY = { items: [], total: 0, hiddenCount: 0, facets: { cabins: [], dates: [] } };
const label = (cabin = '') => cabin.replace('_', ' ');
const dmy = (key = '') => key.split('-').reverse().join('-'); // 2026-12-11 → 11-12-2026
const pad = (n) => String(n).padStart(2, '0');
const todayKey = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const hm = (sec) => { const m = Math.round(sec / 60); return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${pad(m % 60)} min`; };

export default function Admin() {
  const [storage, setStorage] = useState(null);
  const [data, setData] = useState(EMPTY);
  const [day, setDay] = useState({ date: todayKey(), cabins: [] });
  const [live, setLive] = useState([]);
  const [filter, setFilter] = useState({ cabin: '', date: '' });
  const [page, setPage] = useState(0);
  const [view, setView] = useState('list');
  const [playing, setPlaying] = useState(null);
  const [plan, setPlan] = useState({ cabins: 10, hours: 6 });
  const [offline, setOffline] = useState(false);
  const [showHidden, setShowHidden] = useState(false);
  const [confirmDel, setConfirmDel] = useState(null);
  const [scanning, setScanning] = useState(false);
  const [toast, setToast] = useState(null);
  const toastTimer = useRef(null);
  const query = useRef('');

  // The filters and the page are sent to the server, which answers with that page only.
  // A signed-out admin (session ended) goes back to the sign-in screen (api.js), no crash.
  async function load() {
    try {
      const [s, r, l, d] = await Promise.all([get('/api/storage'), get('/api/recordings?' + query.current), get('/api/live'), get('/api/cabins/day')]);
      setStorage(s); setData(r); setLive(l); setDay(d); setOffline(false);
    } catch (e) {
      // 503 = the server answers but the drive is not there: say so, not "server not reachable"
      if (e.status === 503) { setStorage((s) => ({ ...s, driveMissing: true })); setOffline(false); }
      else if (e.status !== 401) setOffline(true);
    }
  }
  useEffect(() => {
    const p = new URLSearchParams({ limit: PAGE, offset: page * PAGE, hidden: showHidden ? 'all' : 'visible' });
    if (filter.cabin) p.set('cabin', filter.cabin);
    if (filter.date) p.set('date', filter.date);
    query.current = p.toString();
    load();
  }, [filter, page, showHidden]);
  useEffect(() => { const t = setInterval(load, 3000); return () => clearInterval(t); }, []);
  const setF = (f) => { setFilter(f); setPage(0); };

  function notify(text, undo) {
    clearTimeout(toastTimer.current);
    setToast({ text, undo });
    toastTimer.current = setTimeout(() => setToast(null), 5000);
  }
  async function rescan() {
    setScanning(true);
    try {
      const r = await apiPost('/api/recordings/rescan');
      await load();
      notify(r.files == null ? 'Nothing to check' : `${r.files} files checked · ${r.added} added · ${r.removed} removed`);
    } catch (e) { notify('Could not check the drive: ' + e.message); }
    setScanning(false);
  }
  async function setHidden(x, hide) {
    try {
      await apiPost('/api/recordings/hide', { path: x.path, hidden: hide });
      await load();
      notify(hide ? `${x.file} hidden` : `${x.file} visible again`, hide ? () => setHidden(x, false) : null);
    } catch (e) { notify('Could not change it: ' + e.message); }
  }
  async function remove(x) {
    setConfirmDel(null);
    if (playing?.path === x.path) setPlaying(null);
    try {
      await apiPost('/api/recordings/delete', { path: x.path });
      await load();
      notify(`${x.file} moved to the trash folder`);
    } catch (e) { notify('Could not delete: ' + e.message); }
  }

  const shown = data.items;
  const from = data.total ? page * PAGE + 1 : 0, to = Math.min(data.total, (page + 1) * PAGE);
  const filtered = filter.cabin || filter.date;
  const bph = storage?.bytesPerHour || DEFAULT_BPH;
  const perDay = plan.cabins * plan.hours * bph;
  const days = storage ? (storage.capacity - storage.used) / perDay : 0;
  const usedPct = storage?.capacity ? (storage.used / storage.capacity) * 100 : 0;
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
          {offline ? <span className="badge warn"><Icon name="wifiOff" size={14} />Server not reachable</span>
            : <span className="badge ok"><i className="pulse" />Live · refreshes every 3 s</span>}
        </div>
      </header>

      {storage?.driveMissing && <div className="alert error"><Icon name="drive" /><span>The recordings drive is not connected. Taleem Lens is looking for <code>{storage.root}</code> and picks it up by itself a few seconds after it appears in File Explorer, even under another drive letter. Meanwhile the cabins&apos; recordings wait on their Chromebooks. If the recordings are now in another folder, choose it in Settings → Storage.</span></div>}
      {(storage?.indexing || data.indexing) && <div className="alert info"><Icon name="layers" />Building the list of recordings from the drive. It fills in by itself in a moment.</div>}
      {storage?.capacity && storage.freeOnDisk / storage.capacity < 0.1 && (
        <div className="alert error"><Icon name="drive" />The recordings drive is almost full ({mb(storage.freeOnDisk)} left). Delete old recordings, or plug in a bigger drive (Settings → Storage).</div>
      )}

      <div className="kpis">
        <Kpi icon="video" tone="emerald" label="Recordings saved" value={storage?.count?.toLocaleString() ?? '—'} />
        <Kpi icon="clock" tone="sky" label="Hours recorded" value={storage ? storage.recordedHours.toFixed(1) : '—'} />
        <Kpi icon="users" tone="violet" label="Cabins" value={storage?.cabins ?? '—'} />
        <Kpi icon="record" tone="rose" label="Recording now" value={live.length} hot={live.length > 0} />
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
                <button key={cabin} className={'cabin' + (on ? ' on' : '') + (filter.cabin === cabin && filter.date === day.date ? ' sel' : '')} onClick={() => setF({ cabin, date: day.date })}>
                  <b>{label(cabin)}</b>
                  <span className="big">{hm(c.seconds)}</span>
                  <small>{c.files} file{c.files === 1 ? '' : 's'} today</small>
                  {on && <em className={l && l.secondsSinceLastChunk > 12 ? 'warn-text' : ''}><i />{l && l.secondsSinceLastChunk > 12 ? `recording · no data ${l.secondsSinceLastChunk}s` : 'recording now'}</em>}
                </button>
              );
            })}
          </div>
        )}
      </section>

      <section className="card library">
        <div className="card-head">
          <h3 className="card-title">Recordings <span className="count">{data.total.toLocaleString()}</span></h3>
          <button className="btn ghost sm" disabled={scanning} onClick={rescan} title="Check the drive for videos moved or deleted in File Explorer"><Icon name="refresh" size={14} />{scanning ? 'Checking…' : 'Refresh'}</button>
          <div className="seg small">
            <button className={view === 'list' ? 'on' : ''} onClick={() => setView('list')}><Icon name="grid" size={15} />List</button>
            <button className={view === 'tree' ? 'on' : ''} onClick={() => setView('tree')}><Icon name="folder" size={15} />Folders</button>
          </div>
        </div>
        <div className="filters">
          <select value={filter.cabin} onChange={(e) => setF({ ...filter, cabin: e.target.value })}><option value="">All cabins</option>{data.facets.cabins.map((c) => <option key={c} value={c}>{label(c)}</option>)}</select>
          <select value={filter.date} onChange={(e) => setF({ ...filter, date: e.target.value })}><option value="">All dates</option>{data.facets.dates.map((d) => <option key={d} value={d}>{dmy(d)}</option>)}</select>
          {filtered && <button className="link" onClick={() => setF({ cabin: '', date: '' })}>Clear</button>}
        </div>
        {data.hiddenCount > 0 && (
          <div className="hidden-bar">
            <Icon name="eyeOff" size={15} />
            <span>{data.hiddenCount} hidden recording{data.hiddenCount > 1 ? 's' : ''}</span>
            <button className="link" onClick={() => { setShowHidden(!showHidden); setPage(0); }}>{showHidden ? 'Hide them again' : 'Show them'}</button>
          </div>
        )}
        {shown.length === 0 ? (
          <div className="empty">
            <div className="empty-ic"><Icon name="folder" size={22} /></div>
            <b>{filtered ? 'No recording for this cabin and date' : 'No recording yet'}</b>
            <span>{filtered ? 'Choose another cabin or date.' : 'Recordings appear here when a cabin presses Start.'}</span>
          </div>
        ) : view === 'list' ? (
          <div className="table-wrap">
            <table>
              <thead><tr><th>Cabin</th><th>Date</th><th>Time</th><th>Duration</th><th>Size</th><th>Status</th><th /></tr></thead>
              <tbody>{shown.map((x) => (
                <tr key={x.path} className={x.hidden ? 'is-hidden' : ''} onClick={() => setPlaying(x)}>
                  <td><b>{label(x.cabin)}</b></td>
                  <td>{x.date}</td>
                  <td><b>{x.time}</b>{x.hidden && <span className="status hid"><Icon name="eyeOff" size={12} />Hidden</span>}</td>
                  <td className="num-cell">{hms(x.durationSec)}</td>
                  <td className="num-cell">{mb(x.bytes)}</td>
                  <td><Status s={x.status} /></td>
                  <td>
                    <div className="row-actions" onClick={(e) => e.stopPropagation()}>
                      <button className="play-btn" aria-label="Watch" title="Watch" onClick={() => setPlaying(x)}><Icon name="play" size={14} /></button>
                      <button className="act-btn" title={x.hidden ? 'Show in the dashboard' : 'Hide from the dashboard'} aria-label={x.hidden ? 'Show' : 'Hide'} onClick={() => setHidden(x, !x.hidden)}><Icon name={x.hidden ? 'eye' : 'eyeOff'} size={15} /></button>
                      <button className="act-btn danger" title={x.status === 'recording' ? 'Being recorded: cannot delete now' : 'Delete'} aria-label="Delete" disabled={x.status === 'recording'} onClick={() => setConfirmDel(x)}><Icon name="trash" size={15} /></button>
                    </div>
                  </td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        ) : <Tree recs={shown} onPlay={setPlaying} />}
        {data.total > PAGE && <Pager from={from} to={to} total={data.total} page={page} setPage={setPage} />}
      </section>

      <section className="card storage">
        <div className="card-head">
          <h3 className="card-title">Storage · recordings drive</h3>
          <span className="muted small">{storage?.bytesPerHour ? 'based on real recordings' : 'estimate'}</span>
        </div>
        <div className="storage-body">
          <Ring pct={usedPct} label={mb(storage?.used)} sub={`of ${mb(storage?.capacity)}`} />
          <div className="planner">
            <div className="two tight">
              <label className="num">Cabins<input type="number" min="1" value={plan.cabins} onChange={(e) => setPlan({ ...plan, cabins: Math.max(1, +e.target.value || 1) })} /></label>
              <label className="num">Hours / day<input type="number" min="1" max="16" value={plan.hours} onChange={(e) => setPlan({ ...plan, hours: Math.max(1, +e.target.value || 1) })} /></label>
            </div>
            <ul className="calc">
              <li><span>One hour of class</span><b>{mb(bph)}</b></li>
              <li><span>New recordings per day</span><b>{mb(perDay)}</b></li>
            </ul>
            <div className="full-in"><span>Drive full in</span><b>≈ {Math.max(0, Math.round(days)).toLocaleString()} days</b></div>
          </div>
        </div>
      </section>

      {playing && <Player rec={playing} onClose={() => setPlaying(null)} />}
      {confirmDel && <ConfirmDelete rec={confirmDel} onCancel={() => setConfirmDel(null)} onConfirm={() => remove(confirmDel)} />}
      {toast && createPortal(
        <div className="toast"><Icon name="checkCircle" size={17} /><span>{toast.text}</span>
          {toast.undo && <button className="link" onClick={() => { const u = toast.undo; setToast(null); u(); }}><Icon name="undo" size={14} />Undo</button>}
        </div>, document.body)}
    </div>
  );
}

function Pager({ from, to, total, page, setPage }) {
  return (
    <div className="pager">
      <span className="muted small">{from.toLocaleString()}–{to.toLocaleString()} of {total.toLocaleString()}</span>
      <button className="btn ghost sm" disabled={page === 0} onClick={() => setPage(page - 1)}>Previous</button>
      <button className="btn ghost sm" disabled={to >= total} onClick={() => setPage(page + 1)}>Next</button>
    </div>
  );
}

function ConfirmDelete({ rec, onCancel, onConfirm }) {
  useEffect(() => {
    const k = (e) => e.key === 'Escape' && onCancel();
    addEventListener('keydown', k);
    return () => removeEventListener('keydown', k);
  }, []);
  return createPortal(
    <div className="modal" onClick={onCancel}>
      <div className="modal-box confirm" onClick={(e) => e.stopPropagation()}>
        <div className="confirm-ic"><Icon name="trash" size={22} /></div>
        <h3>Delete this recording?</h3>
        <p><b>{label(rec.cabin)}</b> · {rec.date} · {rec.time}</p>
        <p className="muted">The video is moved to the <code>EDUCATION_SERVER\trash</code> folder and removed for good after 30 days. To get it back before that, move it from there to its original folder.</p>
        <div className="confirm-actions">
          <button className="btn ghost" onClick={onCancel}>Cancel</button>
          <button className="btn danger" onClick={onConfirm}><Icon name="trash" size={15} />Delete</button>
        </div>
      </div>
    </div>,
    document.body,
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
  const shown = Math.max(pct, pct > 0 ? 1.2 : 0); // keep a visible sliver for tiny values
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

function Status({ s }) {
  if (s === 'saved') return <span className="status ok"><Icon name="check" size={13} />Saved</span>;
  if (s === 'recording') return <span className="status rec"><i />Recording</span>;
  return <span className="status warn">Incomplete</span>;
}

// recordings / Cabin_03 / 11-12-2026 / 09-00-04.webm, as on the drive
function Tree({ recs, onPlay }) {
  const tree = useMemo(() => {
    const root = {};
    for (const r of recs) {
      const n = ((root[r.cabin] ||= {})[r.date] ||= []);
      n.push(r);
    }
    return root;
  }, [recs]);
  return (
    <div className="tree">
      <div className="node root"><Icon name="drive" size={17} /><b>EDUCATION_SERVER</b></div>
      <div className="children">
        <details open><summary><Icon name="folderOpen" size={17} />recordings</summary>
          <div className="children">
            {Object.keys(tree).sort().map((cabin) => (
              <details key={cabin} open><summary><Icon name="folderOpen" size={17} />{cabin}</summary>
                <div className="children">
                  {Object.keys(tree[cabin]).sort((a, b) => dmy(b).localeCompare(dmy(a))).map((date) => (
                    <details key={date} open><summary><Icon name="folderOpen" size={17} />{date}</summary>
                      <div className="children">
                        {tree[cabin][date].sort((a, b) => a.file.localeCompare(b.file)).map((f) => (
                          <button key={f.path} className="node file" onClick={() => onPlay(f)}>
                            <Icon name="video" size={17} /><span>{f.file}</span>
                            <small className="muted">{mb(f.bytes)}{f.durationSec ? ' · ' + hms(f.durationSec) : ''}</small>
                            {f.status !== 'saved' && <Status s={f.status} />}
                          </button>
                        ))}
                      </div>
                    </details>
                  ))}
                </div>
              </details>
            ))}
          </div>
        </details>
        <div className="node"><Icon name="folder" size={17} />backups</div>
        <div className="node"><Icon name="folder" size={17} />system_logs</div>
      </div>
    </div>
  );
}

function Player({ rec, onClose }) {
  const ref = useRef(null);
  useEffect(() => {
    const k = (e) => e.key === 'Escape' && onClose();
    addEventListener('keydown', k);
    return () => removeEventListener('keydown', k);
  }, []);
  // MediaRecorder files have no duration header: seek to the end once so the bar works
  function fixDuration() {
    const v = ref.current;
    if (v && v.duration === Infinity) {
      v.currentTime = 1e101;
      v.addEventListener('timeupdate', function once() { v.removeEventListener('timeupdate', once); v.currentTime = 0; });
    }
  }
  return createPortal(
    <div className="modal" onClick={onClose}>
      <div className="modal-box" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <div className="who">
            <span className="avatar tone-emerald">{rec.cabin.replace(/\D/g, '')}</span>
            <span><b>{label(rec.cabin)}</b><small>{rec.date} · {rec.time}{rec.durationSec ? ' · ' + hms(rec.durationSec) : ''}</small></span>
          </div>
          <button className="icon-btn" onClick={onClose} aria-label="Close"><Icon name="x" /></button>
        </div>
        <video ref={ref} key={rec.url + rec.bytes} src={rec.url} controls autoPlay onLoadedMetadata={fixDuration} />
        <div className="modal-foot"><Icon name="folder" size={15} /><code>{rec.path}</code></div>
      </div>
    </div>,
    document.body,
  );
}
