// Taleem Lens — class recording server.
// Runs on the academy's admin laptop. Each cabin's Chromebook sends its screen recording here;
// files go to EDUCATION_SERVER/recordings/Cabin_NN/DD-MM-YYYY/HH-MM-SS.webm on the chosen drive.
import './check-node.js'; // first: Node.js version check
import express from 'express';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import https from 'node:https';
import crypto from 'node:crypto';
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
// Express 5 passes errors of async routes to the error handler below (no request is left hanging).
app.use(express.json({ limit: '1mb' }));

// "Local" = this laptop itself (the Taleem Lens shortcut opens http://localhost:4000).
// The administration only answers here: a Chromebook or any other device on the Wi-Fi can
// record, never see the admin pages, the recordings or the admin sign-in.
const isLocal = (req) => ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress);
const ADMIN_HERE_ONLY = 'The administration is only available on the admin laptop (Taleem Lens shortcut on its desktop).';
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  // Plain HTTP (port 4000) is for this laptop only. From the network it only serves the school
  // certificate and the guides (needed before HTTPS works); everything else moves to HTTPS,
  // so no code or password ever crosses the Wi-Fi unencrypted.
  if (req.secure || isLocal(req)) return next();
  if (req.method === 'GET' && (req.path === '/ca.crt' || req.path.startsWith('/docs/'))) return next(); // guides: see /docs below
  const host = String(req.headers.host || '').replace(/:\d+$/, '');
  if (!tls || !/^[A-Za-z0-9.\-]+$/.test(host)) return res.status(403).type('text').send('Use the secure address shown on the admin laptop (System page).');
  res.redirect(308, `https://${host}:${HTTPS_PORT}${req.originalUrl}`);
});

const cfg = () => S.get();
const ip = (req) => req.socket.remoteAddress || '?';
const err = (res, code, msg) => res.status(code).json({ error: msg });

// ---- guards ----
function needAdmin(req, res, next) {
  if (!isLocal(req)) return err(res, 403, ADMIN_HERE_ONLY); // even with a valid (copied) cookie
  const a = S.currentAdmin(req);
  if (!a) return err(res, 401, 'Please sign in as administrator.');
  req.admin = a;
  next();
}
// Recording requests (start, piece, finish) come from a Chromebook set up for a cabin
function needCabin(req, res, next) {
  const c = S.cabinFrom(req);
  if (!c) return err(res, 401, 'This Chromebook is not set up yet: enter the cabin number and the academy code.');
  req.cabin = c;
  next();
}
// The recordings drive must be plugged in: otherwise 503, and the pieces wait on the Chromebook
function needStorage(_req, res, next) {
  if (st.available || st.retryStorage()) return next();
  return err(res, 503, 'The recordings drive is not connected to the admin laptop. Your recording is kept on this device.');
}
// Before the first setup, the setup wizard may use these routes; afterwards only admins
// The setup runs on the admin laptop itself: nobody on the network can take a new install over.
function setupOrAdmin(req, res, next) {
  if (!cfg().configured) return isLocal(req) ? next() : err(res, 403, 'Run the setup on the admin laptop itself.');
  return needAdmin(req, res, next);
}

// =====================================================================
// Public
// =====================================================================
// `admin`: is the administration available on this device? (only on the admin laptop)
app.get('/api/status', (req, res) => res.json({ configured: cfg().configured, schoolName: cfg().school.name, version: VERSION, admin: isLocal(req) }));

// Diagnostics from the pages. Anyone on the network can send them: limited to 60 lines a minute
// per device, one line each (no forged log lines), and the log file is rotated (store.js).
const logBudget = new Map();
app.post('/api/client-log', (req, res) => {
  const now = Date.now(), b = logBudget.get(ip(req));
  if (b && now - b.since < 60_000 && b.n >= 60) return res.status(429).json({ ok: false });
  if (!b || now - b.since >= 60_000) { if (logBudget.size > 1000) logBudget.clear(); logBudget.set(ip(req), { since: now, n: 1 }); } else b.n++;
  const { level = 'info', msg = '', ua = '' } = req.body || {};
  const flat = (v, n) => String(v).replace(/[\r\n]+/g, ' ').slice(0, n);
  st.appendLog('client.log', `${flat(level, 10).toUpperCase()} ${ip(req)} ${flat(msg, 2000)}${level === 'error' ? ' | ' + flat(ua, 200) : ''}`);
  res.json({ ok: true });
});

