import './check-node.js';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import https from 'node:https';
import crypto from 'node:crypto';
import { ensureCerts } from './certs.js';
import * as S from './settings.js';
import * as st from './store.js';
import * as jobs from './jobs.js';
import { isPrivateNetwork } from './middleware/network.js';
import { err } from './middleware/auth.js';
import adminRoutes from './routes/admin.js';
import cabinRoutes from './routes/cabins.js';
import segmentRoutes from './routes/segments.js';
import recordingRoutes from './routes/recordings.js';
import settingsRoutes from './routes/settings.js';
import systemRoutes from './routes/system.js';

// ---- constants ----

const PORT = Number(process.env.PORT || 4000);
const HTTPS_PORT = Number(process.env.HTTPS_PORT || 4443);
const VERSION = JSON.parse(fs.readFileSync(path.join(S.APP_ROOT, 'package.json'), 'utf8')).version;
const STARTED = Date.now();
const CERT_DIR = path.join(S.DATA_DIR, 'certs');
const DIST = path.join(S.APP_ROOT, 'dist');
const PUBLIC_DOCS = new Set(['/teacher-guide.html', '/chromebook-setup.html', '/doc.css']);
const DRIVE_MISSING = 'The recordings drive is not connected to the admin laptop. Your recording is kept on this device.';
const DRIVE_FULL = 'The recordings drive is full. Your recording is kept on this device.';
const ADMIN_HERE_ONLY = 'The administration is only available on the admin laptop or the same private network.';
const DRIVE_ERRORS = new Set(['ENOENT', 'EIO', 'EACCES', 'EPERM', 'EBUSY', 'ENODEV', 'ENXIO', 'EROFS', 'UNKNOWN']);
const DEAD_DRIVE = new Set(['EIO', 'ENODEV', 'ENXIO']);

// ---- TLS / certificate management ----

const lanIps = () => Object.values(os.networkInterfaces()).flat()
  .filter((i) => i && i.family === 'IPv4' && !i.internal && !i.address.startsWith('169.254.'))
  .map((i) => i.address).sort();

let IPS = lanIps();
let tls = null;
try { tls = ensureCerts(CERT_DIR, IPS, os.hostname(), st.log); } catch (e) { st.log(`HTTPS disabled: ${e.message}`); }

const caFingerprint = () => {
  try { return new crypto.X509Certificate(fs.readFileSync(tls.caPath)).fingerprint256; } catch { return null; }
};
const network = () => ({
  httpPort: PORT,
  httpsPort: tls ? HTTPS_PORT : null,
  caFingerprint: tls ? caFingerprint() : null,
  urls: tls ? IPS.map((x) => `https://${x}:${HTTPS_PORT}`) : [],
  certUrls: IPS.map((x) => `http://${x}:${PORT}/ca.crt`),
});

// ---- app setup ----

st.useStorage(S.get().storagePath);

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '1mb' }));

// Shared values used by route handlers via req.app.locals
app.locals.PORT = PORT;
app.locals.VERSION = VERSION;
app.locals.STARTED = STARTED;
app.locals.network = network;

// Security headers + HTTP → HTTPS redirect for external requests
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  if (req.secure || isPrivateNetwork(req)) return next();
  if (req.method === 'GET' && (req.path === '/ca.crt' || req.path.startsWith('/docs/'))) return next();
  const host = String(req.headers.host || '').replace(/:\d+$/, '');
  if (!tls || !/^[A-Za-z0-9.\-]+$/.test(host)) return res.status(403).type('text').send('Use the secure address shown on the admin laptop.');
  res.redirect(308, `https://${host}:${HTTPS_PORT}${req.originalUrl}`);
});

// ---- routes ----

app.use('/api/admin', adminRoutes);
app.use('/api/cabin', cabinRoutes);
app.use('/api/segments', segmentRoutes);
app.use('/api/recordings', recordingRoutes);
app.use('/api/settings', settingsRoutes);
app.use('/api', systemRoutes);

// CA certificate download (plain HTTP, before HTTPS is set up on a new Chromebook)
app.get('/ca.crt', (_req, res) => {
  if (!tls) return res.status(404).end();
  res.setHeader('Content-Type', 'application/x-x509-ca-cert');
  res.setHeader('Content-Disposition', 'attachment; filename="lqa-recorder-ca.crt"');
  res.sendFile(tls.caPath);
});

