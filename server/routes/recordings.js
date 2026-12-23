import { Router } from 'express';
import express from 'express';
import * as S from '../settings.js';
import * as st from '../store.js';
import { needAdmin, needStorage, err } from '../middleware/auth.js';

const DRIVE_MISSING = 'The recordings drive is not connected to the admin laptop. Your recording is kept on this device.';

const router = Router();
export default router;

const dateParam = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v)) ? v : '');

const liveView = (l) => ({
  cabin: l.cabin,
  path: 'recordings/' + l.relPath + '.part',
  file: l.relPath.split('/').pop(),
  bytes: l.bytes,
  startedAt: l.startedAt,
  secondsSinceLastChunk: Math.round((Date.now() - l.lastChunkAt) / 1000),
});

router.get('/', needAdmin, (req, res) => {
  const q = req.query;
  const limit = Math.max(1, Math.min(500, Number(q.limit) || 50));
  const offset = Math.max(0, Number(q.offset) || 0);
  const hidden = ['visible', 'all', 'only'].includes(q.hidden) ? q.hidden : 'visible';
  const watched = ['yes', 'no'].includes(q.watched) ? q.watched : '';
  res.json(st.listRecordings({ cabin: S.cabinName(q.cabin) || '', dateKey: dateParam(q.date), hidden, watched }, limit, offset));
});

router.get('/live', needAdmin, (_req, res) => {
  res.json(st.liveRecordings().map(liveView));
});

router.get('/storage', needAdmin, async (_req, res) => {
  const s = st.stats() || { count: 0, used: 0, cabins: 0, timedSec: 0, timedBytes: 0 };
  const disk = st.available ? await st.diskSpace(st.P.root) : null;
  res.json({
    root: st.P.root,
    used: s.used,
    count: s.count,
    cabins: s.cabins,
    freeOnDisk: disk?.free ?? null,
    capacity: disk?.total ?? null,
    recordedHours: s.timedSec / 3600,
    bytesPerHour: s.timedSec ? (s.timedBytes / s.timedSec) * 3600 : null,
    driveMissing: !st.available,
    indexing: st.indexing,
  });
});

router.get('/day', needAdmin, (req, res) => {
  const dateKey = dateParam(req.query.date) || st.todayKey();
  res.json({ date: dateKey, cabins: st.daySummary(dateKey) });
});

router.post('/rescan', needAdmin, needStorage, async (req, res) => {
  const r = await st.syncIndex(`requested by ${req.admin.username}`);
  res.json({ ok: true, ...r });
});

router.post('/hide', needAdmin, needStorage, async (req, res) => {
  const abs = st.resolveRecording(req.body?.path);
  if (!abs) return err(res, 404, 'not found');
  const hide = req.body?.hidden !== false;
  if (!(await st.setHidden(abs, hide))) return err(res, 404, 'not found');
  st.log(`${hide ? 'HIDE' : 'SHOW'} ${req.body.path} (by ${req.admin.username})`);
  res.json({ ok: true });
});

// Watched mark, shared by all admins. A recording still in progress cannot be marked.
router.post('/watched', needAdmin, needStorage, async (req, res) => {
  const abs = st.resolveRecording(req.body?.path);
  if (!abs) return err(res, 404, 'not found');
  if (st.liveRecordings().some((l) => st.partPath(l) === abs)) return err(res, 409, 'This file is being recorded right now.');
  const by = req.body?.watched === false ? null : (req.admin.name || req.admin.username);
  if (!(await st.setWatched(abs, by))) return err(res, 404, 'not found');
  res.json({ ok: true });
});

router.post('/delete', needAdmin, needStorage, async (req, res) => {
  const abs = st.resolveRecording(req.body?.path);
  if (!abs) return err(res, 404, 'not found');
  if (st.liveRecordings().some((l) => st.partPath(l) === abs)) return err(res, 409, 'This file is being recorded right now.');
  await st.moveToTrash(abs, `DELETE (by ${req.admin.username})`);
  res.json({ ok: true });
});

// Serve recording files for playback
router.use('/media', needAdmin, (req, res, next) => express.static(st.P.rec, {
  setHeaders: (r, p) => { if (/\.webm(\.part)?$/.test(p)) r.setHeader('Content-Type', 'video/webm'); },
})(req, res, next));
