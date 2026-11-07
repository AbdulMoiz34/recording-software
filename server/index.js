// Taleem Lens — classroom recording server
// Runs on the admin laptop. Receives recording chunks from teachers' Chrome
// and writes them into the EDUCATION_SERVER folder tree.
import express from 'express';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import https from 'node:https';
import { fileURLToPath } from 'node:url';
import { ensureCerts } from './certs.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 4000);
const HTTPS_PORT = Number(process.env.HTTPS_PORT || 4443);
const ROOT = path.resolve(process.env.RECORDINGS_ROOT || path.join(__dirname, '..', 'EDUCATION_SERVER'));
const REC = path.join(ROOT, 'recordings');
const BACKUPS = path.join(ROOT, 'backups');
const LOGS = path.join(ROOT, 'system_logs');
const CAPACITY_BYTES = Number(process.env.CAPACITY_GB || 1000) * 1e9; // the 1 TB drive
const STATE_FILE = path.join(LOGS, 'active_segments.json');
const TRASH = path.join(ROOT, 'trash'); // deleted lessons go here, so a mistake can be undone
const HIDDEN_FILE = path.join(LOGS, 'hidden.json');

for (const d of [REC, BACKUPS, LOGS]) fs.mkdirSync(d, { recursive: true });

let hidden = new Set();
try { hidden = new Set(JSON.parse(fs.readFileSync(HIDDEN_FILE, 'utf8'))); } catch { /* none yet */ }
const saveHidden = () => fs.writeFileSync(HIDDEN_FILE, JSON.stringify([...hidden], null, 1));

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July',
  'August', 'September', 'October', 'November', 'December'];

// Demo directory — in production this comes from a database / admin screen.
const CONFIG = {
  teachers: [
    { id: 'Teacher_001', name: 'Ayesha Khan' },
    { id: 'Teacher_002', name: 'Bilal Ahmed' },
    { id: 'Teacher_003', name: 'Fatima Malik' },
    { id: 'Teacher_004', name: 'Usman Raza' },
  ],
  subjects: ['Mathematics', 'English', 'Science', 'Urdu', 'Computer_Science'],
  classes: ['Class_5A', 'Class_6A', 'Class_6B', 'Class_7A', 'Class_8A'],
};

function log(msg) {
  const line = `[${new Date().toISOString()}] ${msg}\n`;
  process.stdout.write(line);
  fs.appendFile(path.join(LOGS, 'server.log'), line, () => {});
}

