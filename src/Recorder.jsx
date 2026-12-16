import { useEffect, useRef, useState } from 'react';
import Icon from './icons.jsx';
import { Uploader } from './uploader.js';
import { cabinNumber, hms, mb } from './format.js';
import { api, get, post } from './api.js';
import { clog } from './clientlog.js';
import { askNotifications, canAskNotifications, startAlarm, stopAlarm } from './alarm.js';
import { Alert, Spinner, useAction } from './components.jsx';

// "class": enough to see and hear a video class, small files (default) · "smooth": fluid video
const QUALITY = {
  class: { fps: 5, video: 250_000, audio: 48_000 },
  smooth: { fps: 15, video: 1_000_000, audio: 64_000 },
};
const SEGMENT_MS = 30 * 60_000; // a new file every 30 minutes
const DEVICE_KEY = 'tl-cabin';  // this Chromebook's cabin: { cabin, label, token }
const insecureMsg = 'Screen recording needs the secure address (https://…:4443). Ask the administrator: it is shown in System → Connect a Chromebook.';

const loadDevice = () => { try { return JSON.parse(localStorage.getItem(DEVICE_KEY)) || null; } catch { return null; } };
const saveDevice = (d) => { try { localStorage.setItem(DEVICE_KEY, JSON.stringify(d)); } catch {} };

// Why the pieces wait on this Chromebook (uploader.js: waitReason)
const WAITING = { drive: 'Admin laptop: drive not connected', full: 'Admin laptop: drive full', network: 'Offline' };

// VP8 first: lighter to encode, safer on entry-level Chromebooks. Audio only while the screen is lost.
const VIDEO_MIMES = ['video/webm;codecs=vp8,opus', 'video/webm;codecs=vp9,opus', 'video/webm'];
const AUDIO_MIMES = ['audio/webm;codecs=opus', 'audio/webm'];
const pickMime = (list) => list.find((m) => window.MediaRecorder && MediaRecorder.isTypeSupported(m)) || '';

// What Chrome is asked for, at Start and at Resume
const screenOptions = (q) => ({
  video: { frameRate: q.fps, width: { ideal: 1280 }, height: { ideal: 720 }, displaySurface: 'monitor' },
  audio: true, systemAudio: 'include', selfBrowserSurface: 'exclude', monitorTypeSurfaces: 'include',
});

