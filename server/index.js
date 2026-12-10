// Taleem Lens — classroom recording server.
// Runs on the school's admin laptop. Teachers' Chromebooks send their lesson
// recordings here; they are filed in EDUCATION_SERVER on the chosen drive.
import express from 'express';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import https from 'node:https';
import { ensureCerts } from './certs.js';
import * as S from './settings.js';
import * as st from './store.js';
import * as jobs from './jobs.js';

const PORT = Number(process.env.PORT || 4000);
const HTTPS_PORT = Number(process.env.HTTPS_PORT || 4443);
const VERSION = JSON.parse(fs.readFileSync(path.join(S.APP_ROOT, 'package.json'), 'utf8')).version;
const STARTED = Date.now();

st.useStorage(S.get().storagePath);

const app = express();
app.disable('x-powered-by');
// Express 4 does not catch errors thrown by async routes: the request would hang forever and the
// Chromebook's upload queue with it. Every route below goes through this wrapper.
const wrapAsync = (fn) => (typeof fn !== 'function' || fn.length === 4 ? fn : (req, res, next) => {
  try { const r = fn(req, res, next); if (r && typeof r.catch === 'function') r.catch(next); } catch (e) { next(e); }
});
for (const m of ['get', 'post', 'put', 'delete', 'use']) {
  const orig = app[m].bind(app);
  app[m] = (...args) => (m === 'get' && args.length === 1 ? orig(...args) : orig(...args.map(wrapAsync)));
}
app.use(express.json({ limit: '1mb' }));

const cfg = () => S.get();
const ip = (req) => req.socket.remoteAddress || '?';
const err = (res, code, msg) => res.status(code).json({ error: msg });

// ---- guards ----
function needAdmin(req, res, next) {
  const a = S.currentAdmin(req);
  if (!a) return err(res, 401, 'Please sign in as administrator.');
  req.admin = a;
  next();
}
function needTeacher(req, res, next) {
  const t = S.currentTeacher(req);
  if (!t) return err(res, 401, 'Please sign in with your teacher code.');
  req.teacher = t;
  next();
}
// Recording requests (create, piece, finish): the upload token, or the teacher's session
function needUploader(req, res, next) {
  const t = S.uploader(req);
  if (!t) return err(res, 401, 'Please sign in with your teacher code.');
  req.teacher = t;
  next();
}
// The recordings drive must be plugged in: otherwise 503, and the pieces wait on the Chromebook
function needStorage(_req, res, next) {
  if (st.available || st.retryStorage()) return next();
  return err(res, 503, 'The recordings drive is not connected to the admin laptop. Your recording is kept on this device.');
}
// Before the first setup, the setup wizard may use these routes; afterwards only admins
function setupOrAdmin(req, res, next) {
  if (!cfg().configured) return next();
  return needAdmin(req, res, next);
}

// =====================================================================
// Public
// =====================================================================
app.get('/api/status', (_req, res) => res.json({ configured: cfg().configured, schoolName: cfg().school.name, version: VERSION }));

app.post('/api/client-log', (req, res) => {
  const { level = 'info', msg = '', ua = '' } = req.body || {};
  const line = `[${new Date().toISOString()}] ${String(level).toUpperCase()} ${String(msg).slice(0, 2000)}${level === 'error' ? ' | ' + String(ua).slice(0, 200) : ''}\n`;
  fs.appendFile(path.join(st.P.logs, 'client.log'), line, () => {});
  res.json({ ok: true });
});

// What the teacher sign-in screen needs
app.get('/api/public', (_req, res) => {
  const s = cfg();
  res.json({
    schoolName: s.school.name,
    teachers: s.teachers.filter((t) => t.active).map(({ id, name }) => ({ id, name })),
    subjects: s.subjects, classes: s.classes, recording: s.recording,
  });
});

// =====================================================================
// First start: setup wizard
// =====================================================================
app.get('/api/drives', setupOrAdmin, async (_req, res) => res.json({ drives: await st.listDrives(), current: cfg().storagePath }));
app.post('/api/check-folder', setupOrAdmin, async (req, res) => res.json(await st.checkFolder(String(req.body?.path || '').trim())));

