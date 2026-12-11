import { useEffect, useState } from 'react';
import Icon, { Logo } from './icons.jsx';
import { get, post } from './api.js';
import { mb } from './format.js';
import { DriveCard, Spinner } from './components.jsx';

const STEPS = ['Academy', 'Administrator', 'Storage', 'Academy code'];
const randomCode = () => String(1000 + Math.floor(Math.random() * 9000));

// First start: the academy configures Taleem Lens itself, in 4 steps (on the admin laptop)
export default function Setup({ onDone }) {
  const [step, setStep] = useState(0);
  const [f, setF] = useState({
    schoolName: '', adminName: '', username: 'admin', password: '', password2: '',
    storagePath: '', backupOn: false, backupPath: '',
    academyCode: randomCode(),
  });
  const set = (k) => (v) => setF((x) => ({ ...x, [k]: v?.target ? v.target.value : v }));
  const [drives, setDrives] = useState([]);
  const [check, setCheck] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);

  useEffect(() => {
    get('/api/drives').then((d) => {
      setDrives(d.drives);
      // suggest the biggest drive that is not C: (usually the external 1 TB drive)
      const ext = [...d.drives].filter((x) => !x.path.startsWith('C')).sort((a, b) => b.total - a.total)[0];
      setF((x) => ({ ...x, storagePath: (ext || d.drives[0])?.path + 'EDUCATION_SERVER' }));
    }).catch(() => {});
  }, []);

  useEffect(() => {
    setCheck(null);
    if (!f.storagePath) return;
    const t = setTimeout(() => post('/api/check-folder', { path: f.storagePath }).then(setCheck).catch(() => {}), 400);
    return () => clearTimeout(t);
  }, [f.storagePath]);

  const valid = [
    () => f.schoolName.trim().length >= 2 || 'Enter the name of the academy.',
    () => (f.username.trim().length >= 3 ? f.password.length >= 8 ? f.password === f.password2 || 'The two passwords are different.' : 'The password needs at least 8 characters.' : 'The username needs at least 3 characters.'),
    () => (check?.ok ? (!f.backupOn || (f.backupPath && !f.backupPath.toUpperCase().startsWith(f.storagePath.slice(0, 2).toUpperCase())) || 'Choose another drive for the backup.') : check ? check.error : 'Choose where to store the recordings.'),
    () => /^[A-Za-z0-9]{4,20}$/.test(f.academyCode) || 'The academy code needs 4 to 20 letters or digits.',
  ];

  function next() {
    const v = valid[step]();
    if (v !== true) { setError(v); return; }
    setError('');
    if (step < STEPS.length - 1) setStep(step + 1); else finish();
  }

  async function finish() {
    setBusy(true);
    try {
      const r = await post('/api/setup', {
        schoolName: f.schoolName, storagePath: f.storagePath,
        admin: { name: f.adminName || f.username, username: f.username, password: f.password },
        academyCode: f.academyCode,
        backupPath: f.backupOn ? f.backupPath : '',
      });
      setResult(r);
    } catch (e) { setError(e.message); }
    setBusy(false);
  }

  if (result) {
    return (
      <div className="setup">
        <div className="setup-card done">
          <div className="done-ic"><Icon name="checkCircle" size={30} /></div>
          <h1>Taleem Lens is ready</h1>
          <p className="lead">{f.schoolName} can start recording classes. You are signed in as administrator.</p>
          <div className="code-card"><small>Academy code</small><b>{f.academyCode}</b><span>Typed once on each Chromebook with its cabin number. Write it down: it is not shown again (you can set a new one in Settings).</span></div>
          <div className="next-steps">
            <h3>Next steps</h3>
            <ol>
              <li>Connect each cabin's Chromebook: <b>System → Connect a Chromebook</b> shows the steps.</li>
              <li>On the Chromebook, open Taleem Lens, enter the <b>cabin number</b> and the <b>academy code</b> (once).</li>
              <li>Teachers press <b>Start recording</b> before their classes. Recordings appear in the Dashboard by cabin and date.</li>
            </ol>
          </div>
          <button className="btn primary lg" onClick={onDone}>Open the dashboard<Icon name="arrow" size={16} /></button>
        </div>
      </div>
    );
  }

  return (
    <div className="setup">
      <div className="setup-head"><Logo size={40} /><div><b>Taleem Lens</b><small>First-time setup · about 5 minutes</small></div></div>
      <ol className="stepper">
        {STEPS.map((s, i) => <li key={s} className={i === step ? 'on' : i < step ? 'done' : ''}><span>{i < step ? <Icon name="check" size={13} /> : i + 1}</span>{s}</li>)}
      </ol>

      <div className="setup-card">
        {step === 0 && (
          <>
            <h1>Welcome</h1>
            <p className="lead">Let&apos;s set up Taleem Lens for your academy. Everything can be changed later in Settings.</p>
            <label className="lbl">Academy name<input autoFocus value={f.schoolName} onChange={set('schoolName')} placeholder="e.g. Noor Online Academy" /></label>
          </>
        )}

        {step === 1 && (
          <>
            <h1>Administrator account</h1>
            <p className="lead">The administrator watches the recordings and changes the settings. You can add more administrators later.</p>
            <label className="lbl">Full name<input autoFocus value={f.adminName} onChange={set('adminName')} placeholder="e.g. Isaac Mawouenan" /></label>
            <label className="lbl">Username<input value={f.username} onChange={set('username')} autoComplete="username" /></label>
            <div className="two">
              <label className="lbl">Password<input type="password" value={f.password} onChange={set('password')} autoComplete="new-password" placeholder="at least 8 characters" /></label>
              <label className="lbl">Repeat password<input type="password" value={f.password2} onChange={set('password2')} autoComplete="new-password" /></label>
            </div>
          </>
        )}

        {step === 2 && (
          <>
            <h1>Where to store the recordings</h1>
            <p className="lead">Choose the external 1 TB drive. Taleem Lens creates the <code>EDUCATION_SERVER</code> folder on it.</p>
            <div className="drives">
              {drives.map((d) => <DriveCard key={d.path} d={d} selected={f.storagePath.toUpperCase().startsWith(d.path.toUpperCase())} onClick={() => set('storagePath')(d.path + 'EDUCATION_SERVER')} />)}
            </div>
            <label className="lbl">Folder<input value={f.storagePath} onChange={set('storagePath')} spellCheck={false} /></label>
            {check && (check.ok
              ? <p className="ok-line"><Icon name="checkCircle" size={16} />Ready: {mb(check.free)} free on this drive (about {Math.round(check.free / 135e6).toLocaleString()} hours of classes).</p>
              : <p className="err-line"><Icon name="x" size={16} />{check.error}</p>)}
            {f.storagePath.toUpperCase().startsWith('C:') && <p className="warn-line"><Icon name="drive" size={16} />Drive C: is the laptop&apos;s own disk. Prefer the external drive if it is plugged in.</p>}

            <label className="switch-row">
              <input type="checkbox" checked={f.backupOn} onChange={(e) => set('backupOn')(e.target.checked)} />
              <span><b>Also copy every recording to a second drive</b><small>Recommended: protects the recordings if a drive fails. Can be set later.</small></span>
            </label>
            {f.backupOn && (
              <div className="drives">
                {drives.filter((d) => !f.storagePath.toUpperCase().startsWith(d.path.toUpperCase())).map((d) => (
                  <DriveCard key={d.path} d={d} selected={f.backupPath.toUpperCase().startsWith(d.path.toUpperCase())} onClick={() => set('backupPath')(d.path + 'TALEEM_BACKUP')} />
                ))}
                {drives.length < 2 && <p className="muted small">Plug in a second drive to use backups.</p>}
              </div>
            )}
          </>
        )}

        {step === 3 && (
          <>
            <h1>Academy code</h1>
            <p className="lead">Each cabin&apos;s Chromebook asks for its cabin number and this code, <b>once</b>. It stops other phones or laptops on the Wi-Fi from sending recordings.</p>
            <label className="lbl">Academy code<input autoFocus value={f.academyCode} onChange={set('academyCode')} spellCheck={false} /></label>
            <button type="button" className="btn ghost sm" onClick={() => set('academyCode')(randomCode())}>Suggest another</button>
            <p className="muted small">Recordings are filed as <code>recordings\Cabin_03\11-12-2026\09-00-04.webm</code>: cabin, day, start time.</p>
          </>
        )}

        {error && <div className="alert error"><Icon name="x" />{error}</div>}

        <div className="setup-nav">
          {step > 0 ? <button className="btn ghost" onClick={() => { setError(''); setStep(step - 1); }}>Back</button> : <span />}
          <button className="btn primary lg" disabled={busy} onClick={next}>
            {busy ? <><Spinner />Setting up…</> : step === STEPS.length - 1 ? <>Finish setup<Icon name="check" size={16} /></> : <>Continue<Icon name="arrow" size={16} /></>}
          </button>
        </div>
      </div>
    </div>
  );
}
