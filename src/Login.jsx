import { useEffect, useMemo, useState } from 'react';
import Icon, { Logo } from './icons.jsx';
import { get, post } from './api.js';
import { initials, tone } from './ui.js';
import { Spinner } from './components.jsx';

export function AdminLogin({ schoolName, onSignedIn }) {
  const [u, setU] = useState('');
  const [p, setP] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function submit(e) {
    e.preventDefault();
    setBusy(true); setError('');
    try { const r = await post('/api/admin/login', { username: u, password: p }); onSignedIn(r.admin); }
    catch (x) { setError(x.message); }
    setBusy(false);
  }
  return (
    <div className="auth">
      <form className="auth-card" onSubmit={submit}>
        <Logo size={44} />
        <h1>Administrator</h1>
        <p className="muted">{schoolName}</p>
        <label className="lbl">Username<input autoFocus value={u} onChange={(e) => setU(e.target.value)} autoComplete="username" /></label>
        <label className="lbl">Password<input type="password" value={p} onChange={(e) => setP(e.target.value)} autoComplete="current-password" /></label>
        {error && <div className="alert error"><Icon name="x" />{error}</div>}
        <button className="btn primary lg block" disabled={busy || !u || !p}>{busy ? <Spinner /> : null}Sign in</button>
        <p className="muted small center">Forgot the password? Another administrator can change it in Settings → Administrators.</p>
      </form>
    </div>
  );
}

export function TeacherLogin({ onSignedIn }) {
  const [info, setInfo] = useState(null);
  const [q, setQ] = useState('');
  const [who, setWho] = useState(null);
  const [pin, setPin] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => { get('/api/public').then(setInfo).catch((e) => setError(e.message)); }, []);

  const list = useMemo(() => {
    const s = q.trim().toLowerCase();
    return (info?.teachers || []).filter((t) => !s || t.name.toLowerCase().includes(s));
  }, [info, q]);

  async function submit(code) {
    setBusy(true); setError('');
    try { const r = await post('/api/teacher/login', { teacherId: who.id, pin: code }); onSignedIn(r.teacher); }
    catch (x) { setError(x.message); setPin(''); }
    setBusy(false);
  }
  function press(d) {
    if (busy) return;
    const next = (pin + d).slice(0, 4);
    setPin(next);
    if (next.length === 4) submit(next);
  }
  useEffect(() => {
    if (!who) return;
    const k = (e) => {
      if (/^\d$/.test(e.key)) press(e.key);
      if (e.key === 'Backspace') setPin((x) => x.slice(0, -1));
      if (e.key === 'Escape') { setWho(null); setPin(''); setError(''); }
    };
    addEventListener('keydown', k);
    return () => removeEventListener('keydown', k);
  });

  if (!who) {
    return (
      <div className="page narrow">
        <header className="page-head"><div><span className="crumb">{info?.schoolName || 'Teacher'}</span><h1>Who is teaching?</h1><p>Choose your name, then type your 4-digit code.</p></div></header>
        {error && <div className="alert error"><Icon name="wifiOff" />{error}</div>}
        {info && info.teachers.length === 0 && <div className="alert warn"><Icon name="users" />No teacher yet. The administrator adds teachers in Settings → Teachers.</div>}
        {info && info.teachers.length > 8 && (
          <label className="search big"><Icon name="search" size={18} /><input autoFocus placeholder="Search your name" value={q} onChange={(e) => setQ(e.target.value)} /></label>
        )}
        <div className="who-grid">
          {list.map((t) => (
            <button key={t.id} className="who-card" onClick={() => { setWho(t); setPin(''); setError(''); }}>
              <span className={'avatar tone-' + tone(t.name)}>{initials(t.name)}</span><b>{t.name}</b>
            </button>
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="auth">
      <div className="auth-card pin-card">
        <button className="back-link" onClick={() => { setWho(null); setError(''); }}><Icon name="arrow" size={14} className="flip" />Not you?</button>
        <span className={'avatar lg tone-' + tone(who.name)}>{initials(who.name)}</span>
        <h1>{who.name}</h1>
        <p className="muted">Type your code</p>
        <div className={'pin-dots' + (error ? ' shake' : '')}>{[0, 1, 2, 3].map((i) => <i key={i} className={i < pin.length ? 'on' : ''} />)}</div>
        {error && <p className="err-line center">{error}</p>}
        <div className="keypad">
          {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((d) => <button key={d} onClick={() => press(d)} disabled={busy}>{d}</button>)}
          <span />
          <button onClick={() => press('0')} disabled={busy}>0</button>
          <button className="key-del" aria-label="Delete" onClick={() => setPin((x) => x.slice(0, -1))} disabled={busy}><Icon name="back" size={20} /></button>
        </div>
      </div>
    </div>
  );
}
