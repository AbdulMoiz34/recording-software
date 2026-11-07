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
const SEGMENTS = [
  { label: '30 min', sub: 'production', ms: 30 * 60_000 },
  { label: '2 min', sub: 'demo', ms: 2 * 60_000 },
  { label: '1 min', sub: 'demo', ms: 60_000 },
];

const insecureMsg = 'Screen recording needs a secure address. Open the https:// address shown in Admin dashboard → Connect a Chromebook.';

function pickMime() {
  // VP8 first: lighter to encode, safer on entry-level Chromebooks
  for (const m of ['video/webm;codecs=vp8,opus', 'video/webm;codecs=vp9,opus', 'video/webm']) {
    if (window.MediaRecorder && MediaRecorder.isTypeSupported(m)) return m;
  }
  return '';
}

export default function Teacher({ onStatus }) {
  const [config, setConfig] = useState(null);
  const [form, setForm] = useState({ teacherId: '', subject: '', className: '', quality: 'standard', segmentMs: SEGMENTS[0].ms });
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
    fetch('/api/config').then((x) => x.json()).then((c) => {
      setConfig(c);
      setForm((f) => ({ ...f, teacherId: c.teachers[0].id, subject: c.subjects[0], className: c.classes[1] }));
    }).catch(() => setError('Cannot reach the school server. Is the admin laptop on?'));
    return () => cleanup();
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

    c.uploader = new Uploader(setNet);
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
      mimeType: c.mime, videoBitsPerSecond: QUALITY[form.quality].video, audioBitsPerSecond: AUDIO_BPS,
    });
    setSegInfo({ index, path: '', startedAt });
    c.uploader.push({
      type: 'create',
      body: { segmentId, sessionId: c.sessionId, teacherId: form.teacherId, subject: form.subject, className: form.className, startedAt },
      onDone: (d) => setSegInfo((s) => (s.index === index ? { ...s, path: d.path } : s)),
    });
    rec.onerror = (e) => clog('error', 'MediaRecorder error: ' + (e?.error?.name || '') + ' ' + (e?.error?.message || ''));
    let seq = 0;
    rec.ondataavailable = (e) => {
      if (seq === 0) clog('info', `file #${index}: first piece ${e.data.size} bytes`);
      if (e.data.size) c.uploader.push({ type: 'chunk', segmentId, seq: seq++, blob: e.data });
    };
    const stopped = new Promise((res) => {
      rec.onstop = () => {
        const durationSec = (Date.now() - startedAt) / 1000;
        c.uploader.push({
          type: 'finish', segmentId, durationSec,
          onDone: (d) => d.path && setSaved((l) => [{ path: d.path, durationSec }, ...l]),
        });
        res();
      };
    });
    rec.start(5000); // one piece every 5 seconds
    c.current = { rec, stopped };
    c.rotateTimer = setTimeout(rotate, form.segmentMs);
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

  const q = QUALITY[form.quality];
  const estPer30 = ((q.video + AUDIO_BPS) * 1800) / 8;
  const segTotal = form.segmentMs / 1000;
  const segDone = state === 'recording' ? Math.min(segTotal, (Date.now() - segInfo.startedAt) / 1000) : 0;
  const busy = state !== 'idle';
  const live = state === 'recording' || state === 'stopping';
  const teacher = config?.teachers.find((t) => t.id === form.teacherId);
  const set = (k) => (v) => setForm((f) => ({ ...f, [k]: v }));

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <span className="crumb">Teacher</span>
          <h1>Record a lesson</h1>
          <p>Your full screen and voice are recorded and saved on the school server automatically.</p>
        </div>
      </header>

      {!window.isSecureContext && !error && <div className="alert warn"><Icon name="shield" />{insecureMsg}</div>}
      {error && <div className="alert error"><Icon name="x" />{error}</div>}
      {warn && <div className="alert warn"><Icon name="mic" />{warn}</div>}

      <div className="rec-layout">
        <section className="card setup">
          <h3 className="card-title">Lesson details</h3>

          <div className="field">
            <span className="field-label">Teacher</span>
            <div className={'teacher-select' + (busy ? ' disabled' : '')}>
              <span className={'avatar tone-' + tone(teacher?.name)}>{initials(teacher?.name)}</span>
              <select disabled={busy} value={form.teacherId} onChange={(e) => set('teacherId')(e.target.value)}>
                {config?.teachers.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
              </select>
              <span className="teacher-id">{form.teacherId}</span>
            </div>
          </div>

          <Chips label="Subject" items={config?.subjects} value={form.subject} onChange={set('subject')} disabled={busy} />
          <Chips label="Class" items={config?.classes} value={form.className} onChange={set('className')} disabled={busy} />

          <div className="two">
            <Segmented label="Quality" disabled={busy} value={form.quality} onChange={set('quality')}
              options={Object.entries(QUALITY).map(([k, v]) => ({ value: k, label: v.label, sub: v.sub }))} />
            <Segmented label="New file every" disabled={busy} value={form.segmentMs} onChange={set('segmentMs')}
              options={SEGMENTS.map((s) => ({ value: s.ms, label: s.label, sub: s.sub }))} />
          </div>
          <p className="hint"><Icon name="drive" size={15} />About <b>{mb(estPer30)}</b> per 30 minutes at this quality.</p>

          <div className="setup-foot">
            {state === 'idle' || state === 'starting' ? (
              <button className="btn rec-btn" disabled={!config || state === 'starting'} onClick={start}>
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
                <span>{teacher ? `${teacher.name} · ${nice(form.subject)} · ${nice(form.className)}` : 'Loading…'}</span>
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

function Segmented({ label, options, value, onChange, disabled }) {
  return (
    <div className="field">
      <span className="field-label">{label}</span>
      <div className="seg">
        {options.map((o) => (
          <button key={o.value} type="button" disabled={disabled} className={value === o.value ? 'on' : ''} onClick={() => onChange(o.value)}>
            <b>{o.label}</b><small>{o.sub}</small>
          </button>
        ))}
      </div>
    </div>
  );
}

function Stat({ label, value }) {
  return <div className="stat"><small>{label}</small><b>{value}</b></div>;
}
