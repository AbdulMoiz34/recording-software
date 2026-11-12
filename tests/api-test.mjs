// End-to-end API test: node tests/api-test.mjs
// Starts a throw-away server (own data + storage folders), runs the whole flow, stops it.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'taleem-test-'));
const PORT = 4100 + Math.floor(Math.random() * 300);
const B = `http://localhost:${PORT}`;

// TL_SERVER=…/release/TaleemLens-x/app/server/index.js tests the packaged version
const SERVER = process.env.TL_SERVER || path.join(ROOT, 'server', 'index.js');
console.log('Testing ' + SERVER + ' with Node ' + process.version);
const srv = spawn(process.execPath, [SERVER], {
  env: { ...process.env, TALEEM_DATA: path.join(TMP, 'data'), PORT: String(PORT), HTTPS_PORT: String(PORT + 400) },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let out = '';
srv.stdout.on('data', (d) => { out += d; });
srv.stderr.on('data', (d) => { out += d; });

let pass = 0, fail = 0;
const ok = (cond, label) => { if (cond) { pass++; console.log('  ok   ' + label); } else { fail++; console.log('  FAIL ' + label); } };

function client() {
  let cookie = '';
  return async (method, url, body, raw) => {
    const r = await fetch(B + url, {
      method, headers: { ...(raw ? { 'Content-Type': 'application/octet-stream' } : body ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { cookie } : {}) },
      body: raw || (body ? JSON.stringify(body) : undefined),
    });
    const set = r.headers.getSetCookie?.() || [];
    for (const c of set) {
      const [kv] = c.split(';');
      const [k] = kv.split('=');
      const rest = cookie.split('; ').filter((x) => x && !x.startsWith(k + '='));
      cookie = [...rest, kv].filter((x) => !x.endsWith('=')).join('; ');
    }
    let data = null;
    try { data = await r.json(); } catch {}
    return { status: r.status, data };
  };
}

async function waitUp() {
  for (let i = 0; i < 50; i++) {
    try { await fetch(B + '/api/status'); return; } catch { await new Promise((r) => setTimeout(r, 200)); }
  }
  throw new Error('server did not start:\n' + out);
}

try {
  await waitUp();
  const admin = client(), teacher = client(), stranger = client();
  const STORE = path.join(TMP, 'STORE'), BACKUP = path.join(TMP, 'BACKUP');

  console.log('Setup');
  let r = await stranger('GET', '/api/status');
  ok(r.data.configured === false, 'not configured at first start');
  r = await stranger('POST', '/api/check-folder', { path: STORE });
  ok(r.data.ok === true, 'storage folder check works before setup');
  r = await admin('POST', '/api/setup', { schoolName: 'Test School', admin: { name: 'Isaac', username: 'Admin', password: 'short' }, storagePath: STORE, subjects: ['Mathematics'], classes: ['Class 6A'], teachers: [] });
  ok(r.status === 400, 'weak password refused');
  r = await admin('POST', '/api/setup', { schoolName: 'Test School', admin: { name: 'Isaac', username: 'Admin', password: 'secret12' }, storagePath: STORE, subjects: ['Mathematics', 'Computer Science'], classes: ['Class 6A'], teachers: ['Ayesha Khan', 'Bilal Ahmed'] });
  ok(r.status === 200 && r.data.teachers.length === 2 && /^\d{4}$/.test(r.data.teachers[0].pin), 'setup creates teachers with 4-digit codes');
  const pins = r.data.teachers;
  r = await stranger('POST', '/api/setup', { schoolName: 'Hack' });
  ok(r.status === 409, 'setup cannot be run twice');
  r = await stranger('GET', '/api/drives');
  ok(r.status === 401, 'drives list needs admin after setup');
  r = await admin('GET', '/api/admin/me');
  ok(r.data?.username === 'admin', 'admin signed in after setup');

  console.log('Teacher sign-in and recording');
  r = await teacher('POST', '/api/segments', { segmentId: 's1', subject: 'Mathematics', className: 'Class 6A' });
  ok(r.status === 401, 'recording needs a teacher code');
  r = await teacher('POST', '/api/teacher/login', { teacherId: pins[0].id, pin: pins[0].pin === '0000' ? '1111' : '0000' });
  ok(r.status === 401, 'wrong code refused');
  r = await teacher('POST', '/api/teacher/login', { teacherId: pins[0].id, pin: pins[0].pin });
  ok(r.status === 200, 'right code accepted');
  r = await teacher('POST', '/api/segments', { segmentId: 's1', sessionId: 'x', subject: 'Computer Science', className: 'Class 6A', startedAt: Date.now() });
  ok(r.status === 200 && r.data.path.includes('/Teacher_001/Computer_Science/Class_6A/'), 'file goes into the teacher/subject/class tree');
  const chunk = Buffer.alloc(50_000, 7);
  r = await teacher('POST', '/api/segments/s1/chunks/0', null, chunk);
  ok(r.status === 200, 'first piece stored');
  r = await teacher('POST', '/api/segments/s1/chunks/0', null, chunk);
  ok(r.data?.duplicate === true, 'resent piece ignored (no duplicate data)');
  r = await teacher('POST', '/api/segments/s1/chunks/1', null, chunk);
  r = await admin('GET', '/api/live');
  ok(r.data.length === 1 && r.data[0].teacherName === 'Ayesha Khan', 'admin sees the live recording');
  r = await teacher('POST', '/api/segments/s1/finish', { durationSec: 12 });
  ok(r.status === 200 && r.data.path.endsWith('lesson_001.webm'), 'file saved as lesson_001.webm');
  const saved = path.join(STORE, r.data.path);
  ok(fs.existsSync(saved) && fs.statSync(saved).size === 100_000, 'file on disk has exactly the 2 pieces');

  console.log('Admin dashboard');
  r = await teacher('GET', '/api/recordings');
  ok(r.status === 401, 'teachers cannot list recordings');
  r = await admin('GET', '/api/recordings');
  ok(r.data.length === 1 && r.data[0].subject === 'Computer Science', 'admin lists the recording');
  const rec = r.data[0];
  const media = await fetch(B + rec.url);
  ok(media.status === 401, 'videos are protected without admin sign-in');
  r = await admin('POST', '/api/recordings/hide', { path: rec.path, hidden: true });
  r = await admin('GET', '/api/recordings');
  ok(r.data[0].hidden === true, 'hide works');
  r = await admin('POST', '/api/recordings/delete', { path: 'recordings/../../data/settings.json' });
  ok(r.status === 404, 'cannot delete outside the recordings folder');

  console.log('Settings');
  r = await admin('POST', '/api/teachers', { name: 'Fatima Malik' });
  ok(r.data.id === 'Teacher_003' && /^\d{4}$/.test(r.data.pin), 'add a teacher, get a code');
  r = await admin('POST', `/api/teachers/${pins[1].id}/reset-pin`);
  const newPin = r.data.pin;
  r = await client()('POST', '/api/teacher/login', { teacherId: pins[1].id, pin: pins[1].pin });
  ok(r.status === 401 || pins[1].pin === newPin, 'old code stops working after reset');
  r = await admin('PUT', `/api/teachers/${pins[1].id}`, { active: false });
  r = await stranger('GET', '/api/public');
  ok(!r.data.teachers.some((t) => t.id === pins[1].id), 'disabled teacher hidden from sign-in');
  r = await admin('POST', '/api/admins', { name: 'Deputy', username: 'deputy', password: 'deputy123' });
  ok(r.status === 200, 'add a second administrator');
  const deputy = client();
  r = await deputy('POST', '/api/admin/login', { username: 'Deputy', password: 'deputy123' });
  ok(r.status === 200, 'second administrator can sign in');
  r = await admin('PUT', '/api/settings/general', { subjects: ['Mathematics', 'Urdu'], classes: ['Class 6A', 'Class 7B'], recording: { segmentMinutes: 15, quality: 'economy' }, retention: { days: 90, trashDays: 30 } });
  ok(r.data.recording.segmentMinutes === 15 && r.data.subjects.includes('Urdu'), 'general settings saved');
  r = await admin('PUT', '/api/settings/backup', { enabled: true, path: BACKUP });
  ok(r.status === 200, 'backup enabled');
  r = await admin('POST', '/api/backup/run');
  ok(r.data.error === '' && fs.existsSync(path.join(BACKUP, 'recordings', path.relative(path.join(STORE, 'recordings'), saved))), 'backup copies the lesson');
  r = await admin('PUT', '/api/settings/backup', { enabled: true, path: path.join(STORE, 'inside') });
  ok(r.status === 400, 'backup inside the recordings folder refused');
  r = await admin('GET', '/api/system');
  ok(r.data.version && r.data.storage.path === STORE, 'system status');
  r = await admin('GET', '/api/settings');
  ok(!JSON.stringify(r.data).includes('scrypt') && !JSON.stringify(r.data).includes('secret'), 'settings never expose hashes or secret');

  console.log('Brute force');
  const bf = client();
  for (let i = 0; i < 5; i++) await bf('POST', '/api/admin/login', { username: 'admin', password: 'nope' + i });
  r = await bf('POST', '/api/admin/login', { username: 'admin', password: 'secret12' });
  ok(r.status === 429, 'sign-in locked after 5 wrong passwords');

  r = await admin('POST', '/api/recordings/delete', { path: rec.path });
  ok(r.status === 200 && fs.existsSync(path.join(STORE, 'trash')), 'delete moves to trash');
} catch (e) {
  fail++;
  console.log('CRASH', e);
} finally {
  srv.kill();
  console.log(`\n${pass} passed, ${fail} failed`);
  if (fail) console.log('\nServer output:\n' + out);
  fs.rmSync(TMP, { recursive: true, force: true });
  process.exit(fail ? 1 : 0);
}