// ---- Active segments (persisted so a server restart / power cut resumes) ----
const segments = new Map();
try {
  for (const s of JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'))) segments.set(s.id, s);
  if (segments.size) log(`Restored ${segments.size} unfinished segment(s) after restart`);
} catch { /* first start */ }
function saveState() {
  fs.writeFileSync(STATE_FILE, JSON.stringify([...segments.values()], null, 1));
}

const safe = (v) => String(v || '').replace(/[^A-Za-z0-9_\-]/g, '_').slice(0, 60);
const pad = (n, w = 2) => String(n).padStart(w, '0');

const app = express();
app.use(express.json());

app.get('/api/config', (_req, res) => res.json(CONFIG));

// Diagnostics sent by the teacher page (steps and errors) → system_logs/client.log
app.post('/api/client-log', (req, res) => {
  const { level = 'info', msg = '', ua = '' } = req.body || {};
  const line = `[${new Date().toISOString()}] ${String(level).toUpperCase()} ${String(msg).slice(0, 2000)}${level === 'error' ? ' | ' + String(ua).slice(0, 200) : ''}\n`;
  fs.appendFile(path.join(LOGS, 'client.log'), line, () => {});
  if (level === 'error') process.stdout.write('CLIENT ' + line);
  res.json({ ok: true });
});

// Start a new 30-min segment (= one lesson_NNN.webm file)
app.post('/api/segments', async (req, res) => {
  const { segmentId, teacherId, subject, className, sessionId, startedAt } = req.body || {};
  if (!segmentId || !teacherId || !subject || !className) return res.status(400).json({ error: 'missing fields' });
  if (segments.has(segmentId)) return res.json(publicSeg(segments.get(segmentId))); // idempotent retry

  const now = new Date(startedAt || Date.now());
  const date = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  const rel = path.join(String(now.getFullYear()), MONTHS[now.getMonth()], safe(teacherId), safe(subject), safe(className), date);
  const dir = path.join(REC, rel);
  await fsp.mkdir(dir, { recursive: true });
  const existing = (await fsp.readdir(dir)).filter((f) => /^lesson_\d+\.webm(\.part)?$/.test(f));
  const nums = existing.map((f) => Number(f.match(/\d+/)[0]));
  const n = (nums.length ? Math.max(...nums) : 0) + 1;
  const file = `lesson_${pad(n, 3)}.webm`;
  await fsp.writeFile(path.join(dir, file + '.part'), '');

  const teacher = CONFIG.teachers.find((t) => t.id === teacherId);
  const seg = {
    id: segmentId, sessionId, rel, file, nextSeq: 0, bytes: 0,
    teacherId, teacherName: teacher?.name || teacherId, subject, className,
    startedAt: now.toISOString(), lastChunkAt: Date.now(),
  };
  segments.set(segmentId, seg);
  saveState();
  log(`START ${seg.teacherName} · ${subject} · ${className} → ${toPosix(path.join(rel, file))}`);
  res.json(publicSeg(seg));
});

// Receive one chunk (every few seconds). Ordered by seq, duplicates ignored.
app.post('/api/segments/:id/chunks/:seq', express.raw({ type: '*/*', limit: '100mb' }), async (req, res) => {
  const seg = segments.get(req.params.id);
  if (!seg) return res.status(404).json({ error: 'unknown segment' });
  const seq = Number(req.params.seq);
  if (seq < seg.nextSeq) return res.json({ ok: true, duplicate: true });
  if (seq > seg.nextSeq) return res.status(409).json({ error: 'out of order', expected: seg.nextSeq });
  await fsp.appendFile(path.join(REC, seg.rel, seg.file + '.part'), req.body);
  seg.nextSeq += 1;
  seg.bytes += req.body.length;
  seg.lastChunkAt = Date.now();
  saveState();
  res.json({ ok: true, bytes: seg.bytes });
});

// Close the segment: .part → .webm + metadata json
app.post('/api/segments/:id/finish', async (req, res) => {
  const seg = segments.get(req.params.id);
  if (!seg) return res.json({ ok: true, alreadyFinished: true });
  const dir = path.join(REC, seg.rel);
  await fsp.rename(path.join(dir, seg.file + '.part'), path.join(dir, seg.file));
  const meta = {
    teacherId: seg.teacherId, teacherName: seg.teacherName, subject: seg.subject, className: seg.className,
    sessionId: seg.sessionId, startedAt: seg.startedAt, endedAt: new Date().toISOString(),
    durationSec: Math.round(Number(req.body?.durationSec) || 0), bytes: seg.bytes,
  };
  await fsp.writeFile(path.join(dir, seg.file.replace('.webm', '.json')), JSON.stringify(meta, null, 2));
  segments.delete(seg.id);
  saveState();
  log(`SAVED ${toPosix(path.join(seg.rel, seg.file))} (${(seg.bytes / 1e6).toFixed(1)} MB, ${meta.durationSec}s)`);
  res.json({ ok: true, path: toPosix(path.join('recordings', seg.rel, seg.file)) });
});

function publicSeg(s) {
  return { segmentId: s.id, path: toPosix(path.join('recordings', s.rel, s.file)), nextSeq: s.nextSeq };
}
const toPosix = (p) => p.split(path.sep).join('/');

// ---- Admin APIs ----
async function walk(dir) {
  const out = [];
  let entries = [];
  try { entries = await fsp.readdir(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...(await walk(p)));
    else if (/\.webm(\.part)?$/.test(e.name)) out.push(p);
  }
  return out;
}

async function listRecordings() {
  const files = await walk(REC);
  // A segment counts as "recording" only if a piece arrived in the last 60 s
  const active = new Map([...segments.values()].map((s) => [path.join(REC, s.rel, s.file + '.part'), s]));
  const items = [];
  for (const f of files) {
    const rel = toPosix(path.relative(REC, f));
    const [year, month, teacherId, subject, className, date, file] = rel.split('/');
    const st = await fsp.stat(f);
    let meta = {};
    if (f.endsWith('.webm')) {
      try { meta = JSON.parse(await fsp.readFile(f.replace(/\.webm$/, '.json'), 'utf8')); } catch {}
    }
    const isPart = f.endsWith('.part');
    const seg = active.get(f);
    const isLive = seg && Date.now() - seg.lastChunkAt < 60_000;
    const teacher = CONFIG.teachers.find((t) => t.id === teacherId);
    items.push({
      path: 'recordings/' + rel, url: '/media/' + rel.split('/').map(encodeURIComponent).join('/'),
      year, month, teacherId, teacherName: meta.teacherName || teacher?.name || teacherId,
      subject, className, date, file: file.replace('.part', ''),
      bytes: st.size, durationSec: meta.durationSec || null, startedAt: meta.startedAt || seg?.startedAt || st.birthtime.toISOString(),
      status: isPart ? (isLive ? 'recording' : 'incomplete') : 'saved',
      hidden: hidden.has(rel.replace(/\.part$/, '')),
    });
  }
  items.sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  return items;
}

app.get('/api/recordings', async (_req, res) => res.json(await listRecordings()));

// Resolve "recordings/…/lesson_001.webm(.part)" safely inside the recordings folder
function resolveRecording(p) {
  const abs = path.resolve(ROOT, String(p || ''));
  if (!abs.startsWith(REC + path.sep) || !/\.webm(\.part)?$/.test(abs) || !fs.existsSync(abs)) return null;
  return abs;
}
const isLiveFile = (abs) => [...segments.values()].some((s) =>
  path.join(REC, s.rel, s.file + '.part') === abs && Date.now() - s.lastChunkAt < 60_000);

// Hide / show a lesson in the dashboard (the file is not touched)
app.post('/api/recordings/hide', (req, res) => {
  const abs = resolveRecording(req.body?.path);
  if (!abs) return res.status(404).json({ error: 'not found' });
  const key = toPosix(path.relative(REC, abs)).replace(/\.part$/, '');
  if (req.body?.hidden === false) hidden.delete(key); else hidden.add(key);
  saveHidden();
  log(`${req.body?.hidden === false ? 'SHOW' : 'HIDE'} ${key}`);
  res.json({ ok: true });
});

// Delete = move the video (and its metadata) to EDUCATION_SERVER/trash
app.post('/api/recordings/delete', async (req, res) => {
  const abs = resolveRecording(req.body?.path);
  if (!abs) return res.status(404).json({ error: 'not found' });
  if (isLiveFile(abs)) return res.status(409).json({ error: 'This lesson is being recorded right now.' });
  const rel = path.relative(REC, abs);
  let dest = path.join(TRASH, rel);
  // never overwrite an earlier deleted file with the same name
  if (fs.existsSync(dest)) dest = dest.replace(/(\.webm(\.part)?)$/, `_deleted-${Date.now()}$1`);
  await fsp.mkdir(path.dirname(dest), { recursive: true });
  await fsp.rename(abs, dest);
  const meta = abs.replace(/\.webm(\.part)?$/, '.json');
  if (fs.existsSync(meta)) await fsp.rename(meta, dest.replace(/\.webm(\.part)?$/, '.json'));
  // forget an abandoned segment that pointed to this file
  for (const [id, s] of segments) if (path.join(REC, s.rel, s.file + '.part') === abs) segments.delete(id);
  saveState();
  hidden.delete(toPosix(rel).replace(/\.part$/, ''));
  saveHidden();
  log(`DELETE ${toPosix(rel)} → trash`);
  res.json({ ok: true });
});

app.get('/api/live', (_req, res) => {
  const now = Date.now();
  res.json([...segments.values()].map((s) => ({
    teacherName: s.teacherName, subject: s.subject, className: s.className,
    path: toPosix(path.join('recordings', s.rel, s.file)), bytes: s.bytes, startedAt: s.startedAt,
    secondsSinceLastChunk: Math.round((now - s.lastChunkAt) / 1000),
  })).filter((s) => s.secondsSinceLastChunk < 60));
});

app.get('/api/storage', async (_req, res) => {
  const items = await listRecordings();
  const used = items.reduce((a, r) => a + r.bytes, 0);
  const timed = items.filter((r) => r.durationSec > 5);
  const timedBytes = timed.reduce((a, r) => a + r.bytes, 0);
  const timedSec = timed.reduce((a, r) => a + r.durationSec, 0);
  const bytesPerHour = timedSec ? (timedBytes / timedSec) * 3600 : null;
  let free = null;
  try { const s = await fsp.statfs(ROOT); free = s.bavail * s.bsize; } catch {}
  res.json({
    root: ROOT, used, count: items.length, capacity: CAPACITY_BYTES, freeOnDisk: free,
    recordedHours: timedSec / 3600, bytesPerHour,
  });
});

// Serve recordings for playback (range requests supported → seeking works)
app.use('/media', express.static(REC, {
  setHeaders: (res, p) => { if (p.endsWith('.webm') || p.endsWith('.part')) res.setHeader('Content-Type', 'video/webm'); },
}));

// ---- Network access for Chromebooks (HTTPS) ----
const lanIps = () => Object.values(os.networkInterfaces()).flat()
  .filter((i) => i && i.family === 'IPv4' && !i.internal && !i.address.startsWith('169.254.'))
  .map((i) => i.address);
const IPS = lanIps();
let tls = null;
try {
  tls = ensureCerts(path.join(__dirname, '..', 'certs'), IPS, os.hostname(), log);
} catch (e) {
  log(`HTTPS disabled: ${e.message}`);
}

app.get('/api/network', (_req, res) => res.json({
  httpPort: PORT, httpsPort: tls ? HTTPS_PORT : null,
  urls: tls ? IPS.map((ip) => `https://${ip}:${HTTPS_PORT}`) : [],
  caUrl: tls ? '/ca.crt' : null,
}));

// The certificate to install once on each Chromebook
app.get('/ca.crt', (_req, res) => {
  if (!tls) return res.status(404).end();
  res.setHeader('Content-Type', 'application/x-x509-ca-cert');
  res.setHeader('Content-Disposition', 'attachment; filename="taleem-lens-ca.crt"');
  res.sendFile(tls.caPath);
});

// React app
const DIST = path.join(__dirname, '..', 'dist');
const noCacheHtml = (res, p) => { if (p.endsWith('.html')) res.setHeader('Cache-Control', 'no-cache'); };
app.use(express.static(DIST, { setHeaders: noCacheHtml }));
app.get('*', (_req, res) => { res.setHeader('Cache-Control', 'no-cache'); res.sendFile(path.join(DIST, 'index.html')); });

app.listen(PORT, '0.0.0.0', () => {
  log(`Taleem Lens server ready`);
  log(`  Storage folder : ${ROOT}`);
  log(`  On this laptop : http://localhost:${PORT}`);
  for (const ip of IPS) log(`  Certificate    : http://${ip}:${PORT}/ca.crt  (install once on each Chromebook)`);
});

if (tls) {
  https.createServer({ key: tls.key, cert: tls.cert }, app).listen(HTTPS_PORT, '0.0.0.0', () => {
    for (const ip of IPS) log(`  Chromebooks    : https://${ip}:${HTTPS_PORT}`);
  });
}
