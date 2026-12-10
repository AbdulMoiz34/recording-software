// Settings, accounts and sign-in for Taleem Lens.
// Everything the school configures lives in data/settings.json (next to the app,
// never on the recordings drive). Passwords and PIN codes are stored hashed.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

export const APP_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const DATA_DIR = path.resolve(process.env.TALEEM_DATA || path.join(APP_ROOT, 'data'));
const FILE = path.join(DATA_DIR, 'settings.json');
fs.mkdirSync(DATA_DIR, { recursive: true });

// only used before the setup wizard has run
export const DEFAULT_STORAGE = path.join(DATA_DIR, '..', 'EDUCATION_SERVER');
export const SETTINGS_FILE = FILE;

const DEFAULTS = () => ({
  version: 1,
  configured: false,
  school: { name: '' },
  storagePath: DEFAULT_STORAGE,
  admins: [],
  teachers: [],
  subjects: [],
  classes: [],
  recording: { segmentMinutes: 30, quality: 'standard' },
  retention: { days: 0, trashDays: 30 },
  backup: { enabled: false, path: '' },
  secret: crypto.randomBytes(32).toString('hex'),
});

let settings = DEFAULTS();
try {
  settings = { ...DEFAULTS(), ...JSON.parse(fs.readFileSync(FILE, 'utf8')) };
} catch { /* first start: not configured yet */ }

export const get = () => settings;

export function save() {
  // write to a temp file first: a power cut never leaves a half-written settings file
  const tmp = FILE + '.tmp';
  const fd = fs.openSync(tmp, 'w');
  try { fs.writeSync(fd, JSON.stringify(settings, null, 2)); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
  fs.renameSync(tmp, FILE);
}

export function update(fn) {
  fn(settings);
  save();
  return settings;
}

// What the admin screens may see (no hashes, no secret)
export function publicSettings() {
  const s = settings;
  return {
    configured: s.configured,
    school: s.school,
    storagePath: s.storagePath,
    subjects: s.subjects,
    classes: s.classes,
    recording: s.recording,
    retention: s.retention,
    backup: s.backup,
    teachers: s.teachers.map(({ id, name, active, createdAt }) => ({ id, name, active, createdAt })),
    admins: s.admins.map(({ id, username, name, createdAt }) => ({ id, username, name, createdAt })),
  };
}

// ---- hashing ----
export function hash(secret) {
  const salt = crypto.randomBytes(16).toString('hex');
  const h = crypto.scryptSync(String(secret), salt, 32).toString('hex');
  return `scrypt$${salt}$${h}`;
}
export function verify(secret, stored) {
  const [kind, salt, h] = String(stored || '').split('$');
  if (kind !== 'scrypt' || !salt || !h) return false;
  const a = Buffer.from(h, 'hex');
  const b = crypto.scryptSync(String(secret), salt, 32);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export const newPin = () => String(crypto.randomInt(0, 10000)).padStart(4, '0');
export const newId = () => crypto.randomBytes(6).toString('hex');

export function nextTeacherId() {
  const nums = settings.teachers.map((t) => Number(String(t.id).replace(/\D/g, '')) || 0);
  return 'Teacher_' + String((nums.length ? Math.max(...nums) : 0) + 1).padStart(3, '0');
}

// ---- signed sessions (stored in cookies) ----
function sign(payload) {
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto.createHmac('sha256', settings.secret).update(body).digest('base64url');
  return `${body}.${sig}`;
}
function unsign(token, allowExpired = false) {
  const [body, sig] = String(token || '').split('.');
  if (!body || !sig) return null;
  const want = crypto.createHmac('sha256', settings.secret).update(body).digest('base64url');
  if (sig.length !== want.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(want))) return null;
  try {
    const p = JSON.parse(Buffer.from(body, 'base64url').toString());
    if (p.exp > Date.now()) return p;
    return allowExpired ? { ...p, expired: true } : null;
  } catch { return null; }
}

function cookies(req) {
  const out = {};
  for (const part of String(req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

const COOKIE = { admin: 'tl_admin', teacher: 'tl_teacher' };
const DAYS = 86400e3;

export function setSession(req, res, kind, id) {
  const ttl = kind === 'admin' ? 1 * DAYS : 30 * DAYS;
  const token = sign({ k: kind, id, exp: Date.now() + ttl });
  const secure = req.secure ? '; Secure' : '';
  res.append('Set-Cookie', `${COOKIE[kind]}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${ttl / 1000}${secure}`);
}
export function clearSession(res, kind) {
  res.append('Set-Cookie', `${COOKIE[kind]}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0`);
}

export function currentAdmin(req) {
  const p = unsign(cookies(req)[COOKIE.admin]);
  return p?.k === 'admin' ? settings.admins.find((a) => a.id === p.id) || null : null;
}
export function currentTeacher(req) {
  const p = unsign(cookies(req)[COOKIE.teacher]);
  return p?.k === 'teacher' ? settings.teachers.find((t) => t.id === p.id && t.active) || null : null;
}

// ---- brute-force protection for passwords and PIN codes ----
const attempts = new Map(); // key -> { fails, until }
export function blocked(key) {
  const a = attempts.get(key);
  return a && a.until > Date.now() ? Math.ceil((a.until - Date.now()) / 1000) : 0;
}
export function failed(key) {
  const a = attempts.get(key) || { fails: 0, until: 0 };
  a.fails += 1;
  if (a.fails >= 5) { a.until = Date.now() + 60_000 * Math.min(10, a.fails - 4); }
  attempts.set(key, a);
}
export const succeeded = (key) => attempts.delete(key);

// ---- upload token: lets a Chromebook send a lesson's pieces later, whoever is signed in then ----
// Given at sign-in and kept with every queued piece. Pieces of Teacher A's interrupted lesson
// still go into Teacher A's file when Teacher B signs in on the same Chromebook.
export const uploadToken = (teacherId) => sign({ k: 'up', id: teacherId, exp: Date.now() + 30 * DAYS });

// Who is sending this recording request? The upload token wins over the session cookie.
export function uploader(req) {
  const token = req.headers['x-upload-token'];
  if (!token) return currentTeacher(req);
  const p = unsign(token, true);
  if (p?.k !== 'up') return null;
  // a teacher disabled after recording: their last pieces still arrive
  const t = settings.teachers.find((x) => x.id === p.id);
  if (!t) return null;
  // an expired token only counts if that same teacher is signed in again
  if (p.expired && currentTeacher(req)?.id !== t.id) return null;
  return t;
}
