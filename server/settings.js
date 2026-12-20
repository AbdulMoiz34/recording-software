// Settings, administrator accounts and sign-in.
// Everything the academy configures lives in data/settings.json (next to the app,
// never on the recordings drive). Passwords and the academy code are stored hashed.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

export const APP_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const DATA_DIR = path.resolve(process.env.LQA_DATA || path.join(APP_ROOT, 'data'));
const FILE = path.join(DATA_DIR, 'settings.json');
fs.mkdirSync(DATA_DIR, { recursive: true });

export const DEFAULT_STORAGE = path.join(DATA_DIR, '..', 'EDUCATION_SERVER');

const DEFAULTS = () => ({
  version: 2,
  configured: false,
  school: { name: '' },
  storagePath: DEFAULT_STORAGE,
  admins: [],
  academyCode: '',
  codeVersion: 0,
  recording: { quality: 'class' },
  backup: { enabled: false, path: '' },
  storageId: null,
  secret: crypto.randomBytes(32).toString('hex'),
});

function load() {
  if (!fs.existsSync(FILE) && !fs.existsSync(FILE + '.bak')) return DEFAULTS();
  for (const f of [FILE, FILE + '.bak']) {
    try {
      const s = { ...DEFAULTS(), ...JSON.parse(fs.readFileSync(f, 'utf8')) };
      if (f !== FILE) console.error(`settings.json is damaged: using the previous version (${f}).`);
      return s;
    } catch { /* missing or damaged */ }
  }
  console.error(`settings.json is damaged and no good copy exists. Restore it from EDUCATION_SERVER\\system_logs\\config_backup (see the Installation guide). The server will not start.`);
  process.exit(1);
}
let settings = load();

export const get = () => settings;

export function save() {
  const tmp = FILE + '.tmp';
  const fd = fs.openSync(tmp, 'w');
  try { fs.writeSync(fd, JSON.stringify(settings, null, 2)); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
  if (fs.existsSync(FILE)) fs.copyFileSync(FILE, FILE + '.bak');
  fs.renameSync(tmp, FILE);
}

export function update(fn) {
  fn(settings);
  save();
  return settings;
}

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

export const MIN_PASSWORD = 8;
export function credentialsProblem(username, password) {
  if (String(username || '').trim().length < 3) return 'The username needs at least 3 characters.';
  if (String(password || '').length < MIN_PASSWORD) return `The password needs at least ${MIN_PASSWORD} characters.`;
  return '';
}
export const cleanUsername = (u) => String(u || '').trim().toLowerCase();
export const newAdmin = ({ username, name, password }) => ({
  id: newId(), username: cleanUsername(username), name: String(name || username).trim(), hash: hash(password), createdAt: new Date().toISOString(),
});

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
const SESSION_MS = 12 * 3600e3;

export function endSessions(acc) { acc.sv = (acc.sv || 0) + 1; }

export function setSession(req, res, id) {
  const sv = settings.admins.find((x) => x.id === id)?.sv || 0;
  const token = sign({ k: 'admin', id, sv, exp: Date.now() + SESSION_MS });
  // SameSite=Lax so the cookie is sent on same-origin requests from other
  // devices on the school network (HTTP). Strict would block it for any
  // device that is not the one that set it.
  res.append('Set-Cookie', `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_MS / 1000}${req.secure ? '; Secure' : ''}`);
}
export function clearSession(res) {
  res.append('Set-Cookie', `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`);
}

export function currentAdmin(req) {
  const p = unsign(cookies(req)[COOKIE]);
  const a = p?.k === 'admin' ? settings.admins.find((x) => x.id === p.id) : null;
  return a && (a.sv || 0) === (p.sv || 0) ? a : null;
}

const attempts = new Map();
export function blocked(key) {
  const a = attempts.get(key);
  return a && a.until > Date.now() ? Math.ceil((a.until - Date.now()) / 1000) : 0;
}

export function failed(key, after = 5) {
  if (attempts.size > 10_000) for (const [k, v] of attempts) if (v.until < Date.now()) attempts.delete(k);
  const a = attempts.get(key) || { fails: 0, until: 0 };
  a.fails += 1;
  if (a.fails >= after) { a.until = Date.now() + 60_000 * Math.min(10, a.fails - after + 1); }
  attempts.set(key, a);
}
export const succeeded = (key) => attempts.delete(key);

// ---- cabin identifiers ----
// A cabin identifier is a filesystem-safe string like "Cabin_08" or "Cabin_08_Morning".
// It is used as the folder name for recordings and embedded in the upload token.

// Strip unsafe characters and normalise spaces → underscores (max 60 chars)
export function sanitizeLabel(label) {
  return String(label || '')
    .trim()
    .replace(/[^\w\s-]/g, '')
    .replace(/\s+/g, '_')
    .replace(/-+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 60)
    || 'Unknown';
}

// Pull the cabin number (1-999) out of any user input
export function extractCabinNumber(input) {
  const match = String(input ?? '').match(/\d+/);
  if (!match) return null;
  const n = Number(match[0]);
  return (Number.isInteger(n) && n >= 1 && n <= 999) ? n : null;
}

// Turn user input into the unique folder identifier
// "08 (Morning)" → "Cabin_08_Morning",  "8" → "Cabin_08"
export function cabinIdentifier(input) {
  const num = extractCabinNumber(input);
  if (num === null) return null;
  const paddedNum = String(num).padStart(2, '0');
  const sanitized = sanitizeLabel(input);
  const numMatch = sanitized.match(/\d+/);
  if (!numMatch) return `Cabin_${paddedNum}`;
  const numIndex = numMatch.index + numMatch[0].length;
  const suffix = sanitized.slice(numIndex).replace(/^_+/, '');
  return suffix ? `Cabin_${paddedNum}_${suffix}` : `Cabin_${paddedNum}`;
}

// Human-readable label for display in the UI
// "Cabin_08_Morning" → "Cabin 08 (Morning)",  "Cabin_08" → "Cabin 08"
export function cabinLabel(input) {
  if (!input) return '';
  const str = String(input);
  if (str.startsWith('Cabin_')) {
    const parts = str.replace('Cabin_', '').split('_');
    const num = parts[0];
    const suffix = parts.slice(1).join(' ');
    return suffix ? `Cabin ${num} (${suffix})` : `Cabin ${num}`;
  }
  const num = extractCabinNumber(input);
  if (num === null) return str;
  const paddedNum = String(num).padStart(2, '0');
  const bracketMatch = str.match(/\(([^)]+)\)/);
  if (bracketMatch) return `Cabin ${paddedNum} (${bracketMatch[1].trim()})`;
  const afterNum = str.replace(/^\D*\d+\D*/, '').trim();
  if (afterNum) return `Cabin ${paddedNum} (${afterNum})`;
  return `Cabin ${paddedNum}`;
}

// Kept for backward compatibility — prefer cabinIdentifier()
export function cabinName(input) {
  if (String(input).startsWith('Cabin_')) return input;
  return cabinIdentifier(input);
}

// Signed upload token that carries the cabin identifier
export const cabinToken = (identifier) => sign({ k: 'cab', c: identifier, v: settings.codeVersion || 0 });

// Extract and validate the cabin identifier from an upload request's token header
export function cabinFrom(req) {
  const p = unsign(req.headers['x-upload-token'], true);
  if (p?.k !== 'cab' || (p.v || 0) !== (settings.codeVersion || 0)) return null;
  const identifier = p.c;
  if (!identifier || !String(identifier).startsWith('Cabin_')) return null;
  if (extractCabinNumber(identifier) === null) return null;
  return identifier;
}
