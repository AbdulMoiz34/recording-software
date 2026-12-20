import { Router } from 'express';
import os from 'node:os';
import * as S from '../settings.js';
import * as st from '../store.js';
import * as jobs from '../jobs.js';
import { needAdmin, needLaptopAdmin } from '../middleware/auth.js';
import { isPrivateNetwork } from '../middleware/network.js';

const router = Router();
export default router;

// Network info is set by index.js and injected via router.locals
router.get('/network', needAdmin, (req, res) => {
  res.json(req.app.locals.network());
});

router.get('/system', needLaptopAdmin, async (req, res) => {
  const disk = st.available ? await st.diskSpace(st.P.root) : null;
  const s = st.stats();
  res.json({
    version: req.app.locals.VERSION,
    hostname: os.hostname(),
    uptimeSec: Math.round((Date.now() - req.app.locals.STARTED) / 1000),
    storage: { path: st.P.root, connected: st.available, ...disk },
    backup: { ...S.get().backup, ...jobs.status.backup },
    trash: { days: jobs.TRASH_DAYS, ...jobs.status.trash },
    network: req.app.locals.network(),
    lastRecording: s?.lastSaved || null,
    live: st.liveRecordings().length,
    index: { available: st.available, building: st.indexing, lastSync: st.lastSync() || null },
    dataFolder: S.DATA_DIR,
  });
});

// Public endpoint: Chromebooks fetch school name and recording quality before setup
router.get('/public', (_req, res) => {
  res.json({ schoolName: S.get().school.name, recording: S.get().recording });
});

// Status: tells the frontend which UI to render (admin vs recorder)
router.get('/status', (req, res) => {
  res.json({
    configured: S.get().configured,
    schoolName: S.get().school.name,
    version: req.app.locals.VERSION,
    admin: req.socket.localPort === req.app.locals.PORT,
  });
});

// Client-side error logging (rate-limited: 60 lines/min per IP)
const logBudget = new Map();
router.post('/client-log', (req, res) => {
  const ip = req.socket.remoteAddress || '?';
  const now = Date.now();
  const b = logBudget.get(ip);
  if (b && now - b.since < 60_000 && b.n >= 60) return res.status(429).json({ ok: false });
  if (!b || now - b.since >= 60_000) {
    if (logBudget.size > 1000) logBudget.clear();
    logBudget.set(ip, { since: now, n: 1 });
  } else {
    b.n++;
  }
  const flat = (v, n) => String(v).replace(/[\r\n]+/g, ' ').slice(0, n);
  const { level = 'info', msg = '', ua = '' } = req.body || {};
  st.appendLog('client.log', `${flat(level, 10).toUpperCase()} ${ip} ${flat(msg, 2000)}${level === 'error' ? ' | ' + flat(ua, 200) : ''}`);
  res.json({ ok: true });
});
