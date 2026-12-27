let ctx = null, note = null, title = null;

// once: a single short reminder instead of an alarm that goes on
export function startAlarm(heading, text, { once = false } = {}) {
  stopAlarm();
  title = document.title;
  document.title = '⚠ ' + heading;
  try {
    ctx = new AudioContext();
    ctx.resume().catch(() => {});
    const t0 = ctx.currentTime + 0.05;
    // beep every 4 s for the first 2 minutes, then every 30 s, for up to an hour (until Resume or Stop)
    for (let i = 0, t = 0; t < (once ? 1 : 3600); t += i++ < 30 ? 4 : 30) { beep(t0 + t, 880); beep(t0 + t + 0.3, 660); }
  } catch { /* no audio device */ }
  try {
    if (Notification.permission === 'granted') {
      note = new Notification(heading, { body: text, requireInteraction: !once, tag: 'lqa-alarm' });
      note.onclick = () => { window.focus(); note?.close(); };
    }
  } catch { /* notifications not supported */ }
}

function beep(at, freq) {
  const o = ctx.createOscillator(), g = ctx.createGain();
  o.frequency.value = freq;
  g.gain.setValueAtTime(0.0001, at);
  g.gain.exponentialRampToValueAtTime(1.0, at + 0.02);
  g.gain.exponentialRampToValueAtTime(0.0001, at + 0.25);
  o.connect(g).connect(ctx.destination);
  o.start(at);
  o.stop(at + 0.26);
}

export function stopAlarm() {
  ctx?.close().catch(() => {});
  ctx = null;
  note?.close();
  note = null;
  if (title != null) document.title = title;
  title = null;
}

export const canAskNotifications = () => typeof Notification !== 'undefined' && Notification.permission === 'default';
export const askNotifications = () => Notification.requestPermission().catch(() => {});