export default function Recorder() {
  const [device, setDevice] = useState(loadDevice);
  const [needCode, setNeedCode] = useState(!loadDevice());
  const [config, setConfig] = useState(null);
  const [restored, setRestored] = useState(0);
  const [state, setState] = useState('idle'); // idle | starting | recording | stopping
  const [error, setError] = useState('');
  const [warn, setWarn] = useState('');
  const [elapsed, setElapsed] = useState(0);
  const [segInfo, setSegInfo] = useState({ index: 0, path: '', startedAt: 0 });
  const [net, setNet] = useState({ queued: 0, pendingBytes: 0, online: true, uploaded: 0 });
  const [saved, setSaved] = useState([]);
  const [screenLost, setScreenLost] = useState(false);
  const [previewPaused, setPreviewPaused] = useState(false);
  const [askAlerts, setAskAlerts] = useState(canAskNotifications);

  const r = useRef({});
  const previewRef = useRef(null);
  const levelRef = useRef(null);

  useEffect(() => {
    // the recording quality chosen by the administrator (tried again until the server answers)
    let timer;
    const loadConfig = () => get('/api/public').then(setConfig).catch(() => { timer = setTimeout(loadConfig, 5000); });
    loadConfig();
    // one uploader for the whole page: it also sends pieces left by an earlier, interrupted recording
    r.current.uploader = new Uploader(setNet);
    r.current.uploader.restore().then((n) => { if (n) { setRestored(n); clog('info', `restored ${n} waiting piece(s) from an earlier recording`); } });
    return () => { clearTimeout(timer); cleanup(); stopAlarm(); r.current.uploader?.stop(); };
  }, []);

  // Is this Chromebook still set up? (the admin may have asked every Chromebook to enter a new code)
  useEffect(() => {
    r.current.uploader?.setCurrent(device);
    if (!device) return;
    api('GET', '/api/cabin/me', null, { 'X-Upload-Token': device.token }).catch((e) => { if (e.status === 401) setNeedCode(true); });
  }, [device]);

  useEffect(() => {
    if (state !== 'recording') return;
    const t = setInterval(() => setElapsed((Date.now() - r.current.sessionStart) / 1000), 500);
    const warnLeave = (e) => { e.preventDefault(); e.returnValue = ''; };
    addEventListener('beforeunload', warnLeave);
    return () => { clearInterval(t); removeEventListener('beforeunload', warnLeave); };
  }, [state]);

  function cleanup() {
    const c = r.current;
    clearTimeout(c.rotateTimer);
    clearTimeout(c.previewTimer);
    cancelAnimationFrame(c.raf);
    c.display?.getTracks().forEach((t) => t.stop());
    c.mic?.getTracks().forEach((t) => t.stop());
    c.audioCtx?.close().catch(() => {});
    if (levelRef.current) levelRef.current.style.transform = 'scaleX(0)';
  }

  async function start() {
    stopAlarm();
    setError(''); setWarn(''); setSaved([]); setScreenLost(false);
    if (!window.isSecureContext || !navigator.mediaDevices?.getDisplayMedia) { setError(insecureMsg); return; }
    setState('starting');
    const c = r.current;
    c.quality = QUALITY[config?.recording?.quality] || QUALITY.class;
    clog('info', 'start: asking for the screen');
    try {
      c.display = await navigator.mediaDevices.getDisplayMedia(screenOptions(c.quality));
    } catch (e) {
      clog('info', 'start: screen sharing refused or cancelled: ' + (e?.name || '') + ' ' + (e?.message || ''));
      setState('idle');
      setError('Screen sharing was cancelled. Press Start and choose "Entire screen".');
      return;
    }
    const vs = c.display.getVideoTracks()[0]?.getSettings?.() || {};
    const systemAudio = c.display.getAudioTracks().length > 0;
    clog('info', `start: screen ok (${vs.displaySurface || '?'} ${vs.width}x${vs.height}, system audio: ${systemAudio}) · `
      + `Chromebook: ${navigator.hardwareConcurrency || '?'} cores, ${navigator.deviceMemory || '?'} GB, screen ${screen.width}x${screen.height}`);
    try {
      c.mic = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
    } catch (e) {
      clog('info', 'start: microphone refused: ' + (e?.name || ''));
    }
    // The student's voice comes through the Chromebook's sound (system audio)
    if (!systemAudio && !c.mic) setWarn('No sound is recorded: allow the microphone, and turn on "Also share system audio" in Chrome\'s window.');
    else if (!systemAudio) setWarn('The student\'s voice may be missing: next time, turn on "Also share system audio" in Chrome\'s window.');
    else if (!c.mic) setWarn('Microphone not available: your voice is only recorded through the computer\'s sound.');

    try {
      // Mix microphone + computer sound into one audio track, and show both on the level meter
      c.audioCtx = new AudioContext();
      const dest = c.dest = c.audioCtx.createMediaStreamDestination();
      const analyser = c.audioCtx.createAnalyser();
      analyser.fftSize = 256;
      c.addSound = (tracks) => { const src = c.audioCtx.createMediaStreamSource(new MediaStream(tracks)); src.connect(dest); src.connect(analyser); };
      if (systemAudio) c.addSound(c.display.getAudioTracks());
      if (c.mic) c.addSound(c.mic.getAudioTracks());
      c.stream = new MediaStream([...c.display.getVideoTracks(), ...dest.stream.getAudioTracks()]);
      // Chrome can leave the mixer suspended after the dialogs, or suspend it when the sound
      // device changes (headphones plugged in or out). A suspended mixer records silence, so
      // resume it now and again whenever it is suspended while recording.
      const keepAwake = () => { if (c.audioCtx.state === 'suspended') c.audioCtx.resume().catch(() => {}); };
      c.audioCtx.onstatechange = keepAwake;
      keepAwake();
      showPreview(c.display);
      const buf = new Uint8Array(analyser.frequencyBinCount);
      const tick = () => {
        analyser.getByteFrequencyData(buf);
        const v = Math.min(1, (buf.reduce((a, b) => a + b, 0) / buf.length) / 60);
        if (levelRef.current) levelRef.current.style.transform = `scaleX(${v})`;
        c.raf = requestAnimationFrame(tick);
      };
      if (systemAudio || c.mic) tick();
      c.sessionId = crypto.randomUUID();
      c.sessionStart = Date.now();
      c.segIndex = 0;
      c.failures = [];
      c.lastPiece = 0;
      c.screenLost = false;
      c.mime = pickMime(VIDEO_MIMES);
      setElapsed(0);
      startSegment();
      watchScreen(c.display);
      setState('recording');
      clog('info', `start: recording ${device.cabin} (${c.mime || 'browser default'})`);
    } catch (e) {
      clog('error', 'start failed: ' + (e?.stack || e));
      cleanup();
      c.current = null;
      setState('idle');
      setError('Recording could not start: ' + (e?.message || e) + '. The details were saved on the server.');
    }
  }

  function startSegment() {
    const c = r.current;
    const segmentId = crypto.randomUUID();
    const startedAt = Date.now();
    const index = ++c.segIndex;
    const { cabin, token } = device;
    // Create the recorder first: if the browser refuses, no empty file is created on the server
    const mimeType = c.stream.getVideoTracks().length ? c.mime : pickMime(AUDIO_MIMES);
    const rec = new MediaRecorder(c.stream, { mimeType, videoBitsPerSecond: c.quality.video, audioBitsPerSecond: c.quality.audio });
    setSegInfo({ index, path: '', startedAt });
    c.uploader.push({
      type: 'create', cabin, auth: token, body: { segmentId, sessionId: c.sessionId, startedAt },
      onDone: (d) => setSegInfo((s) => (s.index === index ? { ...s, path: d.path } : s)),
    });
    rec.onerror = (e) => {
      clog('error', 'MediaRecorder error: ' + (e?.error?.name || '') + ' ' + (e?.error?.message || ''));
      recorderFailed(rec);
    };
    let seq = 0;
    rec.ondataavailable = (e) => {
      // a piece is due every 5 s: a longer gap means this Chromebook is overloaded (logged for the admin)
      const now = Date.now();
      if (c.lastPiece && now - c.lastPiece > 15_000) clog('warn', `slow Chromebook: ${Math.round((now - c.lastPiece) / 1000)} s between pieces (expected 5 s)`);
      c.lastPiece = now;
      if (e.data.size) c.uploader.push({ type: 'chunk', cabin, auth: token, segmentId, seq: seq++, blob: e.data });
    };
    const stopped = new Promise((res) => {
      rec.onstop = () => {
        const durationSec = (Date.now() - startedAt) / 1000;
        c.uploader.push({
          type: 'finish', cabin, auth: token, segmentId, durationSec,
          onDone: (d) => d.path && setSaved((l) => [{ path: d.path, durationSec }, ...l]),
        });
        res();
      };
    });
    rec.start(5000); // one piece every 5 seconds
    c.current = { rec, stopped };
    clearTimeout(c.rotateTimer);
    c.rotateTimer = setTimeout(rotate, SEGMENT_MS);
  }

  function rotate() {
    const old = r.current.current;
    startSegment(); // the new file starts before the old one closes: no gap
    if (old.rec.state !== 'inactive') old.rec.stop();
  }

  // The live preview shows for a few seconds only: a page showing the screen while the screen is
  // recorded is a "hall of mirrors" that keeps every frame changing, extra work for the Chromebook.
  function showPreview(display) {
    const v = previewRef.current;
    if (!v) return;
    v.srcObject = display;
    setPreviewPaused(false);
    clearTimeout(r.current.previewTimer);
    r.current.previewTimer = setTimeout(() => { v.pause(); setPreviewPaused(true); }, 5000);
  }

  function watchScreen(display) {
    const track = display.getVideoTracks()[0];
    track.addEventListener('ended', onScreenLost);
    if (track.readyState === 'ended') onScreenLost();
  }

  // On a Chromebook, when any app stops sharing the screen (Teams' "Stop sharing", for example),
  // ChromeOS stops every screen share at once, this recording's too. Chrome's own "Stop sharing"
  // does the same. The teacher can either Resume (get screen back) or Stop (end the recording).
  // If not resumed within 5 minutes, recording stops automatically.
  function onScreenLost() {
    const c = r.current;
    if (!c.current || c.stopping || c.screenLost) return;
    c.screenLost = true;
    clog('warn', `screen recording ended by Chrome (Stop sharing was pressed or another app stopped sharing): ${device.cabin} continues with the voice only`);
    c.stream = new MediaStream(c.dest.stream.getAudioTracks());
    rotate();
    setScreenLost(true);
    startAlarm('Screen sharing stopped', `${device.label}: ChromeOS stopped screen sharing (you may have stopped sharing in another app like Google Meet). Press Resume to continue recording, or Stop to end the class. Recording will stop automatically in 5 minutes if not resumed.`);
    
    // Auto-stop after 5 minutes if not resumed
    clearTimeout(c.autoStopTimer);
    c.autoStopTimer = setTimeout(() => {
      if (c.screenLost && c.current && !c.stopping) {
        clog('info', 'auto-stop: screen not resumed within 5 minutes, stopping recording');
        setWarn('Recording stopped automatically (screen not resumed within 5 minutes)');
        stop();
      }
    }, 5 * 60 * 1000); // 5 minutes
  }

  async function resume() {
    const c = r.current;
    stopAlarm();
    let display;
    try {
      display = await navigator.mediaDevices.getDisplayMedia(screenOptions(c.quality));
    } catch (e) {
      clog('info', 'resume: screen sharing cancelled ' + (e?.name || ''));
      return; // the voice is still recorded; the banner stays
    }
    if (!c.current || c.stopping) { display.getTracks().forEach((t) => t.stop()); return; }
    c.display = display;
    if (display.getAudioTracks().length) c.addSound(display.getAudioTracks());
    c.stream = new MediaStream([...display.getVideoTracks(), ...c.dest.stream.getAudioTracks()]);
    c.screenLost = false;
    rotate(); // close the voice-only file, continue with the screen
    watchScreen(display);
    showPreview(display);
    setScreenLost(false);
    clog('info', 'resume: the screen is recorded again');
  }

  // The browser stopped a file by itself (an encoder error): continue in a new file, and alert the
  // teacher if it keeps failing.
  function recorderFailed(rec) {
    const c = r.current;
    if (c.current?.rec !== rec || c.stopping) return;
    c.failures = c.failures.filter((t) => Date.now() - t < 60_000).concat(Date.now());
    if (c.failures.length < 3) {
      try { rotate(); return; } catch (e) { clog('error', 'could not continue after the error: ' + (e?.message || e)); }
    }
    setError('The Chromebook stopped recording (it may be overloaded). Close other tabs and apps, then press Start again.');
    startAlarm('Recording stopped', `${device.label}: the Chromebook could not keep recording. Press Start again.`);
    stop();
  }

  async function stop() {
    const c = r.current;
    if (!c.current || c.stopping) return;
    c.stopping = true;
    setState('stopping');
    clearTimeout(c.rotateTimer);
    if (c.current.rec.state !== 'inactive') c.current.rec.stop();
    await c.current.stopped;
    cleanup();
    await c.uploader.idle();
    c.current = null;
    c.stopping = false;
    setScreenLost(false);
    setPreviewPaused(false);
    setState('idle');
  }

  const busy = state !== 'idle';
  const live = state === 'recording' || state === 'stopping';
  const segTotal = SEGMENT_MS / 1000;
  const segDone = state === 'recording' ? Math.min(segTotal, (Date.now() - segInfo.startedAt) / 1000) : 0;

  if (needCode && !busy) {
    return <CabinSetup current={device} onDone={(d) => { saveDevice(d); setDevice(d); setNeedCode(false); }} onCancel={device ? () => setNeedCode(false) : null} />;
  }

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <span className="crumb">{config?.schoolName || 'Recording'}</span>
          <h1>{device.label}</h1>
          <p>Press Start at the beginning of your classes. Your screen and voice are saved on the academy laptop, one file every 30 minutes.</p>
        </div>
        <div className="who-chip">
          <span className="avatar sm tone-emerald">{cabinNumber(device.cabin)}</span>
          <span><b>{device.label}</b><small>this Chromebook</small></span>
          <button className="btn ghost sm" disabled={busy} title={busy ? 'Stop the recording first' : ''} onClick={() => setNeedCode(true)}>Change cabin</button>
        </div>
      </header>

      {!window.isSecureContext && !error && <Alert kind="warn">{insecureMsg}</Alert>}
      {error && <Alert>{error}</Alert>}
      {warn && <Alert kind="warn" icon="mic">{warn}</Alert>}
      {net.authLost && <Alert kind="warn">This Chromebook must enter the academy code again. {net.queued} piece(s) are kept safely on this device and are sent afterwards. <button className="link" disabled={busy} onClick={() => setNeedCode(true)}>Enter the code</button></Alert>}
      {net.storageError && <Alert kind="warn" icon="drive">This Chromebook cannot keep recording pieces (its storage is full or blocked). Pieces are sent straight away, but if the Wi-Fi drops part of the class can be lost. Free some space on this Chromebook.</Alert>}
      {!net.authLost && !net.online && net.lastError && net.queued > 0 && <Alert kind="warn" icon="wifiOff">Not sent yet ({net.lastError}). {net.queued} piece(s) are kept safely on this device and will be sent automatically.</Alert>}
      {screenLost && (
        <Alert icon="monitor" action={<button className="btn primary" onClick={resume}>Resume screen recording</button>}>
          <b>The screen is no longer recorded.</b> Stopping a screen share in another app (Teams) also stops it here on a Chromebook.
          Your voice is still recorded.
        </Alert>
      )}
      {restored > 0 && !busy && (net.queued > 0
        ? <Alert kind="info" icon="wifi">Sending {net.queued} piece(s) of an earlier recording that was interrupted…</Alert>
        : <Alert kind="ok">The earlier interrupted recording was saved on the academy laptop.</Alert>)}

      <div className="rec-layout">
        <section className="card setup">
          <h3 className="card-title">Recording</h3>
          <p className="hint"><Icon name="clock" size={15} />A new file is saved every <b>30 minutes</b>. Stop pauses; Start again continues in a new file.</p>
          <div className="setup-foot">
            {state === 'idle' || state === 'starting' ? (
              <button className="btn rec-btn" disabled={state === 'starting'} onClick={start}>
                <span className="rec-dot" />{state === 'starting' ? 'Choose your screen…' : 'Start recording'}
              </button>
            ) : (
              <button className="btn stop-btn" disabled={state === 'stopping'} onClick={() => { stopAlarm(); stop(); }}>
                <Icon name="stop" size={16} />{state === 'stopping' ? 'Saving last pieces…' : 'Stop'}
              </button>
            )}
            <p className="tip">In Chrome&apos;s window, choose <b>Entire screen</b> and turn on <b>Also share system audio</b> (the student&apos;s voice).</p>
            {askAlerts && (
              <p className="tip"><button className="link" onClick={() => askNotifications().then(() => setAskAlerts(canAskNotifications()))}>Turn on pop-up alerts</button> to be told at once if the recording stops.</p>
            )}
          </div>
        </section>

        <section className="studio">
          <div className={'stage' + (live ? ' live' : '')}>
            <video ref={previewRef} autoPlay muted playsInline />
            {live && previewPaused && !screenLost && <span className="stage-note">Preview paused to keep the Chromebook fast · still recording</span>}
            {!busy && (
              <div className="stage-empty">
                <div className="stage-ic"><Icon name="monitor" size={30} /></div>
                <b>Your screen will appear here</b>
                <span>{device.label}</span>
              </div>
            )}
            <div className="stage-top">
              {state === 'recording' ? <span className="badge rec"><i />REC {hms(elapsed)}{screenLost ? ' · voice only' : ''}</span>
                : state === 'stopping' ? <span className="badge saving">Saving…</span>
                : state === 'starting' ? <span className="badge idle">Waiting for screen…</span>
                : <span className="badge idle">Ready</span>}
              {busy && (net.online
                ? <span className="badge ok"><Icon name="wifi" size={14} />Synced with the academy laptop</span>
                : <span className="badge warn"><Icon name={net.waitReason === 'network' ? 'wifiOff' : 'drive'} size={14} />{WAITING[net.waitReason] || WAITING.network} · {net.queued} saved here, waiting ({mb(net.pendingBytes)})</span>)}
            </div>
          </div>

          <div className="studio-bar">
            <Stat label="Recording time" value={hms(elapsed)} />
            <Stat label="Current file" value={segInfo.index ? '#' + segInfo.index : '—'} />
            <Stat label="Sent" value={mb(net.uploaded)} />
            <div className="stat mic">
              <small><Icon name="mic" size={13} />Microphone</small>
              <div className="level"><div ref={levelRef} /></div>
            </div>
          </div>

          <div className="card file-card">
            <div className="file-head">
              <h3 className="card-title">Current file</h3>
              {live && <span className="muted small">next file in {hms(segTotal - segDone)}</span>}
            </div>
            <div className="progress"><div style={{ width: (segDone / segTotal) * 100 + '%' }} /></div>
            <code className="path">{live && segInfo.path ? segInfo.path : `recordings / ${device.cabin} / date / time.webm`}</code>
            {saved.length > 0 && (
              <ul className="saved">
                {saved.map((s) => (
                  <li key={s.path}>
                    <Icon name="checkCircle" size={18} />
                    <span><b>{s.path.split('/').pop()}</b><small>{hms(s.durationSec)} · saved on the academy laptop</small></span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}

// Once per Chromebook: its cabin number and the academy code (given by the administrator)
function CabinSetup({ current, onDone, onCancel }) {
  const [cabin, setCabin] = useState(current ? String(Number(cabinNumber(current.cabin))) : '');
  const [code, setCode] = useState('');
  const { busy, error, run } = useAction();
  async function submit(e) {
    e.preventDefault();
    const d = await run(() => post('/api/cabin/join', { cabin, code }));
    if (d) onDone({ cabin: d.cabin, label: d.label, token: d.token });
  }
  return (
    <div className="auth">
      <form className="auth-card" onSubmit={submit}>
        <div className="stage-ic"><Icon name="laptop" size={26} /></div>
        <h1>Set up this Chromebook</h1>
        <p className="muted">Once only. Its recordings will be saved under this cabin.</p>
        <label className="lbl">Cabin number<input autoFocus inputMode="numeric" value={cabin} onChange={(e) => setCabin(e.target.value)} placeholder="e.g. 3" /></label>
        <label className="lbl">Academy code<input type="password" inputMode="numeric" value={code} onChange={(e) => setCode(e.target.value)} autoComplete="off" placeholder="from the administrator" /></label>
        {error && <Alert>{error}</Alert>}
        <button className="btn primary lg block" disabled={busy || !cabin.trim() || !code.trim()}>{busy && <Spinner />}Save</button>
        {onCancel && <button type="button" className="btn ghost block" onClick={onCancel}>Cancel</button>}
      </form>
    </div>
  );
}

function Stat({ label, value }) {
  return <div className="stat"><small>{label}</small><b>{value}</b></div>;
}