app.post('/api/setup', async (req, res) => {
  if (cfg().configured) return err(res, 409, 'Taleem Lens is already set up.');
  const b = req.body || {};
  const schoolName = String(b.schoolName || '').trim();
  const admin = b.admin || {};
  const storagePath = String(b.storagePath || '').trim();
  const list = (v) => [...new Set((Array.isArray(v) ? v : []).map((x) => String(x).trim()).filter(Boolean))];
  const subjects = list(b.subjects), classes = list(b.classes), teacherNames = list(b.teachers);

  if (!schoolName) return err(res, 400, 'Enter the name of the school.');
  if (String(admin.username || '').trim().length < 3) return err(res, 400, 'The admin username needs at least 3 characters.');
  if (String(admin.password || '').length < 6) return err(res, 400, 'The admin password needs at least 6 characters.');
  if (!subjects.length) return err(res, 400, 'Add at least one subject.');
  if (!classes.length) return err(res, 400, 'Add at least one class.');
  const folder = await st.checkFolder(storagePath, { create: true });
  if (!folder.ok) return err(res, 400, 'Storage folder: ' + folder.error);

  const created = [];
  const adminId = S.newId();
  S.update((s) => {
    s.school.name = schoolName;
    s.storagePath = path.resolve(storagePath);
    s.subjects = subjects;
    s.classes = classes;
    s.admins = [{ id: adminId, username: String(admin.username).trim().toLowerCase(), name: String(admin.name || admin.username).trim(), hash: S.hash(admin.password), createdAt: new Date().toISOString() }];
    s.teachers = [];
    for (const name of teacherNames) {
      const pin = S.newPin();
      const id = S.nextTeacherId();
      s.teachers.push({ id, name, pin: S.hash(pin), active: true, createdAt: new Date().toISOString() });
      created.push({ id, name, pin });
    }
    if (b.backupPath) s.backup = { enabled: true, path: path.resolve(String(b.backupPath)) };
    s.configured = true;
  });
  st.useStorage(cfg().storagePath);
  st.log(`SETUP completed for "${schoolName}" — storage ${cfg().storagePath}, ${created.length} teacher(s)`);
  S.setSession(req, res, 'admin', adminId);
  res.json({ ok: true, teachers: created });
});

// =====================================================================
// Sign-in
// =====================================================================
app.post('/api/admin/login', (req, res) => {
  const key = 'admin:' + ip(req);
  const wait = S.blocked(key);
  if (wait) return err(res, 429, `Too many attempts. Try again in ${wait} seconds.`);
  const username = String(req.body?.username || '').trim().toLowerCase();
  const a = cfg().admins.find((x) => x.username === username);
  if (!a || !S.verify(req.body?.password, a.hash)) { S.failed(key); return err(res, 401, 'Wrong username or password.'); }
  S.succeeded(key);
  S.setSession(req, res, 'admin', a.id);
  st.log(`ADMIN sign-in: ${a.username}`);
  res.json({ ok: true, admin: { id: a.id, username: a.username, name: a.name } });
});
app.post('/api/admin/logout', (_req, res) => { S.clearSession(res, 'admin'); res.json({ ok: true }); });
app.get('/api/admin/me', needAdmin, (req, res) => res.json({ id: req.admin.id, username: req.admin.username, name: req.admin.name }));

app.post('/api/teacher/login', (req, res) => {
  const key = 'teacher:' + ip(req) + ':' + req.body?.teacherId;
  const wait = S.blocked(key);
  if (wait) return err(res, 429, `Too many wrong codes. Try again in ${wait} seconds.`);
  const t = cfg().teachers.find((x) => x.id === req.body?.teacherId && x.active);
  if (!t || !S.verify(String(req.body?.pin || ''), t.pin)) { S.failed(key); return err(res, 401, 'Wrong code. Ask the administrator if you forgot it.'); }
  S.succeeded(key);
  S.setSession(req, res, 'teacher', t.id);
  res.json({ ok: true, teacher: { id: t.id, name: t.name, uploadToken: S.uploadToken(t.id) } });
});
app.post('/api/teacher/logout', (_req, res) => { S.clearSession(res, 'teacher'); res.json({ ok: true }); });
app.get('/api/teacher/me', needTeacher, (req, res) => res.json({ id: req.teacher.id, name: req.teacher.name, uploadToken: S.uploadToken(req.teacher.id) }));

