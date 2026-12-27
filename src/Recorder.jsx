import { useEffect, useRef, useState } from 'react';
import Icon from './components/Icon.jsx';
import { Alert, Spinner } from './components/index.js';
import { CabinSetup } from './recorder/CabinSetup.jsx';
import { Uploader } from './lib/uploader.js';
import { cabinNumber, cabinLabel, hms, mb } from './lib/format.js';
import { api, get, post } from './lib/api.js';
import { clog } from './lib/clientlog.js';
import { askNotifications, canAskNotifications, startAlarm, stopAlarm } from './lib/alarm.js';
import { createRelay, relaySupported } from './lib/screenRelay.js';
import { createMeter, HEARD_DB, loudness, soundArrives, SYSTEM_AUDIO, TALKING_DB } from './lib/systemSound.js';

// "class": enough to see and hear a video class, small files (default) · "smooth": fluid video
const QUALITY = {
  class: { fps: 5, video: 250_000, audio: 48_000 },
  smooth: { fps: 15, video: 1_000_000, audio: 64_000 },
};
const SEGMENT_MS = 30 * 60_000; // split into a new file every 30 minutes
const PAUSED_TEXT = 'Screen sharing paused - voice still recording';
const QUIET_CHECKS = 24; // 2 minutes (one check per 5 s piece) without a sound from the student
const DEVICE_KEY = 'tl-cabin';
const insecureMsg = 'This page needs the secure address (https://…:4443) to record your screen. Ask your administrator for the correct link.';

const loadDevice = () => { try { return JSON.parse(localStorage.getItem(DEVICE_KEY)) || null; } catch { return null; } };
const saveDevice = (d) => { try { localStorage.setItem(DEVICE_KEY, JSON.stringify(d)); } catch {} };

const WAITING = { drive: 'Admin laptop: storage drive not connected', full: 'Admin laptop: storage drive is full', network: 'No internet — waiting for Wi-Fi' };

const VIDEO_MIMES = ['video/webm;codecs=vp8,opus', 'video/webm;codecs=vp9,opus', 'video/webm'];
const AUDIO_MIMES = ['audio/webm;codecs=opus', 'audio/webm'];
const pickMime = (list) => list.find((m) => window.MediaRecorder && MediaRecorder.isTypeSupported(m)) || '';

const screenOptions = (q) => ({
  video: { frameRate: q.fps, width: { ideal: 1280 }, height: { ideal: 720 }, displaySurface: 'monitor' },
  audio: SYSTEM_AUDIO, systemAudio: 'include', selfBrowserSurface: 'exclude', monitorTypeSurfaces: 'include',
});

