import { useEffect, useState } from 'react';
import Icon from './icons.jsx';
import { get, post, put, del } from './api.js';
import { mb } from './format.js';
import { initials, tone } from './ui.js';
import { DriveCard, Modal, Spinner } from './components.jsx';

const TABS = [
  { id: 'academy', label: 'Academy & recording', icon: 'video' },
  { id: 'code', label: 'Academy code', icon: 'key' },
  { id: 'storage', label: 'Storage & backup', icon: 'drive' },
  { id: 'admins', label: 'Administrators', icon: 'users' },
];

export default function Settings({ me }) {
  const [tab, setTab] = useState(() => { try { const t = sessionStorage.getItem('tl-settings-tab'); return TABS.some((x) => x.id === t) ? t : 'academy'; } catch { return 'academy'; } });
  const [s, setS] = useState(null);
  const [toast, setToast] = useState('');
  const reload = () => get('/api/settings').then(setS);
  useEffect(() => { reload(); }, []);
  useEffect(() => { try { sessionStorage.setItem('tl-settings-tab', tab); } catch {} }, [tab]);
  const notify = (t) => { setToast(t); setTimeout(() => setToast(''), 3500); };

  return (
    <div className="page">
      <header className="page-head"><div><span className="crumb">Admin</span><h1>Settings</h1><p>Everything about your academy&apos;s Taleem Lens. Changes apply at once.</p></div></header>
      <div className="settings">
        <nav className="settings-nav">
          {TABS.map((t) => <button key={t.id} className={tab === t.id ? 'on' : ''} onClick={() => setTab(t.id)}><Icon name={t.icon} size={17} />{t.label}</button>)}
        </nav>
        <div className="settings-body">
          {!s ? <div className="card"><Spinner /> Loading…</div> : (
            <>
              {tab === 'academy' && <Academy s={s} reload={reload} notify={notify} />}
              {tab === 'code' && <AcademyCode notify={notify} />}
              {tab === 'storage' && <Storage s={s} reload={reload} notify={notify} />}
              {tab === 'admins' && <Admins s={s} me={me} reload={reload} notify={notify} />}
            </>
          )}
        </div>
      </div>
      {toast && <div className="toast"><Icon name="checkCircle" size={17} /><span>{toast}</span></div>}
    </div>
  );
}

function useAction(notify) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const run = async (fn, okMsg) => {
    setBusy(true); setError('');
    try { const r = await fn(); if (okMsg) notify(okMsg); return r; } catch (e) { setError(e.message); return null; } finally { setBusy(false); }
  };
  return { busy, error, setError, run };
}

// ---------------------------------------------------------------- academy & recording
const QUALITIES = [
  { id: 'class', label: 'Class mode', sub: 'recommended · 5 images/s', bph: 135e6 },
  { id: 'smooth', label: 'Smooth', sub: '15 images/s · 4× the space', bph: 480e6 },
];
function Academy({ s, reload, notify }) {
  const { busy, error, run } = useAction(notify);
  const [f, setF] = useState({ schoolName: s.school.name, recording: { quality: s.recording.quality || 'class' } });
  const q = QUALITIES.find((x) => x.id === f.recording.quality) || QUALITIES[0];
  const changed = f.schoolName !== s.school.name || f.recording.quality !== (s.recording.quality || 'class');
  return (
    <section className="card form-card">
      <h3 className="card-title">Academy</h3>
      <label className="lbl">Academy name<input value={f.schoolName} onChange={(e) => setF({ ...f, schoolName: e.target.value })} /></label>
      <h3 className="card-title mt">Recording quality</h3>
      <div className="seg">{QUALITIES.map((x) => (
        <button key={x.id} className={f.recording.quality === x.id ? 'on' : ''} onClick={() => setF({ ...f, recording: { quality: x.id } })}><b>{x.label}</b><small>{x.sub}</small></button>
      ))}</div>
      <p className="hint"><Icon name="drive" size={15} />About <b>{mb(q.bph)}</b> per hour · a 1 TB drive holds about <b>{Math.round(1e12 / q.bph).toLocaleString()} hours</b>. Class mode is enough to see and hear a video class.</p>
      <p className="muted small">A new file is saved every 30 minutes. Recordings are kept until you delete them.</p>
      {error && <div className="alert error"><Icon name="x" />{error}</div>}
      <div className="form-foot"><button className="btn primary" disabled={!changed || busy} onClick={() => run(() => put('/api/settings/general', f), 'Saved').then(reload)}>Save changes</button></div>
    </section>
  );
}

