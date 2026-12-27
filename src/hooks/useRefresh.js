import { useEffect } from 'react';

// Runs load() now, then again `ms` after each answer, and at once when `key` changes.
// A slow answer is waited for: the next refresh never replaces it.
export function useRefresh(load, ms, key) {
  useEffect(() => {
    let timer = null, stopped = false;
    const run = () => load().finally(() => { if (!stopped) timer = setTimeout(run, ms); });
    run();
    return () => { stopped = true; clearTimeout(timer); };
  }, [key]);
}
