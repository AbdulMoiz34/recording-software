// Alert for an interrupted recording. The teacher is usually in another tab (the class app), so
// it beeps, puts a warning in the tab title and, if allowed, shows a system notification.
let ctx = null, note = null, title = null;

export function startAlarm(heading, text) {
  stopAlarm();
  title = document.title;
  document.title = '⚠ ' + heading;
  try {
    // Beeps are scheduled on the audio clock, so they keep their rhythm in a background tab:
    // every 4 s for 2 minutes, then every 30 s, for 10 minutes at most.
    ctx = new AudioContext();
    ctx.resume().catch(() => {});
    const t0 = ctx.currentTime + 0.05;
    for (let i = 0, t = 0; t < 600; t += i++ < 30 ? 4 : 30) { beep(t0 + t, 880); beep(t0 + t + 0.3, 660); }
  } catch { /* no sound device */ }
  try {
    if (Notification.permission === 'granted') {
      note = new Notification(heading, { body: text, requireInteraction: true, tag: 'lqa-alarm' });
      note.onclick = () => { window.focus(); note?.close(); };
    }
  } catch { /* notifications not available */ }
}

function beep(at, freq) {
  const o = ctx.createOscillator(), g = ctx.createGain();
  o.frequency.value = freq;
  g.gain.setValueAtTime(0.0001, at);
  g.gain.exponentialRampToValueAtTime(0.5, at + 0.02);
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

// Asked once, from a click: lets the alarm also show a system notification over other apps
export const canAskNotifications = () => typeof Notification !== 'undefined' && Notification.permission === 'default';
export const askNotifications = () => Notification.requestPermission().catch(() => {});
