// End-to-end API test: node tests/api-test.mjs
// Starts a throw-away server (own data + storage folders), runs the whole flow, stops it.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import https from 'node:https';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'taleem-test-'));
const PORT = 4100 + Math.floor(Math.random() * 300);
const B = `http://localhost:${PORT}`;

// TL_SERVER=…/release/TaleemLens-x/app/server/index.js tests the packaged version
const SERVER = process.env.TL_SERVER || path.join(ROOT, 'server', 'index.js');
console.log('Testing ' + SERVER + ' with Node ' + process.version);
let out = '';
let srv;
function startServer() {
  srv = spawn(process.execPath, [SERVER], {
    env: { ...process.env, TALEEM_DATA: path.join(TMP, 'data'), PORT: String(PORT), HTTPS_PORT: String(PORT + 400) },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  srv.stdout.on('data', (d) => { out += d; });
  srv.stderr.on('data', (d) => { out += d; });
}
startServer();
// Pulls the plug: no clean shutdown, like a power cut
async function powerCut() {
  const done = new Promise((r) => srv.once('exit', r));
  srv.kill('SIGKILL');
  await done;
  startServer();
  await waitUp();
}

let pass = 0, fail = 0;
const ok = (cond, label) => { if (cond) { pass++; console.log('  ok   ' + label); } else { fail++; console.log('  FAIL ' + label); } };

function client() {
  let cookie = '';
  return async (method, url, body, raw, extra = {}) => {
    let r;
    try {
      r = await fetch(B + url, {
        method, headers: { ...(raw ? { 'Content-Type': 'application/octet-stream' } : body ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { cookie } : {}), ...extra },
        body: raw || (body ? JSON.stringify(body) : undefined),
        signal: AbortSignal.timeout(10000), // a request that hangs is a failure, not a frozen test
      });
    } catch (e) { return { status: e.name === 'TimeoutError' ? 'no answer (hung)' : 'error', data: null }; }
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

// This machine's address on the network (requests from it are "from the network", not local)
const LAN = Object.values(os.networkInterfaces()).flat().find((i) => i && i.family === 'IPv4' && !i.internal)?.address;
function viaHttps(method, url, body) {
  return new Promise((resolve) => {
    const ca = fs.readFileSync(path.join(TMP, 'data', 'certs', 'ca.crt'));
    const rq = https.request(`https://${LAN}:${PORT + 400}${url}`, { method, ca, headers: body ? { 'Content-Type': 'application/json' } : {},
      // chain checked with the school CA; the name is not (a test machine's address may be outside the certificate)
      checkServerIdentity: () => undefined }, (res) => {
      let d = ''; res.on('data', (c) => { d += c; }); res.on('end', () => { let j = null; try { j = JSON.parse(d); } catch {} resolve({ status: res.statusCode, data: j }); });
    });
    rq.on('error', (e) => resolve({ status: 'error ' + e.message }));
    rq.end(body ? JSON.stringify(body) : undefined);
  });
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
  ok(r.status === 200 && (await fetch(B + '/api/status')).headers.get('x-frame-options') === 'DENY', 'security headers sent');
  if (LAN) {
    const h = await fetch(`http://${LAN}:${PORT}/api/status`, { redirect: 'manual' });
    ok(h.status === 308 && h.headers.get('location') === `https://${LAN}:${PORT + 400}/api/status`, 'plain HTTP from the network is sent to HTTPS');
    ok((await fetch(`http://${LAN}:${PORT}/ca.crt`)).status === 200, 'certificate still downloadable over HTTP from the network');
    r = await viaHttps('POST', '/api/setup', { schoolName: 'Hijack', admin: { username: 'evil', password: 'evilevil' }, storagePath: path.join(TMP, 'EVIL'), subjects: ['x'], classes: ['y'] });
    ok(r.status === 403, 'setup refused from the network (only on the admin laptop)');
  } else console.log('  (no private network address on this machine: network-access tests skipped)');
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
  ok(r.status === 200 && r.data.teacher.uploadToken, 'right code accepted, upload token given');
  const tokenA = r.data.teacher.uploadToken;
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
  ok(r.data.total === 1 && r.data.items[0].subject === 'Computer Science', 'admin lists the recording');
  const rec = r.data.items[0];
  const media = await fetch(B + rec.url);
  ok(media.status === 401, 'videos are protected without admin sign-in');
  r = await admin('POST', '/api/recordings/hide', { path: rec.path, hidden: true });
  r = await admin('GET', '/api/recordings');
  ok(r.data.total === 0 && r.data.hiddenCount === 1, 'hidden lesson left out of the list');
  r = await admin('GET', '/api/recordings?hidden=all');
  ok(r.data.items[0].hidden === true, 'hide works (shown with hidden=all)');
  r = await admin('POST', '/api/recordings/delete', { path: 'recordings/../../data/settings.json' });
  ok(r.status === 404, 'cannot delete outside the recordings folder');

  console.log('Critical fixes');
  const up = (tok) => ({ 'X-Upload-Token': tok });
  const lessonFile = (p) => path.join(STORE, p);
  // 1. a bad start time from a Chromebook no longer hangs the request
  r = await teacher('POST', '/api/segments', { segmentId: 'bad-time', subject: 'Mathematics', className: 'Class 6A', startedAt: 'garbage' });
  ok(r.status === 200 && r.data.path.includes(String(new Date().getFullYear())), 'invalid start time answered (server time used)');
  // 2. the same piece sent twice at once is written once
  r = await teacher('POST', '/api/segments', { segmentId: 'race', subject: 'Mathematics', className: 'Class 6A', startedAt: Date.now() });
  const racePath = r.data.path;
  const big = Buffer.alloc(2_000_000, 3);
  await Promise.all([teacher('POST', '/api/segments/race/chunks/0', null, big), teacher('POST', '/api/segments/race/chunks/0', null, big)]);
  ok(fs.statSync(lessonFile(racePath) + '.part').size === 2_000_000, 'same piece sent twice at once is written once');
  // 3. drive unplugged: a quick 503 (the Chromebook keeps the piece), then it works again
  fs.renameSync(path.join(STORE, 'recordings'), path.join(STORE, 'unplugged'));
  r = await teacher('POST', '/api/segments/race/chunks/1', null, Buffer.alloc(10, 1));
  ok(r.status === 503, 'drive unplugged: clear 503, no hanging request');
  fs.renameSync(path.join(STORE, 'unplugged'), path.join(STORE, 'recordings'));
  r = await teacher('POST', '/api/segments/race/chunks/1', null, Buffer.alloc(10, 1));
  ok(r.status === 200 && r.data.bytes === 2_000_010, 'drive back: the same piece is accepted');
  // 4. a lesson closed after an interruption still receives its late pieces
  r = await teacher('POST', '/api/segments', { segmentId: 'late', subject: 'Mathematics', className: 'Class 6A', startedAt: Date.now() });
  const latePath = r.data.path;
  await teacher('POST', '/api/segments/late/chunks/0', null, chunk);
  await teacher('POST', '/api/segments/late/finish', { durationSec: null }); // what the automatic close does
  r = await teacher('POST', '/api/segments/late/chunks/1', null, chunk);
  const lateMeta = JSON.parse(fs.readFileSync(lessonFile(latePath).replace(/\.webm$/, '.json'), 'utf8'));
  ok(r.status === 200 && fs.statSync(lessonFile(latePath)).size === 100_000 && lateMeta.bytes === 100_000, 'late piece added to the closed lesson (file and details)');
  r = await teacher('POST', '/api/segments/late/finish', { durationSec: 10 });
  ok(JSON.parse(fs.readFileSync(lessonFile(latePath).replace(/\.webm$/, '.json'), 'utf8')).durationSec === 10, 'teacher\'s own finish arriving later wins');
  // 4b. a lesson closed before any piece arrived is not listed, until its pieces come
  r = await teacher('POST', '/api/segments', { segmentId: 'empty', subject: 'Mathematics', className: 'Class 6A', startedAt: Date.now() });
  const emptyName = r.data.path.split('/').pop();
  await teacher('POST', '/api/segments/empty/finish', { durationSec: null });
  r = await admin('GET', '/api/recordings');
  ok(!r.data.items.some((x) => x.file === emptyName && x.path.includes('Mathematics')), 'empty closed lesson not listed');
  await teacher('POST', '/api/segments/empty/chunks/0', null, chunk);
  r = await admin('GET', '/api/recordings');
  ok(r.data.items.some((x) => x.file === emptyName && x.bytes === 50_000), 'listed once its first late piece arrives');
  // 5. a piece for an unknown lesson is kept, not thrown away
  r = await teacher('POST', '/api/segments/never-created/chunks/0', null, chunk);
  ok(r.data?.orphaned === true && fs.existsSync(path.join(STORE, 'system_logs', 'orphan_pieces', 'never-created', '000000.piece')), 'unknown lesson: piece kept in orphan_pieces');
  // 6. shared Chromebook: Teacher B signed in, Teacher A's waiting pieces still go to Teacher A
  const deviceB = client();
  const tokenB = (await deviceB('POST', '/api/teacher/login', { teacherId: pins[1].id, pin: pins[1].pin })).data.teacher.uploadToken;
  r = await deviceB('POST', '/api/segments', { segmentId: 'shared', subject: 'Mathematics', className: 'Class 6A', startedAt: Date.now() }, null, up(tokenA));
  ok(r.status === 200 && r.data.path.includes('/Teacher_001/'), 'shared Chromebook: A\'s lesson filed under A, not B');
  r = await deviceB('POST', '/api/segments/shared/chunks/0', null, chunk, up(tokenA));
  ok(r.status === 200 && r.data.bytes === 50_000, 'shared Chromebook: A\'s piece accepted with A\'s token');
  r = await deviceB('POST', '/api/segments/shared/chunks/1', null, chunk);
  ok(r.data?.orphaned === true, 'B\'s session alone cannot write into A\'s lesson (kept aside)');
  r = await client()('POST', '/api/segments/shared/chunks/1', null, chunk, up(tokenA));
  ok(r.status === 200, 'after A signed out, A\'s token still sends A\'s pieces');
  r = await client()('POST', '/api/segments/shared/chunks/2', null, chunk, up(tokenA.slice(0, -2) + 'xx'));
  ok(r.status === 401, 'forged token refused');
  // 7. power cut after a piece was written but before it was confirmed
  r = await teacher('POST', '/api/segments', { segmentId: 'power', subject: 'Mathematics', className: 'Class 6A', startedAt: Date.now() });
  const powerPart = lessonFile(r.data.path) + '.part';
  await teacher('POST', '/api/segments/power/chunks/0', null, chunk);
  fs.appendFileSync(powerPart, Buffer.alloc(7_000, 9)); // half-written next piece
  await powerCut();
  ok(fs.statSync(powerPart).size === 50_000, 'after a power cut the unconfirmed bytes are removed');
  r = await teacher('POST', '/api/segments/power/chunks/1', null, chunk);
  ok(r.status === 200 && fs.statSync(powerPart).size === 100_000, 'after a power cut the lesson continues');
  r = await teacher('POST', '/api/segments/late/chunks/2', null, chunk);
  ok(r.status === 200 && !r.data.orphaned, 'closed lessons are remembered after a restart');
  // client log: one line per message, limited per device
  await stranger('POST', '/api/client-log', { level: 'info', msg: 'hello\n[2026-01-01T00:00:00.000Z] ADMIN sign-in: forged' });
  const clog = fs.readFileSync(path.join(STORE, 'system_logs', 'client.log'), 'utf8');
  ok(!clog.split('\n').some((l) => l.startsWith('[2026-01-01')), 'client log: no forged lines');
  let last;
  for (let i = 0; i < 62; i++) last = await stranger('POST', '/api/client-log', { msg: 'x' });
  ok(last.status === 429, 'client log: limited to 60 lines a minute per device');
  // a Chromebook whose clock is 5 hours slow: the lesson is filed at the real time
  const slow = Date.now() - 5 * 3600e3;
  r = await teacher('POST', '/api/segments', { segmentId: 'skew', subject: 'Mathematics', className: 'Class 6A', startedAt: slow - 10 * 60e3 }, null, { 'X-Client-Time': String(slow) });
  const skewMeta = JSON.parse(fs.readFileSync(lessonFile(r.data.path).replace(/\.webm$/, '.json'), 'utf8'));
  ok(Math.abs(Date.parse(skewMeta.startedAt) - (Date.now() - 10 * 60e3)) < 60e3, 'wrong Chromebook clock corrected (start time and folder)');
  // 8. the laptop starts while the drive is unplugged: the server still starts, then picks the drive up
  srv.kill('SIGKILL'); await new Promise((res) => srv.once('exit', res));
  fs.renameSync(STORE, STORE + '-unplugged');
  startServer(); await waitUp();
  r = await teacher('POST', '/api/segments/power/chunks/2', null, chunk);
  ok(r.status === 503, 'started without the drive: server up, pieces wait (503)');
  fs.renameSync(STORE + '-unplugged', STORE);
  await new Promise((res) => setTimeout(res, 5200));
  r = await teacher('POST', '/api/segments/power/chunks/2', null, chunk);
  ok(r.status === 200 && r.data.bytes === 150_000, 'drive plugged in later: recording continues where it stopped');

  console.log('Settings');
  r = await admin('POST', '/api/teachers', { name: 'Fatima Malik' });
  ok(r.data.id === 'Teacher_003' && /^\d{4}$/.test(r.data.pin), 'add a teacher, get a code');
  r = await admin('POST', `/api/teachers/${pins[1].id}/reset-pin`);
  const newPin = r.data.pin;
  r = await client()('POST', '/api/teacher/login', { teacherId: pins[1].id, pin: pins[1].pin });
  ok(r.status === 401 || pins[1].pin === newPin, 'old code stops working after reset');
  r = await deviceB('GET', '/api/teacher/me');
  ok(r.status === 401, 'code reset signs the teacher out on every device');
  r = await client()('POST', '/api/segments', { segmentId: 'after-reset', subject: 'Mathematics', className: 'Class 6A' }, null, up(tokenB));
  ok(r.status === 401, 'upload token from before the reset refused');
  await deviceB('POST', '/api/teacher/login', { teacherId: pins[1].id, pin: newPin });
  r = await deviceB('POST', '/api/segments', { segmentId: 'after-reset', subject: 'Mathematics', className: 'Class 6A', startedAt: Date.now() }, null, up(tokenB));
  ok(r.status === 200 && r.data.path.includes('/Teacher_002/'), 'waiting pieces go again once that teacher signs in with the new code');
  r = await admin('PUT', `/api/teachers/${pins[1].id}`, { active: false });
  r = await stranger('GET', '/api/public');
  ok(!r.data.teachers.some((t) => t.id === pins[1].id), 'disabled teacher hidden from sign-in');
  r = await admin('POST', '/api/admins', { name: 'Deputy', username: 'deputy', password: 'deputy123' });
  ok(r.status === 200, 'add a second administrator');
  const deputy = client();
  r = await deputy('POST', '/api/admin/login', { username: 'Deputy', password: 'deputy123' });
  ok(r.status === 200, 'second administrator can sign in');
  const deputyId = (await admin('GET', '/api/settings')).data.admins.find((a) => a.username === 'deputy').id;
  const adminId = (await admin('GET', '/api/admin/me')).data.id;
  await admin('PUT', `/api/admins/${deputyId}/password`, { password: 'deputy456' });
  r = await deputy('GET', '/api/admin/me');
  ok(r.status === 401, 'password change signs that administrator out');
  await admin('PUT', `/api/admins/${adminId}/password`, { password: 'secret12' });
  r = await admin('GET', '/api/admin/me');
  ok(r.status === 200, 'changing your own password keeps you signed in here');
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

  console.log('Lesson index');
  const LOGS = path.join(STORE, 'system_logs');
  const waitIndexed = async () => { for (let i = 0; i < 100; i++) { const x = await admin('GET', '/api/storage'); if (x.status === 200 && !x.data.indexing) return; await new Promise((res) => setTimeout(res, 100)); } };
  for (const [id, subject] of [['ix1', 'Mathematics'], ['ix2', 'Urdu'], ['ix3', 'Urdu']]) {
    await teacher('POST', '/api/segments', { segmentId: id, subject, className: 'Class 7B', startedAt: Date.now() });
    await teacher('POST', `/api/segments/${id}/chunks/0`, null, chunk);
    await teacher('POST', `/api/segments/${id}/finish`, { durationSec: 30 });
  }
  r = await admin('GET', '/api/recordings?limit=2');
  const totalBefore = r.data.total;
  ok(r.data.items.length === 2 && totalBefore > 2, 'one page at a time (limit), total counted by the server');
  r = await admin('GET', '/api/recordings?limit=2&offset=2');
  ok(r.data.items.length === 2 || totalBefore === 3, 'next page (offset)');
  r = await admin('GET', '/api/recordings?subject=Urdu');
  ok(r.data.total === 2 && r.data.items.every((x) => x.subject === 'Urdu'), 'filter by subject');
  r = await admin('GET', '/api/recordings?q=ayesha&className=Class%207B');
  ok(r.data.total === 3 && r.data.facets.subjects.includes('Urdu'), 'search a teacher + filter by class; filter choices given');

  // Files changed by hand in File Explorer, then "Refresh"
  r = await admin('GET', '/api/recordings?subject=Mathematics&className=Class%207B');
  const ix1 = lessonFile(r.data.items[0].path);
  const copyDir = path.join(STORE, 'recordings', '2026', 'December', 'Teacher_001', 'Mathematics', 'Class_9C', '2026-12-01');
  fs.mkdirSync(copyDir, { recursive: true });
  fs.copyFileSync(ix1, path.join(copyDir, 'lesson_001.webm'));
  fs.copyFileSync(ix1.replace(/\.webm$/, '.json'), path.join(copyDir, 'lesson_001.json'));
  r = await admin('GET', '/api/recordings?subject=Urdu');
  const ix2 = lessonFile(r.data.items[0].path);
  fs.unlinkSync(ix2);
  r = await admin('POST', '/api/recordings/rescan');
  ok(r.data.added === 1 && r.data.removed === 1, 'Refresh: a file copied in by hand is added, a file deleted by hand removed');
  r = await admin('GET', '/api/recordings');
  ok(r.data.total === totalBefore && r.data.items.some((x) => x.className === 'Class 7B' && x.path.includes('Class_9C')), 'dashboard shows the change');

  // Index lost + version 1.x state files: rebuilt from the files, lessons continue
  r = await teacher('POST', '/api/segments', { segmentId: 'mig', subject: 'Mathematics', className: 'Class 6A', startedAt: Date.now() });
  const migPath = r.data.path;
  await teacher('POST', '/api/segments/mig/chunks/0', null, chunk);
  const migDirs = migPath.split('/').slice(1, -1);
  r = await admin('GET', '/api/recordings?hidden=all');
  const totalAll = r.data.total, hiddenBefore = r.data.items.filter((x) => x.hidden).length;
  const toHide = r.data.items.find((x) => !x.hidden && x.status === 'saved');
  srv.kill('SIGKILL'); await new Promise((res) => srv.once('exit', res));
  for (const f of fs.readdirSync(LOGS)) if (f.startsWith('index.db')) fs.rmSync(path.join(LOGS, f));
  fs.writeFileSync(path.join(LOGS, 'active_segments.json'), JSON.stringify([{ id: 'mig', rel: path.join(...migDirs), file: migPath.split('/').pop(), nextSeq: 1, bytes: 50_000, teacherId: 'Teacher_001', teacherName: 'Ayesha Khan', subject: 'Mathematics', className: 'Class 6A', startedAt: new Date().toISOString(), lastChunkAt: Date.now() }]));
  fs.writeFileSync(path.join(LOGS, 'hidden.json'), JSON.stringify([toHide.path.replace(/^recordings\//, '')]));
  startServer(); await waitUp(); await waitIndexed();
  r = await admin('GET', '/api/recordings?hidden=all');
  ok(r.data.total === totalAll, 'index deleted: every lesson found again from the files');
  ok(r.data.items.filter((x) => x.hidden).length === hiddenBefore + 1, 'hidden lessons kept (from the files) and imported (version 1.x)');
  r = await teacher('POST', '/api/segments/mig/chunks/1', null, chunk);
  ok(r.status === 200 && r.data.bytes === 100_000, 'lesson in progress (version 1.x state) continues after the upgrade');
  r = await teacher('POST', '/api/segments/late/chunks/3', null, chunk);
  ok(r.status === 200 && !r.data.orphaned, 'closed lesson rebuilt from its details still takes late pieces');
  ok(fs.existsSync(path.join(LOGS, 'active_segments.json.imported')) && fs.existsSync(path.join(LOGS, 'hidden.json.imported')), 'old state files kept as .imported');

  // Index damaged (power cut on a cheap USB enclosure): set aside, rebuilt
  srv.kill('SIGKILL'); await new Promise((res) => srv.once('exit', res));
  for (const f of fs.readdirSync(LOGS)) if (f.startsWith('index.db-')) fs.rmSync(path.join(LOGS, f));
  fs.writeFileSync(path.join(LOGS, 'index.db'), Buffer.alloc(8192, 0x5a));
  startServer(); await waitUp(); await waitIndexed();
  r = await admin('GET', '/api/recordings?hidden=all');
  ok(r.data.total === totalAll && fs.readdirSync(LOGS).some((f) => f.startsWith('index.db.broken-')), 'damaged index set aside and rebuilt');
  r = await admin('GET', '/api/system');
  ok(r.data.index?.available === true && r.data.index.lastSync > 0, 'system page shows the index');

  console.log('Brute force');
  const bf = client();
  for (let i = 0; i < 5; i++) await bf('POST', '/api/admin/login', { username: 'admin', password: 'nope' + i });
  r = await bf('POST', '/api/admin/login', { username: 'admin', password: 'secret12' });
  ok(r.status === 429, 'sign-in locked after 5 wrong passwords');

  r = await admin('POST', '/api/recordings/delete', { path: rec.path });
  ok(r.status === 200 && fs.existsSync(path.join(STORE, 'trash')), 'delete moves to trash');

  console.log('Damaged settings');
  const SETTINGS = path.join(TMP, 'data', 'settings.json');
  srv.kill('SIGKILL'); await new Promise((res) => srv.once('exit', res));
  fs.writeFileSync(SETTINGS, '{ damaged');
  startServer(); await waitUp();
  r = await stranger('GET', '/api/status');
  ok(r.data.configured === true, 'damaged settings.json: previous version used, setup wizard NOT reopened');
  srv.kill('SIGKILL'); await new Promise((res) => srv.once('exit', res));
  fs.writeFileSync(SETTINGS, '{ damaged'); fs.writeFileSync(SETTINGS + '.bak', '{ damaged too');
  startServer();
  const code = await new Promise((res) => srv.once('exit', res));
  ok(code === 1 && /damaged/.test(out), 'both damaged: the server refuses to start (never an open setup)');
} catch (e) {
  fail++;
  console.log('CRASH', e);
} finally {
  srv?.kill();
  console.log(`\n${pass} passed, ${fail} failed`);
  if (fail) console.log('\nServer output:\n' + out);
  fs.rmSync(TMP, { recursive: true, force: true });
  process.exit(fail ? 1 : 0);
}
