import { useState } from 'react';

// Wraps an async action: tracks busy state, captures errors, optionally shows a success toast.
export function useAction(notify) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const run = async (fn, okMsg) => {
    setBusy(true);
    setError('');
    try {
      const r = await fn();
      if (okMsg) notify?.(okMsg);
      return r ?? true;
    } catch (e) {
      setError(e.message);
      return null;
    } finally {
      setBusy(false);
    }
  };

  return { busy, error, setError, run };
}
