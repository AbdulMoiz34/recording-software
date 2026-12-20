import { Router } from 'express';
import path from 'node:path';
import * as S from '../settings.js';
import * as st from '../store.js';
import * as jobs from '../jobs.js';
import { needLaptopAdmin, setupOrAdmin, err } from '../middleware/auth.js';

const BAD_CODE = 'The academy code needs 4 to 20 letters or digits.';
const validCode = (c) => /^[A-Za-z0-9]{4,20}$/.test(String(c || ''));

const router = Router();
export default router;

router.get('/', needLaptopAdmin, (_req, res) => {
  res.json(S.publicSettings());
});

router.get('/drives', setupOrAdmin, async (_req, res) => {
  res.json({ drives: await st.listDrives(), current: S.get().storagePath });
});

router.post('/check-folder', setupOrAdmin, async (req, res) => {
  res.json(await st.checkFolder(String(req.body?.path || '').trim()));
});

router.put('/general', needLaptopAdmin, (req, res) => {
  const b = req.body || {};
  S.update((s) => {
    if (b.schoolName != null && String(b.schoolName).trim()) s.school.name = String(b.schoolName).trim();
    if (['class', 'smooth'].includes(b.recording?.quality)) s.recording.quality = b.recording.quality;
  });
  st.log(`SETTINGS updated by ${req.admin.username}`);
  res.json(S.publicSettings());
});

router.put('/academy-code', needLaptopAdmin, (req, res) => {
  if (!validCode(req.body?.code)) return err(res, 400, BAD_CODE);
  S.update((s) => {
    s.academyCode = S.hash(String(req.body.code));
    if (req.body.disconnect) s.codeVersion = (s.codeVersion || 0) + 1;
  });
  st.log(`ACADEMY CODE changed by ${req.admin.username}${req.body.disconnect ? ' — every device must enter it again' : ''}`);
  res.json({ ok: true });
});

router.put('/storage', needLaptopAdmin, async (req, res) => {
  const target = String(req.body?.path || '').trim();
  if (st.liveRecordings().length) return err(res, 409, 'A cabin is recording. Change the folder when nobody is recording.');
  const check = await st.checkFolder(target, { create: true });
  if (!check.ok) return err(res, 400, check.error);
  const before = st.P.root;
  st.setStorage(target);
  st.log(`STORAGE changed from ${before} to ${st.P.root} by ${req.admin.username}`);
  res.json(S.publicSettings());
});

router.put('/backup', needLaptopAdmin, async (req, res) => {
  const enabled = !!req.body?.enabled;
  const p = String(req.body?.path || '').trim();
  if (enabled) {
    const check = await st.checkFolder(p, { create: true });
    if (!check.ok) return err(res, 400, check.error);
    if (st.isInside(p, st.P.root)) return err(res, 400, jobs.BACKUP_INSIDE);
  }
  S.update((s) => { s.backup = { enabled, path: enabled ? path.resolve(p) : s.backup.path }; });
  st.log(`BACKUP ${enabled ? 'enabled → ' + p : 'disabled'} by ${req.admin.username}`);
  if (enabled) jobs.runBackup();
  res.json(S.publicSettings());
});

router.post('/backup/run', needLaptopAdmin, async (_req, res) => {
  res.json(await jobs.runBackup());
});
