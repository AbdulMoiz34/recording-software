import { useState } from 'react';
import Icon, { Logo } from './icons.jsx';
import { post } from './api.js';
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
