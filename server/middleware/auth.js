import * as S from '../settings.js';
import * as st from '../store.js';
import { isPrivateNetwork } from './network.js';

const ADMIN_HERE_ONLY = 'The administration is only available on the admin laptop or the same private network.';
const DRIVE_MISSING = 'The recordings drive is not connected to the admin laptop. Your recording is kept on this device.';
const SETUP_HERE_ONLY = 'Run the setup on the admin laptop itself.';

export const err = (res, code, msg) => res.status(code).json({ error: msg });

// Requires a valid admin session from the private network.
export function needAdmin(req, res, next) {
  if (!isPrivateNetwork(req)) return err(res, 403, ADMIN_HERE_ONLY);
  const a = S.currentAdmin(req);
  if (!a) return err(res, 401, 'Please sign in as administrator.');
  req.admin = a;
  next();
}

// Requires a valid cabin upload token.
export function needCabin(req, res, next) {
  const c = S.cabinFrom(req);
  if (!c) return err(res, 401, 'This device is not set up yet: enter the cabin number and the academy code.');
  req.cabin = c;
  next();
}

// Requires the recordings drive to be reachable.
export function needStorage(_req, res, next) {
  if (st.available || st.retryStorage()) return next();
  return err(res, 503, DRIVE_MISSING);
}

// Before setup: only the local machine. After setup: behaves like needAdmin.
export function setupOrAdmin(req, res, next) {
  if (!S.get().configured) return isPrivateNetwork(req) ? next() : err(res, 403, SETUP_HERE_ONLY);
  return needAdmin(req, res, next);
}