// =====================================================================
// Recording (teachers)
// =====================================================================
app.post('/api/segments', needUploader, needStorage, async (req, res) => {
  const { segmentId, subject, className, sessionId, startedAt } = req.body || {};
  if (!segmentId || !subject || !className) return err(res, 400, 'missing fields');
  const known = st.findSegment(String(segmentId));
  if (known) return res.json({ segmentId, path: st.toPosix(path.join('recordings', known.rel, known.file)), nextSeq: known.nextSeq });

  const t = req.teacher;
  // The Chromebook's start time files the lesson (it may be sent hours later); refuse nonsense
  const when = Number.isFinite(Number(startedAt)) ? Number(startedAt) : Date.parse(startedAt);
  const plausible = Number.isFinite(when) && when > Date.now() - 30 * 86400e3 && when < Date.now() + 10 * 60e3;
  const now = new Date(plausible ? when : Date.now());
  const date = `${now.getFullYear()}-${st.pad(now.getMonth() + 1)}-${st.pad(now.getDate())}`;
  const rel = path.join(String(now.getFullYear()), st.MONTHS[now.getMonth()], st.safe(t.id), st.safe(subject), st.safe(className), date);
  const dir = path.join(st.P.rec, rel);
  await fsp.mkdir(dir, { recursive: true });
  const nums = [...(await fsp.readdir(dir)), ...(await fsp.readdir(path.join(st.P.trash, rel)).catch(() => []))]
    .filter((f) => /^lesson_\d+/.test(f)).map((f) => Number(f.match(/\d+/)[0]));
  let n = (nums.length ? Math.max(...nums) : 0) + 1;
  let file;
  // 'wx' = create only if new: two lessons started at the same moment never share a file
  for (;; n++) {
    file = `lesson_${st.pad(n, 3)}.webm`;
    if (fs.existsSync(path.join(dir, file))) continue;
    try { await fsp.writeFile(path.join(dir, file + '.part'), '', { flag: 'wx' }); break; } catch (e) { if (e.code !== 'EEXIST') throw e; }
  }

  const seg = { id: String(segmentId), sessionId, rel, file, nextSeq: 0, bytes: 0, teacherId: t.id, teacherName: t.name, subject, className, startedAt: now.toISOString(), lastChunkAt: Date.now() };
  st.segments.set(seg.id, seg);
  await st.saveSegments();
  st.log(`START ${t.name} · ${subject} · ${className} → ${st.toPosix(path.join(rel, file))}`);
  res.json({ segmentId, path: st.toPosix(path.join('recordings', rel, file)), nextSeq: 0 });
});

app.post('/api/segments/:id/chunks/:seq', needUploader, needStorage, express.raw({ type: '*/*', limit: '100mb' }), async (req, res) => {
  const seq = Number(req.params.seq);
  if (!Number.isInteger(seq) || seq < 0) return err(res, 400, 'bad piece number');
  if (!Buffer.isBuffer(req.body) || !req.body.length) return err(res, 400, 'empty piece');
  const seg = st.findSegment(req.params.id);
  // A piece that cannot be placed is kept aside, never thrown away
  if (!seg || seg.teacherId !== req.teacher.id) {
    await st.saveOrphan(req.params.id, seq, req.body, req.teacher.id, seg ? `lesson belongs to ${seg.teacherId}` : 'unknown lesson');
    return res.json({ ok: true, orphaned: true });
  }
  const r = await st.addChunk(seg, seq, req.body);
  if (r.outOfOrder) return res.status(409).json({ error: 'out of order', expected: r.expected });
  res.json({ ok: true, ...r });
});

