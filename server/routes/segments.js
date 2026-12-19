import { Router } from 'express';
import express from 'express';
import * as S from '../settings.js';
import * as st from '../store.js';
import { needCabin, needStorage, err } from '../middleware/auth.js';

const DRIVE_MISSING = 'The recordings drive is not connected to the admin laptop. Your recording is kept on this device.';
const DRIVE_FULL = 'The recordings drive is full. Your recording is kept on this device.';

const router = Router();
export default router;

export { DRIVE_MISSING, DRIVE_FULL };

// Create a new recording segment
router.post('/', needCabin, needStorage, async (req, res) => {
  const { segmentId, sessionId, startedAt } = req.body || {};
  if (!segmentId) return err(res, 400, 'missing fields');

  const known = st.findRecording(String(segmentId));
  if (known) return res.json({ segmentId, path: 'recordings/' + known.relPath, nextSeq: known.nextSeq });

  // Adjust for clock skew between Chromebook and admin laptop
  const sentAt = Number(req.headers['x-client-time']);
  const skew = Number.isFinite(sentAt) && Math.abs(Date.now() - sentAt) > 120_000 && Math.abs(Date.now() - sentAt) < 365 * 86400e3
    ? Date.now() - sentAt : 0;
  const when = (Number.isFinite(Number(startedAt)) ? Number(startedAt) : Date.parse(startedAt)) + skew;
  const plausible = Number.isFinite(when) && when > Date.now() - 30 * 86400e3 && when < Date.now() + 10 * 60e3;

  const l = await st.createRecording({ id: String(segmentId), sessionId, cabin: req.cabin, when: new Date(plausible ? when : Date.now()) });
  res.json({ segmentId, path: 'recordings/' + l.relPath, nextSeq: 0 });
});

// Upload a chunk of recording data
router.post('/:id/chunks/:seq', needCabin, needStorage, express.raw({ type: '*/*', limit: '100mb' }), async (req, res) => {
  const seq = Number(req.params.seq);
  if (!Number.isInteger(seq) || seq < 0) return err(res, 400, 'bad piece number');
  if (!Buffer.isBuffer(req.body) || !req.body.length) return err(res, 400, 'empty piece');

  const l = st.findRecording(req.params.id);
  const r = l && l.cabin === req.cabin ? await st.addChunk(l.id, seq, req.body) : { unknown: true };

  const why = !l ? 'unknown recording'
    : l.cabin !== req.cabin ? `recording belongs to ${l.cabin}`
    : r.unknown ? 'piece count unknown (index rebuilt)'
    : r.outOfOrder ? `piece ${r.expected} never arrived` : '';

  if (why) {
    await st.saveOrphan(req.params.id, seq, req.body, req.cabin, why);
    return res.json({ ok: true, orphaned: true });
  }
  res.json({ ok: true, ...r });
});

// Finalise a recording segment
router.post('/:id/finish', needCabin, needStorage, async (req, res) => {
  const l = st.findRecording(req.params.id);
  if (!l) return res.json({ ok: true, alreadyFinished: true });
  if (l.cabin !== req.cabin) {
    st.log(`IGNORED finish of ${req.params.id} sent by ${req.cabin}`);
    return res.json({ ok: true, ignored: true });
  }
  const d = req.body?.durationSec;
  res.json({
    ok: true,
    path: await st.finishRecording(l.id, d == null ? null : Number(d) || 0, d == null ? 'recovered after an interruption' : ''),
  });
});