// ---------------------------------------------------------------- academy code
function AcademyCode({ notify }) {
  const { busy, error, run } = useAction(notify);
  const [code, setCode] = useState('');
  const [disconnect, setDisconnect] = useState(false);
  return (
    <section className="card form-card">
      <h3 className="card-title">Academy code</h3>
      <p className="muted small">Each cabin&apos;s Chromebook asks for its cabin number and this code once. For security the current code is not shown: set a new one if you forgot it.</p>
      <label className="lbl">New academy code<input value={code} onChange={(e) => setCode(e.target.value)} spellCheck={false} placeholder="4 to 20 letters or digits" /></label>
      <label className="switch-row">
        <input type="checkbox" checked={disconnect} onChange={(e) => setDisconnect(e.target.checked)} />
        <span><b>Every Chromebook must enter the new code</b><small>Only if the old code was given to someone who should not have it. Otherwise Chromebooks already set up keep working.</small></span>
      </label>
      {error && <div className="alert error"><Icon name="x" />{error}</div>}
      <div className="form-foot"><button className="btn primary" disabled={busy || code.trim().length < 4}
        onClick={async () => { if (await run(() => put('/api/settings/academy-code', { code: code.trim(), disconnect }), 'New academy code saved')) { setCode(''); setDisconnect(false); } }}>Save the new code</button></div>
    </section>
  );
}

// ---------------------------------------------------------------- storage
function Storage({ s, reload, notify }) {
  const { busy, error, setError, run } = useAction(notify);
  const [drives, setDrives] = useState([]);
  const [path, setPath] = useState(s.storagePath);
  const [bk, setBk] = useState({ enabled: s.backup.enabled, path: s.backup.path || '' });
  const [sys, setSys] = useState(null);
  useEffect(() => {
    get('/api/drives').then((d) => setDrives(d.drives)).catch(() => {});
    get('/api/system').then(setSys).catch(() => {});
  }, []);
  const b = sys?.backup;
  return (
    <>
      <section className="card form-card">
        <h3 className="card-title">Recordings folder</h3>
        <div className="drives">{drives.map((d) => <DriveCard key={d.path} d={d} selected={path.toUpperCase().startsWith(d.path.toUpperCase())} onClick={() => setPath(d.path + 'EDUCATION_SERVER')} />)}</div>
        <label className="lbl">Folder<input value={path} onChange={(e) => { setPath(e.target.value); setError(''); }} spellCheck={false} /></label>
        <p className="muted small">New recordings go to the new folder. Recordings already saved stay where they are: move the old <code>recordings</code> folder with File Explorer if you want them in the new place.</p>
        {error && <div className="alert error"><Icon name="x" />{error}</div>}
        <div className="form-foot"><button className="btn primary" disabled={busy || path === s.storagePath} onClick={() => run(() => put('/api/settings/storage', { path }), 'Recordings folder changed').then(reload)}>Use this folder</button></div>
      </section>

      <section className="card form-card">
        <div className="card-head"><h3 className="card-title">Backup to a second drive</h3>
          {s.backup.enabled && <span className={'status ' + (b?.error ? 'warn' : 'ok')}>{b?.error ? 'Problem' : 'Active'}</span>}</div>
        <label className="switch-row">
          <input type="checkbox" checked={bk.enabled} onChange={(e) => setBk({ ...bk, enabled: e.target.checked })} />
          <span><b>Copy every saved recording to another drive</b><small>Every 15 minutes, new recordings are copied. Deleting a recording in the dashboard does not delete its backup copy.</small></span>
        </label>
        {bk.enabled && (
          <>
            <div className="drives">{drives.filter((d) => !s.storagePath.toUpperCase().startsWith(d.path.toUpperCase())).map((d) => <DriveCard key={d.path} d={d} selected={bk.path.toUpperCase().startsWith(d.path.toUpperCase())} onClick={() => setBk({ ...bk, path: d.path + 'TALEEM_BACKUP' })} />)}</div>
            <label className="lbl">Backup folder<input value={bk.path} onChange={(e) => setBk({ ...bk, path: e.target.value })} spellCheck={false} placeholder="e.g. F:\TALEEM_BACKUP" /></label>
          </>
        )}
        {b && s.backup.enabled && (
          <p className={b.error ? 'err-line' : 'ok-line'}><Icon name={b.error ? 'x' : 'checkCircle'} size={16} />
            {b.error ? b.error : b.lastOk ? `Last backup ${new Date(b.lastOk).toLocaleString()} · ${b.copied} new file(s)` : 'Waiting for the first backup…'}</p>
        )}
        <div className="form-foot">
          {s.backup.enabled && <button className="btn ghost" disabled={busy} onClick={() => run(() => post('/api/backup/run'), 'Backup finished').then(() => get('/api/system').then(setSys))}>Back up now</button>}
          <button className="btn primary" disabled={busy || (bk.enabled === s.backup.enabled && bk.path === (s.backup.path || ''))} onClick={() => run(() => put('/api/settings/backup', bk), bk.enabled ? 'Backup enabled' : 'Backup disabled').then(reload)}>Save</button>
        </div>
      </section>
    </>
  );
}

