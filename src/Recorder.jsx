import { useEffect, useRef, useState } from 'react';
import Icon from './icons.jsx';
import { Uploader } from './uploader.js';
import { mb, hms } from './format.js';
import { clog } from './clientlog.js';
import { Spinner } from './components.jsx';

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

function pickMime() {
  // VP8 first: lighter to encode, safer on entry-level Chromebooks
  for (const m of ['video/webm;codecs=vp8,opus', 'video/webm;codecs=vp9,opus', 'video/webm']) {
    if (window.MediaRecorder && MediaRecorder.isTypeSupported(m)) return m;
  }
  return '';
}

export default function Recorder({ onStatus }) {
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

  const r = useRef({});
  const previewRef = useRef(null);
  const levelRef = useRef(null);

  useEffect(() => {
    fetch('/api/public').then((x) => x.json()).then(setConfig)
      .catch(() => setError('Cannot reach the academy server. Check the Wi-Fi and that the admin laptop is on.'));
    // one uploader for the whole page: it also sends pieces left by an earlier, interrupted recording
    r.current.uploader = new Uploader(setNet);
    r.current.uploader.restore().then((n) => { if (n) { setRestored(n); clog('info', `restored ${n} waiting piece(s) from an earlier recording`); } });
    return () => { cleanup(); r.current.uploader?.stop(); };
  }, []);

  // Is this Chromebook still set up? (the admin may have asked every Chromebook to enter a new code)
  useEffect(() => {
    r.current.uploader?.setCurrent(device);
    if (!device) return;
    fetch('/api/cabin/me', { headers: { 'X-Upload-Token': device.token } })
      .then((x) => { if (x.status === 401) setNeedCode(true); }).catch(() => {});
  }, [device]);

  useEffect(() => { onStatus?.({ state, elapsed }); }, [state, elapsed]);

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
    cancelAnimationFrame(c.raf);
    c.display?.getTracks().forEach((t) => t.stop());
    c.mic?.getTracks().forEach((t) => t.stop());
    c.audioCtx?.close().catch(() => {});
    if (levelRef.current) levelRef.current.style.transform = 'scaleX(0)';
  }

  async function start() {
    setError(''); setWarn(''); setSaved([]);
    if (!window.isSecureContext || !navigator.mediaDevices?.getDisplayMedia) { setError(insecureMsg); return; }
    setState('starting');
    const c = r.current;
    c.quality = QUALITY[config?.recording?.quality] || QUALITY.class;
    clog('info', 'start: asking for the screen');
    try {
      c.display = await navigator.mediaDevices.getDisplayMedia({
        video: { frameRate: c.quality.fps, width: { ideal: 1280 }, height: { ideal: 720 }, displaySurface: 'monitor' },
        audio: true, systemAudio: 'include', selfBrowserSurface: 'exclude', monitorTypeSurfaces: 'include',
      });
    } catch (e) {
      clog('info', 'start: screen sharing refused or cancelled: ' + (e?.name || '') + ' ' + (e?.message || ''));
      setState('idle');
      setError('Screen sharing was cancelled. Press Start and choose "Entire screen".');
      return;
    }
    const vs = c.display.getVideoTracks()[0]?.getSettings?.() || {};
    const systemAudio = c.display.getAudioTracks().length > 0;
    clog('info', `start: screen ok (${vs.displaySurface || '?'} ${vs.width}x${vs.height}, system audio: ${systemAudio})`);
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
      // Mix microphone + computer sound into one audio track
      c.audioCtx = new AudioContext();
      const dest = c.audioCtx.createMediaStreamDestination();
      const analyser = c.audioCtx.createAnalyser();
      analyser.fftSize = 256;
      if (systemAudio) c.audioCtx.createMediaStreamSource(new MediaStream(c.display.getAudioTracks())).connect(dest);
      if (c.mic) { const src = c.audioCtx.createMediaStreamSource(c.mic); src.connect(dest); src.connect(analyser); }
      c.stream = new MediaStream([...c.display.getVideoTracks(), ...dest.stream.getAudioTracks()]);
      if (previewRef.current) previewRef.current.srcObject = c.display;
      const buf = new Uint8Array(analyser.frequencyBinCount);
      const tick = () => {
        analyser.getByteFrequencyData(buf);
        const v = Math.min(1, (buf.reduce((a, b) => a + b, 0) / buf.length) / 60);
        if (levelRef.current) levelRef.current.style.transform = `scaleX(${v})`;
        c.raf = requestAnimationFrame(tick);
      };
      if (c.mic) tick();
      // Chrome's own "Stop sharing" button
      c.display.getVideoTracks()[0].addEventListener('ended', () => stop());
      c.sessionId = crypto.randomUUID();
      c.sessionStart = Date.now();
      c.segIndex = 0;
      c.mime = pickMime();
      setElapsed(0);
      startSegment();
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
    const rec = new MediaRecorder(c.stream, { mimeType: c.mime, videoBitsPerSecond: c.quality.video, audioBitsPerSecond: c.quality.audio });
    setSegInfo({ index, path: '', startedAt });
    c.uploader.push({
      type: 'create', cabin, auth: token, body: { segmentId, sessionId: c.sessionId, startedAt },
      onDone: (d) => setSegInfo((s) => (s.index === index ? { ...s, path: d.path } : s)),
    });
    rec.onerror = (e) => clog('error', 'MediaRecorder error: ' + (e?.error?.name || '') + ' ' + (e?.error?.message || ''));
    let seq = 0;
    rec.ondataavailable = (e) => { if (e.data.size) c.uploader.push({ type: 'chunk', cabin, auth: token, segmentId, seq: seq++, blob: e.data }); };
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
    c.rotateTimer = setTimeout(rotate, SEGMENT_MS);
  }

  function rotate() {
    const old = r.current.current;
    startSegment(); // the new file starts before the old one closes: no gap
    old.rec.stop();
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
          <span className="avatar sm tone-emerald">{device.cabin.replace(/\D/g, '')}</span>
          <span><b>{device.label}</b><small>this Chromebook</small></span>
          <button className="btn ghost sm" disabled={busy} title={busy ? 'Stop the recording first' : ''} onClick={() => setNeedCode(true)}>Change cabin</button>
        </div>
      </header>

      {!window.isSecureContext && !error && <div className="alert warn"><Icon name="shield" />{insecureMsg}</div>}
      {error && <div className="alert error"><Icon name="x" />{error}</div>}
      {warn && <div className="alert warn"><Icon name="mic" />{warn}</div>}
      {net.authLost && <div className="alert warn"><Icon name="shield" />This Chromebook must enter the academy code again. {net.queued} piece(s) are kept safely on this device and are sent afterwards. <button className="link" disabled={busy} onClick={() => setNeedCode(true)}>Enter the code</button></div>}
      {net.storageError && <div className="alert warn"><Icon name="drive" />This Chromebook cannot keep recording pieces (its storage is full or blocked). Pieces are sent straight away, but if the Wi-Fi drops part of the class can be lost. Free some space on this Chromebook.</div>}
      {!net.authLost && !net.online && net.lastError && net.queued > 0 && <div className="alert warn"><Icon name="wifiOff" />Not sent yet ({net.lastError}). {net.queued} piece(s) are kept safely on this device and will be sent automatically.</div>}
      {restored > 0 && !busy && (net.queued > 0
        ? <div className="alert info"><Icon name="wifi" />Sending {net.queued} piece(s) of an earlier recording that was interrupted…</div>
        : <div className="alert ok"><Icon name="checkCircle" />The earlier interrupted recording was saved on the academy laptop.</div>)}

      <div className="rec-layout">
        <section className="card setup">
          <h3 className="card-title">Recording</h3>
          <p className="hint"><Icon name="clock" size={15} />A new file is saved every <b>30 minutes</b>. Stop pauses; Start again continues in a new file.</p>
          <div className="setup-foot">
            {state === 'idle' || state === 'starting' ? (
              <button className="btn rec-btn" disabled={!config || state === 'starting'} onClick={start}>
                <span className="rec-dot" />{state === 'starting' ? 'Choose your screen…' : 'Start recording'}
              </button>
            ) : (
              <button className="btn stop-btn" disabled={state === 'stopping'} onClick={stop}>
                <Icon name="stop" size={16} />{state === 'stopping' ? 'Saving last pieces…' : 'Stop'}
              </button>
            )}
            <p className="tip">In Chrome&apos;s window, choose <b>Entire screen</b> and turn on <b>Also share system audio</b> (the student&apos;s voice).</p>
          </div>
        </section>

        <section className="studio">
          <div className={'stage' + (live ? ' live' : '')}>
            <video ref={previewRef} autoPlay muted playsInline />
            {!busy && (
              <div className="stage-empty">
                <div className="stage-ic"><Icon name="monitor" size={30} /></div>
                <b>Your screen will appear here</b>
                <span>{device.label}</span>
              </div>
            )}
            <div className="stage-top">
              {state === 'recording' ? <span className="badge rec"><i />REC {hms(elapsed)}</span>
                : state === 'stopping' ? <span className="badge saving">Saving…</span>
                : state === 'starting' ? <span className="badge idle">Waiting for screen…</span>
                : <span className="badge idle">Ready</span>}
              {busy && (net.online
                ? <span className="badge ok"><Icon name="wifi" size={14} />Synced with the academy laptop</span>
                : <span className="badge warn"><Icon name={net.waitReason === 'network' ? 'wifiOff' : 'drive'} size={14} />{net.waitReason === 'drive' ? 'Admin laptop: drive not connected' : net.waitReason === 'full' ? 'Admin laptop: drive full' : 'Offline'} · {net.queued} saved here, waiting ({mb(net.pendingBytes)})</span>)}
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
  const [cabin, setCabin] = useState(current ? String(Number(current.cabin.replace(/\D/g, ''))) : '');
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function submit(e) {
    e.preventDefault();
    setBusy(true); setError('');
    try {
      const x = await fetch('/api/cabin/join', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ cabin, code }) });
      const d = await x.json().catch(() => ({}));
      if (!x.ok) throw new Error(d.error || 'Error ' + x.status);
      onDone({ cabin: d.cabin, label: d.label, token: d.token });
    } catch (err) { setError(err.message === 'Failed to fetch' ? 'Cannot reach the academy server. Check the Wi-Fi.' : err.message); }
    setBusy(false);
  }
  return (
    <div className="auth">
      <form className="auth-card" onSubmit={submit}>
        <div className="stage-ic"><Icon name="laptop" size={26} /></div>
        <h1>Set up this Chromebook</h1>
        <p className="muted">Once only. Its recordings will be saved under this cabin.</p>
        <label className="lbl">Cabin number<input autoFocus inputMode="numeric" value={cabin} onChange={(e) => setCabin(e.target.value)} placeholder="e.g. 3" /></label>
        <label className="lbl">Academy code<input type="password" inputMode="numeric" value={code} onChange={(e) => setCode(e.target.value)} autoComplete="off" placeholder="from the administrator" /></label>
        {error && <div className="alert error"><Icon name="x" />{error}</div>}
        <button className="btn primary lg block" disabled={busy || !cabin.trim() || !code.trim()}>{busy && <Spinner />}Save</button>
        {onCancel && <button type="button" className="btn ghost block" onClick={onCancel}>Cancel</button>}
      </form>
    </div>
  );
}

function Stat({ label, value }) {
  return <div className="stat"><small>{label}</small><b>{value}</b></div>;
}