// What the recording page needs
app.get('/api/public', (_req, res) => res.json({ schoolName: cfg().school.name, recording: cfg().recording }));

// =====================================================================
// First start: setup wizard
// =====================================================================
app.get('/api/drives', setupOrAdmin, async (_req, res) => res.json({ drives: await st.listDrives(), current: cfg().storagePath }));
app.post('/api/check-folder', setupOrAdmin, async (req, res) => res.json(await st.checkFolder(String(req.body?.path || '').trim())));

const validCode = (c) => /^[A-Za-z0-9]{4,20}$/.test(String(c || ''));
app.post('/api/setup', async (req, res) => {
  if (cfg().configured) return err(res, 409, 'Taleem Lens is already set up.');
  if (!isLocal(req)) return err(res, 403, 'Run the setup on the admin laptop itself.');
  const b = req.body || {};
  const schoolName = String(b.schoolName || '').trim();
  const admin = b.admin || {};
  const storagePath = String(b.storagePath || '').trim();
  if (!schoolName) return err(res, 400, 'Enter the name of the academy.');
  if (String(admin.username || '').trim().length < 3) return err(res, 400, 'The admin username needs at least 3 characters.');
  if (String(admin.password || '').length < 8) return err(res, 400, 'The admin password needs at least 8 characters.');
  if (!validCode(b.academyCode)) return err(res, 400, 'The academy code needs 4 to 20 letters or digits.');
  const folder = await st.checkFolder(storagePath, { create: true });
  if (!folder.ok) return err(res, 400, 'Storage folder: ' + folder.error);

  const adminId = S.newId();
  S.update((s) => {
    s.school.name = schoolName;
    s.storagePath = path.resolve(storagePath);
    s.admins = [{ id: adminId, username: String(admin.username).trim().toLowerCase(), name: String(admin.name || admin.username).trim(), hash: S.hash(admin.password), createdAt: new Date().toISOString() }];
    s.academyCode = S.hash(String(b.academyCode));
    if (b.backupPath) s.backup = { enabled: true, path: path.resolve(String(b.backupPath)) };
    s.configured = true;
  });
  st.useStorage(cfg().storagePath);
  st.log(`SETUP completed for "${schoolName}" — storage ${cfg().storagePath}`);
  S.setSession(req, res, 'admin', adminId);
  res.json({ ok: true });
});

// =====================================================================
// Sign-in
// =====================================================================
app.post('/api/admin/login', (req, res) => {
  if (!isLocal(req)) { st.log(`ADMIN sign-in refused from ${ip(req)} (not the admin laptop)`); return err(res, 403, ADMIN_HERE_ONLY); }
  const key = 'admin:' + ip(req);
  const wait = S.blocked(key);
  if (wait) return err(res, 429, `Too many attempts. Try again in ${wait} seconds.`);
  const username = String(req.body?.username || '').trim().toLowerCase();
  const a = cfg().admins.find((x) => x.username === username);
  if (!a || !S.verify(req.body?.password, a.hash)) { S.failed(key); st.log(`ADMIN sign-in failed for "${username}"`); return err(res, 401, 'Wrong username or password.'); }
  S.succeeded(key);
  S.setSession(req, res, 'admin', a.id);
  st.log(`ADMIN sign-in: ${a.username}`);
  res.json({ ok: true, admin: { id: a.id, username: a.username, name: a.name } });
});
app.post('/api/admin/logout', (_req, res) => { S.clearSession(res, 'admin'); res.json({ ok: true }); });
app.get('/api/admin/me', needAdmin, (req, res) => res.json({ id: req.admin.id, username: req.admin.username, name: req.admin.name }));