app.post('/api/segments/:id/finish', needUploader, needStorage, async (req, res) => {
  const seg = st.findSegment(req.params.id);
  if (!seg) return res.json({ ok: true, alreadyFinished: true });
  if (seg.teacherId !== req.teacher.id) { st.log(`IGNORED finish of ${req.params.id} sent by ${req.teacher.id}`); return res.json({ ok: true, ignored: true }); }
  // durationSec is null when the page closed the file after a crash: computed from the pieces' times
  const d = req.body?.durationSec;
  res.json({ ok: true, path: await st.finishSegment(seg, d == null ? null : Number(d) || 0, d == null ? 'recovered after an interruption' : '') });
});

// =====================================================================
// Dashboard (admins)
// =====================================================================
app.get('/api/recordings', needAdmin, async (_req, res) => res.json(await st.listRecordings()));

app.get('/api/live', needAdmin, (_req, res) => {
  const now = Date.now();
  res.json([...st.segments.values()].filter(st.isLive).map((s) => ({
    teacherName: s.teacherName, subject: s.subject, className: s.className,
    path: st.toPosix(path.join('recordings', s.rel, s.file)), bytes: s.bytes, startedAt: s.startedAt,
    secondsSinceLastChunk: Math.round((now - s.lastChunkAt) / 1000),
  })));
});

app.get('/api/storage', needAdmin, async (_req, res) => {
  const items = await st.listRecordings();
  const used = items.reduce((a, r) => a + r.bytes, 0);
  const timed = items.filter((r) => r.durationSec > 5);
  const timedBytes = timed.reduce((a, r) => a + r.bytes, 0);
  const timedSec = timed.reduce((a, r) => a + r.durationSec, 0);
  let free = null, total = null;
  try { const s = await fsp.statfs(st.P.root); free = s.bavail * s.bsize; total = s.blocks * s.bsize; } catch {}
  res.json({ root: st.P.root, used, count: items.length, freeOnDisk: free, capacity: total, recordedHours: timedSec / 3600, bytesPerHour: timedSec ? (timedBytes / timedSec) * 3600 : null });
});

app.post('/api/recordings/hide', needAdmin, async (req, res) => {
  const abs = st.resolveRecording(req.body?.path);
  if (!abs) return err(res, 404, 'not found');
  const key = st.toPosix(path.relative(st.P.rec, abs)).replace(/\.part$/, '');
  if (req.body?.hidden === false) st.hidden.delete(key); else st.hidden.add(key);
  await st.saveHidden();
  st.log(`${req.body?.hidden === false ? 'SHOW' : 'HIDE'} ${key} (by ${req.admin.username})`);
  res.json({ ok: true });
});

app.post('/api/recordings/delete', needAdmin, async (req, res) => {
  const abs = st.resolveRecording(req.body?.path);
  if (!abs) return err(res, 404, 'not found');
  if ([...st.segments.values()].some((s) => path.join(st.P.rec, s.rel, s.file + '.part') === abs && st.isLive(s))) return err(res, 409, 'This lesson is being recorded right now.');
  await st.moveToTrash(abs, `DELETE (by ${req.admin.username})`);
  res.json({ ok: true });
});

// Videos: admins only
app.use('/media', needAdmin, (req, res, next) => express.static(st.P.rec, {
  setHeaders: (r, p) => { if (/\.webm(\.part)?$/.test(p)) r.setHeader('Content-Type', 'video/webm'); },
})(req, res, next));

// =====================================================================
// Settings (admins)
// =====================================================================
app.get('/api/settings', needAdmin, (_req, res) => res.json(S.publicSettings()));