// First-time setup (private network only)
app.post('/api/setup', async (req, res) => {
  if (S.get().configured) return err(res, 409, 'LQA Recorder is already set up.');
  if (!isPrivateNetwork(req)) return err(res, 403, 'Run the setup on the admin laptop itself.');
  const b = req.body || {};
  const schoolName = String(b.schoolName || '').trim();
  const storagePath = String(b.storagePath || '').trim();
  if (!schoolName) return err(res, 400, 'Enter the name of the academy.');
  const problem = S.credentialsProblem(b.admin?.username, b.admin?.password);
  if (problem) return err(res, 400, problem);
  if (!/^[A-Za-z0-9]{4,20}$/.test(String(b.academyCode || ''))) return err(res, 400, 'The academy code needs 4 to 20 letters or digits.');
  const folder = await st.checkFolder(storagePath, { create: true });
  if (!folder.ok) return err(res, 400, 'Storage folder: ' + folder.error);
  const admin = S.newAdmin(b.admin);
  S.update((s) => {
    s.school.name = schoolName;
    s.admins = [admin];
    s.academyCode = S.hash(String(b.academyCode));
    if (b.backupPath) s.backup = { enabled: true, path: path.resolve(String(b.backupPath)) };
    s.configured = true;
  });
  st.setStorage(storagePath);
  st.log(`SETUP completed for "${schoolName}" — storage ${st.P.root}`);
  S.setSession(req, res, admin.id);
  res.json({ ok: true });
});

// Media file serving (recordings playback)
app.use('/media', (req, res, next) => {
  express.static(st.P.rec, {
    setHeaders: (r, p) => { if (/\.webm(\.part)?$/.test(p)) r.setHeader('Content-Type', 'video/webm'); },
  })(req, res, next);
});

// Docs: public guides are available to all devices; admin docs require private network
app.use('/docs', (req, res, next) => {
  return isPrivateNetwork(req) || PUBLIC_DOCS.has(req.path)
    ? next()
    : err(res, 403, ADMIN_HERE_ONLY);
}, express.static(path.join(S.APP_ROOT, 'docs')));

// Frontend SPA
app.use(express.static(DIST, {
  setHeaders: (res, p) => { if (p.endsWith('.html')) res.setHeader('Cache-Control', 'no-cache'); },
}));
app.get('/{*any}', (_req, res) => {
  res.setHeader('Cache-Control', 'no-cache');
  res.sendFile(path.join(DIST, 'index.html'));
});

// ---- error handler ----

app.use((e, req, res, _next) => {
  if (res.headersSent) return st.log(`ERROR after reply ${req.method} ${req.path}: ${e.message}`);
  if (e.type === 'entity.parse.failed') return err(res, 400, 'Invalid request.');
  if (e.type === 'entity.too.large') return err(res, 413, 'This piece is too large.');
  const sqlite = e.code === 'ERR_SQLITE_ERROR' ? e.errcode & 0xff : 0;
  if (e.code === 'ENOSPC' || sqlite === 13) {
    st.log(`DRIVE FULL ${req.method} ${req.path}`);
    return err(res, 507, DRIVE_FULL);
  }
  if (DRIVE_ERRORS.has(e.code) || sqlite === 10 || sqlite === 14) {
    if (sqlite || DEAD_DRIVE.has(e.code)) st.dropStorage('stopped answering'); else st.checkDrive();
    st.log(`STORAGE ERROR ${req.method} ${req.path}: ${e.code} ${e.message}`);
    return err(res, 503, DRIVE_MISSING);
  }
  st.log(`ERROR ${e.stack || e}`);
  err(res, 500, 'Server error: ' + e.message);
});

// ---- process guards ----

process.on('uncaughtException', (e) => { st.log(`UNCAUGHT ${e.stack || e}`); process.exit(1); });
process.on('unhandledRejection', (e) => st.log(`UNHANDLED ${e?.stack || e}`));

// ---- start servers ----

if (process.argv.includes('--check')) {
  console.log(`CHECK OK: LQA Recorder ${VERSION} on Node ${process.version}`);
  process.exit(0);
}

const httpServer = app.listen(PORT, '0.0.0.0', (e) => {
  if (e) return;
  const configured = S.get().configured;
  st.log(`LQA Recorder ${VERSION} ready${configured ? ` for "${S.get().school.name}"` : ' — open http://localhost:' + PORT + ' to set it up'}`);
  st.log(`  Storage folder : ${st.P.root}`);
  st.log(`  On this laptop : http://localhost:${PORT}`);
});
httpServer.on('error', (e) => { st.log(`Cannot start on port ${PORT}: ${e.message}`); process.exit(1); });

let httpsServer = null;
function startHttps() {
  httpsServer = https.createServer({ key: tls.key, cert: tls.cert }, app)
    .listen(HTTPS_PORT, '0.0.0.0', () => {
      for (const x of IPS) st.log(`  Devices        : https://${x}:${HTTPS_PORT}`);
    });
  httpsServer.on('error', (e) => st.log(`HTTPS port ${HTTPS_PORT} unavailable: ${e.message}`));
}
if (tls) startHttps();

// Certificate renewal and IP change detection (every 60 seconds)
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

// Background jobs: backup + trash cleanup
jobs.startJobs();

// Drive health check (every 5 seconds)
setInterval(() => st.watchDrive(), 5000);