// ---------------------------------------------------------------- admins
function Admins({ s, me, reload, notify }) {
  const { busy, error, run } = useAction(notify);
  const [add, setAdd] = useState(null);
  const [pw, setPw] = useState(null);
  return (
    <section className="card">
      <div className="card-head"><h3 className="card-title">Administrators <span className="count">{s.admins.length}</span></h3>
        <button className="btn primary" onClick={() => setAdd({ name: '', username: '', password: '' })}><Icon name="plus" size={16} />Add administrator</button></div>
      <p className="muted small">Administrators watch the recordings and change the settings. Teachers never see this part.</p>
      {error && <div className="alert error"><Icon name="x" />{error}</div>}
      <ul className="people">
        {s.admins.map((a) => (
          <li key={a.id}>
            <span className={'avatar tone-' + tone(a.name)}>{initials(a.name)}</span>
            <div className="grow"><b>{a.name}{a.id === me?.id && <span className="status ok ml">You</span>}</b><span className="muted small">{a.username}</span></div>
            <div className="row-actions">
              <button className="btn ghost sm" onClick={() => setPw({ id: a.id, name: a.name, password: '' })}><Icon name="key" size={14} />Change password</button>
              {a.id !== me?.id && <button className="act-btn danger" aria-label="Delete" onClick={() => run(() => del(`/api/admins/${a.id}`), `${a.name} removed`).then(reload)}><Icon name="trash" size={15} /></button>}
            </div>
          </li>
        ))}
      </ul>
      {add && (
        <Modal onClose={() => setAdd(null)}>
          <h2>New administrator</h2>
          <label className="lbl">Full name<input autoFocus value={add.name} onChange={(e) => setAdd({ ...add, name: e.target.value })} /></label>
          <label className="lbl">Username<input value={add.username} onChange={(e) => setAdd({ ...add, username: e.target.value })} autoComplete="off" /></label>
          <label className="lbl">Password<input type="password" value={add.password} onChange={(e) => setAdd({ ...add, password: e.target.value })} autoComplete="new-password" placeholder="at least 6 characters" /></label>
          {error && <div className="alert error"><Icon name="x" />{error}</div>}
          <div className="modal-actions"><button className="btn ghost" onClick={() => setAdd(null)}>Cancel</button>
            <button className="btn primary" disabled={busy} onClick={async () => { if (await run(() => post('/api/admins', add), 'Administrator added')) { setAdd(null); reload(); } }}>Create</button></div>
        </Modal>
      )}
      {pw && (
        <Modal onClose={() => setPw(null)}>
          <h2>New password for {pw.name}</h2>
          <label className="lbl">Password<input autoFocus type="password" value={pw.password} onChange={(e) => setPw({ ...pw, password: e.target.value })} autoComplete="new-password" placeholder="at least 6 characters" /></label>
          {error && <div className="alert error"><Icon name="x" />{error}</div>}
          <div className="modal-actions"><button className="btn ghost" onClick={() => setPw(null)}>Cancel</button>
            <button className="btn primary" disabled={busy} onClick={async () => { if (await run(() => put(`/api/admins/${pw.id}/password`, { password: pw.password }), 'Password changed')) setPw(null); }}>Save</button></div>
        </Modal>
      )}
    </section>
  );
}