// A Chromebook is set up once: cabin number + academy code → a token it keeps.
// Wrong codes: 5 per device, then a pause; 30 from all devices together, then a pause for everyone.
app.post('/api/cabin/join', (req, res) => {
  const key = 'join:' + ip(req), all = 'join-all';
  const wait = Math.max(S.blocked(key), S.blocked(all));
  if (wait) return err(res, 429, `Too many wrong codes. Try again in ${wait} seconds.`);
  const cabin = S.cabinName(req.body?.cabin);
  if (!cabin) return err(res, 400, 'Enter the cabin number (1 to 999).');
  if (!S.verify(String(req.body?.code || ''), cfg().academyCode)) { S.failed(key); S.failed(all, 30); return err(res, 401, 'Wrong academy code. Ask the administrator.'); }
  S.succeeded(key);
  st.log(`CABIN set up: ${cabin} on ${ip(req)}`);
  res.json({ ok: true, cabin, label: S.cabinLabel(cabin), token: S.cabinToken(cabin) });
});
// Is this Chromebook's token still valid? (the academy code may have been changed)
app.get('/api/cabin/me', needCabin, (req, res) => res.json({ cabin: req.cabin, label: S.cabinLabel(req.cabin) }));

// =====================================================================
// Recording (cabins)
// =====================================================================
app.post('/api/segments', needCabin, needStorage, async (req, res) => {
  const { segmentId, sessionId, startedAt } = req.body || {};
  if (!segmentId) return err(res, 400, 'missing fields');
  const known = st.findRecording(String(segmentId));
  if (known) return res.json({ segmentId, path: 'recordings/' + known.relPath, nextSeq: known.nextSeq });
  // The Chromebook's start time names the file (it may be sent hours later). Its clock may be
  // wrong: each request carries it (X-Client-Time), and the difference with this laptop's clock
  // corrects the start time. Under 2 minutes is ignored (network delay).
  const sentAt = Number(req.headers['x-client-time']);
  const skew = Number.isFinite(sentAt) && Math.abs(Date.now() - sentAt) > 120_000 && Math.abs(Date.now() - sentAt) < 365 * 86400e3 ? Date.now() - sentAt : 0;
  const when = (Number.isFinite(Number(startedAt)) ? Number(startedAt) : Date.parse(startedAt)) + skew;
  const plausible = Number.isFinite(when) && when > Date.now() - 30 * 86400e3 && when < Date.now() + 10 * 60e3;
  const l = await st.createRecording({ id: String(segmentId), sessionId, cabin: req.cabin, when: new Date(plausible ? when : Date.now()) });
  res.json({ segmentId, path: 'recordings/' + l.relPath, nextSeq: 0 });
});

app.post('/api/segments/:id/chunks/:seq', needCabin, needStorage, express.raw({ type: '*/*', limit: '100mb' }), async (req, res) => {
  const seq = Number(req.params.seq);
  if (!Number.isInteger(seq) || seq < 0) return err(res, 400, 'bad piece number');
  if (!Buffer.isBuffer(req.body) || !req.body.length) return err(res, 400, 'empty piece');
  const l = st.findRecording(req.params.id);
  const r = l && l.cabin === req.cabin ? await st.addChunk(l.id, seq, req.body) : { unknown: true };
  // A piece that cannot be placed is kept aside, never thrown away
  if (r.unknown) {
    await st.saveOrphan(req.params.id, seq, req.body, req.cabin, !l ? 'unknown recording' : l.cabin !== req.cabin ? `recording belongs to ${l.cabin}` : 'piece count unknown (index rebuilt)');
    return res.json({ ok: true, orphaned: true });
  }
  if (r.outOfOrder) return res.status(409).json({ error: 'out of order', expected: r.expected });
  res.json({ ok: true, ...r });
});

