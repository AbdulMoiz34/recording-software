import { useEffect, useRef, useState } from 'react';
import { Alert, Modal, useToast, Icon } from '../components/index.js';
import { cabinLabel as label, cabinNumber, dmy, hms, mb } from '../lib/format.js';
import { get, post as apiPost } from '../lib/api.js';
import { useRefresh } from '../hooks/useRefresh.js';

const PAGE = 50;
const EMPTY = { items: [], total: 0, hiddenCount: 0, facets: { cabins: [], dates: [] } };
const NO_FILTER = { cabin: '', date: '', watched: '' };

function parseHashFilter() {
  const hash = location.hash; // e.g. #/recordings?cabin=Cabin_01&date=2026-12-11
  const idx = hash.indexOf('?');
  if (idx === -1) return NO_FILTER;
  const p = new URLSearchParams(hash.slice(idx + 1));
  return { ...NO_FILTER, cabin: p.get('cabin') || '', date: p.get('date') || '' };
}

export default function Recordings() {
  const [data, setData] = useState(EMPTY);
  const [offline, setOffline] = useState(false);
  const [filter, setFilter] = useState(() => parseHashFilter());
  const [page, setPage] = useState(0);
  const [view, setView] = useState('list');
  const [playing, setPlaying] = useState(null);
  const [showHidden, setShowHidden] = useState(false);
  const [confirmDel, setConfirmDel] = useState(null);
  const [scanning, setScanning] = useState(false);
  const [notify, toast] = useToast();
  const asked = useRef(0);
  const query = useRef('');
  query.current = new URLSearchParams({ ...filter, limit: PAGE, offset: page * PAGE, hidden: showHidden ? 'all' : 'visible' }).toString();
  const waiting = data.query !== query.current; // the list on screen is not yet the one asked for

  async function load() {
    const mine = ++asked.current;
    const q = query.current;
    try {
      const r = await get('/api/recordings?' + q);
      if (mine !== asked.current) return;
      setData({ ...r, query: q, cabin: new URLSearchParams(q).get('cabin') });
      setOffline(false);
    } catch (e) {
      if (mine !== asked.current || e.status === 401) return;
      if (e.status === 503) setData((d) => ({ ...d, driveMissing: true }));
      else setOffline(true);
    }
  }
  useRefresh(load, 3000, query.current);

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
  const goTo = (n) => { setPage(n); window.scrollTo(0, 0); };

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
  const [emptyTitle, emptyText] = offline ? ['The server cannot be reached', 'The list comes back by itself when the connection works again.']
    : waiting ? ['Loading…', '']
    : data.driveMissing ? ['The recordings drive is not connected', 'The list comes back when the drive is connected.']
    : filtered ? ['No recording matches these filters', 'Choose another filter, or press Clear.']
    : ['No recording yet', 'Recordings appear here when a cabin presses Start.'];
  // The chosen date stays in the box, also when the chosen cabin has nothing on that day
  const dates = !filter.date || data.facets.dates.includes(filter.date) ? data.facets.dates : [filter.date, ...data.facets.dates];

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <span className="crumb">Admin</span>
          <h1>Recordings</h1>
          <p>Recordings folder: <code>{data.root || '…'}</code></p>
        </div>
        {offline && <div className="head-live"><span className="badge warn"><Icon name="wifiOff" size={14} />Server not reachable</span></div>}
      </header>

      {data.driveMissing && (
        <Alert icon="drive">
          The recordings drive is not connected. The server is looking for <code>{data.root}</code> and picks it up by itself a few seconds after it appears in File Explorer, even under another drive letter. Meanwhile the cabins&apos; recordings wait on their Chromebooks. If the recordings are now in another folder, choose it in Settings → Storage.
        </Alert>
      )}
      {data.indexing && (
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
            {dates.map((d) => <option key={d} value={d}>{dmy(d)}</option>)}
          </select>
          <select value={filter.watched} onChange={(e) => setF({ ...filter, watched: e.target.value })}>
            <option value="">Watched or not</option>
            <option value="no">Not watched</option>
            <option value="yes">Watched</option>
          </select>
          {filtered && <button className="link" onClick={() => setF(NO_FILTER)}>Clear</button>}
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
        {view === 'tree' && data.facets.cabins.length > 0 ? (
          <Tree data={data} filter={filter} setF={setF} waiting={waiting} onPlay={setPlaying} />
        ) : shown.length === 0 ? (
          <div className="empty">
            <div className="empty-ic"><Icon name="folder" size={22} /></div>
            <b>{emptyTitle}</b>
            <span>{emptyText}</span>
          </div>
        ) : (
          <div className={'table-wrap' + (waiting ? ' waiting' : '')}>
            <table>
              <thead>
                <tr><th>Cabin</th><th className="row-no" title="The recording's number in its cabin. It never changes.">No.</th><th>Date</th><th>Time</th><th className="row-length">Duration</th><th className="row-size">Size</th><th>Status</th><th>Watched</th><th /></tr>
              </thead>
              <tbody>
                {shown.map((x) => (
                  <tr key={x.path} className={(x.hidden ? 'is-hidden ' : '') + (x.watchedAt ? 'is-watched' : '')} onClick={() => setPlaying(x)}>
                    <td><b>{label(x.cabin)}</b></td>
                    <td className="num-cell row-no">{x.number?.toLocaleString() ?? '–'}</td>
                    <td>{x.date}</td>
                    <td>
                      <b>{x.time}</b>
                      {x.hidden && <span className="status hid"><Icon name="eyeOff" size={12} />Hidden</span>}
                    </td>
                    <td className="num-cell row-length">{hms(x.durationSec)}</td>
                    <td className="num-cell row-size">{mb(x.bytes)}</td>
                    <td><Status s={x.status} /></td>
                    <td><WatchedButton rec={x} onToggle={() => setWatched(x, !x.watchedAt)} /></td>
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
        )}
        {data.total > PAGE && (view === 'list' || (filter.cabin && filter.date)) && (
          <Pager from={from} to={to} total={data.total} page={page} goTo={goTo} />
        )}
      </section>

      {playing && <Player rec={playing} onClose={() => setPlaying(null)} />}
      {confirmDel && (
        <ConfirmDelete
          rec={confirmDel}
          root={data.root}
          onCancel={() => setConfirmDel(null)}
          onConfirm={() => remove(confirmDel)}
        />
      )}
      {toast}
    </div>
  );
}

function Pager({ from, to, total, page, goTo }) {
  return (
    <div className="pager">
      <span className="muted small">{from.toLocaleString()}–{to.toLocaleString()} of {total.toLocaleString()}</span>
      <button className="btn ghost sm" disabled={page === 0} onClick={() => goTo(page - 1)}>Previous</button>
      <button className="btn ghost sm" disabled={to >= total} onClick={() => goTo(page + 1)}>Next</button>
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

function WatchedButton({ rec, onToggle }) {
  if (rec.status === 'recording') return null; // can be marked once it is finished
  const at = (options) => new Date(rec.watchedAt).toLocaleString('en-GB', options);
  const title = rec.watchedAt
    ? `Watched by ${rec.watchedBy} on ${at({ dateStyle: 'medium', timeStyle: 'short' })}. Press to mark as not watched.`
    : 'Mark as watched';
  return (
    <button className={'btn ghost sm watched-btn' + (rec.watchedAt ? ' on' : '')} title={title} aria-label={title}
      onClick={(e) => { e.stopPropagation(); onToggle(); }}>
      {rec.watchedAt
        ? <><Icon name="check" size={13} /><span>{rec.watchedBy}<small>{at({ day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</small></span></>
        : 'Mark as watched'}
    </button>
  );
}

// The same folders as on the drive. Opening one sets the filters above, so only its own files are loaded.
function Tree({ data, filter, setF, waiting, onPlay }) {
  const toggleCabin = (c) => setF({ ...filter, cabin: c === filter.cabin ? '' : c, date: filter.cabin ? '' : filter.date });
  const toggleDate = (d) => setF({ ...filter, date: d === filter.date ? '' : d });
  const files = [...data.items].reverse(); // oldest first, as in File Explorer
  return (
    <div className="tree">
      <div className="node root"><Icon name="drive" size={17} /><b>{data.root?.split(/[\\/]/).pop()}</b></div>
      <div className="children">
        <div className="node"><Icon name="folderOpen" size={17} />recordings</div>
        <div className="children">
          {data.facets.cabins.map((c) => (
            <Folder key={c} name={c} open={c === filter.cabin} loading={data.cabin !== c} onToggle={() => toggleCabin(c)}>
              {data.facets.dates.map((d) => (
                <Folder key={d} name={dmy(d)} open={d === filter.date} loading={waiting} onToggle={() => toggleDate(d)}>
                  {files.length === 0 && <div className="node muted">No recording matches the filter</div>}
                  {files.map((f) => (
                    <button key={f.path} className="node file" onClick={() => onPlay(f)}>
                      <Icon name="video" size={17} /><span>{f.file}</span>
                      <small className="muted">{mb(f.bytes)}{f.durationSec ? ' · ' + hms(f.durationSec) : ''}</small>
                      {f.status !== 'saved' && <Status s={f.status} />}
                      {f.watchedAt && <small className="muted">✓ {f.watchedBy}</small>}
                    </button>
                  ))}
                </Folder>
              ))}
            </Folder>
          ))}
        </div>
        <div className="node"><Icon name="folder" size={17} />backups</div>
        <div className="node"><Icon name="folder" size={17} />system_logs</div>
      </div>
    </div>
  );
}

function Folder({ name, open, loading, onToggle, children }) {
  return (
    <>
      <button className="node folder" aria-expanded={open} onClick={onToggle}>
        <Icon name={open ? 'folderOpen' : 'folder'} size={17} />{name}
      </button>
      {open && <div className="children">{loading ? <div className="node muted">Loading…</div> : children}</div>}
    </>
  );
}

function Player({ rec, onClose }) {
  const ref = useRef(null);
  // In progress or interrupted: the length is not known yet. Going to the end once makes the player find it.
  function fixDuration() {
    const v = ref.current;
    if (!v || v.duration !== Infinity) return;
    v.pause(); // a playing video that reaches its end would stay stopped
    v.addEventListener('durationchange', () => {
      v.currentTime = 0;
      v.play().catch(() => {});
    }, { once: true });
    v.currentTime = 1e101;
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