app.put('/api/settings/general', needAdmin, (req, res) => {
  const b = req.body || {};
  const list = (v) => [...new Set((Array.isArray(v) ? v : []).map((x) => String(x).trim()).filter(Boolean))];
  if (b.subjects && !list(b.subjects).length) return err(res, 400, 'Keep at least one subject.');
  if (b.classes && !list(b.classes).length) return err(res, 400, 'Keep at least one class.');
  S.update((s) => {
    if (b.schoolName != null && String(b.schoolName).trim()) s.school.name = String(b.schoolName).trim();
    if (b.subjects) s.subjects = list(b.subjects);
    if (b.classes) s.classes = list(b.classes);
    if (b.recording) {
      const m = Number(b.recording.segmentMinutes);
      if ([10, 15, 20, 30, 45, 60].includes(m)) s.recording.segmentMinutes = m;
      if (['standard', 'economy'].includes(b.recording.quality)) s.recording.quality = b.recording.quality;
    }
    if (b.retention) {
      s.retention.days = Math.max(0, Math.min(3650, Math.round(Number(b.retention.days) || 0)));
      s.retention.trashDays = Math.max(1, Math.min(365, Math.round(Number(b.retention.trashDays) || 30)));
    }
  });
  st.log(`SETTINGS updated by ${req.admin.username}`);
  res.json(S.publicSettings());
});

app.put('/api/settings/storage', needAdmin, async (req, res) => {
  const target = String(req.body?.path || '').trim();
  if ([...st.segments.values()].some(st.isLive)) return err(res, 409, 'A lesson is being recorded. Change the folder when nobody is recording.');
  const check = await st.checkFolder(target, { create: true });
  if (!check.ok) return err(res, 400, check.error);
  const before = st.P.root;
  S.update((s) => { s.storagePath = path.resolve(target); });
  st.useStorage(S.get().storagePath);
  st.log(`STORAGE changed from ${before} to ${st.P.root} by ${req.admin.username}`);
  res.json(S.publicSettings());
});

app.put('/api/settings/backup', needAdmin, async (req, res) => {
  const enabled = !!req.body?.enabled;
  const p = String(req.body?.path || '').trim();
  if (enabled) {
    const check = await st.checkFolder(p, { create: true });
    if (!check.ok) return err(res, 400, check.error);
    if ((path.resolve(p) + path.sep).toLowerCase().startsWith((st.P.root + path.sep).toLowerCase())) return err(res, 400, 'The backup folder cannot be inside the recordings folder. Use another drive.');
  }
  S.update((s) => { s.backup = { enabled, path: enabled ? path.resolve(p) : s.backup.path }; });
  st.log(`BACKUP ${enabled ? 'enabled → ' + p : 'disabled'} by ${req.admin.username}`);
  if (enabled) jobs.runBackup();
  res.json(S.publicSettings());
});
app.post('/api/backup/run', needAdmin, async (_req, res) => res.json(await jobs.runBackup()));

// ---- teachers ----
app.post('/api/teachers', needAdmin, (req, res) => {
  const name = String(req.body?.name || '').trim();
  if (!name) return err(res, 400, 'Enter the teacher name.');
  const pin = S.newPin();
  let id;
  S.update((s) => { id = S.nextTeacherId(); s.teachers.push({ id, name, pin: S.hash(pin), active: true, createdAt: new Date().toISOString() }); });
  st.log(`TEACHER added: ${name} (${id}) by ${req.admin.username}`);
  res.json({ id, name, pin });
});
app.put('/api/teachers/:id', needAdmin, (req, res) => {
  const t = cfg().teachers.find((x) => x.id === req.params.id);
  if (!t) return err(res, 404, 'not found');
  S.update(() => {
    if (req.body?.name != null && String(req.body.name).trim()) t.name = String(req.body.name).trim();
    if (req.body?.active != null) t.active = !!req.body.active;
  });
  res.json({ ok: true });
});
app.post('/api/teachers/:id/reset-pin', needAdmin, (req, res) => {
  const t = cfg().teachers.find((x) => x.id === req.params.id);
  if (!t) return err(res, 404, 'not found');
  const pin = S.newPin();
  S.update(() => { t.pin = S.hash(pin); });
  st.log(`TEACHER code reset: ${t.name} (${t.id}) by ${req.admin.username}`);
  res.json({ id: t.id, name: t.name, pin });
});
app.delete('/api/teachers/:id', needAdmin, (req, res) => {
  if ([...st.segments.values()].some((s) => s.teacherId === req.params.id && st.isLive(s))) return err(res, 409, 'This teacher is recording right now.');
  S.update((s) => { s.teachers = s.teachers.filter((x) => x.id !== req.params.id); });
  st.log(`TEACHER removed: ${req.params.id} by ${req.admin.username} (recordings kept)`);
  res.json({ ok: true });
});