app.post('/api/segments/:id/finish', needCabin, needStorage, async (req, res) => {
  const l = st.findRecording(req.params.id);
  if (!l) return res.json({ ok: true, alreadyFinished: true });
  if (l.cabin !== req.cabin) { st.log(`IGNORED finish of ${req.params.id} sent by ${req.cabin}`); return res.json({ ok: true, ignored: true }); }
  // durationSec is null when the page closed the file after a crash: computed from the pieces' times
  const d = req.body?.durationSec;
  res.json({ ok: true, path: await st.finishRecording(l.id, d == null ? null : Number(d) || 0, d == null ? 'recovered after an interruption' : '') });
});

// =====================================================================
// Dashboard (admins)
// =====================================================================
// One page of recordings, filtered by the server: ?cabin=Cabin_03&date=2026-12-11&limit=50&offset=0&hidden=visible|all|only
app.get('/api/recordings', needAdmin, (req, res) => {
  const q = req.query;
  const limit = Math.max(1, Math.min(500, Number(q.limit) || 50));
  const offset = Math.max(0, Number(q.offset) || 0);
  const hidden = ['visible', 'all', 'only'].includes(q.hidden) ? q.hidden : 'visible';
  const cabin = S.cabinName(q.cabin) || '';
  const dateKey = /^\d{4}-\d{2}-\d{2}$/.test(String(q.date)) ? q.date : '';
  res.json(st.listRecordings({ cabin, dateKey, hidden }, limit, offset));
});

// One day, per cabin: files, time recorded, recording now (?date=2026-12-11, default today)
app.get('/api/cabins/day', needAdmin, (req, res) => {
  const dateKey = /^\d{4}-\d{2}-\d{2}$/.test(String(req.query.date)) ? req.query.date : st.todayKey();
  res.json({ date: dateKey, cabins: st.daySummary(dateKey) });
});

// Compare the index with the drive now (files moved or deleted by hand in File Explorer)
app.post('/api/recordings/rescan', needAdmin, needStorage, async (req, res) => {
  const r = await st.syncIndex(`requested by ${req.admin.username}`);
  res.json({ ok: true, ...r });
});

const liveView = (l) => ({
  cabin: l.cabin, path: 'recordings/' + l.relPath + '.part', file: l.relPath.split('/').pop(),
  bytes: l.bytes, startedAt: l.startedAt, secondsSinceLastChunk: Math.round((Date.now() - l.lastChunkAt) / 1000),
});
app.get('/api/live', needAdmin, (_req, res) => res.json(st.liveRecordings().map(liveView)));

app.get('/api/storage', needAdmin, async (_req, res) => {
  const s = st.stats() || { count: 0, used: 0, cabins: 0, timedSec: 0, timedBytes: 0 };
  let free = null, total = null;
  try { const d = await fsp.statfs(st.P.root); free = d.bavail * d.bsize; total = d.blocks * d.bsize; } catch {}
  res.json({
    root: st.P.root, used: s.used, count: s.count, cabins: s.cabins, freeOnDisk: free, capacity: total,
    recordedHours: s.timedSec / 3600, bytesPerHour: s.timedSec ? (s.timedBytes / s.timedSec) * 3600 : null,
    driveMissing: !st.available, indexing: st.indexing,
  });
});

app.post('/api/recordings/hide', needAdmin, async (req, res) => {
  const abs = st.resolveRecording(req.body?.path);
  if (!abs) return err(res, 404, 'not found');
  const hide = req.body?.hidden !== false;
  if (!(await st.setHidden(abs, hide))) return err(res, 404, 'not found');
  st.log(`${hide ? 'HIDE' : 'SHOW'} ${req.body.path} (by ${req.admin.username})`);
  res.json({ ok: true });
});

