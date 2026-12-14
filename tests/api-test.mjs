// End-to-end API test: node tests/api-test.mjs
// Starts a throw-away server (own data + storage folders), runs the whole flow, stops it.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import https from 'node:https';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'lqa-test-'));
const PORT = 4100 + Math.floor(Math.random() * 300);
const B = `http://localhost:${PORT}`;

// LQA_SERVER=…/release/LQARecorder-x/app/server/index.js tests the packaged version
const SERVER = process.env.LQA_SERVER || path.join(ROOT, 'server', 'index.js');
console.log('Testing ' + SERVER + ' with Node ' + process.version);
let out = '';
let srv;
function startServer() {
  srv = spawn(process.execPath, [SERVER], {
    env: { ...process.env, LQA_DATA: path.join(TMP, 'data'), PORT: String(PORT), HTTPS_PORT: String(PORT + 400) },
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
  const fn = async (method, url, body, raw, extra = {}) => {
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
  fn.cookie = () => cookie;
  return fn;
}

// This machine's address on the network (requests from it are "from the network", not local)
const LAN = Object.values(os.networkInterfaces()).flat().find((i) => i && i.family === 'IPv4' && !i.internal)?.address;
function viaHttps(method, url, body, headers = {}) {
  return new Promise((resolve) => {
    const ca = fs.readFileSync(path.join(TMP, 'data', 'certs', 'ca.crt'));
    const rq = https.request(`https://${LAN}:${PORT + 400}${url}`, { method, ca, headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...headers },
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
  const admin = client(), stranger = client();
  const STORE = path.join(TMP, 'STORE'), BACKUP = path.join(TMP, 'BACKUP'), LOGS = path.join(STORE, 'system_logs');
  const up = (tok) => ({ 'X-Upload-Token': tok });
  const file = (p) => path.join(STORE, p);
  const pad = (n) => String(n).padStart(2, '0');
  const today = new Date(), todayDir = `${pad(today.getDate())}-${pad(today.getMonth() + 1)}-${today.getFullYear()}`;
  const todayKey = `${today.getFullYear()}-${pad(today.getMonth() + 1)}-${pad(today.getDate())}`;
  const chunk = Buffer.alloc(50_000, 7);
  const kill = async () => { srv.kill('SIGKILL'); await new Promise((res) => srv.once('exit', res)); };
  const waitIndexed = async () => { for (let i = 0; i < 100; i++) { const x = await admin('GET', '/api/storage'); if (x.status === 200 && !x.data.indexing) return; await new Promise((res) => setTimeout(res, 100)); } };

  console.log('Setup');
  let r = await stranger('GET', '/api/status');
  ok(r.data.configured === false, 'not configured at first start');
  ok((await fetch(B + '/api/status')).headers.get('x-frame-options') === 'DENY', 'security headers sent');
  if (LAN) {
    const h = await fetch(`http://${LAN}:${PORT}/api/status`, { redirect: 'manual' });
    ok(h.status === 308 && h.headers.get('location') === `https://${LAN}:${PORT + 400}/api/status`, 'plain HTTP from the network is sent to HTTPS');
    ok((await fetch(`http://${LAN}:${PORT}/ca.crt`)).status === 200, 'certificate still downloadable over HTTP from the network');
    r = await viaHttps('POST', '/api/setup', { schoolName: 'Hijack', admin: { username: 'evil', password: 'evilevil' }, storagePath: path.join(TMP, 'EVIL'), academyCode: '9999' });
    ok(r.status === 403, 'setup refused from the network (only on the admin laptop)');
  } else console.log('  (no network address on this machine: network-access tests skipped)');
  r = await stranger('POST', '/api/check-folder', { path: STORE });
  ok(r.data.ok === true, 'storage folder check works before setup');
  const SETUP = { schoolName: 'Noor Academy', admin: { name: 'Owner', username: 'Admin', password: 'secret12' }, storagePath: STORE, academyCode: '4826' };
  r = await admin('POST', '/api/setup', { ...SETUP, admin: { ...SETUP.admin, password: 'short' } });
  ok(r.status === 400, 'weak password refused');
  r = await admin('POST', '/api/setup', { ...SETUP, academyCode: '12' });
  ok(r.status === 400, 'academy code too short refused');
  r = await admin('POST', '/api/setup', SETUP);
  ok(r.status === 200, 'setup done (academy, admin, drive, academy code)');
  r = await stranger('POST', '/api/setup', SETUP);
  ok(r.status === 409, 'setup cannot be run twice');
  r = await stranger('GET', '/api/drives');
  ok(r.status === 401, 'drives list needs admin after setup');
  r = await admin('GET', '/api/admin/me');
  ok(r.data?.username === 'admin', 'admin signed in after setup');

  console.log('Chromebook set up for a cabin');
  r = await stranger('POST', '/api/cabin/join', { cabin: '3', code: '0000' });
  ok(r.status === 401, 'wrong academy code refused');
  r = await stranger('POST', '/api/cabin/join', { cabin: 'abc', code: '4826' });
  ok(r.status === 400, 'cabin without a number refused');
  r = await stranger('POST', '/api/cabin/join', { cabin: '3', code: '4826' });
  ok(r.status === 200 && r.data.cabin === 'Cabin_03' && r.data.label === 'Cabin 03' && r.data.token, '"3" → Cabin_03, token given');
  const tok3 = r.data.token;
  r = await stranger('POST', '/api/cabin/join', { cabin: 'cabin 12', code: '4826' });
  ok(r.data.cabin === 'Cabin_12', '"cabin 12" → Cabin_12 (no duplicate folders from typing)');
  const tok12 = r.data.token;
  ok((await stranger('GET', '/api/cabin/me', null, null, up(tok3))).data?.cabin === 'Cabin_03', 'Chromebook remembers its cabin (token)');
  ok((await stranger('GET', '/api/cabin/me')).status === 401, 'no token: not set up');
  const cab3 = (method, url, body, raw, extra = {}) => stranger(method, url, body, raw, { ...up(tok3), ...extra });
  const cab12 = (method, url, body, raw, extra = {}) => stranger(method, url, body, raw, { ...up(tok12), ...extra });

  console.log('Recording');
  r = await stranger('POST', '/api/segments', { segmentId: 's1', startedAt: Date.now() });
  ok(r.status === 401, 'recording needs a set-up Chromebook');
  const t0 = Date.now();
  r = await cab3('POST', '/api/segments', { segmentId: 's1', sessionId: 'x', startedAt: t0 });
  ok(r.status === 200 && new RegExp(`^recordings/Cabin_03/${todayDir}/\\d{2}-\\d{2}-\\d{2}\\.webm$`).test(r.data.path), 'file: recordings/Cabin_03/DD-MM-YYYY/HH-MM-SS.webm');
  const s1Path = r.data.path;
  r = await cab3('POST', '/api/segments/s1/chunks/0', null, chunk);
  ok(r.status === 200, 'first piece stored');
  r = await cab3('POST', '/api/segments/s1/chunks/0', null, chunk);
  ok(r.data?.duplicate === true, 'resent piece ignored (no duplicate data)');
  await cab3('POST', '/api/segments/s1/chunks/1', null, chunk);
  r = await admin('GET', '/api/live');
  ok(r.data.length === 1 && r.data[0].cabin === 'Cabin_03', 'admin sees Cabin 03 recording now');
  r = await cab3('POST', '/api/segments/s1/finish', { durationSec: 12 });
  ok(r.status === 200 && r.data.path === s1Path && fs.statSync(file(s1Path)).size === 100_000, 'saved: file on disk has exactly the 2 pieces');
  r = await cab3('POST', '/api/segments', { segmentId: 's1b', startedAt: t0 });
  ok(r.data.path === s1Path.replace(/\.webm$/, '_2.webm'), 'two files started in the same second: _2');
  await cab3('POST', '/api/segments/s1b/chunks/0', null, chunk);
  r = await cab3('POST', '/api/segments/s1b/chunks/5', null, chunk);
  ok(r.status === 200 && r.data.orphaned && fs.existsSync(path.join(LOGS, 'orphan_pieces', 's1b', '000005.piece')) && fs.statSync(file(r.data.path || s1Path.replace(/\.webm$/, '_2.webm.part'))).size === 50_000,
    'a piece after a missing one is kept aside (the queue never blocks), the file is not damaged');
  await cab3('POST', '/api/segments/s1b/finish', { durationSec: 5 });
  ok(fs.readFileSync(path.join(STORE, 'system_logs', 'drive-id'), 'utf8').length > 10, 'the recordings folder carries its id (found again under another drive letter)');

  console.log('Dashboard');
  r = await cab3('GET', '/api/recordings');
  ok(r.status === 401, 'Chromebooks cannot list recordings');
  r = await admin('GET', '/api/recordings');
  ok(r.data.total === 2 && r.data.items[0].cabin === 'Cabin_03' && r.data.items[0].date === todayDir, 'admin lists the recordings (cabin, date)');
  const rec = r.data.items.find((x) => x.path === s1Path);
  ok(rec.time === s1Path.split('/').pop().slice(0, 8).replace(/-/g, ':'), 'time shown from the file name');
  ok((await fetch(B + rec.url)).status === 401, 'videos are protected without admin sign-in');
  r = await admin('GET', '/api/cabins/day');
  ok(r.data.date === todayKey && r.data.cabins.length === 1 && r.data.cabins[0].cabin === 'Cabin_03' && r.data.cabins[0].files === 2 && r.data.cabins[0].seconds === 17, 'today per cabin: files and time recorded');
  await admin('POST', '/api/recordings/hide', { path: rec.path, hidden: true });
  r = await admin('GET', '/api/recordings');
  ok(r.data.total === 1 && r.data.hiddenCount === 1, 'hidden recording left out of the list');
  r = await admin('GET', '/api/recordings?hidden=all');
  ok(r.data.items.some((x) => x.path === rec.path && x.hidden), 'hide works (shown with hidden=all)');
  r = await admin('POST', '/api/recordings/delete', { path: 'recordings/../../data/settings.json' });
  ok(r.status === 404, 'cannot delete outside the recordings folder');

  console.log('Reliability');
  r = await cab3('POST', '/api/segments', { segmentId: 'bad-time', startedAt: 'garbage' });
  ok(r.status === 200 && r.data.path.includes(todayDir), 'invalid start time answered (server time used)');
  r = await cab3('POST', '/api/segments', { segmentId: 'race', startedAt: Date.now() });
  const racePath = r.data.path, big = Buffer.alloc(2_000_000, 3);
  await Promise.all([cab3('POST', '/api/segments/race/chunks/0', null, big), cab3('POST', '/api/segments/race/chunks/0', null, big)]);
  ok(fs.statSync(file(racePath) + '.part').size === 2_000_000, 'same piece sent twice at once is written once');
  fs.renameSync(path.join(STORE, 'recordings'), path.join(STORE, 'unplugged'));
  r = await cab3('POST', '/api/segments/race/chunks/1', null, Buffer.alloc(10, 1));
  ok(r.status === 503, 'drive unplugged: clear 503, no hanging request');
  fs.renameSync(path.join(STORE, 'unplugged'), path.join(STORE, 'recordings'));
  r = await cab3('POST', '/api/segments/race/chunks/1', null, Buffer.alloc(10, 1));
  ok(r.status === 200 && r.data.bytes === 2_000_010, 'drive back: the same piece is accepted');
  r = await cab3('POST', '/api/segments', { segmentId: 'late', startedAt: Date.now() - 60e3 });
  const latePath = r.data.path;
  await cab3('POST', '/api/segments/late/chunks/0', null, chunk);
  await cab3('POST', '/api/segments/late/finish', { durationSec: null }); // what the automatic close does
  r = await cab3('POST', '/api/segments/late/chunks/1', null, chunk);
  const lateMeta = () => JSON.parse(fs.readFileSync(file(latePath).replace(/\.webm$/, '.json'), 'utf8'));
  ok(r.status === 200 && fs.statSync(file(latePath)).size === 100_000 && lateMeta().bytes === 100_000, 'late piece added to the closed file (file and details)');
  await cab3('POST', '/api/segments/late/finish', { durationSec: 10 });
  ok(lateMeta().durationSec === 10, "the Chromebook's own finish arriving later wins");
  r = await cab3('POST', '/api/segments', { segmentId: 'empty', startedAt: Date.now() - 120e3 });
  const emptyFile = r.data.path.split('/').pop();
  await cab3('POST', '/api/segments/empty/finish', { durationSec: null });
  ok(!(await admin('GET', '/api/recordings')).data.items.some((x) => x.file === emptyFile), 'empty file not listed');
  await cab3('POST', '/api/segments/empty/chunks/0', null, chunk);
  ok((await admin('GET', '/api/recordings')).data.items.some((x) => x.file === emptyFile && x.bytes === 50_000), 'listed once its first late piece arrives');
  r = await cab3('POST', '/api/segments/never-created/chunks/0', null, chunk);
  ok(r.data?.orphaned === true && fs.existsSync(path.join(LOGS, 'orphan_pieces', 'never-created', '000000.piece')), 'unknown recording: piece kept in orphan_pieces');
  r = await cab12('POST', '/api/segments/race/chunks/2', null, chunk);
  ok(r.data?.orphaned === true, "another cabin cannot write into Cabin 03's file (kept aside)");
  r = await stranger('POST', '/api/segments/race/chunks/2', null, chunk, up(tok3.slice(0, -2) + 'xx'));
  ok(r.status === 401, 'forged token refused');
  await stranger('POST', '/api/client-log', { level: 'info', msg: 'hello\n[2026-01-01T00:00:00.000Z] ADMIN sign-in: forged' });
  ok(!fs.readFileSync(path.join(LOGS, 'client.log'), 'utf8').split('\n').some((l) => l.startsWith('[2026-01-01')), 'client log: no forged lines');
  let last;
  for (let i = 0; i < 62; i++) last = await stranger('POST', '/api/client-log', { msg: 'x' });
  ok(last.status === 429, 'client log: limited to 60 lines a minute per device');
  const slow = Date.now() - 5 * 3600e3;
  r = await cab12('POST', '/api/segments', { segmentId: 'skew', startedAt: slow - 10 * 60e3 }, null, { 'X-Client-Time': String(slow) });
  const skewStart = Date.parse(JSON.parse(fs.readFileSync(file(r.data.path).replace(/\.webm$/, '.json'), 'utf8')).startedAt);
  const want = new Date(Date.now() - 10 * 60e3);
  ok(Math.abs(skewStart - want) < 60e3 && r.data.path.split('/').pop().startsWith(pad(new Date(skewStart).getHours())), 'Chromebook clock 5 h wrong: file named at the real time');
  // power cut after a piece was written but before it was confirmed
  r = await cab3('POST', '/api/segments', { segmentId: 'power', startedAt: Date.now() - 30e3 });
  const powerPart = file(r.data.path) + '.part';
  await cab3('POST', '/api/segments/power/chunks/0', null, chunk);
  fs.appendFileSync(powerPart, Buffer.alloc(7_000, 9)); // half-written next piece
  await powerCut();
  ok(fs.statSync(powerPart).size === 50_000, 'after a power cut the unconfirmed bytes are removed');
  r = await cab3('POST', '/api/segments/power/chunks/1', null, chunk);
  ok(r.status === 200 && fs.statSync(powerPart).size === 100_000, 'after a power cut the recording continues');
  r = await cab3('POST', '/api/segments/late/chunks/2', null, chunk);
  ok(r.status === 200 && !r.data.orphaned, 'closed files are remembered after a restart');
  // the laptop starts while the drive is unplugged
  await kill();
  fs.renameSync(STORE, STORE + '-unplugged');
  startServer(); await waitUp();
  r = await cab3('POST', '/api/segments/power/chunks/2', null, chunk);
  ok(r.status === 503, 'started without the drive: server up, pieces wait (503)');
  r = await admin('GET', '/api/storage');
  ok(r.status === 200 && r.data.driveMissing === true && r.data.root === STORE, 'dashboard: drive missing, shows the folder it looks for');
  r = await admin('POST', '/api/recordings/delete', { path: 'recordings/Cabin_03/x.webm' });
  ok(r.status === 503, 'delete and hide wait for the drive and its index (no half-done delete)');
  fs.mkdirSync(STORE); fs.mkdirSync(path.join(STORE, 'system_logs')); fs.writeFileSync(path.join(STORE, 'system_logs', 'drive-id'), 'another-drive');
  await new Promise((res) => setTimeout(res, 5600));
  r = await admin('GET', '/api/storage');
  ok(r.data.driveMissing === true, 'another drive with the same folder name is not used');
  ok((out.match(/RECORDINGS DRIVE NOT AVAILABLE/g) || []).length <= 3, 'a missing drive is logged when it changes, not every 5 seconds');
  fs.rmSync(STORE, { recursive: true });
  fs.renameSync(STORE + '-unplugged', STORE);
  await new Promise((res) => setTimeout(res, 5600));
  r = await admin('GET', '/api/storage');
  ok(r.status === 200 && r.data.driveMissing === false, 'drive plugged in later: the dashboard finds it by itself (no upload needed)');
  r = await cab3('POST', '/api/segments/power/chunks/2', null, chunk);
  ok(r.status === 200 && r.data.bytes === 150_000, 'drive plugged in later: recording continues where it stopped');

  console.log('Index');
  for (const [id, who] of [['ix1', cab12], ['ix2', cab12], ['ix3', cab3]]) {
    await who('POST', '/api/segments', { segmentId: id, startedAt: Date.now() - 90e3 });
    await who('POST', `/api/segments/${id}/chunks/0`, null, chunk);
    await who('POST', `/api/segments/${id}/finish`, { durationSec: 30 });
  }
  r = await admin('GET', '/api/recordings?limit=2');
  const totalBefore = r.data.total;
  ok(r.data.items.length === 2 && totalBefore > 2, 'one page at a time (limit), total counted by the server');
  r = await admin('GET', '/api/recordings?cabin=12');
  ok(r.data.total === 2 && r.data.items.every((x) => x.cabin === 'Cabin_12'), 'filter by cabin');
  r = await admin('GET', `/api/recordings?cabin=Cabin_12&date=${todayKey}`);
  ok(r.data.total === 2 && r.data.facets.cabins.join() === 'Cabin_03,Cabin_12' && r.data.facets.dates[0] === todayKey, 'filter by cabin and date; filter choices given');
  // files changed by hand in File Explorer, then "Refresh"
  const ix = (await admin('GET', '/api/recordings?cabin=12')).data.items;
  const copyDir = path.join(STORE, 'recordings', 'Cabin_07', '01-12-2026');
  fs.mkdirSync(copyDir, { recursive: true });
  fs.copyFileSync(file(ix[0].path), path.join(copyDir, '08-00-00.webm'));
  fs.unlinkSync(file(ix[1].path));
  r = await admin('POST', '/api/recordings/rescan');
  ok(r.data.added === 1 && r.data.removed === 1, 'Refresh: a file copied in by hand is added, a file deleted by hand removed');
  r = await admin('GET', '/api/recordings?cabin=7');
  ok(r.data.total === 1 && r.data.items[0].date === '01-12-2026' && r.data.items[0].time === '08:00:00', 'dashboard shows it (cabin, date and time from the folders)');
  // index lost: rebuilt from the files, recordings continue
  r = await admin('GET', '/api/recordings?hidden=all');
  const totalAll = r.data.total, hiddenBefore = r.data.items.filter((x) => x.hidden).length;
  await kill();
  for (const f of fs.readdirSync(LOGS)) if (f.startsWith('index.db')) fs.rmSync(path.join(LOGS, f));
  startServer(); await waitUp(); await waitIndexed();
  r = await admin('GET', '/api/recordings?hidden=all');
  ok(r.data.total === totalAll, 'index deleted: every recording found again from the files');
  ok(r.data.items.filter((x) => x.hidden).length === hiddenBefore, 'hidden recordings kept (from their details)');
  r = await cab3('POST', '/api/segments/late/chunks/3', null, chunk);
  ok(r.status === 200 && !r.data.orphaned, 'closed file rebuilt from its details still takes late pieces');

  // C1: an index rebuild WHILE a class is still recording must not drop the rest of the class
  r = await cab3('POST', '/api/segments', { segmentId: 'live-rebuild', startedAt: Date.now() - 20e3 });
  const lrPath = r.data.path;
  await cab3('POST', '/api/segments/live-rebuild/chunks/0', null, chunk);
  await cab3('POST', '/api/segments/live-rebuild/chunks/1', null, chunk);
  ok(fs.statSync(file(lrPath + '.part')).size === 100_000, 'C1: 2 pieces of the live class are on disk before the rebuild');
  await kill();
  for (const f of fs.readdirSync(LOGS)) if (f.startsWith('index.db')) fs.rmSync(path.join(LOGS, f));
  startServer(); await waitUp(); await waitIndexed();
  r = await cab3('POST', '/api/segments/live-rebuild/chunks/2', null, chunk);
  ok(r.status === 200 && !r.data.orphaned && r.data.bytes === 150_000, 'C1: index rebuilt mid-class — the Chromebook keeps writing to the same file (not orphaned)');
  ok(fs.statSync(file(lrPath + '.part')).size === 150_000, 'C1: the live file grew with the piece sent after the rebuild');
  r = await cab3('POST', '/api/segments/live-rebuild/finish', { durationSec: 20 });
  ok(fs.existsSync(file(lrPath)) && fs.statSync(file(lrPath)).size === 150_000, 'C1: the class is saved whole (all 3 pieces) after a mid-class rebuild');

  // C2: if the index write fails after the bytes are on disk, the piece is not duplicated on resend
  r = await cab3('POST', '/api/segments', { segmentId: 'idx-fail', startedAt: Date.now() - 10e3 });
  const ifPath = r.data.path;
  await cab3('POST', '/api/segments/idx-fail/chunks/0', null, chunk);
  ok(fs.statSync(file(ifPath + '.part')).size === 50_000, 'C2: one confirmed piece before the fault');
  const { DatabaseSync } = await import('node:sqlite');
  const lockDb = new DatabaseSync(path.join(LOGS, 'index.db'));
  lockDb.exec('PRAGMA busy_timeout = 2000; BEGIN EXCLUSIVE;'); // hold the index so the next index write fails
  r = await cab3('POST', '/api/segments/idx-fail/chunks/1', null, chunk);
  ok(r.status !== 200, 'C2: the piece is refused when the index cannot record it (not a false success)');
  ok(fs.statSync(file(ifPath + '.part')).size === 50_000, 'C2: the half-written piece is trimmed back (no torn bytes left in the file)');
  lockDb.exec('COMMIT'); lockDb.close();
  r = await cab3('POST', '/api/segments/idx-fail/chunks/1', null, chunk);
  ok(r.status === 200 && r.data.bytes === 100_000, 'C2: the resend of the same piece is accepted');
  r = await cab3('POST', '/api/segments/idx-fail/finish', { durationSec: 10 });
  ok(fs.existsSync(file(ifPath)) && fs.statSync(file(ifPath)).size === 100_000, 'C2: the saved file has each piece exactly once (no duplication)');
  // index damaged: set aside, rebuilt
  const totalNow = (await admin('GET', '/api/recordings?hidden=all')).data.total;
  await kill();
  for (const f of fs.readdirSync(LOGS)) if (f.startsWith('index.db-')) fs.rmSync(path.join(LOGS, f));
  fs.writeFileSync(path.join(LOGS, 'index.db'), Buffer.alloc(8192, 0x5a));
  startServer(); await waitUp(); await waitIndexed();
  r = await admin('GET', '/api/recordings?hidden=all');
  ok(r.data.total === totalNow && fs.readdirSync(LOGS).some((f) => f.startsWith('index.db.broken-')), 'damaged index set aside and rebuilt');

  console.log('Settings');
  r = await admin('PUT', '/api/settings/general', { schoolName: 'Noor Academy Karachi', recording: { quality: 'smooth' } });
  ok(r.data.school.name === 'Noor Academy Karachi' && r.data.recording.quality === 'smooth', 'academy name and quality saved');
  r = await stranger('GET', '/api/public');
  ok(r.data.recording.quality === 'smooth' && !('teachers' in r.data), 'recording page gets the quality');
  await admin('PUT', '/api/settings/academy-code', { code: '7391' });
  ok((await stranger('GET', '/api/cabin/me', null, null, up(tok3))).status === 200, 'new academy code: Chromebooks already set up keep working');
  ok((await stranger('POST', '/api/cabin/join', { cabin: '5', code: '4826' })).status === 401, 'old code no longer sets up a Chromebook');
  ok((await stranger('POST', '/api/cabin/join', { cabin: '5', code: '7391' })).status === 200, 'new code does');
  await admin('PUT', '/api/settings/academy-code', { code: '7391', disconnect: true });
  ok((await stranger('GET', '/api/cabin/me', null, null, up(tok3))).status === 401, '"every Chromebook enters the new code": old tokens refused');
  r = await stranger('POST', '/api/cabin/join', { cabin: '03', code: '7391' });
  const tok3b = r.data.token;
  r = await stranger('POST', '/api/segments/late/chunks/4', null, chunk, up(tok3b));
  ok(r.status === 200 && !r.data.orphaned, 'set up again for the same cabin: its waiting pieces still reach its files');
  r = await admin('POST', '/api/admins', { name: 'Deputy', username: 'deputy', password: 'deputy123' });
  ok(r.status === 200, 'add a second administrator');
  const deputy = client();
  r = await deputy('POST', '/api/admin/login', { username: 'Deputy', password: 'deputy123' });
  ok(r.status === 200, 'second administrator can sign in');
  const deputyId = (await admin('GET', '/api/settings')).data.admins.find((a) => a.username === 'deputy').id;
  const adminId = (await admin('GET', '/api/admin/me')).data.id;
  await admin('PUT', `/api/admins/${deputyId}/password`, { password: 'deputy456' });
  ok((await deputy('GET', '/api/admin/me')).status === 401, 'password change signs that administrator out');
  await admin('PUT', `/api/admins/${adminId}/password`, { password: 'secret12' });
  ok((await admin('GET', '/api/admin/me')).status === 200, 'changing your own password keeps you signed in here');
  ok((await admin('POST', '/api/admins', { name: 'X', username: 'seven', password: 'seven77' })).status === 400, 'administrator passwords need 8 characters');

  console.log('Administration only on the admin laptop');
  ok((await admin('GET', '/api/status')).data.admin === true, 'on the laptop: administration available');
  if (LAN) {
    const cookie = admin.cookie();
    r = await viaHttps('GET', '/api/status');
    ok(r.status === 200 && r.data.admin === false, 'from a Chromebook: the page shows the recorder only (admin: false)');
    r = await viaHttps('POST', '/api/admin/login', { username: 'admin', password: 'secret12' });
    ok(r.status === 403, 'admin sign-in refused from the network, even with the right password');
    r = await viaHttps('GET', '/api/recordings', null, { cookie });
    ok(r.status === 403, "a copied admin cookie is useless on another device (recordings list)");
    r = await viaHttps('GET', '/' + 'media/' + s1Path.replace(/^recordings\//, ''), null, { cookie });
    ok(r.status === 403, '…and cannot open a video');
    r = await viaHttps('GET', '/api/settings', null, { cookie });
    ok(r.status === 403, '…nor the settings');
    ok((await viaHttps('GET', '/docs/admin-guide.html')).status === 403 && (await viaHttps('GET', '/docs/teacher-guide.html')).status === 200, 'administration guides only on the laptop; teacher guide everywhere');
    r = await viaHttps('POST', '/api/cabin/join', { cabin: '4', code: '7391' });
    ok(r.status === 200, 'Chromebooks still set up and record from the network');
  } else console.log('  (no network address on this machine: network tests skipped)');

  r = await admin('PUT', '/api/settings/backup', { enabled: true, path: BACKUP });
  ok(r.status === 200, 'backup enabled');
  r = await admin('POST', '/api/backup/run');
  ok(r.data.error === '' && fs.existsSync(path.join(BACKUP, s1Path)), 'backup copies the recordings (same folders)');
  r = await admin('PUT', '/api/settings/backup', { enabled: true, path: path.join(STORE, 'inside') });
  ok(r.status === 400, 'backup inside the recordings folder refused');
  r = await admin('GET', '/api/system');
  ok(r.data.version && r.data.storage.path === STORE && r.data.trash.days === 30 && r.data.index.available && r.data.network.caFingerprint, 'system status');
  r = await admin('GET', '/api/settings');
  ok(!JSON.stringify(r.data).includes('scrypt') && !JSON.stringify(r.data).includes('secret') && !('teachers' in r.data), 'settings never expose hashes, codes or secret');

  console.log('Brute force');
  const bf = client();
  for (let i = 0; i < 5; i++) await bf('POST', '/api/admin/login', { username: 'admin', password: 'nope' + i });
  ok((await bf('POST', '/api/admin/login', { username: 'admin', password: 'secret12' })).status === 429, 'sign-in locked after 5 wrong passwords');
  for (let i = 0; i < 5; i++) await bf('POST', '/api/cabin/join', { cabin: '9', code: '000' + i });
  ok((await bf('POST', '/api/cabin/join', { cabin: '9', code: '7391' })).status === 429, 'academy code locked after 5 wrong tries from a device');

  r = await admin('POST', '/api/recordings/delete', { path: s1Path });
  const trashed = path.join(STORE, 'trash', s1Path.replace(/^recordings\//, ''));
  ok(r.status === 200 && fs.existsSync(trashed), 'delete moves to the trash folder');
  ok(Date.now() - fs.statSync(trashed).mtimeMs < 60_000, 'the trashed file is dated now: kept 30 days from the delete, on every drive type');

  console.log('Damaged settings');
  const SETTINGS = path.join(TMP, 'data', 'settings.json');
  await kill();
  fs.writeFileSync(SETTINGS, '{ damaged');
  startServer(); await waitUp();
  ok((await stranger('GET', '/api/status')).data.configured === true, 'damaged settings.json: previous version used, setup NOT reopened');
  await kill();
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
