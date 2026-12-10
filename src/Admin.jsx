import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import Icon from './icons.jsx';
import { mb, hms } from './format.js';
import { initials, nice, tone } from './ui.js';
import { get, post as apiPost } from './api.js';

const DEFAULT_BPH = ((1_000_000 + 64_000) * 3600) / 8; // standard quality estimate, bytes per hour
const PAGE = 50; // lessons per page: the server sends one page, never the whole list
const EMPTY = { items: [], total: 0, hiddenCount: 0, facets: { subjects: [], classes: [], dates: [] } };

export default function Admin() {
  const [storage, setStorage] = useState(null);
  const [data, setData] = useState(EMPTY);
  const [page, setPage] = useState(0);
  const [scanning, setScanning] = useState(false);
  const query = useRef('');
  const [live, setLive] = useState([]);
  const [filter, setFilter] = useState({ q: '', subject: '', className: '', date: '' });
  const [view, setView] = useState('list');
  const [playing, setPlaying] = useState(null);
  const [plan, setPlan] = useState({ teachers: 10, hours: 5 });
  const [offline, setOffline] = useState(false);
  const [showHidden, setShowHidden] = useState(false);
  const [confirmDel, setConfirmDel] = useState(null);
  const [toast, setToast] = useState(null);
  const toastTimer = useRef(null);

  // The filters and the page are sent to the server, which answers with that page only.
  // A signed-out admin (session ended) goes back to the sign-in screen (api.js), no crash.
  async function load() {
    try {
      const [s, r, l] = await Promise.all([get('/api/storage'), get('/api/recordings?' + query.current), get('/api/live')]);
      setStorage(s); setData(r); setLive(l); setOffline(false);
    } catch (e) { if (e.status !== 401) setOffline(true); }
  }
  useEffect(() => {
    const p = new URLSearchParams({ limit: PAGE, offset: page * PAGE, hidden: showHidden ? 'all' : 'visible' });
    for (const k of ['q', 'subject', 'className', 'date']) if (filter[k].trim()) p.set(k, filter[k].trim());
    query.current = p.toString();
    load();
  }, [filter, page, showHidden]);
  useEffect(() => { const t = setInterval(load, 3000); return () => clearInterval(t); }, []);
  const setF = (f) => { setFilter(f); setPage(0); };

  async function rescan() {
    setScanning(true);
    try {
      const r = await apiPost('/api/recordings/rescan');
      await load();
      notify(r.files == null ? 'Nothing to check' : `${r.files} files checked · ${r.added} added · ${r.removed} removed`);
    } catch (e) { notify('Could not check the drive: ' + e.message); }
    setScanning(false);
  }

  function notify(text, undo) {
    clearTimeout(toastTimer.current);
    setToast({ text, undo });
    toastTimer.current = setTimeout(() => setToast(null), 5000);
  }
  async function post(url, body) {
    const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || 'HTTP ' + r.status);
  }
  async function setHidden(x, hide) {
    try {
      await post('/api/recordings/hide', { path: x.path, hidden: hide });
      await load();
      notify(hide ? `${x.file} hidden` : `${x.file} visible again`, hide ? () => setHidden(x, false) : null);
    } catch (e) { notify('Could not change it: ' + e.message); }
  }
  async function remove(x) {
    setConfirmDel(null);
    if (playing?.path === x.path) setPlaying(null);
    try {
      await post('/api/recordings/delete', { path: x.path });
      await load();
      notify(`${x.file} moved to the trash folder`);
    } catch (e) { notify('Could not delete: ' + e.message); }
  }

  const opts = (k) => ({ subject: data.facets.subjects, className: data.facets.classes, date: data.facets.dates })[k] || [];
  const hiddenCount = data.hiddenCount;
  const shown = data.items;
  const from = data.total ? page * PAGE + 1 : 0, to = Math.min(data.total, (page + 1) * PAGE);

  const bph = storage?.bytesPerHour || DEFAULT_BPH;
  const capHours = storage ? storage.capacity / bph : 0;
  const perDay = plan.teachers * plan.hours * bph;
  const days = storage ? (storage.capacity - storage.used) / perDay : 0;
  const usedPct = storage ? (storage.used / storage.capacity) * 100 : 0;
  const teachersCount = storage?.teachers ?? '—';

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

      {storage?.driveMissing && <div className="alert error"><Icon name="drive" />The recordings drive is not connected to this laptop. Teachers' recordings wait on their Chromebooks until it is plugged in again.</div>}
      {(storage?.indexing || data.indexing) && <div className="alert info"><Icon name="layers" />Building the list of lessons from the drive. It fills in by itself in a moment.</div>}
      {storage?.capacity && storage.freeOnDisk / storage.capacity < 0.1 && (
        <div className="alert error"><Icon name="drive" />The recordings drive is almost full ({mb(storage.freeOnDisk)} left). Delete old lessons, plug in a bigger drive, or turn on automatic clean-up in Settings → Recording.</div>
      )}

      <div className="kpis">
        <Kpi icon="video" tone="emerald" label="Lessons saved" value={storage?.count ?? '—'} />
        <Kpi icon="clock" tone="sky" label="Hours recorded" value={storage ? storage.recordedHours.toFixed(1) : '—'} />
        <Kpi icon="users" tone="violet" label="Teachers recorded" value={teachersCount} />
        <Kpi icon="record" tone="rose" label="Recording now" value={live.length} hot={live.length > 0} />
      </div>

      <div className="admin-grid">
        <section className="card">
          <div className="card-head">
            <h3 className="card-title"><span className={'live-dot' + (live.length ? ' on' : '')} />Live now</h3>
            <span className="muted small">{live.length} active</span>
          </div>
          {live.length === 0 ? (
            <div className="empty">
              <div className="empty-ic"><Icon name="video" size={22} /></div>
              <b>No lesson is being recorded</b>
              <span>Teachers appear here as soon as they press Start.</span>
            </div>
          ) : (
            <ul className="live-list">
              {live.map((l) => (
                <li key={l.path}>
                  <span className={'avatar tone-' + tone(l.teacherName)}>{initials(l.teacherName)}<i /></span>
                  <div className="grow">
                    <b>{l.teacherName}</b>
                    <span className="muted small">{nice(l.subject)} · {nice(l.className)} · {l.path.split('/').pop()}</span>
                  </div>
                  <div className="right">
                    <b>{mb(l.bytes)}</b>
                    <span className={'small ' + (l.secondsSinceLastChunk <= 12 ? 'ok-text' : 'warn-text')}>
                      {l.secondsSinceLastChunk <= 12 ? 'receiving' : `no data ${l.secondsSinceLastChunk}s`}
                    </span>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="card storage">
          <div className="card-head">
            <h3 className="card-title">Storage · recordings drive</h3>
            <span className="muted small">{storage?.bytesPerHour ? 'based on real lessons' : 'estimate'}</span>
          </div>
          <div className="storage-body">
            <Ring pct={usedPct} label={mb(storage?.used)} sub={`of ${mb(storage?.capacity)}`} />
            <div className="planner">
              <div className="two tight">
                <label className="num">Teachers<input type="number" min="1" value={plan.teachers} onChange={(e) => setPlan({ ...plan, teachers: Math.max(1, +e.target.value || 1) })} /></label>
                <label className="num">Hours / day<input type="number" min="1" max="12" value={plan.hours} onChange={(e) => setPlan({ ...plan, hours: Math.max(1, +e.target.value || 1) })} /></label>
              </div>
              <ul className="calc">
                <li><span>One hour of lesson</span><b>{mb(bph)}</b></li>
                <li><span>The drive holds</span><b>≈ {Math.round(capHours).toLocaleString()} h</b></li>
                <li><span>New data per day</span><b>{mb(perDay)}</b></li>
              </ul>
              <div className="full-in">
                <span>Drive full in</span>
                <b>≈ {Math.round(days).toLocaleString()} school days</b>
                <small><Icon name="cloud" size={14} />Cloud would need {mb(perDay)} of upload every day</small>
              </div>
            </div>
          </div>
        </section>
      </div>

      <section className="card library">
        <div className="card-head">
          <h3 className="card-title">Recordings <span className="count">{data.total.toLocaleString()}</span></h3>
          <button className="btn ghost sm" disabled={scanning} onClick={rescan} title="Check the drive for videos moved or deleted in File Explorer"><Icon name="refresh" size={14} />{scanning ? 'Checking…' : 'Refresh'}</button>
          <div className="seg small">
            <button className={view === 'list' ? 'on' : ''} onClick={() => setView('list')}><Icon name="grid" size={15} />List</button>
            <button className={view === 'tree' ? 'on' : ''} onClick={() => setView('tree')}><Icon name="folder" size={15} />Folders</button>
          </div>
        </div>

        {view === 'list' ? (
          <>
            <div className="filters">
              <label className="search"><Icon name="search" size={16} /><input placeholder="Search a teacher" value={filter.q} onChange={(e) => setF({ ...filter, q: e.target.value })} /></label>
              <select value={filter.subject} onChange={(e) => setF({ ...filter, subject: e.target.value })}><option value="">All subjects</option>{opts('subject').map((o) => <option key={o} value={o}>{nice(o)}</option>)}</select>
              <select value={filter.className} onChange={(e) => setF({ ...filter, className: e.target.value })}><option value="">All classes</option>{opts('className').map((o) => <option key={o} value={o}>{nice(o)}</option>)}</select>
              <select value={filter.date} onChange={(e) => setF({ ...filter, date: e.target.value })}><option value="">All dates</option>{opts('date').map((o) => <option key={o}>{o}</option>)}</select>
            </div>
            {hiddenCount > 0 && (
              <div className="hidden-bar">
                <Icon name="eyeOff" size={15} />
                <span>{hiddenCount} hidden lesson{hiddenCount > 1 ? 's' : ''}</span>
                <button className="link" onClick={() => { setShowHidden(!showHidden); setPage(0); }}>{showHidden ? 'Hide them again' : 'Show them'}</button>
              </div>
            )}
            {shown.length === 0 ? (
              <div className="empty">
                <div className="empty-ic"><Icon name="folder" size={22} /></div>
                <b>{filter.q || filter.subject || filter.className || filter.date ? 'No lesson matches these filters' : 'No recording yet'}</b>
                <span>{filter.q || filter.subject || filter.className || filter.date ? 'Change or clear the filters.' : 'Open “Record a lesson” and press Start.'}</span>
              </div>
            ) : (
              <div className="table-wrap">
                <table>
                  <thead><tr><th>Teacher</th><th>Subject</th><th>Class</th><th>Date</th><th>File</th><th>Duration</th><th>Size</th><th>Status</th><th /></tr></thead>
                  <tbody>{shown.map((x) => (
                    <tr key={x.path} className={x.hidden ? 'is-hidden' : ''} onClick={() => setPlaying(x)}>
                      <td><div className="who"><span className={'avatar sm tone-' + tone(x.teacherName)}>{initials(x.teacherName)}</span><span><b>{x.teacherName}</b><small>{x.teacherId}</small></span></div></td>
                      <td><span className={'tag tone-' + tone(x.subject)}>{nice(x.subject)}</span></td>
                      <td>{nice(x.className)}</td>
                      <td className="muted">{x.date}</td>
                      <td><code>{x.file}</code>{x.hidden && <span className="status hid"><Icon name="eyeOff" size={12} />Hidden</span>}</td>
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
            )}
            {data.total > PAGE && <Pager from={from} to={to} total={data.total} page={page} setPage={setPage} />}
          </>
        ) : (
          <>
            {data.total > PAGE && <p className="muted small">Folders of this page ({from}–{to} of {data.total.toLocaleString()} lessons). Use the List filters to narrow down.</p>}
            <Tree recs={shown} onPlay={setPlaying} />
            {data.total > PAGE && <Pager from={from} to={to} total={data.total} page={page} setPage={setPage} />}
          </>
        )}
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
        <h3>Delete this lesson?</h3>
        <p><b>{rec.teacherName}</b> · {nice(rec.subject)} · {nice(rec.className)} · {rec.date} · {rec.file}</p>
        <p className="muted">The video is moved to the <code>EDUCATION_SERVER/trash</code> folder on this laptop. To get it back, move it from there to its original folder.</p>
        <div className="confirm-actions">
          <button className="btn ghost" onClick={onCancel}>Cancel</button>
          <button className="btn danger" onClick={onConfirm}><Icon name="trash" size={15} />Delete</button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

function Kpi({ icon, tone: t, label, value, hot }) {
  return (
    <div className={'kpi' + (hot ? ' hot' : '')}>
      <div className={'ic tone-' + t}><Icon name={icon} size={19} /></div>
      <div><small>{label}</small><b>{value}</b></div>
    </div>
  );
}

function Ring({ pct, label, sub }) {
  const R = 52, C = 2 * Math.PI * R;
  const shown = Math.max(pct, pct > 0 ? 1.2 : 0); // keep a visible sliver for tiny values
  return (
    <div className="ring">
      <svg viewBox="0 0 128 128" width="150" height="150">
        <circle cx="64" cy="64" r={R} className="ring-bg" />
        <circle cx="64" cy="64" r={R} className="ring-fg" strokeDasharray={`${(shown / 100) * C} ${C}`} transform="rotate(-90 64 64)" />
      </svg>
      <div className="ring-txt"><b>{label}</b><small>{sub}</small><small>{pct.toFixed(pct < 1 ? 2 : 1)}% used</small></div>
    </div>
  );
}

function Status({ s }) {
  if (s === 'saved') return <span className="status ok"><Icon name="check" size={13} />Saved</span>;
  if (s === 'recording') return <span className="status rec"><i />Recording</span>;
  return <span className="status warn">Incomplete</span>;
}

function Tree({ recs, onPlay }) {
  const tree = useMemo(() => {
    const root = {};
    for (const r of recs) {
      let n = root;
      for (const k of [r.year, r.month, r.teacherId, r.subject, r.className, r.date]) n = (n[k] ||= {});
      (n.__files ||= []).push(r);
    }
    return root;
  }, [recs]);
  if (!recs.length) return <div className="empty"><div className="empty-ic"><Icon name="folder" size={22} /></div><b>The folder is empty</b></div>;
  return (
    <div className="tree">
      <div className="node root"><Icon name="drive" size={17} /><b>EDUCATION_SERVER</b></div>
      <div className="children">
        <details open><summary><Icon name="folderOpen" size={17} />recordings</summary><Branch node={tree} onPlay={onPlay} /></details>
        <div className="node"><Icon name="folder" size={17} />backups</div>
        <div className="node"><Icon name="folder" size={17} />system_logs</div>
      </div>
    </div>
  );
}

function Branch({ node, onPlay }) {
  return (
    <div className="children">
      {Object.keys(node).filter((k) => k !== '__files').sort().map((k) => (
        <details key={k} open><summary><Icon name="folderOpen" size={17} />{k}</summary><Branch node={node[k]} onPlay={onPlay} /></details>
      ))}
      {node.__files?.sort((a, b) => a.file.localeCompare(b.file)).map((f) => (
        <button key={f.path} className="node file" onClick={() => onPlay(f)}>
          <Icon name="video" size={17} /><span>{f.file}</span>
          <small className="muted">{mb(f.bytes)}{f.durationSec ? ' · ' + hms(f.durationSec) : ''}</small>
          {f.status !== 'saved' && <Status s={f.status} />}
        </button>
      ))}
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
            <span className={'avatar tone-' + tone(rec.teacherName)}>{initials(rec.teacherName)}</span>
            <span><b>{rec.teacherName}</b><small>{nice(rec.subject)} · {nice(rec.className)} · {rec.date} · {rec.file}</small></span>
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