app.post('/api/recordings/delete', needAdmin, async (req, res) => {
  const abs = st.resolveRecording(req.body?.path);
  if (!abs) return err(res, 404, 'not found');
  if (st.liveRecordings().some((l) => st.partPath(l) === abs)) return err(res, 409, 'This file is being recorded right now.');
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
  S.update((s) => {
    if (b.schoolName != null && String(b.schoolName).trim()) s.school.name = String(b.schoolName).trim();
    if (['class', 'smooth'].includes(b.recording?.quality)) s.recording.quality = b.recording.quality;
  });
  st.log(`SETTINGS updated by ${req.admin.username}`);
  res.json(S.publicSettings());
});

// New academy code. Chromebooks already set up keep working, unless "disconnect" is asked:
// then every Chromebook must enter the new code once (e.g. the old code was given to someone).
app.put('/api/settings/academy-code', needAdmin, (req, res) => {
  if (!validCode(req.body?.code)) return err(res, 400, 'The academy code needs 4 to 20 letters or digits.');
  S.update((s) => { s.academyCode = S.hash(String(req.body.code)); if (req.body.disconnect) s.codeVersion = (s.codeVersion || 0) + 1; });
  st.log(`ACADEMY CODE changed by ${req.admin.username}${req.body.disconnect ? ' — every Chromebook must enter it again' : ''}`);
  res.json({ ok: true });
});

