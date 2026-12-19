import { useState } from 'react';
import { LogoFull } from '../components/Icon.jsx';
import { post } from '../lib/api.js';
import { Alert, Spinner, useAction } from '../components/index.js';

export function AdminLogin({ schoolName, onSignedIn }) {
  const [u, setU] = useState('');
  const [p, setP] = useState('');
  const { busy, error, run } = useAction();
  async function submit(e) {
    e.preventDefault();
    const r = await run(() => post('/api/admin/login', { username: u, password: p }));
    if (r) onSignedIn(r.admin);
  }
  return (
    <div className="auth">
      <form className="auth-card" onSubmit={submit}>
        <LogoFull width={220} />
        <h1>Administrator</h1>
        <p className="muted">{schoolName}</p>
        <label className="lbl">Username<input autoFocus value={u} onChange={(e) => setU(e.target.value)} autoComplete="username" /></label>
        <label className="lbl">Password<input type="password" value={p} onChange={(e) => setP(e.target.value)} autoComplete="current-password" /></label>
        {error && <Alert>{error}</Alert>}
        <button className="btn primary lg block" disabled={busy || !u || !p}>{busy && <Spinner />}Sign in</button>
        <p className="muted small center">Forgot the password? Another administrator can change it in Settings → Administrators.</p>
      </form>
    </div>
  );
}
