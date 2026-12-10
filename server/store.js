// The recordings folder (EDUCATION_SERVER) and the lesson index.
// The videos and their lesson_NNN.json details are the truth. system_logs/index.db (SQLite)
// indexes them, so the dashboard never walks the whole drive; lost or damaged → rebuilt from the files.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import * as S from './settings.js';
import * as idx from './db.js';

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

// Logs on the drive (system_logs). Each file is kept under 10 MB: the older half goes to <name>.1.
const logSizes = new Map();
export function appendLog(name, msg) {
  if (!P) return;
  const file = path.join(P.logs, name);
  const line = `[${new Date().toISOString()}] ${msg}\n`;
  try {
    let size = logSizes.get(file) ?? (fs.existsSync(file) ? fs.statSync(file).size : 0);
    if (size > 10e6) { fs.renameSync(file, file + '.1'); size = 0; }
    fs.appendFileSync(file, line);
    logSizes.set(file, size + Buffer.byteLength(line));
  } catch { logSizes.delete(file); /* drive missing: the console log still has it */ }
}
export function log(msg) {
  process.stdout.write(`[${new Date().toISOString()}] ${msg}\n`);
  appendLog('server.log', msg);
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

// ---- the drive and its index ----
export let available = false; // the recordings drive is reachable and its index open
export let indexing = false;  // the index is being filled from the files (first start, rebuild)
let lastTry = 0;

const absOf = (relPath) => path.join(P.rec, ...relPath.split('/'));
export const partPath = (l) => absOf(l.relPath) + '.part';
export const finalPath = (l) => absOf(l.relPath);
const metaPath = (l) => absOf(l.relPath).replace(/\.webm$/, '.json');
const relOf = (abs) => toPosix(path.relative(P.rec, abs)).replace(/\.part$/, '');
export const isLive = (l) => !!l && l.status === 'open' && Date.now() - l.lastChunkAt < 60_000;

export function useStorage(root) {
  idx.close();
  P = paths(root);
  available = false;
  lastTry = Date.now();
  try {
    // The recordings folder must already exist (made by the setup or the Storage settings).
    // Never re-create it: with the drive unplugged that would quietly record onto another disk.
    if (!fs.existsSync(P.root)) throw Object.assign(new Error('folder not found'), { code: 'ENOENT' });
    for (const d of [P.rec, P.backups, P.logs]) fs.mkdirSync(d, { recursive: true });
  } catch (e) {
    log(`RECORDINGS DRIVE NOT AVAILABLE (${P.root}): ${e.code || e.message}. Pieces wait on the Chromebooks until it is back.`);
    return;
  }
  let fresh;
  try { fresh = idx.open(path.join(P.logs, 'index.db'), log); } catch (e) {
    log(`INDEX cannot be opened (${e.message}): recordings are paused until this is fixed.`);
    return;
  }
  available = true;
  if (fresh) importOldState();
  reconcileOpen();
  if (fresh) buildIndex();
}

// The drive was missing: try again (at most every 5 s) when a request needs it
export function retryStorage() {
  if (!available && Date.now() - lastTry > 5000) useStorage(S.get().storagePath);
  return available;
}
// A file operation failed: if the drive is gone, close the index until it is back
export function checkDrive() {
  if (available && P && !fs.existsSync(P.root)) {
    available = false;
    idx.close();
    log(`RECORDINGS DRIVE DISCONNECTED (${P.root})`);
  }
}

// Version 1.0/1.1 kept the lessons in progress in JSON files: import them once
function importOldState() {
  const read = (name) => {
    try { return JSON.parse(fs.readFileSync(path.join(P.logs, name), 'utf8')); } catch (e) {
      if (e.code !== 'ENOENT') log(`WARNING ${name} could not be read (${e.message})`);
      return null;
    }
  };
  const done = (name) => { try { fs.renameSync(path.join(P.logs, name), path.join(P.logs, name + '.imported')); } catch {} };
  let n = 0;
  for (const [name, status] of [['active_segments.json', 'open'], ['closed_segments.json', 'closed']]) {
    const list = read(name);
    if (!list) continue;
    for (const s of list) {
      const dirs = String(s.rel).split(/[\\/]/);
      const [year, month, teacherId, , , date] = dirs;
      n += idx.insert({
        relPath: [...dirs, s.file].join('/'), id: s.id, sessionId: s.sessionId, year, month, date, teacherId,
        teacherName: s.teacherName, subject: s.subject, className: s.className, startedAt: s.startedAt,
        lastChunkAt: s.lastChunkAt, closedAt: s.closedAt, durationSec: s.durationSec, byTeacher: s.byTeacher,
        note: s.note, bytes: s.bytes, nextSeq: s.nextSeq, status: s.closedAt ? 'closed' : status,
      }) ? 1 : 0;
    }
    done(name);
  }
  if (n) log(`INDEX imported ${n} lesson(s) from the version 1.x state files`);
}

// After a power cut the file can hold a piece the server never confirmed (written, index not
// updated). The Chromebook still has that piece and sends it again, so cut the file back.
function reconcileOpen() {
  for (const l of idx.openLessons()) {
    if (!fs.existsSync(partPath(l)) && fs.existsSync(finalPath(l))) {
      idx.markClosed(l.relPath, Date.now()); // power cut between "rename" and "update the index"
      continue;
    }
    try {
      const size = fs.statSync(partPath(l)).size;
      if (size > l.bytes) {
        fs.truncateSync(partPath(l), l.bytes);
        log(`RECOVERED ${l.relPath}: removed ${size - l.bytes} bytes of a piece that was not confirmed (it will be sent again)`);
      } else if (size < l.bytes) log(`WARNING ${l.relPath}: the file is ${l.bytes - size} bytes shorter than recorded`);
    } catch (e) { log(`WARNING ${l.relPath}: ${e.message}`); }
  }
}

async function buildIndex() {
  indexing = true;
  try {
    const r = await syncIndex('new index');
    // hidden lessons of version 1.x
    try {
      const file = path.join(P.logs, 'hidden.json');
      const list = JSON.parse(await fsp.readFile(file, 'utf8'));
      for (const rel of list) idx.setHidden(rel, true);
      await fsp.rename(file, file + '.imported');
    } catch {}
    if (r) idx.markBuilt();
  } catch (e) { log(`INDEX build failed: ${e.message}`); } finally { indexing = false; }
}

// Lesson details next to the video. Written at the start and kept up to date, so a rebuilt
// index knows each file (teacher, Chromebook id, pieces received) even without the database.
async function writeMeta(l) {
  const meta = {
    teacherId: l.teacherId, teacherName: l.teacherName, subject: l.subject, className: l.className,
    sessionId: l.sessionId, segmentId: l.id, startedAt: l.startedAt, endedAt: new Date(l.lastChunkAt).toISOString(),
    durationSec: l.durationSec != null ? l.durationSec : Math.max(0, Math.round((l.lastChunkAt - Date.parse(l.startedAt)) / 1000)),
    bytes: l.bytes, pieces: l.nextSeq, ...(l.note ? { note: l.note } : {}), ...(l.hidden ? { hidden: true } : {}),
  };
  await writeFileAtomic(metaPath(l), JSON.stringify(meta, null, 2));
}

// ---- lessons (one 30-min file each) ----
export const findLesson = (id) => (id == null ? null : idx.bySegment(id));

export async function createLesson({ id, sessionId, teacher, subject, className, when }) {
  const date = `${when.getFullYear()}-${pad(when.getMonth() + 1)}-${pad(when.getDate())}`;
  const dirs = [String(when.getFullYear()), MONTHS[when.getMonth()], safe(teacher.id), safe(subject), safe(className), date];
  const dir = path.join(P.rec, ...dirs);
  await fsp.mkdir(dir, { recursive: true });
  const nums = [...(await fsp.readdir(dir)), ...(await fsp.readdir(path.join(P.trash, ...dirs)).catch(() => []))]
    .filter((f) => /^lesson_\d+/.test(f)).map((f) => Number(f.match(/\d+/)[0]));
  let n = (nums.length ? Math.max(...nums) : 0) + 1;
  let file;
  // 'wx' = create only if new: two lessons started at the same moment never share a file
  for (;; n++) {
    file = `lesson_${pad(n, 3)}.webm`;
    if (fs.existsSync(path.join(dir, file))) continue;
    try { await fsp.writeFile(path.join(dir, file + '.part'), '', { flag: 'wx' }); break; } catch (e) { if (e.code !== 'EEXIST') throw e; }
  }
  const l = {
    relPath: [...dirs, file].join('/'), id, sessionId, year: dirs[0], month: dirs[1], date, teacherId: teacher.id,
    teacherName: teacher.name, subject, className, startedAt: when.toISOString(), lastChunkAt: Date.now(),
    bytes: 0, nextSeq: 0, status: 'open',
  };
  idx.insert(l);
  await writeMeta(l);
  log(`START ${teacher.name} · ${subject} · ${className} → ${l.relPath}`);
  return l;
}

// Add piece number `seq`. Pieces arrive in order; a piece already received is ignored.
export function addChunk(id, seq, buf) {
  return withLock(id, async () => {
    const l = idx.bySegment(id);
    if (!l || l.nextSeq == null || l.status === 'stray') return { unknown: true };
    if (seq < l.nextSeq) return { duplicate: true };
    if (seq > l.nextSeq) return { outOfOrder: true, expected: l.nextSeq };
    await appendDurable(l.status === 'closed' ? finalPath(l) : partPath(l), buf);
    // on the disk first, then in the index, then "received" to the Chromebook
    idx.addPiece(id, buf.length, Date.now());
    // a late piece of a lesson closed automatically (Chromebook offline a long time)
    if (l.status === 'closed') await writeMeta(idx.bySegment(id));
    return { bytes: l.bytes + buf.length };
  });
}

// Close a lesson file: lesson_NNN.webm.part → lesson_NNN.webm (+ lesson_NNN.json).
// durationSec comes from the teacher's page; null = closed after an interruption.
// The lesson stays known: pieces arriving later are still added to it.
export function finishLesson(id, durationSec, reason = '') {
  return withLock(id, async () => {
    const l = idx.bySegment(id);
    if (!l) return null;
    const first = l.status === 'open';
    if (first && fs.existsSync(partPath(l))) await renameRetry(partPath(l), finalPath(l));
    const next = { ...l, status: first ? 'closed' : l.status, closedAt: l.closedAt ?? Date.now() };
    if (durationSec != null) Object.assign(next, { durationSec: Math.round(durationSec), note: '', byTeacher: true });
    else if (!l.byTeacher) next.note = reason;
    await writeMeta(next);
    idx.finish(next);
    if (first) log(`SAVED ${l.relPath} (${(l.bytes / 1e6).toFixed(1)} MB)${next.note ? ' — ' + next.note : ''}`);
    return 'recordings/' + l.relPath;
  });
}

export async function setHidden(abs, hidden) {
  const rel = relOf(abs);
  if (!idx.setHidden(rel, hidden)) return false;
  const l = idx.byRel(rel);
  if (l.status === 'closed') await writeMeta(l).catch(() => {});
  return true;
}

export const liveLessons = () => (available ? idx.openLessons().filter(isLive) : []);
export const lessonsStale = (before) => (available ? idx.staleOpen(before) : []);

// ---- the dashboard ----
// One page of lessons, filtered by the server (never the whole list)
export function listLessons(filter = {}, limit = 50, offset = 0) {
  if (!available) return { items: [], total: 0, hiddenCount: 0, facets: { subjects: [], classes: [], dates: [] }, driveMissing: true };
  const { items, total, hiddenCount } = idx.list(filter, limit, offset);
  return { items: items.map(toApi), total, hiddenCount, facets: idx.facets(), indexing };
}
function toApi(l) {
  const onDisk = l.status === 'closed' ? l.relPath : l.relPath + '.part';
  const [year, month, teacherId, , , date, file] = l.relPath.split('/');
  return {
    path: 'recordings/' + onDisk,
    url: '/media/' + onDisk.split('/').map(encodeURIComponent).join('/'),
    year, month, teacherId, teacherName: l.teacherName || teacherId, subject: l.subject, className: l.className, date, file,
    bytes: l.bytes,
    durationSec: l.durationSec ?? (l.status === 'closed' ? Math.max(0, Math.round((l.lastChunkAt - Date.parse(l.startedAt)) / 1000)) : null),
    startedAt: l.startedAt,
    status: l.status === 'closed' ? 'saved' : isLive(l) ? 'recording' : 'incomplete',
    note: l.note || '', hidden: l.hidden,
  };
}
export const stats = () => (available ? idx.stats() : null);

// ---- keeping the index in step with the drive ----
// Someone may move, copy or delete videos by hand in File Explorer. This compares the index with
// the files: new files are added (details from their .json), vanished ones removed, sizes fixed.
// Runs when the index is new, once a day, and from the dashboard's Refresh button.
let syncing = null;
export function syncIndex(why) {
  if (!syncing) syncing = doSync(why).finally(() => { syncing = null; });
  return syncing;
}
async function doSync(why) {
  if (!available) return null;
  const started = Date.now();
  const disk = new Map(); // rel (without .part) → { part, size, mtimeMs, birthtimeMs }
  // strict walk: a folder that cannot be read stops the sync (never "everything vanished")
  async function scan(dir, depth) {
    for (const e of await fsp.readdir(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) { if (depth < 6) await scan(p, depth + 1); continue; }
      if (depth !== 6 || !/^lesson_\d+\.webm(\.part)?$/.test(e.name)) continue;
      const st = await fsp.stat(p).catch(() => null);
      if (st) disk.set(relOf(p), { part: e.name.endsWith('.part'), size: st.size, mtimeMs: st.mtimeMs, birthtimeMs: st.birthtimeMs });
    }
  }
  await scan(P.rec, 0);
  const known = new Map(idx.allBrief().map((r) => [r.rel_path, r]));
  if (!disk.size && known.size) { log('INDEX sync skipped: the recordings folder looks empty'); return null; }

  // details of the new files (read before changing the index)
  const toAdd = [];
  for (const [rel, f] of disk) {
    if (known.has(rel)) continue;
    let meta = {};
    try { meta = JSON.parse(await fsp.readFile(absOf(rel).replace(/\.webm$/, '.json'), 'utf8')); } catch {}
    const [year, month, teacherId, subject, className, date] = rel.split('/');
    toAdd.push({
      relPath: rel, id: f.part ? null : meta.segmentId ?? null, sessionId: meta.sessionId, year, month, date, teacherId,
      teacherName: meta.teacherName || S.get().teachers.find((t) => t.id === teacherId)?.name || teacherId,
      subject: meta.subject || subject.replace(/_/g, ' '), className: meta.className || className.replace(/_/g, ' '),
      startedAt: meta.startedAt || new Date(f.birthtimeMs || f.mtimeMs).toISOString(), lastChunkAt: Math.round(f.mtimeMs),
      closedAt: f.part ? null : Math.round(f.mtimeMs), durationSec: meta.durationSec ?? null, byTeacher: !meta.note,
      note: meta.note || '', bytes: f.size,
      // the piece count is only trusted when the file still has the size it had when it was written down
      nextSeq: !f.part && meta.pieces != null && meta.bytes === f.size ? meta.pieces : null,
      status: f.part ? 'stray' : 'closed', hidden: !!meta.hidden,
    });
  }
  let added = 0, removed = 0, fixed = 0;
  idx.transaction(() => {
    for (const l of toAdd) {
      if (l.id && idx.bySegment(l.id)) l.id = null; // a copied file: same Chromebook id twice
      added += idx.insert(l) ? 1 : 0;
    }
    for (const [rel, r] of known) {
      const f = disk.get(rel);
      if (r.status === 'open') continue; // being recorded: checked at startup, never touched here
      if (!f) { if (Math.max(r.closed_at || 0, r.last_chunk_at) < started) { idx.remove(rel); removed++; } continue; }
      if (r.status === 'closed' && !f.part && f.size !== r.bytes && r.last_chunk_at < started) { idx.setBytes(rel, f.size); fixed++; }
    }
    idx.setMeta('lastSync', Date.now());
  });
  log(`INDEX sync (${why}): ${disk.size} file(s) on the drive · ${added} added · ${removed} removed · ${fixed} size(s) fixed · ${Date.now() - started} ms`);
  return { files: disk.size, added, removed, fixed };
}
export const lastSync = () => (available ? Number(idx.getMeta('lastSync') || 0) : 0);

// ---- jobs helpers ----
export const lessonsClosedBefore = (t) => (available ? idx.closedBefore(t) : []);
export const lessonsToBackUp = () => (available ? idx.needBackup() : []);
export const backedUp = (l) => idx.backedUp(l.relPath, l.bytes);
export const resetBackups = () => available && idx.resetBackup();
export const backupTarget = () => (available ? idx.getMeta('backupPath') : null);
export const setBackupTarget = (p) => idx.setMeta('backupPath', p);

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

// "recordings/…/lesson_001.webm(.part)" → absolute path, only inside the recordings folder
export function resolveRecording(p) {
  const abs = path.resolve(P.root, String(p || ''));
  if (!abs.startsWith(P.rec + path.sep) || !/\.webm(\.part)?$/.test(abs) || !fs.existsSync(abs)) return null;
  return abs;
}

// Delete = move the video and its details to the trash folder
export async function moveToTrash(abs, why = 'DELETE') {
  const rel = path.relative(P.rec, abs);
  let dest = path.join(P.trash, rel);
  if (fs.existsSync(dest)) dest = dest.replace(/(\.webm(\.part)?)$/, `_deleted-${Date.now()}$1`);
  await fsp.mkdir(path.dirname(dest), { recursive: true });
  await renameRetry(abs, dest);
  const meta = abs.replace(/\.webm(\.part)?$/, '.json');
  if (fs.existsSync(meta)) await renameRetry(meta, dest.replace(/\.webm(\.part)?$/, '.json'));
  idx.remove(relOf(abs));
  log(`${why} ${toPosix(rel)} → trash`);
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

