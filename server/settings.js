// Settings, administrator accounts and sign-in.
// Everything the academy configures lives in data/settings.json (next to the app,
// never on the recordings drive). Passwords and the academy code are stored hashed.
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

const DEFAULTS = () => ({
  version: 2,
  configured: false,
  school: { name: '' },
  storagePath: DEFAULT_STORAGE,
  admins: [],
  academyCode: '',      // hashed; typed once on each Chromebook with its cabin number
  codeVersion: 0,       // raised to make every Chromebook enter the code again
  recording: { quality: 'class' },
  backup: { enabled: false, path: '' },
  storageId: null,      // id written in the recordings folder (system_logs/drive-id), see store.js
  secret: crypto.randomBytes(32).toString('hex'),
});

// settings.json, or its previous version (settings.json.bak) if it is damaged.
// A damaged file never means "not configured": that would open the setup wizard again.
function load() {
  if (!fs.existsSync(FILE) && !fs.existsSync(FILE + '.bak')) return DEFAULTS(); // first start
  for (const f of [FILE, FILE + '.bak']) {
    try {
      const s = { ...DEFAULTS(), ...JSON.parse(fs.readFileSync(f, 'utf8')) };
      if (f !== FILE) console.error(`settings.json is damaged: using the previous version (${f}).`);
      return s;
    } catch { /* missing or damaged: try the next one */ }
  }
  console.error(`settings.json is damaged and no good copy exists. Restore it from EDUCATION_SERVER\\system_logs\\config_backup (see the Installation guide). The server will not start.`);
  process.exit(1);
}
let settings = load();

export const get = () => settings;

export function save() {
  // write to a temp file first: a power cut never leaves a half-written settings file
  const tmp = FILE + '.tmp';
  const fd = fs.openSync(tmp, 'w');
  try { fs.writeSync(fd, JSON.stringify(settings, null, 2)); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
  if (fs.existsSync(FILE)) fs.copyFileSync(FILE, FILE + '.bak'); // the previous version, in case this one is damaged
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
    recording: s.recording,
    backup: s.backup,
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

export const newId = () => crypto.randomBytes(6).toString('hex');

// ---- administrator accounts (setup, Settings → Administrators, RESET-ADMIN.bat) ----
export const MIN_PASSWORD = 8;
// The reason a username or password is refused, or '' when both are fine
export function credentialsProblem(username, password) {
  if (String(username || '').trim().length < 3) return 'The username needs at least 3 characters.';
  if (String(password || '').length < MIN_PASSWORD) return `The password needs at least ${MIN_PASSWORD} characters.`;
  return '';
}
export const cleanUsername = (u) => String(u || '').trim().toLowerCase();
export const newAdmin = ({ username, name, password }) => ({
  id: newId(), username: cleanUsername(username), name: String(name || username).trim(), hash: hash(password), createdAt: new Date().toISOString(),
});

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

const COOKIE = 'tl_admin';
const SESSION_MS = 12 * 3600e3; // the dashboard also signs out after 30 minutes without use

// sv = the account's session version: changing its password raises it, which ends every
// session made before.
export function endSessions(acc) { acc.sv = (acc.sv || 0) + 1; }

export function setSession(req, res, id) {
  const sv = settings.admins.find((x) => x.id === id)?.sv || 0;
  const token = sign({ k: 'admin', id, sv, exp: Date.now() + SESSION_MS });
  res.append('Set-Cookie', `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${SESSION_MS / 1000}${req.secure ? '; Secure' : ''}`);
}
export function clearSession(res) {
  res.append('Set-Cookie', `${COOKIE}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0`);
}

export function currentAdmin(req) {
  const p = unsign(cookies(req)[COOKIE]);
  const a = p?.k === 'admin' ? settings.admins.find((x) => x.id === p.id) : null;
  return a && (a.sv || 0) === (p.sv || 0) ? a : null;
}

// ---- brute-force protection for passwords and the academy code ----
const attempts = new Map(); // key -> { fails, until }
export function blocked(key) {
  const a = attempts.get(key);
  return a && a.until > Date.now() ? Math.ceil((a.until - Date.now()) / 1000) : 0;
}
// `after` wrong tries are allowed, then each one locks for 1, 2, … up to 10 minutes
export function failed(key, after = 5) {
  if (attempts.size > 10_000) for (const [k, v] of attempts) if (v.until < Date.now()) attempts.delete(k);
  const a = attempts.get(key) || { fails: 0, until: 0 };
  a.fails += 1;
  if (a.fails >= after) { a.until = Date.now() + 60_000 * Math.min(10, a.fails - after + 1); }
  attempts.set(key, a);
}
export const succeeded = (key) => attempts.delete(key);

// ---- cabins ----
// "3", "03", "cabin 3" → "Cabin_03" (folder name). 1 to 999. null if no number.
export function cabinName(input) {
  const n = Number(String(input ?? '').match(/\d+/)?.[0]);
  return Number.isInteger(n) && n >= 1 && n <= 999 ? 'Cabin_' + String(n).padStart(2, '0') : null;
}
export const cabinLabel = (cabin) => String(cabin).replace('_', ' ');

// A Chromebook enters its cabin number and the academy code once: it gets this token, kept in
// the browser and sent with every recording request. It does not expire; changing the academy
// code with "every Chromebook enters the new code" (codeVersion) ends all of them.
export const cabinToken = (cabin) => sign({ k: 'cab', c: cabin, v: settings.codeVersion || 0 });

// The cabin of a recording request (X-Upload-Token), or null
export function cabinFrom(req) {
  const p = unsign(req.headers['x-upload-token'], true);
  if (p?.k !== 'cab' || (p.v || 0) !== (settings.codeVersion || 0)) return null;
  return cabinName(p.c) === p.c ? p.c : null;
}
