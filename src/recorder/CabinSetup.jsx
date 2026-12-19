import { useState } from 'react';
import Icon from '../components/Icon.jsx';
import { Alert } from '../components/Alert.jsx';
import { Spinner } from '../components/Spinner.jsx';
import { useAction } from '../hooks/useAction.js';
import { post } from '../lib/api.js';
import { cabinLabel, sanitizeCabinLabel } from '../lib/format.js';

export function CabinSetup({ current, onDone, onCancel }) {
  const [cabin, setCabin] = useState(current ? cabinLabel(current.cabin) : '');
  const [code, setCode] = useState('');
  const { busy, error, run } = useAction();

  const handleCabinChange = (e) => {
    setCabin(sanitizeCabinLabel(e.target.value));
  };

  async function submit(e) {
    e.preventDefault();
    const trimmed = cabin.trim();
    if (!trimmed) return;
    const d = await run(() => post('/api/cabin/join', { cabin: trimmed, code: code.trim() }));
    if (d) onDone({ cabin: d.cabin, label: d.label, token: d.token });
  }

  return (
    <div className="auth">
      <form className="auth-card" onSubmit={submit}>
        <div className="stage-ic"><Icon name="laptop" size={26} /></div>
        <h1>Set up this device</h1>
        <label className="lbl">
          Cabin
          <input
            autoFocus
            value={cabin}
            onChange={handleCabinChange}
            placeholder="e.g., 08 or 08 (Aliyan)"
            maxLength={80}
          />
        </label>
        <label className="lbl">
          Academy code
          <input
            type="password"
            value={code}
            onChange={(e) => setCode(e.target.value)}
            autoComplete="off"
            placeholder="from the administrator"
          />
        </label>
        {error && <Alert>{error}</Alert>}
        <button className="btn primary lg block" disabled={busy || !cabin.trim() || !code.trim()}>
          {busy && <Spinner />}Save
        </button>
        {onCancel && (
          <button type="button" className="btn ghost block" onClick={onCancel}>Cancel</button>
        )}
      </form>
    </div>
  );
}
