// Sends diagnostics to the admin laptop (system_logs/client.log)
export function clog(level, msg) {
  try {
    fetch('/api/client-log', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, keepalive: true,
      body: JSON.stringify({ level, msg, ua: navigator.userAgent }),
    }).catch(() => {});
  } catch { /* never break the page for a log */ }
}

export function installGlobalErrorLog() {
  addEventListener('error', (e) => clog('error', `window.onerror: ${e.message} @ ${e.filename}:${e.lineno}:${e.colno}`));
  addEventListener('unhandledrejection', (e) => clog('error', `unhandled promise: ${e.reason?.stack || e.reason}`));
}
