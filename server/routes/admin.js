import { Router } from 'express';
import * as S from '../settings.js';
import * as st from '../store.js';
import { needAdmin, needLaptopAdmin, err } from '../middleware/auth.js';
import { isAdminLaptop, isPrivateNetwork } from '../middleware/network.js';

const ADMIN_HERE_ONLY = 'The administration is only available on the admin laptop or the same private network.';

const router = Router();
export default router;

// What the dashboard shows: Settings only on the admin laptop itself
const view = (req, a) => ({ id: a.id, username: a.username, name: a.name, canSettings: isAdminLaptop(req) });

router.post('/login', (req, res) => {
  if (!isPrivateNetwork(req)) {
    st.log(`ADMIN sign-in refused from ${req.socket.remoteAddress} (not on private network)`);
    return err(res, 403, ADMIN_HERE_ONLY);
  }
  const key = 'admin:' + req.socket.remoteAddress;
  const wait = S.blocked(key);
  if (wait) return err(res, 429, `Too many attempts. Try again in ${wait} seconds.`);

  const username = S.cleanUsername(req.body?.username);
  const a = S.get().admins.find((x) => x.username === username);
  if (!a || !S.verify(req.body?.password, a.hash)) {
    S.failed(key);
    st.log(`ADMIN sign-in failed for "${username}"`);
    return err(res, 401, 'Wrong username or password.');
  }
  S.succeeded(key);
  S.setSession(req, res, a.id);
  st.log(`ADMIN sign-in: ${a.username}`);
  res.json({ ok: true, admin: view(req, a) });
});

router.post('/logout', (_req, res) => {
  S.clearSession(res);
  res.json({ ok: true });
});

router.get('/me', needAdmin, (req, res) => {
  res.json(view(req, req.admin));
});

router.post('/', needLaptopAdmin, (req, res) => {
  const b = req.body || {};
  const problem = S.credentialsProblem(b.username, b.password);
  if (problem) return err(res, 400, problem);
  const a = S.newAdmin(b);
  if (S.get().admins.some((x) => x.username === a.username)) return err(res, 409, 'This username already exists.');
  S.update((s) => s.admins.push(a));
  st.log(`ADMIN added: ${a.username} by ${req.admin.username}`);
  res.json({ ok: true });
});

router.put('/:id/password', needLaptopAdmin, (req, res) => {
  const a = S.get().admins.find((x) => x.id === req.params.id);
  if (!a) return err(res, 404, 'not found');
  const problem = S.credentialsProblem(a.username, req.body?.password);
  if (problem) return err(res, 400, problem);
  S.update(() => { a.hash = S.hash(req.body.password); S.endSessions(a); });
  if (a.id === req.admin.id) S.setSession(req, res, a.id);
  st.log(`ADMIN password changed: ${a.username} by ${req.admin.username}`);
  res.json({ ok: true });
});

router.delete('/:id', needLaptopAdmin, (req, res) => {
  const a = S.get().admins.find((x) => x.id === req.params.id);
  if (!a) return err(res, 404, 'not found');
  if (a.id === req.admin.id) return err(res, 400, 'You cannot delete your own account.');
  S.update((s) => { s.admins = s.admins.filter((x) => x.id !== a.id); });
  st.log(`ADMIN removed: ${a.username} by ${req.admin.username}`);
  res.json({ ok: true });
});
