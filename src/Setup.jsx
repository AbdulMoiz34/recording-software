import { useEffect, useMemo, useState } from 'react';
import Icon, { Logo } from './icons.jsx';
import { get, post } from './api.js';
import { mb } from './format.js';
import { TagInput, CodesList, DriveCard, Spinner } from './components.jsx';

const SUBJECTS = ['Mathematics', 'English', 'Urdu', 'Science', 'Islamiat', 'Social Studies', 'Computer Science', 'Physics', 'Chemistry', 'Biology'];
const STEPS = ['School', 'Administrator', 'Storage', 'Subjects & classes', 'Teachers'];

// First start: the school configures Taleem Lens itself, in 5 steps
export default function Setup({ onDone }) {
  const [step, setStep] = useState(0);
  const [f, setF] = useState({
    schoolName: '', adminName: '', username: 'admin', password: '', password2: '',
    storagePath: '', backupOn: false, backupPath: '',
    subjects: SUBJECTS.slice(0, 7), classes: [], teachers: [],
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
    () => f.schoolName.trim().length >= 2 || 'Enter the name of the school.',
    () => (f.username.trim().length >= 3 ? f.password.length >= 6 ? f.password === f.password2 || 'The two passwords are different.' : 'The password needs at least 6 characters.' : 'The username needs at least 3 characters.'),
    () => (check?.ok ? (!f.backupOn || (f.backupPath && !f.backupPath.toUpperCase().startsWith(f.storagePath.slice(0, 2).toUpperCase())) || 'Choose another drive for the backup.') : check ? check.error : 'Choose where to store the recordings.'),
    () => (f.subjects.length ? f.classes.length ? true : 'Add at least one class.' : 'Add at least one subject.'),
    () => true,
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
        subjects: f.subjects, classes: f.classes, teachers: f.teachers,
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
          <p className="lead">{f.schoolName} can start recording lessons. You are signed in as administrator.</p>
          {result.teachers.length > 0 ? (
            <>
              <h3>Teacher codes</h3>
              <CodesList items={result.teachers} schoolName={f.schoolName} />
            </>
          ) : <p className="muted">No teacher yet: add them in Settings → Teachers. Each one gets a 4-digit code.</p>}
          <div className="next-steps">
            <h3>Next steps</h3>
            <ol>
              <li>Give each teacher their code (print the cards).</li>
              <li>Connect the Chromebooks: <b>System → Connect a Chromebook</b> shows the 3 steps.</li>
              <li>Teachers open the Taleem Lens address, choose their name, type their code and press Start.</li>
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
            <p className="lead">Let&apos;s set up Taleem Lens for your school. Everything can be changed later in Settings.</p>
            <label className="lbl">School name<input autoFocus value={f.schoolName} onChange={set('schoolName')} placeholder="e.g. Green Valley School" /></label>
          </>
        )}

        {step === 1 && (
          <>
            <h1>Administrator account</h1>
            <p className="lead">The administrator watches the lessons and manages teachers. You can add more administrators later.</p>
            <label className="lbl">Full name<input autoFocus value={f.adminName} onChange={set('adminName')} placeholder="e.g. Isaac Mawouenan" /></label>
            <label className="lbl">Username<input value={f.username} onChange={set('username')} autoComplete="username" /></label>
            <div className="two">
              <label className="lbl">Password<input type="password" value={f.password} onChange={set('password')} autoComplete="new-password" placeholder="at least 6 characters" /></label>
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
              ? <p className="ok-line"><Icon name="checkCircle" size={16} />Ready: {mb(check.free)} free on this drive (about {Math.round(check.free / 480e6)} hours of lessons).</p>
              : <p className="err-line"><Icon name="x" size={16} />{check.error}</p>)}
            {f.storagePath.toUpperCase().startsWith('C:') && <p className="warn-line"><Icon name="drive" size={16} />Drive C: is the laptop&apos;s own disk. Prefer the external drive if it is plugged in.</p>}

            <label className="switch-row">
              <input type="checkbox" checked={f.backupOn} onChange={(e) => set('backupOn')(e.target.checked)} />
              <span><b>Also copy every lesson to a second drive</b><small>Recommended: protects the recordings if a drive fails. Can be set later.</small></span>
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
            <h1>Subjects and classes</h1>
            <p className="lead">They appear as folders: <code>…/Teacher_001/<b>Mathematics</b>/<b>Class_6A</b>/2026-11-05/</code></p>
            <div className="lbl">Subjects</div>
            <TagInput value={f.subjects} onChange={set('subjects')} placeholder="Type a subject and press Enter" suggestions={SUBJECTS} />
            <div className="lbl">Classes</div>
            <TagInput value={f.classes} onChange={set('classes')} placeholder="Type a class (e.g. Class 6A) and press Enter" />
            <ClassMaker onAdd={(list) => set('classes')([...new Set([...f.classes, ...list])])} />
          </>
        )}

        {step === 4 && (
          <>
            <h1>Teachers</h1>
            <p className="lead">Type each teacher&apos;s name. Each one receives a personal 4-digit code to start recordings. You can also add teachers later.</p>
            <TeacherList value={f.teachers} onChange={set('teachers')} />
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

// "Class 1 to 10, sections A and B" in one click
export function ClassMaker({ onAdd }) {
  const [from, setFrom] = useState(1), [to, setTo] = useState(10), [sec, setSec] = useState('A, B'), [prefix, setPrefix] = useState('Class');
  const list = useMemo(() => {
    const out = [];
    const sections = sec.split(/[,\s]+/).map((s) => s.trim()).filter(Boolean);
    for (let g = Math.min(from, to); g <= Math.max(from, to) && out.length < 200; g++) {
      if (sections.length) for (const s of sections) out.push(`${prefix} ${g}${s}`.trim());
      else out.push(`${prefix} ${g}`.trim());
    }
    return out;
  }, [from, to, sec, prefix]);
  return (
    <div className="maker">
      <span className="muted small">Quick add:</span>
      <input className="mini" value={prefix} onChange={(e) => setPrefix(e.target.value)} aria-label="Prefix" />
      <input className="mini num" type="number" min="0" value={from} onChange={(e) => setFrom(+e.target.value)} aria-label="From" />
      <span className="muted small">to</span>
      <input className="mini num" type="number" min="0" value={to} onChange={(e) => setTo(+e.target.value)} aria-label="To" />
      <span className="muted small">sections</span>
      <input className="mini" value={sec} onChange={(e) => setSec(e.target.value)} aria-label="Sections" placeholder="A, B" />
      <button type="button" className="btn ghost sm" onClick={() => onAdd(list)}>Add {list.length} classes</button>
    </div>
  );
}

export function TeacherList({ value, onChange }) {
  const [name, setName] = useState('');
  const add = (text = name) => {
    const names = [...new Set(String(text).split(/[\n,;\t]/).map((x) => x.trim()).filter(Boolean))];
    if (names.length) onChange([...value, ...names.filter((n) => !value.includes(n))]);
    setName('');
  };
  return (
    <div className="tlist">
      <div className="tlist-add">
        <input autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="Teacher full name"
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); add(); } }}
          onPaste={(e) => { const t = e.clipboardData.getData('text'); if (/\n/.test(t)) { e.preventDefault(); add(t); } }} />
        <button type="button" className="btn primary" onClick={() => add()}>Add</button>
      </div>
      <p className="muted small">Tip: paste a whole list (one name per line) from Excel or Word.</p>
      {value.length > 0 && (
        <ul>{value.map((n, i) => (
          <li key={n}><span className="avatar sm tone-emerald">{i + 1}</span><b>{n}</b><span className="muted small">Teacher_{String(i + 1).padStart(3, '0')}</span>
            <button type="button" className="act-btn danger" aria-label={'Remove ' + n} onClick={() => onChange(value.filter((x) => x !== n))}><Icon name="x" size={14} /></button></li>
        ))}</ul>
      )}
    </div>
  );
}