// ---- administrators ----
app.post('/api/admins', needAdmin, (req, res) => {
  const username = String(req.body?.username || '').trim().toLowerCase();
  const password = String(req.body?.password || '');
  if (username.length < 3) return err(res, 400, 'The username needs at least 3 characters.');
  if (password.length < 6) return err(res, 400, 'The password needs at least 6 characters.');
  if (cfg().admins.some((a) => a.username === username)) return err(res, 409, 'This username already exists.');
  const a = { id: S.newId(), username, name: String(req.body?.name || username).trim(), hash: S.hash(password), createdAt: new Date().toISOString() };
  S.update((s) => s.admins.push(a));
  st.log(`ADMIN added: ${username} by ${req.admin.username}`);
  res.json({ ok: true });
});
app.put('/api/admins/:id/password', needAdmin, (req, res) => {
  const a = cfg().admins.find((x) => x.id === req.params.id);
  if (!a) return err(res, 404, 'not found');
  if (String(req.body?.password || '').length < 6) return err(res, 400, 'The password needs at least 6 characters.');
  S.update(() => { a.hash = S.hash(req.body.password); });
  st.log(`ADMIN password changed: ${a.username} by ${req.admin.username}`);
  res.json({ ok: true });
});
app.delete('/api/admins/:id', needAdmin, (req, res) => {
  if (req.params.id === req.admin.id) return err(res, 400, 'You cannot delete your own account.');
  if (cfg().admins.length <= 1) return err(res, 400, 'Keep at least one administrator.');
  S.update((s) => { s.admins = s.admins.filter((x) => x.id !== req.params.id); });
  res.json({ ok: true });
});

// =====================================================================
// Network (Chromebooks need HTTPS) and system status
// =====================================================================
const CERT_DIR = path.join(S.DATA_DIR, 'certs');
const OLD_CERT_DIR = path.join(S.APP_ROOT, 'certs');
if (!fs.existsSync(CERT_DIR) && fs.existsSync(path.join(OLD_CERT_DIR, 'ca.crt'))) fs.cpSync(OLD_CERT_DIR, CERT_DIR, { recursive: true });

const lanIps = () => Object.values(os.networkInterfaces()).flat()
  .filter((i) => i && i.family === 'IPv4' && !i.internal && !i.address.startsWith('169.254.'))
  .map((i) => i.address).sort();
let IPS = lanIps();
let tls = null;
try { tls = ensureCerts(CERT_DIR, IPS, os.hostname(), st.log); } catch (e) { st.log(`HTTPS disabled: ${e.message}`); }

app.get('/ca.crt', (_req, res) => {
  if (!tls) return res.status(404).end();
  res.setHeader('Content-Type', 'application/x-x509-ca-cert');
  res.setHeader('Content-Disposition', 'attachment; filename="taleem-lens-ca.crt"');
  res.sendFile(tls.caPath);
});

const network = () => ({
  httpPort: PORT, httpsPort: tls ? HTTPS_PORT : null,
  urls: tls ? IPS.map((x) => `https://${x}:${HTTPS_PORT}`) : [],
  certUrls: IPS.map((x) => `http://${x}:${PORT}/ca.crt`),
});
app.get('/api/network', needAdmin, (_req, res) => res.json(network()));

app.get('/api/system', needAdmin, async (_req, res) => {
  let disk = null;
  try { const s = await fsp.statfs(st.P.root); disk = { free: s.bavail * s.bsize, total: s.blocks * s.bsize }; } catch {}
  const items = await st.listRecordings();
  res.json({
    version: VERSION, hostname: os.hostname(), uptimeSec: Math.round((Date.now() - STARTED) / 1000),
    storage: { path: st.P.root, ...disk }, backup: { ...cfg().backup, ...jobs.status.backup },
    retention: { ...cfg().retention, ...jobs.status.retention }, network: network(),
    lastRecording: items.find((r) => r.status === 'saved')?.startedAt || null,
    live: [...st.segments.values()].filter(st.isLive).length,
    dataFolder: S.DATA_DIR,
  });
});