app.put('/api/settings/storage', needAdmin, async (req, res) => {
  const target = String(req.body?.path || '').trim();
  if (st.liveRecordings().length) return err(res, 409, 'A cabin is recording. Change the folder when nobody is recording.');
  const check = await st.checkFolder(target, { create: true });
  if (!check.ok) return err(res, 400, check.error);
  const before = st.P.root;
  S.update((s) => { s.storagePath = path.resolve(target); s.storageId = null; }); // the new folder's own id is used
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

// ---- administrators ----
app.post('/api/admins', needAdmin, (req, res) => {
  const username = String(req.body?.username || '').trim().toLowerCase();
  const password = String(req.body?.password || '');
  if (username.length < 3) return err(res, 400, 'The username needs at least 3 characters.');
  if (password.length < 8) return err(res, 400, 'The password needs at least 8 characters.');
  if (cfg().admins.some((a) => a.username === username)) return err(res, 409, 'This username already exists.');
  const a = { id: S.newId(), username, name: String(req.body?.name || username).trim(), hash: S.hash(password), createdAt: new Date().toISOString() };
  S.update((s) => s.admins.push(a));
  st.log(`ADMIN added: ${username} by ${req.admin.username}`);
  res.json({ ok: true });
});
app.put('/api/admins/:id/password', needAdmin, (req, res) => {
  const a = cfg().admins.find((x) => x.id === req.params.id);
  if (!a) return err(res, 404, 'not found');
  if (String(req.body?.password || '').length < 8) return err(res, 400, 'The password needs at least 8 characters.');
  S.update(() => { a.hash = S.hash(req.body.password); S.endSessions(a); }); // signed out everywhere
  if (a.id === req.admin.id) S.setSession(req, res, 'admin', a.id); // …except here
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

// The certificate is downloaded over plain HTTP: its fingerprint, shown on the System page and in
// the Chromebook's certificate details, proves it is the school's.
const caFingerprint = () => { try { return new crypto.X509Certificate(fs.readFileSync(tls.caPath)).fingerprint256; } catch { return null; } };
const network = () => ({
  httpPort: PORT, httpsPort: tls ? HTTPS_PORT : null, caFingerprint: tls ? caFingerprint() : null,
  urls: tls ? IPS.map((x) => `https://${x}:${HTTPS_PORT}`) : [],
  certUrls: IPS.map((x) => `http://${x}:${PORT}/ca.crt`),
});
app.get('/api/network', needAdmin, (_req, res) => res.json(network()));

app.get('/api/system', needAdmin, async (_req, res) => {
  let disk = null;
  try { const s = await fsp.statfs(st.P.root); disk = { free: s.bavail * s.bsize, total: s.blocks * s.bsize }; } catch {}
  const s = st.stats();
  res.json({
    version: VERSION, hostname: os.hostname(), uptimeSec: Math.round((Date.now() - STARTED) / 1000),
    storage: { path: st.P.root, ...disk }, backup: { ...cfg().backup, ...jobs.status.backup },
    trash: { days: jobs.TRASH_DAYS, ...jobs.status.trash }, network: network(),
    lastRecording: s?.lastSaved || null,
    live: st.liveRecordings().length,
    index: { available: st.available, building: st.indexing, lastSync: st.lastSync() || null },
    dataFolder: S.DATA_DIR,
  });
});

// =====================================================================
// The web app
// =====================================================================
const DIST = path.join(S.APP_ROOT, 'dist');
// Guides: teachers and Chromebook set-up from anywhere; installation and administration on the laptop only
const PUBLIC_DOCS = new Set(['/teacher-guide.html', '/chromebook-setup.html', '/doc.css']);
app.use('/docs', (req, res, next) => (isLocal(req) || PUBLIC_DOCS.has(req.path) ? next() : err(res, 403, ADMIN_HERE_ONLY)), express.static(path.join(S.APP_ROOT, 'docs')));
app.use(express.static(DIST, { setHeaders: (res, p) => { if (p.endsWith('.html')) res.setHeader('Cache-Control', 'no-cache'); } }));
app.get('/{*any}', (_req, res) => { res.setHeader('Cache-Control', 'no-cache'); res.sendFile(path.join(DIST, 'index.html')); });

// Unexpected errors: log them, never crash the server
const DRIVE_ERRORS = new Set(['ENOENT', 'EIO', 'EACCES', 'EPERM', 'EBUSY', 'ENODEV', 'ENXIO', 'EROFS', 'UNKNOWN']);
app.use((e, req, res, _next) => {
  if (res.headersSent) return st.log(`ERROR after reply ${req.method} ${req.path}: ${e.message}`);
  if (e.type === 'entity.parse.failed') return err(res, 400, 'Invalid request.');
  if (e.type === 'entity.too.large') return err(res, 413, 'This piece is too large.');
  if (e.code === 'ENOSPC') { st.log(`DRIVE FULL ${req.method} ${req.path}`); return err(res, 507, 'The recordings drive is full. Your recording is kept on this device.'); }
  const sqlite = e.code === 'ERR_SQLITE_ERROR' ? e.errcode & 0xff : 0; // SQLite primary result code
  if (sqlite === 13) { st.log(`DRIVE FULL (index) ${req.method} ${req.path}`); return err(res, 507, 'The recordings drive is full. Your recording is kept on this device.'); }
  if (DRIVE_ERRORS.has(e.code) || sqlite === 10 || sqlite === 14) { // 10 I/O error, 14 cannot open
    if (sqlite || ['EIO', 'ENODEV', 'ENXIO'].includes(e.code)) st.dropStorage('stopped answering'); else st.checkDrive();
    st.log(`STORAGE ERROR ${req.method} ${req.path}: ${e.code} ${e.message}`);
    return err(res, 503, 'The recordings drive is not available. Your recording is kept on this device.');
  }
  st.log(`ERROR ${e.stack || e}`);
  err(res, 500, 'Server error: ' + e.message);
});
// An unexpected crash: log it and stop. Windows starts the server again within seconds
// (run-server.cmd), in a clean state; every confirmed piece is already on the disk.
process.on('uncaughtException', (e) => { st.log(`UNCAUGHT ${e.stack || e}`); process.exit(1); });
process.on('unhandledRejection', (e) => st.log(`UNHANDLED ${e?.stack || e}`));

// `node index.js --check` (run by the installer before starting the service): everything above
// loaded (Node version, libraries, SQLite, settings, certificates) → print OK and stop, no server.
if (process.argv.includes('--check')) {
  console.log(`CHECK OK: Taleem Lens ${VERSION} on Node ${process.version}`);
  process.exit(0);
}

const httpServer = app.listen(PORT, '0.0.0.0', (e) => {
  if (e) return; // reported by the 'error' handler below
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
setInterval(() => st.watchDrive(), 5000);
