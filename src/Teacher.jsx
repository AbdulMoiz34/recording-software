import { useEffect, useRef, useState } from 'react';
import Icon from './icons.jsx';
import { Uploader } from './uploader.js';
import { mb, hms } from './format.js';
import { initials, nice, tone } from './ui.js';
import { clog } from './clientlog.js';

const QUALITY = {
  standard: { label: 'Standard', sub: '720p', video: 1_000_000 },
  economy: { label: 'Economy', sub: 'saves disk', video: 450_000 },
};
const AUDIO_BPS = 64_000;
const insecureMsg = 'Screen recording needs the secure address (https://…:4443). Ask the administrator: it is shown in System → Connect a Chromebook.';
const remember = (k, v) => { try { if (v === undefined) return localStorage.getItem(k); localStorage.setItem(k, v); } catch { return null; } return null; };

function pickMime() {
  // VP8 first: lighter to encode, safer on entry-level Chromebooks
  for (const m of ['video/webm;codecs=vp8,opus', 'video/webm;codecs=vp9,opus', 'video/webm']) {
    if (window.MediaRecorder && MediaRecorder.isTypeSupported(m)) return m;
  }
  return '';
}

export default function Teacher({ teacher, onSignOut, onStatus }) {
  const [config, setConfig] = useState(null);
  const [form, setForm] = useState({ subject: '', className: '' });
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
    fetch('/api/public').then((x) => x.json()).then((c) => {
      setConfig(c);
      const last = (k, list) => { const v = remember(`tl-${teacher.id}-${k}`); return list.includes(v) ? v : list[0] || ''; };
      setForm({ subject: last('subject', c.subjects), className: last('class', c.classes) });
    }).catch(() => setError('Cannot reach the school server. Check the Wi-Fi and that the admin laptop is on.'));
    // one uploader for the whole page: it also sends pieces left by an earlier, interrupted lesson
    r.current.uploader = new Uploader(setNet);
    r.current.uploader.restore().then((n) => { if (n) { setRestored(n); clog('info', `restored ${n} waiting piece(s) from an earlier lesson`); } });
    return () => { cleanup(); r.current.uploader?.stop(); };
  }, []);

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
    if (!window.isSecureContext || !navigator.mediaDevices?.getDisplayMedia) {
      setError(insecureMsg);
      return;
    }
    setState('starting');
    const c = r.current;
    clog('info', 'start: asking for the screen');
    try {
      c.display = await navigator.mediaDevices.getDisplayMedia({
        video: { frameRate: 15, width: { ideal: 1280 }, height: { ideal: 720 }, displaySurface: 'monitor' },
        audio: true,
        systemAudio: 'include',
        selfBrowserSurface: 'exclude',
        monitorTypeSurfaces: 'include',
      });
    } catch (e) {
      clog('info', 'start: screen sharing refused or cancelled: ' + (e?.name || '') + ' ' + (e?.message || ''));
      setState('idle');
      setError('Screen sharing was cancelled. Press Start and choose "Entire screen".');
      return;
    }
    const vs = c.display.getVideoTracks()[0]?.getSettings?.() || {};
    clog('info', `start: screen ok (${vs.displaySurface || '?'} ${vs.width}x${vs.height}, audio tracks: ${c.display.getAudioTracks().length})`);
    try {
      c.mic = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
      clog('info', 'start: microphone ok');
    } catch (e) {
      clog('info', 'start: microphone refused: ' + (e?.name || ''));
      setWarn('Microphone not available: recording the screen without your voice.');
    }

    try {
    // Mix microphone + computer sound into one audio track
    c.audioCtx = new AudioContext();
    const dest = c.audioCtx.createMediaStreamDestination();
    const analyser = c.audioCtx.createAnalyser();
    analyser.fftSize = 256;
    if (c.display.getAudioTracks().length) c.audioCtx.createMediaStreamSource(new MediaStream(c.display.getAudioTracks())).connect(dest);
    if (c.mic) {
      const src = c.audioCtx.createMediaStreamSource(c.mic);
      src.connect(dest);
      src.connect(analyser);
    }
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

    // If the teacher clicks Chrome's own "Stop sharing" button
    c.display.getVideoTracks()[0].addEventListener('ended', () => stop());

    c.sessionId = crypto.randomUUID();
    c.sessionStart = Date.now();
    c.segIndex = 0;
    c.mime = pickMime();
    setElapsed(0);
    clog('info', 'start: format ' + (c.mime || 'browser default'));
    startSegment();
    setState('recording');
    clog('info', 'start: recording');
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
    // Create the recorder first: if the browser refuses, no empty file is created on the server
    const rec = new MediaRecorder(c.stream, {
      mimeType: c.mime, videoBitsPerSecond: (QUALITY[config.recording.quality] || QUALITY.standard).video, audioBitsPerSecond: AUDIO_BPS,
    });
    setSegInfo({ index, path: '', startedAt });
    c.uploader.push({
      type: 'create',
      auth: teacher.uploadToken,
      body: { segmentId, sessionId: c.sessionId, subject: form.subject, className: form.className, startedAt },
      onDone: (d) => setSegInfo((s) => (s.index === index ? { ...s, path: d.path } : s)),
    });
    rec.onerror = (e) => clog('error', 'MediaRecorder error: ' + (e?.error?.name || '') + ' ' + (e?.error?.message || ''));
    let seq = 0;
    rec.ondataavailable = (e) => {
      if (seq === 0) clog('info', `file #${index}: first piece ${e.data.size} bytes`);
      if (e.data.size) c.uploader.push({ type: 'chunk', segmentId, seq: seq++, blob: e.data, auth: teacher.uploadToken });
    };
    const stopped = new Promise((res) => {
      rec.onstop = () => {
        const durationSec = (Date.now() - startedAt) / 1000;
        c.uploader.push({
          type: 'finish', segmentId, durationSec, auth: teacher.uploadToken,
          onDone: (d) => d.path && setSaved((l) => [{ path: d.path, durationSec }, ...l]),
        });
        res();
      };
    });
    rec.start(5000); // one piece every 5 seconds
    c.current = { rec, stopped };
    c.rotateTimer = setTimeout(rotate, segMs);
  }

  function rotate() {
    const old = r.current.current;
    startSegment(); // new file starts before the old one closes: no gap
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

  const segMs = (config?.recording.segmentMinutes || 30) * 60_000;
  const segTotal = segMs / 1000;
  const segDone = state === 'recording' ? Math.min(segTotal, (Date.now() - segInfo.startedAt) / 1000) : 0;
  const busy = state !== 'idle';
  const live = state === 'recording' || state === 'stopping';
  const set = (k) => (v) => { setForm((f) => ({ ...f, [k]: v })); remember(`tl-${teacher.id}-${k === 'className' ? 'class' : k}`, v); };

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <span className="crumb">{config?.schoolName || 'Teacher'}</span>
          <h1>Record a lesson</h1>
          <p>Your full screen and voice are recorded and saved on the school server automatically.</p>
        </div>
        <div className="who-chip">
          <span className={'avatar sm tone-' + tone(teacher.name)}>{initials(teacher.name)}</span>
          <span><b>{teacher.name}</b><small>{teacher.id}</small></span>
          <button className="btn ghost sm" disabled={busy} title={busy ? 'Stop the recording first' : ''} onClick={onSignOut}>Sign out</button>
        </div>
      </header>

      {!window.isSecureContext && !error && <div className="alert warn"><Icon name="shield" />{insecureMsg}</div>}
      {error && <div className="alert error"><Icon name="x" />{error}</div>}
      {warn && <div className="alert warn"><Icon name="mic" />{warn}</div>}
      {net.authLost && <div className="alert warn"><Icon name="shield" />You were signed out. {net.queued} piece(s) are kept safely on this device: sign in again to send them.</div>}
      {net.storageError && <div className="alert warn"><Icon name="drive" />This Chromebook cannot keep recording pieces (its storage is full or blocked). Pieces are sent straight away, but if the Wi-Fi drops part of the lesson can be lost. Free some space on this Chromebook.</div>}
      {!net.authLost && !net.online && net.lastError && net.queued > 0 && <div className="alert warn"><Icon name="wifiOff" />Not sent yet ({net.lastError}). {net.queued} piece(s) are kept safely on this device and will be sent automatically.</div>}
      {restored > 0 && !busy && (net.queued > 0
        ? <div className="alert info"><Icon name="wifi" />Sending {net.queued} piece(s) of an earlier lesson that was interrupted…</div>
        : <div className="alert ok"><Icon name="checkCircle" />The earlier interrupted lesson was saved on the server.</div>)}

      <div className="rec-layout">
        <section className="card setup">
          <h3 className="card-title">Lesson details</h3>

          <Chips label="Subject" items={config?.subjects} value={form.subject} onChange={set('subject')} disabled={busy} />
          <Chips label="Class" items={config?.classes} value={form.className} onChange={set('className')} disabled={busy} />

          <p className="hint"><Icon name="clock" size={15} />A new file is saved every <b>{config?.recording.segmentMinutes || 30} minutes</b>.</p>

          <div className="setup-foot">
            {state === 'idle' || state === 'starting' ? (
              <button className="btn rec-btn" disabled={!config || !form.subject || !form.className || state === 'starting'} onClick={start}>
                <span className="rec-dot" />{state === 'starting' ? 'Choose your screen…' : 'Start recording'}
              </button>
            ) : (
              <button className="btn stop-btn" disabled={state === 'stopping'} onClick={stop}>
                <Icon name="stop" size={16} />{state === 'stopping' ? 'Saving last pieces…' : 'Stop and save'}
              </button>
            )}
            <p className="tip">In Chrome&apos;s window, choose <b>Entire screen</b> and turn on <b>Also share system audio</b>.</p>
          </div>
        </section>

        <section className="studio">
          <div className={'stage' + (live ? ' live' : '')}>
            <video ref={previewRef} autoPlay muted playsInline />
            {!busy && (
              <div className="stage-empty">
                <div className="stage-ic"><Icon name="monitor" size={30} /></div>
                <b>Your screen will appear here</b>
                <span>{config ? `${teacher.name} · ${nice(form.subject)} · ${nice(form.className)}` : 'Loading…'}</span>
              </div>
            )}
            <div className="stage-top">
              {state === 'recording' ? <span className="badge rec"><i />REC {hms(elapsed)}</span>
                : state === 'stopping' ? <span className="badge saving">Saving…</span>
                : state === 'starting' ? <span className="badge idle">Waiting for screen…</span>
                : <span className="badge idle">Ready</span>}
              {busy && (net.online
                ? <span className="badge ok"><Icon name="wifi" size={14} />Synced with server</span>
                : <span className="badge warn"><Icon name="wifiOff" size={14} />Offline · {net.queued} waiting ({mb(net.pendingBytes)})</span>)}
            </div>
          </div>

          <div className="studio-bar">
            <Stat label="Lesson time" value={hms(elapsed)} />
            <Stat label="Current file" value={segInfo.index ? '#' + String(segInfo.index).padStart(3, '0') : '—'} />
            <Stat label="Sent to server" value={mb(net.uploaded)} />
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
            <code className="path">{live && segInfo.path ? segInfo.path : 'recordings / year / month / teacher / subject / class / date / lesson_NNN.webm'}</code>

            {saved.length > 0 && (
              <ul className="saved">
                {saved.map((s) => (
                  <li key={s.path}>
                    <Icon name="checkCircle" size={18} />
                    <span><b>{s.path.split('/').pop()}</b><small>{hms(s.durationSec)} · saved on the admin laptop</small></span>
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

function Chips({ label, items = [], value, onChange, disabled }) {
  // many classes: a list is easier than chips
  if (items.length > 14) {
    return (
      <div className="field">
        <span className="field-label">{label}</span>
        <select disabled={disabled} value={value} onChange={(e) => onChange(e.target.value)}>
          {items.map((i) => <option key={i} value={i}>{nice(i)}</option>)}
        </select>
      </div>
    );
  }
  return (
    <div className="field">
      <span className="field-label">{label}</span>
      <div className="chips">
        {items.map((i) => (
          <button key={i} type="button" disabled={disabled} className={'chip' + (value === i ? ' on' : '')} onClick={() => onChange(i)}>{nice(i)}</button>
        ))}
      </div>
    </div>
  );
}


function Stat({ label, value }) {
  return <div className="stat"><small>{label}</small><b>{value}</b></div>;
}
