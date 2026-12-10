// The recordings folder (EDUCATION_SERVER) and everything inside it.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import * as S from './settings.js';

export const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July',
  'August', 'September', 'October', 'November', 'December'];
export const toPosix = (p) => p.split(path.sep).join('/');
export const safe = (v) => String(v || '').trim().replace(/[^A-Za-z0-9_\-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 60) || 'Unknown';
export const pad = (n, w = 2) => String(n).padStart(w, '0');

// ---- folder layout (follows the storage folder chosen in the settings) ----
export let P = null;
export function paths(root = S.get().storagePath) {
  const r = path.resolve(root);
  return {
    root: r,
    rec: path.join(r, 'recordings'),
    backups: path.join(r, 'backups'),
    logs: path.join(r, 'system_logs'),
    trash: path.join(r, 'trash'),
  };
}

export function log(msg) {
  const line = `[${new Date().toISOString()}] ${msg}\n`;
  process.stdout.write(line);
  if (P) fs.appendFile(path.join(P.logs, 'server.log'), line, () => {});
}

// ---- writes that survive a power cut ----
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// Windows may hold a file for a moment (antivirus, indexing, backup): retry a rename a few times
export async function renameRetry(from, to) {
  for (let i = 0; ; i++) {
    try { return await fsp.rename(from, to); } catch (e) {
      if (i >= 8 || !['EPERM', 'EBUSY', 'EACCES'].includes(e.code)) throw e;
      await sleep(50 * (i + 1));
    }
  }
}
// Temp file, flushed to the disk, then renamed: after a power cut the file is either
// the old version or the new one, never half-written.
export async function writeFileAtomic(file, data) {
  const tmp = `${file}.${process.pid}.tmp`;
  const fh = await fsp.open(tmp, 'w');
  try { await fh.writeFile(data); await fh.sync(); } finally { await fh.close(); }
  await renameRetry(tmp, file);
}
// Append a piece and flush it to the disk before the teacher's Chromebook is told "received"
async function appendDurable(file, buf) {
  const fh = await fsp.open(file, 'a');
  try { await fh.appendFile(buf); await fh.datasync(); } finally { await fh.close(); }
}
// Several requests may ask to save the same state file at once: one write at a time,
// and a caller always waits for a write that started after its own change.
function saver(name, snapshot) {
  let running = Promise.resolve();
  let queued = null;
  return () => {
    if (queued) return queued;
    queued = running.catch(() => {}).then(() => {
      queued = null;
      running = writeFileAtomic(path.join(P.logs, name), JSON.stringify(snapshot(), null, 1));
      return running;
    });
    return queued;
  };
}
// One request at a time per lesson: two copies of the same piece can never both be written
const locks = new Map();
async function withLock(id, fn) {
  const prev = locks.get(id) || Promise.resolve();
  let release;
  const mine = new Promise((r) => { release = r; });
  const chain = prev.then(() => mine);
  locks.set(id, chain);
  await prev;
  try { return await fn(); } finally { release(); if (locks.get(id) === chain) locks.delete(id); }
}

// ---- state kept on the drive, so a restart or a power cut resumes cleanly ----
export const segments = new Map(); // lessons receiving pieces
export const closed = new Map();   // finished lessons, kept 14 days so late pieces still reach their file
export let hidden = new Set();
export let available = false;      // the recordings drive is reachable
let lastTry = 0;

export const partPath = (s) => path.join(P.rec, s.rel, s.file + '.part');
export const finalPath = (s) => path.join(P.rec, s.rel, s.file);
const metaPath = (s) => path.join(P.rec, s.rel, s.file.replace(/\.webm$/, '.json'));
export const findSegment = (id) => segments.get(id) || closed.get(id) || null;

export const saveSegments = saver('active_segments.json', () => [...segments.values()]);
export const saveClosed = saver('closed_segments.json', () => [...closed.values()]);
export const saveHidden = saver('hidden.json', () => [...hidden]);

export function useStorage(root) {
  P = paths(root);
  segments.clear(); closed.clear(); hidden = new Set();
  lastTry = Date.now();
  try {
    // The recordings folder must already exist (made by the setup or the Storage settings).
    // Never re-create it: with the drive unplugged that would quietly record onto another disk.
    if (!fs.existsSync(P.root)) throw Object.assign(new Error('folder not found'), { code: 'ENOENT' });
    for (const d of [P.rec, P.backups, P.logs]) fs.mkdirSync(d, { recursive: true });
  } catch (e) {
    available = false;
    log(`RECORDINGS DRIVE NOT AVAILABLE (${P.root}): ${e.code || e.message}. Pieces wait on the Chromebooks until it is back.`);
    return;
  }
  available = true;
  const read = (name) => {
    try { return JSON.parse(fs.readFileSync(path.join(P.logs, name), 'utf8')); } catch (e) {
      if (e.code !== 'ENOENT') log(`WARNING ${name} could not be read (${e.message})`);
      return null;
    }
  };
  for (const s of read('active_segments.json') || []) segments.set(s.id, s);
  for (const s of read('closed_segments.json') || []) closed.set(s.id, s);
  hidden = new Set(read('hidden.json') || []);
  for (const s of [...segments.values()]) reconcile(s);
  if (segments.size) log(`Restored ${segments.size} unfinished file(s) after restart`);
}

// The drive was missing: try again (at most every 5 s) when a request needs it
export function retryStorage() {
  if (!available && Date.now() - lastTry > 5000) useStorage(S.get().storagePath);
  return available;
}

// After a power cut the file can hold a piece the server never confirmed (written, state not
// saved). The Chromebook still has that piece and sends it again, so cut the file back.
function reconcile(s) {
  const name = toPosix(path.join(s.rel, s.file));
  if (!fs.existsSync(partPath(s)) && fs.existsSync(finalPath(s))) {
    // power cut between "rename" and "save state": the lesson was already finished
    s.closedAt = s.closedAt || Date.now();
    segments.delete(s.id); closed.set(s.id, s);
    return;
  }
  try {
    const size = fs.statSync(partPath(s)).size;
    if (size > s.bytes) {
      fs.truncateSync(partPath(s), s.bytes);
      log(`RECOVERED ${name}: removed ${size - s.bytes} bytes of a piece that was not confirmed (it will be sent again)`);
    } else if (size < s.bytes) {
      log(`WARNING ${name}: the file is ${s.bytes - size} bytes shorter than recorded`);
    }
  } catch (e) { log(`WARNING ${name}: ${e.message}`); }
}

// Can this folder hold recordings? Checked without creating anything:
// the nearest existing parent folder must be writable. (create: true makes the folder.)
export async function checkFolder(dir, { create = false } = {}) {
  try {
    if (!dir || !path.isAbsolute(dir)) return { ok: false, error: 'Please enter a full path, for example E:\\EDUCATION_SERVER' };
    let base = path.resolve(dir);
    while (!fs.existsSync(base)) {
      const up = path.dirname(base);
      if (up === base) return { ok: false, error: 'This drive does not exist.' };
      base = up;
    }
    if (!fs.statSync(base).isDirectory()) return { ok: false, error: 'This path is a file, not a folder.' };
    const probe = path.join(base, `.taleem-write-test-${Date.now()}`);
    await fsp.writeFile(probe, 'ok');
    await fsp.unlink(probe);
    if (create) await fsp.mkdir(dir, { recursive: true });
    const st = await fsp.statfs(base);
    return { ok: true, free: st.bavail * st.bsize, total: st.blocks * st.bsize };
  } catch (e) {
    return { ok: false, error: e.code === 'ENOENT' ? 'This drive does not exist.' : e.code === 'EPERM' || e.code === 'EACCES' ? 'Windows refuses to write here.' : e.message };
  }
}

// Windows drives (C:, E:…) with their size, to choose the 1 TB drive
export async function listDrives() {
  const out = [];
  if (process.platform !== 'win32') return out;
  for (const letter of 'CDEFGHIJKLMNOPQRSTUVWXYZ') {
    const root = `${letter}:\\`;
    try {
      const st = await fsp.statfs(root);
      out.push({ path: root, total: st.blocks * st.bsize, free: st.bavail * st.bsize });
    } catch { /* no such drive */ }
  }
  return out;
}

// ---- segments (one 30-min file each) ----
// Add piece number `seq`. Pieces arrive in order; a piece already received is ignored.
export function addChunk(seg, seq, buf) {
  return withLock(seg.id, async () => {
    if (seq < seg.nextSeq) {
      await (seg.closedAt ? saveClosed() : saveSegments()); // make sure "received" is on the disk
      return { duplicate: true };
    }
    if (seq > seg.nextSeq) return { outOfOrder: true, expected: seg.nextSeq };
    await appendDurable(seg.closedAt ? finalPath(seg) : partPath(seg), buf);
    seg.nextSeq += 1;
    seg.bytes += buf.length;
    seg.lastChunkAt = Date.now();
    if (seg.closedAt) {
      // a late piece of a lesson closed automatically (Chromebook was offline a long time)
      await writeMeta(seg);
      await saveClosed();
    } else await saveSegments();
    return { bytes: seg.bytes };
  });
}

async function writeMeta(seg) {
  const meta = {
    teacherId: seg.teacherId, teacherName: seg.teacherName, subject: seg.subject, className: seg.className,
    sessionId: seg.sessionId, startedAt: seg.startedAt, endedAt: new Date(seg.lastChunkAt).toISOString(),
    durationSec: seg.durationSec != null ? seg.durationSec : Math.max(0, Math.round((seg.lastChunkAt - Date.parse(seg.startedAt)) / 1000)),
    bytes: seg.bytes, ...(seg.note ? { note: seg.note } : {}),
  };
  await writeFileAtomic(metaPath(seg), JSON.stringify(meta, null, 2));
}

// Close a lesson file: lesson_NNN.webm.part → lesson_NNN.webm + lesson_NNN.json.
// durationSec comes from the teacher's page; null = closed after an interruption.
// The lesson stays known for 14 days: pieces arriving later are still added to it.
export function finishSegment(seg, durationSec, reason = '') {
  return withLock(seg.id, async () => {
    const first = !seg.closedAt;
    if (first) {
      if (fs.existsSync(partPath(seg))) await renameRetry(partPath(seg), finalPath(seg));
      seg.closedAt = Date.now();
    }
    if (durationSec != null) { seg.durationSec = Math.round(durationSec); seg.note = ''; seg.byTeacher = true; }
    else if (!seg.byTeacher) seg.note = reason;
    await writeMeta(seg);
    closed.set(seg.id, seg);
    await saveClosed();
    if (segments.delete(seg.id)) await saveSegments();
    if (first) log(`SAVED ${toPosix(path.join(seg.rel, seg.file))} (${(seg.bytes / 1e6).toFixed(1)} MB)${seg.note ? ' — ' + seg.note : ''}`);
    return toPosix(path.join('recordings', seg.rel, seg.file));
  });
}

// A piece the server cannot place (unknown lesson, other teacher): never thrown away,
// kept in system_logs/orphan_pieces/<lesson id>/ so it can be recovered by hand.
export async function saveOrphan(segmentId, seq, buf, teacherId, why) {
  const dir = path.join(P.logs, 'orphan_pieces', safe(segmentId));
  await fsp.mkdir(dir, { recursive: true });
  const info = path.join(dir, 'info.json');
  if (!fs.existsSync(info)) {
    await writeFileAtomic(info, JSON.stringify({ segmentId, teacherId, why, firstPieceAt: new Date().toISOString() }, null, 2));
    log(`ORPHAN pieces of lesson ${segmentId} from ${teacherId} (${why}): kept in system_logs/orphan_pieces`);
  }
  await writeFileAtomic(path.join(dir, `${String(seq).padStart(6, '0')}.piece`), buf);
}

// Forget closed lessons after 14 days
export async function pruneClosed(maxAgeMs = 14 * 86400e3) {
  let n = 0;
  for (const [id, s] of closed) if (Date.now() - Math.max(s.closedAt, s.lastChunkAt) > maxAgeMs) { closed.delete(id); n++; }
  if (n) await saveClosed();
}

export async function walk(dir, test = (n) => /\.webm(\.part)?$/.test(n)) {
  const out = [];
  let entries = [];
  try { entries = await fsp.readdir(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...(await walk(p, test)));
    else if (test(e.name)) out.push(p);
  }
  return out;
}

export const isLive = (seg) => seg && Date.now() - seg.lastChunkAt < 60_000;

export async function listRecordings() {
  const files = await walk(P.rec);
  const active = new Map([...segments.values()].map((s) => [path.join(P.rec, s.rel, s.file + '.part'), s]));
  const teachers = S.get().teachers;
  const items = [];
  for (const f of files) {
    const rel = toPosix(path.relative(P.rec, f));
    const parts = rel.split('/');
    if (parts.length !== 7) continue; // not in the year/month/teacher/subject/class/date tree
    const [year, month, teacherId, subject, className, date, file] = parts;
    let st;
    try { st = await fsp.stat(f); } catch { continue; }
    const seg = active.get(f);
    // a lesson closed before any piece arrived: kept (its pieces may still come), not listed
    if (st.size === 0 && !seg) continue;
    let meta = {};
    if (f.endsWith('.webm')) {
      try { meta = JSON.parse(await fsp.readFile(f.replace(/\.webm$/, '.json'), 'utf8')); } catch {}
    }
    items.push({
      path: 'recordings/' + rel,
      url: '/media/' + rel.split('/').map(encodeURIComponent).join('/'),
      year, month, teacherId,
      teacherName: meta.teacherName || seg?.teacherName || teachers.find((t) => t.id === teacherId)?.name || teacherId,
      subject: meta.subject || seg?.subject || subject.replace(/_/g, ' '),
      className: meta.className || seg?.className || className.replace(/_/g, ' '),
      date, file: file.replace('.part', ''),
      bytes: st.size, durationSec: meta.durationSec || null,
      startedAt: meta.startedAt || seg?.startedAt || st.birthtime.toISOString(),
      status: f.endsWith('.part') ? (isLive(seg) ? 'recording' : 'incomplete') : 'saved',
      note: meta.note || '',
      hidden: hidden.has(rel.replace(/\.part$/, '')),
    });
  }
  items.sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  return items;
}

// "recordings/…/lesson_001.webm(.part)" → absolute path, only inside the recordings folder
export function resolveRecording(p) {
  const abs = path.resolve(P.root, String(p || ''));
  if (!abs.startsWith(P.rec + path.sep) || !/\.webm(\.part)?$/.test(abs) || !fs.existsSync(abs)) return null;
  return abs;
}

// Delete = move the video and its metadata to the trash folder
export async function moveToTrash(abs, why = 'DELETE') {
  const rel = path.relative(P.rec, abs);
  let dest = path.join(P.trash, rel);
  if (fs.existsSync(dest)) dest = dest.replace(/(\.webm(\.part)?)$/, `_deleted-${Date.now()}$1`);
  await fsp.mkdir(path.dirname(dest), { recursive: true });
  await renameRetry(abs, dest);
  const meta = abs.replace(/\.webm(\.part)?$/, '.json');
  if (fs.existsSync(meta)) await fsp.rename(meta, dest.replace(/\.webm(\.part)?$/, '.json'));
  for (const [id, s] of segments) if (partPath(s) === abs) segments.delete(id);
  for (const [id, s] of closed) if (finalPath(s) === abs) closed.delete(id);
  await saveSegments();
  await saveClosed();
  hidden.delete(toPosix(rel).replace(/\.part$/, ''));
  await saveHidden();
  log(`${why} ${toPosix(rel)} → trash`);
}
