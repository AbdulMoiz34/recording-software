import { useEffect, useState } from 'react';
import Icon from './icons.jsx';
import { get, post, put, del } from './api.js';
import { mb } from './format.js';
import { initials, tone } from './ui.js';
import { TagInput, CodesList, DriveCard, Modal, Spinner } from './components.jsx';
import { ClassMaker, TeacherList } from './Setup.jsx';

const TABS = [
  { id: 'teachers', label: 'Teachers', icon: 'users' },
  { id: 'school', label: 'School, subjects & classes', icon: 'layers' },
  { id: 'recording', label: 'Recording', icon: 'video' },
  { id: 'storage', label: 'Storage & backup', icon: 'drive' },
  { id: 'admins', label: 'Administrators', icon: 'key' },
];

export default function Settings({ me }) {
  const [tab, setTab] = useState(() => { try { return sessionStorage.getItem('tl-settings-tab') || 'teachers'; } catch { return 'teachers'; } });
  const [s, setS] = useState(null);
  const [toast, setToast] = useState('');
  const reload = () => get('/api/settings').then(setS);
  useEffect(() => { reload(); }, []);
  useEffect(() => { try { sessionStorage.setItem('tl-settings-tab', tab); } catch {} }, [tab]);
  const notify = (t) => { setToast(t); setTimeout(() => setToast(''), 3500); };

  return (
    <div className="page">
      <header className="page-head"><div><span className="crumb">Admin</span><h1>Settings</h1><p>Everything about your school&apos;s Taleem Lens. Changes apply at once.</p></div></header>
      <div className="settings">
        <nav className="settings-nav">
          {TABS.map((t) => <button key={t.id} className={tab === t.id ? 'on' : ''} onClick={() => setTab(t.id)}><Icon name={t.icon} size={17} />{t.label}</button>)}
        </nav>
        <div className="settings-body">
          {!s ? <div className="card"><Spinner /> Loading…</div> : (
            <>
              {tab === 'teachers' && <Teachers s={s} reload={reload} notify={notify} />}
              {tab === 'school' && <School s={s} reload={reload} notify={notify} />}
              {tab === 'recording' && <Recording s={s} reload={reload} notify={notify} />}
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

// ---------------------------------------------------------------- teachers
function Teachers({ s, reload, notify }) {
  const { busy, error, run } = useAction(notify);
  const [adding, setAdding] = useState(false);
  const [names, setNames] = useState([]);
  const [codes, setCodes] = useState(null);
  const [edit, setEdit] = useState(null);
  const [confirm, setConfirm] = useState(null);
  const active = s.teachers.filter((t) => t.active), inactive = s.teachers.filter((t) => !t.active);

  async function addAll() {
    const out = [];
    for (const name of names) { const r = await run(() => post('/api/teachers', { name })); if (r) out.push(r); }
    await reload();
    setAdding(false); setNames([]);
    if (out.length) setCodes(out);
  }
  async function resetPin(t) {
    const r = await run(() => post(`/api/teachers/${t.id}/reset-pin`));
    if (r) setCodes([r]);
  }
  const row = (t) => (
    <li key={t.id} className={t.active ? '' : 'off'}>
      <span className={'avatar tone-' + tone(t.name)}>{initials(t.name)}</span>
      <div className="grow"><b>{t.name}</b><span className="muted small">{t.id}{t.active ? '' : ' · disabled'}</span></div>
      <div className="row-actions">
        <button className="btn ghost sm" onClick={() => setEdit({ ...t })}>Rename</button>
        <button className="btn ghost sm" onClick={() => resetPin(t)}><Icon name="key" size={14} />New code</button>
        <button className="btn ghost sm" onClick={() => run(() => put(`/api/teachers/${t.id}`, { active: !t.active }), t.active ? `${t.name} disabled` : `${t.name} enabled`).then(reload)}>{t.active ? 'Disable' : 'Enable'}</button>
        <button className="act-btn danger" aria-label="Remove" onClick={() => setConfirm(t)}><Icon name="trash" size={15} /></button>
      </div>
    </li>
  );

  return (
    <section className="card">
      <div className="card-head">
        <h3 className="card-title">Teachers <span className="count">{active.length}</span></h3>
        <button className="btn primary" onClick={() => setAdding(true)}><Icon name="plus" size={16} />Add teachers</button>
      </div>
      <p className="muted small">Each teacher signs in on the Chromebook with their own 4-digit code. Their recordings are filed under their ID (e.g. Teacher_001), even if you rename them.</p>
      {error && <div className="alert error"><Icon name="x" />{error}</div>}
      {s.teachers.length === 0 ? <div className="empty"><div className="empty-ic"><Icon name="users" size={22} /></div><b>No teacher yet</b><span>Add your teachers to give them their codes.</span></div>
        : <ul className="people">{active.map(row)}{inactive.map(row)}</ul>}

      {adding && (
        <Modal onClose={() => setAdding(false)}>
          <h2>Add teachers</h2>
          <TeacherList value={names} onChange={setNames} />
          <div className="modal-actions"><button className="btn ghost" onClick={() => setAdding(false)}>Cancel</button>
            <button className="btn primary" disabled={!names.length || busy} onClick={addAll}>{busy && <Spinner />}Add {names.length || ''} and create codes</button></div>
        </Modal>
      )}
      {codes && (
        <Modal onClose={() => setCodes(null)} wide>
          <h2>{codes.length > 1 ? 'New teacher codes' : `New code for ${codes[0].name}`}</h2>
          <CodesList items={codes} schoolName={s.school.name} />
          <div className="modal-actions"><button className="btn primary" onClick={() => setCodes(null)}>Done</button></div>
        </Modal>
      )}
      {edit && (
        <Modal onClose={() => setEdit(null)}>
          <h2>Rename teacher</h2>
          <label className="lbl">Full name<input autoFocus value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} /></label>
          <p className="muted small">The folder ({edit.id}) does not change, so earlier recordings stay together.</p>
          <div className="modal-actions"><button className="btn ghost" onClick={() => setEdit(null)}>Cancel</button>
            <button className="btn primary" onClick={async () => { await run(() => put(`/api/teachers/${edit.id}`, { name: edit.name }), 'Name saved'); setEdit(null); reload(); }}>Save</button></div>
        </Modal>
      )}
      {confirm && (
        <Modal onClose={() => setConfirm(null)}>
          <h2>Remove {confirm.name}?</h2>
          <p>The teacher can no longer sign in. <b>Their recordings are kept</b> in the dashboard and on the drive.</p>
          <p className="muted small">To pause a teacher for a while, use Disable instead.</p>
          <div className="modal-actions"><button className="btn ghost" onClick={() => setConfirm(null)}>Cancel</button>
            <button className="btn danger" onClick={async () => { await run(() => del(`/api/teachers/${confirm.id}`), `${confirm.name} removed`); setConfirm(null); reload(); }}>Remove</button></div>
        </Modal>
      )}
    </section>
  );
}

// ---------------------------------------------------------------- school
function School({ s, reload, notify }) {
  const { busy, error, run } = useAction(notify);
  const [f, setF] = useState({ schoolName: s.school.name, subjects: s.subjects, classes: s.classes });
  const changed = f.schoolName !== s.school.name || f.subjects.join() !== s.subjects.join() || f.classes.join() !== s.classes.join();
  return (
    <section className="card form-card">
      <h3 className="card-title">School, subjects &amp; classes</h3>
      <label className="lbl">School name<input value={f.schoolName} onChange={(e) => setF({ ...f, schoolName: e.target.value })} /></label>
      <div className="lbl">Subjects</div>
      <TagInput value={f.subjects} onChange={(v) => setF({ ...f, subjects: v })} placeholder="Type a subject and press Enter" />
      <div className="lbl">Classes</div>
      <TagInput value={f.classes} onChange={(v) => setF({ ...f, classes: v })} placeholder="Type a class and press Enter" />
      <ClassMaker onAdd={(list) => setF({ ...f, classes: [...new Set([...f.classes, ...list])] })} />
      <p className="muted small">Removing a subject or a class only hides it from the teachers&apos; choices. Existing recordings stay.</p>
      {error && <div className="alert error"><Icon name="x" />{error}</div>}
      <div className="form-foot"><button className="btn primary" disabled={!changed || busy} onClick={() => run(() => put('/api/settings/general', f), 'Saved').then(reload)}>Save changes</button></div>
    </section>
  );
}

// ---------------------------------------------------------------- recording
function Recording({ s, reload, notify }) {
  const { busy, error, run } = useAction(notify);
  const [f, setF] = useState({ recording: { ...s.recording }, retention: { ...s.retention } });
  const est = (f.recording.quality === 'economy' ? 514_000 : 1_064_000) * 3600 / 8;
  return (
    <section className="card form-card">
      <h3 className="card-title">Recording</h3>
      <div className="field"><span className="field-label">New file every</span>
        <div className="seg">{[15, 20, 30, 45, 60].map((m) => <button key={m} className={f.recording.segmentMinutes === m ? 'on' : ''} onClick={() => setF({ ...f, recording: { ...f.recording, segmentMinutes: m } })}><b>{m} min</b></button>)}</div>
      </div>
      <div className="field"><span className="field-label">Quality</span>
        <div className="seg">
          <button className={f.recording.quality === 'standard' ? 'on' : ''} onClick={() => setF({ ...f, recording: { ...f.recording, quality: 'standard' } })}><b>Standard</b><small>720p · clear text</small></button>
          <button className={f.recording.quality === 'economy' ? 'on' : ''} onClick={() => setF({ ...f, recording: { ...f.recording, quality: 'economy' } })}><b>Economy</b><small>half the disk space</small></button>
        </div>
      </div>
      <p className="hint"><Icon name="drive" size={15} />About <b>{mb(est)}</b> per hour of lesson · a 1 TB drive holds about <b>{Math.round(1e12 / est).toLocaleString()} hours</b>.</p>

      <h3 className="card-title mt">Automatic clean-up</h3>
      <div className="two">
        <label className="lbl">Keep lessons for
          <select value={f.retention.days} onChange={(e) => setF({ ...f, retention: { ...f.retention, days: +e.target.value } })}>
            <option value={0}>Forever (never delete)</option>
            {[30, 60, 90, 180, 365, 730].map((d) => <option key={d} value={d}>{d >= 365 ? `${d / 365} year${d > 365 ? 's' : ''}` : `${d} days`}</option>)}
          </select>
        </label>
        <label className="lbl">Empty the trash after
          <select value={f.retention.trashDays} onChange={(e) => setF({ ...f, retention: { ...f.retention, trashDays: +e.target.value } })}>
            {[7, 14, 30, 60, 90].map((d) => <option key={d} value={d}>{d} days</option>)}
          </select>
        </label>
      </div>
      <p className="muted small">Older lessons first go to the trash folder, then are deleted for good after the trash delay.</p>
      {error && <div className="alert error"><Icon name="x" />{error}</div>}
      <div className="form-foot"><button className="btn primary" disabled={busy} onClick={() => run(() => put('/api/settings/general', f), 'Saved').then(reload)}>Save changes</button></div>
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
        <p className="muted small">New lessons go to the new folder. Lessons already recorded stay where they are: move the old <code>recordings</code> folder with Windows Explorer if you want them in the new place.</p>
        {error && <div className="alert error"><Icon name="x" />{error}</div>}
        <div className="form-foot"><button className="btn primary" disabled={busy || path === s.storagePath} onClick={() => run(() => put('/api/settings/storage', { path }), 'Recordings folder changed').then(reload)}>Use this folder</button></div>
      </section>

      <section className="card form-card">
        <div className="card-head"><h3 className="card-title">Backup to a second drive</h3>
          {s.backup.enabled && <span className={'status ' + (b?.error ? 'warn' : 'ok')}>{b?.error ? 'Problem' : 'Active'}</span>}</div>
        <label className="switch-row">
          <input type="checkbox" checked={bk.enabled} onChange={(e) => setBk({ ...bk, enabled: e.target.checked })} />
          <span><b>Copy every saved lesson to another drive</b><small>Every 15 minutes, new lessons are copied. Deleting a lesson in the dashboard does not delete its backup copy.</small></span>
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
      <p className="muted small">Administrators watch the lessons and change the settings. Teachers never see this part.</p>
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