export default function Recorder() {
  const [device, setDevice] = useState(loadDevice);
  const [needCode, setNeedCode] = useState(!loadDevice());
  const [config, setConfig] = useState(null);
  const [restored, setRestored] = useState(0);
  const [state, setState] = useState('idle');
  const [error, setError] = useState('');
  const [warn, setWarn] = useState('');
  const [elapsed, setElapsed] = useState(0);
  const [segInfo, setSegInfo] = useState({ index: 0, path: '', startedAt: 0 });
  const [net, setNet] = useState({ queued: 0, pendingBytes: 0, online: true, uploaded: 0 });
  const [saved, setSaved] = useState([]);
  const [screenLost, setScreenLost] = useState(false);
  const [noStudents, setNoStudents] = useState(false); // 'off': the computer's sound is not shared · 'quiet': shared, but no student is heard
  const [previewPaused, setPreviewPaused] = useState(false);
  const [askAlerts, setAskAlerts] = useState(canAskNotifications);

  const r = useRef({});
  const previewRef = useRef(null);
  const levelRef = useRef(null);

  useEffect(() => {
    let timer;
    const loadConfig = () => get('/api/public').then(setConfig).catch(() => { timer = setTimeout(loadConfig, 5000); });
    loadConfig();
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

  function logSoundDevices() {
    navigator.mediaDevices.enumerateDevices().then((list) => clog('info', 'sound devices: '
      + list.filter((d) => d.kind !== 'videoinput').map((d) => (d.kind === 'audiooutput' ? 'speaker "' : 'mic "') + d.label + '"').join(', '))).catch(() => {});
  }

  function cleanup() {
    const c = r.current;
    clearTimeout(c.rotateTimer);
    clearTimeout(c.previewTimer);
    cancelAnimationFrame(c.raf);
    c.display?.getTracks().forEach((t) => t.stop());
    c.mic?.getTracks().forEach((t) => t.stop());
    c.relay?.stop();
    c.relay = null;
    c.audioCtx?.close().catch(() => {});
    if (levelRef.current) levelRef.current.style.transform = 'scaleX(0)';
  }

  async function start() {
    stopAlarm();
    setError(''); setWarn(''); setSaved([]); setScreenLost(false); setNoStudents(false);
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
      setError('Screen sharing was cancelled. Press Start and choose "Entire screen" to try again.');
      return;
    }
    const vs = c.display.getVideoTracks()[0]?.getSettings?.() || {};
    const systemAudio = c.display.getAudioTracks().length > 0;
    clog('info', `start: screen ok (${vs.displaySurface || '?'} ${vs.width}x${vs.height}, system audio: ${systemAudio}) · `
      + `Chromebook: Chrome ${/Chrome\/(\d+)/.exec(navigator.userAgent)?.[1] || '?'}, ${navigator.hardwareConcurrency || '?'} cores, ${navigator.deviceMemory || '?'} GB, screen ${screen.width}x${screen.height}`);
    try {
      c.mic = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
    } catch (e) {
      clog('info', 'start: microphone refused: ' + (e?.name || ''));
    }
    if (!systemAudio && !c.mic) setWarn('No audio is being recorded. Please allow the microphone and turn on "Also share system audio" in Chrome\'s sharing window.');
    else if (!systemAudio) setNoStudents('off');
    else if (!c.mic) setWarn('Your microphone is not available. Your voice is only captured through the computer\'s system audio.');

    try {
      // Mix microphone + computer sound into one audio track, and show both on the level meter
      c.audioCtx = new AudioContext();
      const dest = c.dest = c.audioCtx.createMediaStreamDestination();
      const analyser = c.audioCtx.createAnalyser();
      analyser.fftSize = 256;
      c.addSound = (tracks) => { const src = c.audioCtx.createMediaStreamSource(new MediaStream(tracks)); src.connect(dest); src.connect(analyser); return src; };
      c.addSystemSound = (display) => { c.students = createMeter(c.audioCtx); c.addSound(display.getAudioTracks()).connect(c.students); };
      c.students = null;
      if (systemAudio) c.addSystemSound(c.display);
      c.teacher = c.mic ? createMeter(c.audioCtx) : null;
      if (c.mic) c.addSound(c.mic.getAudioTracks()).connect(c.teacher);
      // Record the relay, so Resume continues the same file (Chrome). Elsewhere: the screen itself.
      c.relay = null;
      if (relaySupported()) {
        try {
          c.relay = createRelay((e) => clog('warn', 'screen relay: ' + (e?.message || e)));
          c.relay.feed(c.display.getVideoTracks()[0]);
        } catch (e) {
          clog('warn', 'screen relay not available, Resume will start a new file: ' + (e?.message || e));
          c.relay = null;
        }
      }
      c.stream = new MediaStream([...(c.relay ? [c.relay.track] : c.display.getVideoTracks()), ...dest.stream.getAudioTracks()]);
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
      c.quiet = { checks: 0, talking: 0 };
      c.screenLost = false;
      c.hadStudents = systemAudio;
      c.mime = pickMime(VIDEO_MIMES);
      setElapsed(0);
      startSegment();
      watchScreen(c.display);
      watchSound(c.display);
      setState('recording');
      clog('info', `start: recording ${device.cabin} (${c.mime || 'browser default'})`);
      logSoundDevices();
    } catch (e) {
      clog('error', 'start failed: ' + (e?.stack || e));
      cleanup();
      c.current = null;
      setState('idle');
      setError('Recording could not start: ' + (e?.message || e) + '. Details have been logged on the server.');
    }
  }

  function startSegment() {
    const c = r.current;
    const segmentId = crypto.randomUUID();
    const startedAt = Date.now();
    const index = ++c.segIndex;
    const { cabin, token } = device;
    c.segmentStartedAt = startedAt; // track on ref so resume() always has the correct value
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
    let checks = 0, heard = 0; // how often the students' sound was heard in this file (for the log)
    rec.ondataavailable = (e) => {
      const now = Date.now();
      if (c.lastPiece && now - c.lastPiece > 15_000) clog('warn', `slow Chromebook: ${Math.round((now - c.lastPiece) / 1000)} s between pieces (expected 5 s)`);
      c.lastPiece = now;
      if (c.students && !c.screenLost) { checks++; if (studentHeard()) heard++; }
      if (e.data.size) c.uploader.push({ type: 'chunk', cabin, auth: token, segmentId, seq: seq++, blob: e.data });
      // the 30-minute cut is also checked here: a timer can run late on a busy Chromebook
      if (now - startedAt >= SEGMENT_MS && c.current?.rec === rec) rotate();
    };
    const stopped = new Promise((res) => {
      rec.onstop = () => {
        const durationSec = (Date.now() - startedAt) / 1000;
        clog('info', `file #${index} finished: students' sound heard in ${heard} of ${checks} checks`);
        c.uploader.push({
          type: 'finish', cabin, auth: token, segmentId, durationSec,
          onDone: (d) => d.path && setSaved((l) => [{ path: d.path, durationSec }, ...l]),
        });
        res();
      };
    });
    rec.start(5000);
    c.current = { rec, stopped };
    clearTimeout(c.rotateTimer);
    c.rotateTimer = setTimeout(rotate, SEGMENT_MS);
  }

  function rotate() {
    const c = r.current;
    const old = c.current;
    if (!old || c.stopping) return;
    try {
      startSegment();
    } catch (e) {
      // keep recording into the current file and try again: never stop because of a failed split
      clog('error', 'could not start the next file, trying again in 10 s: ' + (e?.message || e));
      clearTimeout(c.rotateTimer);
      c.rotateTimer = setTimeout(rotate, 10_000);
      return;
    }
    if (old.rec.state !== 'inactive') old.rec.stop();
  }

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

  function onScreenLost() {
    const c = r.current;
    if (!c.current || c.stopping || c.screenLost) return;
    c.screenLost = true;
    clog('warn', `screen share ended: ${device.cabin} continuing with voice only`);
    // The recording goes on in the same file: the voice, and a "paused" picture instead of the screen.
    // It never stops by itself: only the teacher's Stop ends it.
    c.relay?.pause(PAUSED_TEXT);
    setScreenLost(true);
    startAlarm(
      'Screen sharing stopped',
      `${device.label}: Your screen is no longer being recorded. This can happen when you end a Google Meet or Teams call. Press "Resume screen recording" to continue — your voice is still being recorded.`
    );
  }

  // The computer's sound can end while the screen is still shared, or be shared but silent
  function watchSound(display) {
    const c = r.current;
    const track = display.getAudioTracks()[0];
    if (!track) return;
    const inUse = () => c.current && !c.stopping && !c.screenLost && c.display === display;
    // when the whole share ends, onScreenLost handles it: give its event a moment to arrive
    track.addEventListener('ended', () => setTimeout(() => { if (inUse()) studentsLost('system audio ended'); }, 1000));
    soundArrives(c.audioCtx, c.students).then(({ ok, toneDb }) => {
      if (!inUse()) return;
      clog('info', `system audio check: ${ok ? 'the sound arrives' : 'SILENT'} (test tone ${toneDb} dB, ${JSON.stringify(track.getSettings())})`);
      if (!ok) studentsLost('system audio is shared but silent');
    });
  }

  // Checked with every piece. The teacher talks, but nothing at all comes from the student: maybe Teams plays the call
  // on a speaker that ChromeOS leaves out of the shared sound. The teacher still hears the student, the recording does not.
  function studentHeard() {
    const c = r.current;
    if (loudness(c.students) > HEARD_DB) {
      if (c.quiet.told) { clog('info', 'the student is heard again'); stopAlarm(); setNoStudents(false); }
      c.quiet = { checks: 0, talking: 0 };
      return true;
    }
    c.quiet.checks++;
    if (c.teacher && loudness(c.teacher) > TALKING_DB) c.quiet.talking++;
    if (c.quiet.checks >= QUIET_CHECKS && c.quiet.talking >= 5 && !c.quiet.told) {
      c.quiet.told = true;
      clog('warn', 'the teacher talks, but no sound from the student for 2 minutes');
      setNoStudents('quiet');
      startAlarm('Student not heard', `${device.label}: No student has been heard in the recording for 2 minutes. If your student is talking, go to LQA Recorder and press "Share again with audio".`, { once: true });
    }
    return false;
  }

  function studentsLost(why) {
    clog('warn', `students' voices are not recorded: ${why}`);
    setNoStudents('off');
    startAlarm(
      'Students not recorded',
      `${device.label}: The students' voices are not being recorded. Press "Share again with audio" and turn on "Also share system audio".`
    );
  }

  // Brings the screen back after it was lost, or shares it again to add the computer's sound
  async function resume() {
    const c = r.current;
    stopAlarm();
    if (!c.screenLost) {
      // End the old share before asking: ChromeOS ends every share when one stops, the new one too
      c.screenLost = true;
      c.display?.getTracks().forEach((t) => t.stop());
      c.relay?.pause(PAUSED_TEXT);
      setScreenLost(true);
    }
    let display;
    try {
      display = await navigator.mediaDevices.getDisplayMedia(screenOptions(c.quality));
    } catch (e) {
      clog('info', 'resume: cancelled by teacher (' + (e?.name || '') + ')');
      return;
    }
    if (!c.current || c.stopping) { display.getTracks().forEach((t) => t.stop()); return; }

    c.display?.getTracks().forEach((t) => t.stop());
    c.display = display;

    const systemAudio = display.getAudioTracks().length > 0;
    if (systemAudio) c.addSystemSound(display);
    c.screenLost = false;
    clog('info', `resume: system audio: ${systemAudio}`);
    logSoundDevices();

    if (c.relay) {
      // Chrome: the new screen goes into the same recording, the same file
      c.relay.feed(display.getVideoTracks()[0]);
      clog('info', 'resume: screen restored in the same file');
    } else {
      // Other browsers cannot switch the screen of a running recorder: a new file starts,
      // and the 30-minute split keeps its usual time
      const remaining = Math.max(5000, SEGMENT_MS - (Date.now() - c.segmentStartedAt));
      c.stream = new MediaStream([...display.getVideoTracks(), ...c.dest.stream.getAudioTracks()]);
      const old = c.current;
      if (old.rec.state !== 'inactive') old.rec.stop();
      startSegment();
      clearTimeout(c.rotateTimer);
      c.rotateTimer = setTimeout(rotate, remaining);
      clog('info', `resume: screen restored in a new file, next split in ${Math.round(remaining / 1000)}s`);
    }

    setScreenLost(false);
    setNoStudents(systemAudio ? false : 'off');
    c.quiet = { checks: 0, talking: 0 };
    // No alarm where the computer's sound was never available (it was not shared at Start either)
    if (!systemAudio && c.hadStudents) studentsLost('"Also share system audio" was off at Resume');
    if (systemAudio) c.hadStudents = true;
    watchSound(display);
    watchScreen(display);
    showPreview(display);
  }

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
    setNoStudents(false);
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
      {net.authLost && <Alert kind="warn">This Chromebook needs to be set up again — the academy code has changed. Your {net.queued} saved piece(s) will be sent once you re-enter the code. <button className="link" disabled={busy} onClick={() => setNeedCode(true)}>Enter the new code</button></Alert>}
      {net.storageError && <Alert kind="warn" icon="drive">This Chromebook is running out of storage space. Recording pieces are being sent immediately — if the Wi-Fi drops, part of the class may be lost. Please free up some space on this device.</Alert>}
      {!net.authLost && !net.online && net.lastError && net.queued > 0 && <Alert kind="warn" icon="wifiOff">Wi-Fi is not reachable right now ({net.lastError}). {net.queued} piece(s) are safely saved on this device and will upload automatically when the connection comes back.</Alert>}
      {screenLost && (
        <Alert icon="monitor" action={<button className="btn primary" onClick={resume}>Resume screen recording</button>}>
          <b>Your screen is no longer being recorded.</b> This usually happens when a Google Meet or Teams call ends. Your voice is still being recorded — press Resume to bring the screen back, and turn on <b>Also share system audio</b> so the students are recorded too. If you left the call, join it again first.
        </Alert>
      )}
      {noStudents && !screenLost && (
        <Alert icon="mic" action={<button className="btn primary" onClick={resume}>Share again with audio</button>}>
          {noStudents === 'quiet'
            ? <><b>No student has been heard in the recording for 2 minutes.</b> If your student is talking, press the button and share again with <b>Also share system audio</b> turned on. If this comes back, open Settings → Devices in Teams and choose the <b>Default</b> speaker and microphone.</>
            : <><b>The students&apos; voices are not being recorded.</b> Press the button, choose <b>Entire screen</b> and turn on <b>Also share system audio</b> before you press Share.</>}
        </Alert>
      )}
      {restored > 0 && !busy && (net.queued > 0
        ? <Alert kind="info" icon="wifi">Sending {net.queued} piece(s) of an earlier recording that was interrupted…</Alert>
        : <Alert kind="ok">The earlier interrupted recording was saved on the academy laptop.</Alert>)}

      <div className="rec-layout">
        <section className="card setup">
          <h3 className="card-title">Recording</h3>
          <p className="hint"><Icon name="clock" size={15} />The recording is split into a new file every <b>30 minutes</b> automatically.</p>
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
            <p className="tip">When Chrome asks what to share, choose <b>Entire screen</b> and turn on <b>Also share system audio</b> so the students&apos; voices are recorded too.</p>
            {askAlerts && (
              <p className="tip"><button className="link" onClick={() => askNotifications().then(() => setAskAlerts(canAskNotifications()))}>Turn on notifications</button> so you get an alert right away if the recording stops.</p>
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

function Stat({ label, value }) {
  return <div className="stat"><small>{label}</small><b>{value}</b></div>;
}
