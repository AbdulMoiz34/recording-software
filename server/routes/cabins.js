import { Router } from 'express';
import * as S from '../settings.js';
import * as st from '../store.js';
import { needCabin, err } from '../middleware/auth.js';

const router = Router();
export default router;

router.post('/join', (req, res) => {
  const key = 'join:' + req.socket.remoteAddress;
  const all = 'join-all';
  const wait = Math.max(S.blocked(key), S.blocked(all));
  if (wait) return err(res, 429, `Too many wrong codes. Try again in ${wait} seconds.`);

  const userInput = String(req.body?.cabin || '').trim();
  if (!userInput) return err(res, 400, 'Enter the cabin number or label (e.g., 08 or 08 (Morning)).');

  const identifier = S.cabinIdentifier(userInput);
  if (!identifier) return err(res, 400, 'Invalid cabin number (must be 1-999).');

  if (!S.verify(String(req.body?.code || ''), S.get().academyCode)) {
    S.failed(key);
    S.failed(all, 30);
    return err(res, 401, 'Wrong academy code. Ask the administrator.');
  }

  S.succeeded(key);
  const label = S.cabinLabel(userInput);
  st.log(`CABIN set up: ${identifier} (label: "${label}") on ${req.socket.remoteAddress}`);
  res.json({ ok: true, cabin: identifier, label, token: S.cabinToken(identifier) });
});

router.get('/me', needCabin, (req, res) => {
  res.json({ cabin: req.cabin, label: S.cabinLabel(req.cabin) });
});