// =====================================================================
// The web app
// =====================================================================
const DIST = path.join(S.APP_ROOT, 'dist');
app.use('/docs', express.static(path.join(S.APP_ROOT, 'docs')));
app.use(express.static(DIST, { setHeaders: (res, p) => { if (p.endsWith('.html')) res.setHeader('Cache-Control', 'no-cache'); } }));
app.get('*', (_req, res) => { res.setHeader('Cache-Control', 'no-cache'); res.sendFile(path.join(DIST, 'index.html')); });

// Unexpected errors: log them, never crash the server
const DRIVE_ERRORS = new Set(['ENOENT', 'EIO', 'EACCES', 'EPERM', 'EBUSY', 'ENODEV', 'ENXIO', 'EROFS', 'UNKNOWN']);
app.use((e, req, res, _next) => {
  if (res.headersSent) return st.log(`ERROR after reply ${req.method} ${req.path}: ${e.message}`);
  if (e.type === 'entity.parse.failed') return err(res, 400, 'Invalid request.');
  if (e.type === 'entity.too.large') return err(res, 413, 'This piece is too large.');
  if (e.code === 'ENOSPC') { st.log(`DRIVE FULL ${req.method} ${req.path}`); return err(res, 507, 'The recordings drive is full. Your recording is kept on this device.'); }
  if (DRIVE_ERRORS.has(e.code)) {
    st.log(`STORAGE ERROR ${req.method} ${req.path}: ${e.code} ${e.message}`);
    return err(res, 503, 'The recordings drive is not available. Your recording is kept on this device.');
  }
  st.log(`ERROR ${e.stack || e}`);
  err(res, 500, 'Server error: ' + e.message);
});
process.on('uncaughtException', (e) => st.log(`UNCAUGHT ${e.stack || e}`));
process.on('unhandledRejection', (e) => st.log(`UNHANDLED ${e?.stack || e}`));

const httpServer = app.listen(PORT, '0.0.0.0', () => {
  st.log(`Taleem Lens ${VERSION} ready${cfg().configured ? ` for "${cfg().school.name}"` : ' — open http://localhost:' + PORT + ' to set it up'}`);
  st.log(`  Storage folder : ${st.P.root}`);
  st.log(`  On this laptop : http://localhost:${PORT}`);
});
httpServer.on('error', (e) => { st.log(`Cannot start on port ${PORT}: ${e.message}`); process.exit(1); });

let httpsServer = null;
function startHttps() {
  httpsServer = https.createServer({ key: tls.key, cert: tls.cert }, app).listen(HTTPS_PORT, '0.0.0.0', () => {
    for (const x of IPS) st.log(`  Chromebooks    : https://${x}:${HTTPS_PORT}`);
  });
  httpsServer.on('error', (e) => st.log(`HTTPS port ${HTTPS_PORT} unavailable: ${e.message}`));
}
if (tls) startHttps();
// Every minute: a new Wi-Fi address, or a certificate close to its end date → a new certificate,
// used at once without restarting. (Before, it was only renewed when the address changed.)
setInterval(() => {
  const now = lanIps();
  const moved = now.join() !== IPS.join();
  IPS = now;
  try {
    const next = ensureCerts(CERT_DIR, IPS, os.hostname(), st.log);
    if (!tls) { tls = next; startHttps(); return; }
    tls = next;
    if (next.changed) httpsServer.setSecureContext({ key: tls.key, cert: tls.cert });
    if (moved) st.log(`Network address changed: ${IPS.join(', ') || 'none'}`);
  } catch (e) { st.log(`Certificate renewal failed: ${e.message}`); }
}, 60_000);

jobs.startJobs();
