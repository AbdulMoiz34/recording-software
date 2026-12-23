import { useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Modal, useToast, Icon } from '../components/index.js';
import { cabinLabel as label, cabinNumber, dmy, hms, mb } from '../lib/format.js';
import { get, post as apiPost } from '../lib/api.js';

const PAGE = 50;
const WATCHED_AFTER = 10; // seconds of playing before a recording counts as watched
const EMPTY = { items: [], total: 0, hiddenCount: 0, facets: { cabins: [], dates: [] } };

function parseHashFilter() {
  const hash = location.hash; // e.g. #/recordings?cabin=Cabin_01&date=2026-12-11
  const idx = hash.indexOf('?');
  if (idx === -1) return { cabin: '', date: '' };
  const p = new URLSearchParams(hash.slice(idx + 1));
  return { cabin: p.get('cabin') || '', date: p.get('date') || '' };
}

export default function Recordings() {
  const [storage, setStorage] = useState(null);
  const [data, setData] = useState(EMPTY);
  const [filter, setFilter] = useState(() => parseHashFilter());
  const [page, setPage] = useState(0);
  const [view, setView] = useState('list');
  const [playing, setPlaying] = useState(null);
  const [showHidden, setShowHidden] = useState(false);
  const [confirmDel, setConfirmDel] = useState(null);
  const [scanning, setScanning] = useState(false);
  const [notify, toast] = useToast();
  const query = useRef('');
  const asked = useRef(0);

  async function load() {
    const mine = ++asked.current;
    try {
      const [s, r] = await Promise.all([
        get('/api/recordings/storage'),
        get('/api/recordings?' + query.current),
      ]);
      if (mine !== asked.current) return;
      setStorage(s);
      setData(r);
    } catch (e) {
      if (e.status === 503) {
        setStorage((s) => ({ ...s, driveMissing: true }));
      }
    }
  }

  useEffect(() => {
    const p = new URLSearchParams({
      limit: PAGE,
      offset: page * PAGE,
      hidden: showHidden ? 'all' : 'visible',
    });
    if (filter.cabin) p.set('cabin', filter.cabin);
    if (filter.date) p.set('date', filter.date);
    if (filter.watched) p.set('watched', filter.watched);
    query.current = p.toString();
    load();
  }, [filter, page, showHidden]);

  useEffect(() => {
    const t = setInterval(load, 3000);
    return () => clearInterval(t);
  }, []);

  // If the last page empties (recordings hidden or deleted), go back to the new last page
  useEffect(() => {
    if (page > 0 && page * PAGE >= data.total)
      setPage(Math.max(0, Math.ceil(data.total / PAGE) - 1));
  }, [data.total]);

  // Listen for hash changes to update filter when navigating from Dashboard cabin buttons
  useEffect(() => {
    function onHashChange() {
      const hash = location.hash;
      if (hash.startsWith('#/recordings')) {
        const f = parseHashFilter();
        setFilter(f);
        setPage(0);
      }
    }
    addEventListener('hashchange', onHashChange);
    return () => removeEventListener('hashchange', onHashChange);
  }, []);

  const setF = (f) => { setFilter(f); setPage(0); };

  async function rescan() {
    setScanning(true);
    try {
      const r = await apiPost('/api/recordings/rescan');
      await load();
      notify(r.files == null ? 'Nothing to check' : `${r.files} files checked · ${r.added} added · ${r.removed} removed`);
    } catch (e) {
      notify('Could not check the drive: ' + e.message);
    }
    setScanning(false);
  }

  async function setHidden(x, hide) {
    try {
      await apiPost('/api/recordings/hide', { path: x.path, hidden: hide });
      await load();
      notify(hide ? `${x.file} hidden` : `${x.file} visible again`, hide ? () => setHidden(x, false) : null);
    } catch (e) {
      notify('Could not change it: ' + e.message);
    }
  }

  async function setWatched(x, watched) {
    try {
      await apiPost('/api/recordings/watched', { path: x.path, watched });
      await load();
      if (!watched) notify(`${x.file} marked as not watched`);
    } catch (e) {
      notify('Could not change it: ' + e.message);
    }
  }

  async function remove(x) {
    setConfirmDel(null);
    if (playing?.path === x.path) setPlaying(null);
    try {
      await apiPost('/api/recordings/delete', { path: x.path });
      await load();
      notify(`${x.file} moved to the trash folder`);
    } catch (e) {
      notify('Could not delete: ' + e.message);
    }
  }

  const shown = data.items;
  const from = data.total ? page * PAGE + 1 : 0;
  const to = Math.min(data.total, (page + 1) * PAGE);
  const filtered = filter.cabin || filter.date || filter.watched;

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <span className="crumb">Admin</span>
          <h1>Recordings</h1>
          <p>Recordings folder: <code>{storage?.root || '…'}</code></p>
        </div>
      </header>

      {storage?.driveMissing && (
        <Alert icon="drive">
          The recordings drive is not connected. The server is looking for <code>{storage.root}</code> and picks it up by itself a few seconds after it appears in File Explorer, even under another drive letter. Meanwhile the cabins&apos; recordings wait on their Chromebooks. If the recordings are now in another folder, choose it in Settings → Storage.
        </Alert>
      )}
      {(storage?.indexing || data.indexing) && (
        <Alert kind="info">Building the list of recordings from the drive. It fills in by itself in a moment.</Alert>
      )}

      <section className="card library">
        <div className="card-head">
          <h3 className="card-title">Recordings <span className="count">{data.total.toLocaleString()}</span></h3>
          <button className="btn ghost sm" disabled={scanning} onClick={rescan} title="Check the drive for videos moved or deleted in File Explorer">
            <Icon name="refresh" size={14} />{scanning ? 'Checking…' : 'Refresh'}
          </button>
          <div className="seg small">
            <button className={view === 'list' ? 'on' : ''} onClick={() => setView('list')}><Icon name="grid" size={15} />List</button>
            <button className={view === 'tree' ? 'on' : ''} onClick={() => setView('tree')}><Icon name="folder" size={15} />Folders</button>
          </div>
        </div>
        <div className="filters">
          <select value={filter.cabin} onChange={(e) => setF({ ...filter, cabin: e.target.value })}>
            <option value="">All cabins</option>
            {data.facets.cabins.map((c) => <option key={c} value={c}>{label(c)}</option>)}
          </select>
          <select value={filter.date} onChange={(e) => setF({ ...filter, date: e.target.value })}>
            <option value="">All dates</option>
            {data.facets.dates.map((d) => <option key={d} value={d}>{dmy(d)}</option>)}
          </select>
          <select value={filter.watched || ''} onChange={(e) => setF({ ...filter, watched: e.target.value })}>
            <option value="">Watched or not</option>
            <option value="no">Not watched</option>
            <option value="yes">Watched</option>
          </select>
          {filtered && <button className="link" onClick={() => setF({ cabin: '', date: '' })}>Clear</button>}
        </div>
        {data.hiddenCount > 0 && (
          <div className="hidden-bar">
            <Icon name="eyeOff" size={15} />
            <span>{data.hiddenCount} hidden recording{data.hiddenCount > 1 ? 's' : ''}</span>
            <button className="link" onClick={() => { setShowHidden(!showHidden); setPage(0); }}>
              {showHidden ? 'Hide them again' : 'Show them'}
            </button>
          </div>
        )}
        {shown.length === 0 ? (
          <div className="empty">
            <div className="empty-ic"><Icon name="folder" size={22} /></div>
            <b>{filtered ? 'No recording matches these filters' : 'No recording yet'}</b>
            <span>{filtered ? 'Choose another filter, or press Clear.' : 'Recordings appear here when a cabin presses Start.'}</span>
          </div>
        ) : view === 'list' ? (
          <div className="table-wrap">
            <table>
              <thead>
                <tr><th>#</th><th>Cabin</th><th>Date</th><th>Time</th><th>Duration</th><th>Size</th><th>Status</th><th>Watched</th><th /></tr>
              </thead>
              <tbody>
                {shown.map((x, i) => (
                  <tr key={x.path} className={(x.hidden ? 'is-hidden ' : '') + (x.watchedAt ? 'is-watched' : '')} onClick={() => setPlaying(x)}>
                    <td className="num-cell row-no">{(page * PAGE + i + 1).toLocaleString()}</td>
                    <td><b>{label(x.cabin)}</b></td>
                    <td>{x.date}</td>
                    <td>
                      <b>{x.time}</b>
                      {x.hidden && <span className="status hid"><Icon name="eyeOff" size={12} />Hidden</span>}
                    </td>
                    <td className="num-cell">{hms(x.durationSec)}</td>
                    <td className="num-cell">{mb(x.bytes)}</td>
                    <td><Status s={x.status} /></td>
                    <td><Watched rec={x} onUndo={() => setWatched(x, false)} /></td>
                    <td>
                      <div className="row-actions" onClick={(e) => e.stopPropagation()}>
                        <button className="play-btn" aria-label="Watch" title="Watch" onClick={() => setPlaying(x)}>
                          <Icon name="play" size={14} />
                        </button>
                        <button
                          className="act-btn"
                          title={x.hidden ? 'Show in the dashboard' : 'Hide from the dashboard'}
                          aria-label={x.hidden ? 'Show' : 'Hide'}
                          onClick={() => setHidden(x, !x.hidden)}
                        >
                          <Icon name={x.hidden ? 'eye' : 'eyeOff'} size={15} />
                        </button>
                        <button
                          className="act-btn danger"
                          title={x.status === 'recording' ? 'Being recorded: cannot delete now' : 'Delete'}
                          aria-label="Delete"
                          disabled={x.status === 'recording'}
                          onClick={() => setConfirmDel(x)}
                        >
                          <Icon name="trash" size={15} />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <Tree recs={shown} root={storage?.root} onPlay={setPlaying} />
        )}
        {data.total > PAGE && <Pager from={from} to={to} total={data.total} page={page} setPage={setPage} />}
      </section>

      {playing && <Player rec={playing} onWatched={() => setWatched(playing, true)} onClose={() => setPlaying(null)} />}
      {confirmDel && (
        <ConfirmDelete
          rec={confirmDel}
          root={storage?.root}
          onCancel={() => setConfirmDel(null)}
          onConfirm={() => remove(confirmDel)}
        />
      )}
      {toast}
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

function ConfirmDelete({ rec, root, onCancel, onConfirm }) {
  return (
    <Modal box="confirm" onClose={onCancel}>
      <div className="confirm-ic"><Icon name="trash" size={22} /></div>
      <h3>Delete this recording?</h3>
      <p><b>{label(rec.cabin)}</b> · {rec.date} · {rec.time}</p>
      <p className="muted">
        The video is moved to the <code>{root}\trash</code> folder and removed for good after 30 days.
        To get it back before that, move it from there to its original folder.
      </p>
      <div className="confirm-actions">
        <button className="btn ghost" onClick={onCancel}>Cancel</button>
        <button className="btn danger" onClick={onConfirm}><Icon name="trash" size={15} />Delete</button>
      </div>
    </Modal>
  );
}

function Status({ s }) {
  if (s === 'saved') return <span className="status ok"><Icon name="check" size={13} />Saved</span>;
  if (s === 'recording') return <span className="status rec"><i />Recording</span>;
  return <span className="status warn">Incomplete</span>;
}

function Watched({ rec, onUndo }) {
  if (!rec.watchedAt) return rec.status === 'recording' ? null : <span className="new-dot" title="Not watched yet"><span className="sr-only">Not watched</span></span>;
  return (
    <span className="watched" title={`Watched by ${rec.watchedBy} on ${new Date(rec.watchedAt).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })}`}>
      <Icon name="check" size={13} /><span className="by">{rec.watchedBy}</span>
      <button title="Mark as not watched" aria-label="Mark as not watched" onClick={(e) => { e.stopPropagation(); onUndo(); }}><Icon name="x" size={12} /></button>
    </span>
  );
}

function Tree({ recs, root = '', onPlay }) {
  const tree = useMemo(() => {
    const t = {};
    for (const r of recs) ((t[r.cabin] ||= {})[r.dateKey] ||= []).push(r);
    return t;
  }, [recs]);
  return (
    <div className="tree">
      <div className="node root"><Icon name="drive" size={17} /><b>{root.split(/[\\/]/).pop() || 'Recordings'}</b></div>
      <div className="children">
        <details open><summary><Icon name="folderOpen" size={17} />recordings</summary>
          <div className="children">
            {Object.keys(tree).sort().map((cabin) => (
              <details key={cabin} open><summary><Icon name="folderOpen" size={17} />{cabin}</summary>
                <div className="children">
                  {Object.keys(tree[cabin]).sort().reverse().map((date) => (
                    <details key={date} open><summary><Icon name="folderOpen" size={17} />{dmy(date)}</summary>
                      <div className="children">
                        {tree[cabin][date].sort((a, b) => a.file.localeCompare(b.file)).map((f) => (
                          <button key={f.path} className="node file" onClick={() => onPlay(f)}>
                            <Icon name="video" size={17} /><span>{f.file}</span>
                            <small className="muted">{mb(f.bytes)}{f.durationSec ? ' · ' + hms(f.durationSec) : ''}</small>
                            {f.status !== 'saved' && <Status s={f.status} />}
                            {f.watchedAt && <small className="muted">✓ {f.watchedBy}</small>}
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

function Player({ rec, onWatched, onClose }) {
  const ref = useRef(null);
  // Counts real playing time, so opening a recording by mistake does not mark it as watched
  useEffect(() => {
    if (rec.watchedAt || rec.status === 'recording') return;
    const need = rec.durationSec ? Math.max(1, Math.min(WATCHED_AFTER, rec.durationSec - 1)) : WATCHED_AFTER;
    let played = 0;
    const t = setInterval(() => {
      const v = ref.current;
      if (!v || v.paused || v.seeking || v.readyState < 3) return;
      if (++played >= need) { clearInterval(t); onWatched(); }
    }, 1000);
    return () => clearInterval(t);
  }, [rec.path]);
  function fixDuration() {
    const v = ref.current;
    if (v && v.duration === Infinity) {
      v.currentTime = 1e101;
      v.addEventListener('timeupdate', function once() {
        v.removeEventListener('timeupdate', once);
        v.currentTime = 0;
      });
    }
  }
  return (
    <Modal box="" onClose={onClose}>
      <div className="modal-head">
        <div className="who">
          <span className="avatar tone-emerald">{cabinNumber(rec.cabin)}</span>
          <span>
            <b>{label(rec.cabin)}</b>
            <small>{rec.date} · {rec.time}{rec.durationSec ? ' · ' + hms(rec.durationSec) : ''}</small>
          </span>
        </div>
        <button className="icon-btn" onClick={onClose} aria-label="Close"><Icon name="x" /></button>
      </div>
      <video ref={ref} key={rec.url + rec.bytes} src={rec.url} controls autoPlay onLoadedMetadata={fixDuration} />
      <div className="modal-foot"><Icon name="folder" size={15} /><code>{rec.path}</code></div>
    </Modal>
  );
}
