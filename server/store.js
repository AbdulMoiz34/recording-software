// The recordings folder (EDUCATION_SERVER) and its index.
//   recordings/Cabin_03/11-12-2026/09-00-04.webm   one file per 30 minutes, named by its start time
//                                 /09-00-04.json   its details (cabin, Chromebook id, pieces, duration)
// The videos and their .json are the truth. system_logs/index.db (SQLite) indexes them, so the
// dashboard never walks the whole drive; lost or damaged → rebuilt from the files.
import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import * as S from './settings.js';
import * as idx from './db.js';
import * as numbers from './numbers.js';

const toPosix = (p) => p.split(path.sep).join('/');
const safe = (v) => String(v || '').trim().replace(/[^A-Za-z0-9_\-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 60) || 'Unknown';
const pad = (n, w = 2) => String(n).padStart(w, '0');
const VIDEO = /\.webm(\.part)?$/;
const flipDate = (d) => d.split('-').reverse().join('-');
const localKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const elapsedSec = (l) => Math.max(0, Math.round((l.lastChunkAt - Date.parse(l.startedAt)) / 1000));

export async function diskSpace(dir) {
  try { const s = await fsp.statfs(dir); return { free: s.bavail * s.bsize, total: s.blocks * s.bsize }; } catch { return null; }
}

export const isInside = (dir, parent) => (path.resolve(dir) + path.sep).toLowerCase().startsWith((path.resolve(parent) + path.sep).toLowerCase());

// ---- folder layout ----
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

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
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

async function appendDurable(file, buf) {
  const fh = await fsp.open(file, 'a');
  try { await fh.appendFile(buf); await fh.datasync(); } finally { await fh.close(); }
}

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
const isLive = (l) => !!l && l.status === 'open' && Date.now() - l.lastChunkAt < 60_000;

const idFile = (root) => path.join(root, 'system_logs', 'drive-id');
const readId = (root) => { try { return fs.readFileSync(idFile(root), 'utf8').trim(); } catch { return null; } };

function findMoved(root) {
  const id = S.get().storageId;
  if (process.platform !== 'win32' || !id || !/^[A-Za-z]:\\/.test(root)) return null;
  for (const letter of 'CDEFGHIJKLMNOPQRSTUVWXYZ') {
    const other = letter + root.slice(1);
    if (other.toUpperCase() !== root.toUpperCase() && readId(other) === id) return other;
  }
  return null;
}

let driveProblem = '';
function driveLost(msg) {
  if (msg !== driveProblem) log(msg);
  driveProblem = msg;
}

export function useStorage(root) {
  idx.close();
  P = paths(root);
  available = false;
  lastTry = Date.now();
  if (!S.get().configured) return;
  try {
    const id = S.get().storageId;
    const ours = (r) => fs.existsSync(r) && (!id || !readId(r) || readId(r) === id);
    if (!ours(P.root)) {
      const moved = findMoved(P.root);
      if (!moved) throw Object.assign(new Error(fs.existsSync(P.root) ? 'this folder belongs to another drive' : 'folder not found'), { code: fs.existsSync(P.root) ? 'OTHER_DRIVE' : 'ENOENT' });
      log(`RECORDINGS DRIVE found at ${moved} (was ${P.root}): Windows gave the drive another letter.`);
      S.update((s) => { s.storagePath = moved; });
      P = paths(moved);
    }
    for (const d of [P.rec, P.backups, P.logs]) fs.mkdirSync(d, { recursive: true });
    if (!readId(P.root)) fs.writeFileSync(idFile(P.root), id || crypto.randomUUID());
    if (!id) S.update((s) => { s.storageId = readId(P.root); });
  } catch (e) {
    return driveLost(`RECORDINGS DRIVE NOT AVAILABLE (${P.root}): ${e.code || e.message}. Pieces wait on the Chromebooks until it is back.`);
  }
  let fresh;
  try { fresh = idx.open(path.join(P.logs, 'index.db'), log); } catch (e) {
    return driveLost(`INDEX cannot be opened (${e.message}): recordings are paused until this is fixed.`);
  }
  available = true;
  if (driveProblem) log(`RECORDINGS DRIVE connected (${P.root})`);
  driveProblem = '';
  try { numbers.open(path.join(P.logs, 'numbers.csv')); } catch (e) { log(`NUMBERS cannot be read: ${e.message}`); }
  reconcileOpen();
  if (fresh) buildIndex(); else giveNumbers();
}

function giveNumbers(rels) {
  try { numbers.give(rels || idx.listedPaths()); } catch (e) { log(`NUMBERS cannot be saved: ${e.message}`); }
}

export function setStorage(dir) {
  S.update((s) => { s.storagePath = path.resolve(dir); s.storageId = null; });
  useStorage(S.get().storagePath);
}

export function retryStorage() {
  if (!available && Date.now() - lastTry >= 4000) useStorage(S.get().storagePath);
  return available;
}

export function watchDrive() {
  if (!S.get().configured) return;
  if (available) checkDrive(); else retryStorage();
}

export function dropStorage(why) {
  if (!available) return;
  available = false;
  idx.close();
  driveLost(`RECORDINGS DRIVE ${why} (${P.root}): opened again as soon as it answers.`);
}

export function checkDrive() {
  if (available && !fs.existsSync(P.root)) dropStorage('DISCONNECTED');
}

function reconcileOpen() {
  for (const l of idx.openRecordings()) {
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
    if (await syncIndex('new index')) idx.markBuilt();
  } catch (e) { log(`INDEX build failed: ${e.message}`); } finally { indexing = false; }
}

async function writeMeta(l) {
  const meta = {
    cabin: l.cabin, segmentId: l.id, sessionId: l.sessionId, startedAt: l.startedAt, endedAt: new Date(l.lastChunkAt).toISOString(),
    durationSec: l.durationSec ?? elapsedSec(l),
    bytes: l.bytes, pieces: l.nextSeq, ...(l.note ? { note: l.note } : {}), ...(l.hidden ? { hidden: true } : {}),
    ...(l.watchedAt ? { watchedBy: l.watchedBy, watchedAt: new Date(l.watchedAt).toISOString() } : {}),
  };
  await writeFileAtomic(metaPath(l), JSON.stringify(meta, null, 2));
}

export const findRecording = (id) => (id == null ? null : idx.bySegment(id));

export async function createRecording({ id, sessionId, cabin, when }) {
  const dateKey = localKey(when);
  const dirs = [cabin, flipDate(dateKey)];
  const dir = path.join(P.rec, ...dirs);
  await fsp.mkdir(dir, { recursive: true });
  const time = `${pad(when.getHours())}-${pad(when.getMinutes())}-${pad(when.getSeconds())}`;
  let file;
  for (let n = 1; ; n++) {
    file = `${time}${n > 1 ? '_' + n : ''}.webm`;
    if (fs.existsSync(path.join(dir, file)) || fs.existsSync(path.join(P.trash, ...dirs, file))) continue;
    try { await fsp.writeFile(path.join(dir, file + '.part'), '', { flag: 'wx' }); break; } catch (e) { if (e.code !== 'EEXIST') throw e; }
  }
  const l = {
    relPath: [...dirs, file].join('/'), id, sessionId, cabin, dateKey, startedAt: when.toISOString(),
    lastChunkAt: Date.now(), bytes: 0, nextSeq: 0, status: 'open',
  };
  idx.insert(l);
  await writeMeta(l);
  log(`START ${l.relPath}`);
  return l;
}

export function addChunk(id, seq, buf) {
  return withLock(id, async () => {
    const l = idx.bySegment(id);
    if (!l || l.nextSeq == null || l.status === 'stray') return { unknown: true };
    if (seq < l.nextSeq) return { duplicate: true };
    if (seq > l.nextSeq) return { outOfOrder: true, expected: l.nextSeq };
    const file = l.status === 'closed' ? finalPath(l) : partPath(l);
    try {
      await appendDurable(file, buf);
      idx.addPiece(id, buf.length, Date.now());
    } catch (e) {
      await fsp.truncate(file, l.bytes).catch(() => {});
      throw e;
    }
    if (!indexing && numbers.numberOf(l.relPath) == null) giveNumbers([l.relPath]);
    await writeMeta(idx.bySegment(id)).catch((e) => log(`sidecar ${l.relPath}: ${e.message}`));
    return { bytes: l.bytes + buf.length };
  });
}

export function finishRecording(id, durationSec, reason = '') {
  return withLock(id, async () => {
    const l = idx.bySegment(id);
    if (!l) return null;
    const first = l.status === 'open';
    if (first && fs.existsSync(partPath(l))) await renameRetry(partPath(l), finalPath(l));
    const next = { ...l, status: first ? 'closed' : l.status, closedAt: l.closedAt ?? Date.now() };
    if (durationSec != null) Object.assign(next, { durationSec: Math.round(durationSec), note: '', byClient: true });
    else if (!l.byClient) next.note = reason;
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

// by = the admin's name, or null for "not watched". The first admin who marked it is kept.
export async function setWatched(abs, by) {
  const rel = relOf(abs);
  const found = idx.byRel(rel);
  if (!found) return false;
  return withLock(found.id || rel, async () => {
    const l = idx.byRel(rel);
    if (!l) return false;
    if (by ? l.watchedAt : !l.watchedAt) return true;
    idx.setWatched(rel, by, by ? Date.now() : null);
    if (l.status !== 'stray') await writeMeta(idx.byRel(rel)).catch((e) => log(`sidecar ${rel}: ${e.message}`));
    return true;
  });
}

// Length in seconds, if the recorder itself closed the file (otherwise it is only an estimate: null)
export function lengthOf(relPath) {
  const l = available ? idx.byRel(relPath) : null;
  return l?.status === 'closed' && l.byClient ? l.durationSec : null;
}

export const liveRecordings = () => (available ? idx.openRecordings().filter(isLive) : []);
export const staleRecordings = (before) => (available ? idx.staleOpen(before) : []);

export function listRecordings(filter = {}, limit = 50, offset = 0) {
  if (!available) return { items: [], total: 0, hiddenCount: 0, facets: { cabins: [], dates: [] }, root: P.root, driveMissing: true };
  const { items, total, hiddenCount } = idx.list(filter, limit, offset);
  return { items: items.map(toApi), total, hiddenCount, facets: idx.facets(filter.cabin), root: P.root, indexing };
}
export function daySummary(dateKey) {
  if (!available) return [];
  const live = new Set(liveRecordings().map((l) => l.cabin));
  return idx.day(dateKey).map((r) => ({ ...r, live: live.has(r.cabin) }));
}
// Every cabin, also those that did not record today
export function cabinSummary() {
  const today = new Map(idx.day(todayKey()).map((r) => [r.cabin, r.seconds]));
  return idx.cabins().map((r) => ({ cabin: r.cabin, files: r.files, lastAt: new Date(r.last).toISOString(), todaySec: today.get(r.cabin) ?? 0 }));
}
export const todayKey = () => localKey(new Date());
function toApi(l) {
  const onDisk = l.status === 'closed' ? l.relPath : l.relPath + '.part';
  const file = l.relPath.split('/').pop();
  return {
    number: numbers.numberOf(l.relPath),
    path: 'recordings/' + onDisk,
    url: '/media/' + onDisk.split('/').map(encodeURIComponent).join('/'),
    cabin: l.cabin, date: flipDate(l.dateKey), dateKey: l.dateKey,
    time: file.slice(0, 8).replace(/-/g, ':'), file,
    bytes: l.bytes,
    durationSec: l.durationSec ?? (l.status === 'closed' ? elapsedSec(l) : null),
    startedAt: l.startedAt,
    status: l.status === 'closed' ? 'saved' : isLive(l) ? 'recording' : 'incomplete',
    note: l.note || '', hidden: l.hidden, watchedBy: l.watchedBy, watchedAt: l.watchedAt,
  };
}
export const stats = () => (available ? idx.stats() : null);

let syncing = null;
export function syncIndex(why) {
  if (!syncing) syncing = doSync(why).finally(() => { syncing = null; });
  return syncing;
}
async function doSync(why) {
  if (!available) return null;
  const started = Date.now();
  const disk = new Map();
  const DIRS = [/^Cabin_\d{2,3}(_\w+)*$/, /^\d{2}-\d{2}-\d{4}$/];
  async function scan(dir, depth) {
    for (const e of await fsp.readdir(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) { if (depth < 2 && DIRS[depth].test(e.name)) await scan(p, depth + 1); continue; }
      if (depth !== 2 || !/^\d{2}-\d{2}-\d{2}(_\d+)?\.webm(\.part)?$/.test(e.name)) continue;
      const st = await fsp.stat(p).catch(() => null);
      if (st) disk.set(relOf(p), { part: e.name.endsWith('.part'), size: st.size, mtimeMs: st.mtimeMs, birthtimeMs: st.birthtimeMs });
    }
  }
  await scan(P.rec, 0);
  const known = new Map(idx.allBrief().map((r) => [r.rel_path, r]));
  if (!disk.size && known.size) { log('INDEX sync skipped: the recordings folder looks empty'); return null; }

  const toAdd = [];
  for (const [rel, f] of disk) {
    if (known.has(rel)) continue;
    let meta = {};
    try { meta = JSON.parse(await fsp.readFile(absOf(rel).replace(/\.webm$/, '.json'), 'utf8')); } catch {}
    const [cabin, day, file] = rel.split('/');
    const dateKey = flipDate(day);
    const [hh, mm, ss] = file.slice(0, 8).split('-').map(Number);
    const [y, mo, d] = dateKey.split('-').map(Number);
    const adopt = f.part && meta.segmentId != null && meta.pieces != null && meta.bytes != null && meta.bytes <= f.size;
    if (adopt && meta.bytes < f.size) {
      await fsp.truncate(absOf(rel) + '.part', meta.bytes);
      log(`RECOVERED ${rel}: trimmed ${f.size - meta.bytes} unconfirmed byte(s) after an index rebuild (they are sent again)`);
    }
    toAdd.push({
      relPath: rel, id: adopt ? meta.segmentId : (f.part ? null : (meta.segmentId ?? null)), sessionId: meta.sessionId, cabin, dateKey,
      startedAt: meta.startedAt || new Date(y, mo - 1, d, hh, mm, ss).toISOString(), lastChunkAt: Math.round(f.mtimeMs),
      closedAt: f.part ? null : Math.round(f.mtimeMs), durationSec: meta.durationSec ?? null, byClient: !meta.note,
      note: meta.note || '', bytes: adopt ? meta.bytes : f.size,
      nextSeq: adopt ? meta.pieces : (!f.part && meta.pieces != null && meta.bytes === f.size ? meta.pieces : null),
      status: adopt ? 'open' : (f.part ? 'stray' : 'closed'), hidden: !!meta.hidden,
      watchedBy: meta.watchedBy, watchedAt: Date.parse(meta.watchedAt) || null,
    });
  }
  let added = 0, removed = 0, fixed = 0;
  idx.transaction(() => {
    for (const l of toAdd) {
      if (l.id && idx.bySegment(l.id)) l.id = null;
      added += idx.insert(l) ? 1 : 0;
    }
    for (const [rel, r] of known) {
      const f = disk.get(rel);
      if (r.status === 'open') continue;
      if (!f) { if (Math.max(r.closed_at || 0, r.last_chunk_at) < started) { idx.remove(rel); removed++; } continue; }
      if (r.status === 'closed' && !f.part && f.size !== r.bytes && r.last_chunk_at < started) { idx.setBytes(rel, f.size); fixed++; }
    }
    idx.setMeta('lastSync', Date.now());
  });
  giveNumbers();
  log(`INDEX sync (${why}): ${disk.size} file(s) on the drive · ${added} added · ${removed} removed · ${fixed} size(s) fixed · ${Date.now() - started} ms`);
  return { files: disk.size, added, removed, fixed };
}
export const lastSync = () => (available ? Number(idx.getMeta('lastSync') || 0) : 0);

export const recordingsToBackUp = () => (available ? idx.needBackup() : []);
export const backedUp = (l) => idx.backedUp(l.relPath, l.bytes);
export const resetBackups = () => available && idx.resetBackup();
export const backupTarget = () => (available ? idx.getMeta('backupPath') : null);
export const setBackupTarget = (p) => idx.setMeta('backupPath', p);
export const lastFullBackup = () => (available ? Number(idx.getMeta('lastFullBackup') || 0) : 0);
export const setLastFullBackup = (t) => idx.setMeta('lastFullBackup', t);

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
    const probe = path.join(base, `.write-test-${Date.now()}`);
    await fsp.writeFile(probe, 'ok');
    await fsp.unlink(probe);
    if (create) await fsp.mkdir(dir, { recursive: true });
    return { ok: true, ...(await diskSpace(base)) };
  } catch (e) {
    return { ok: false, error: e.code === 'ENOENT' ? 'This drive does not exist.' : e.code === 'EPERM' || e.code === 'EACCES' ? 'Windows refuses to write here.' : e.message };
  }
}

export async function listDrives() {
  const out = [];
  if (process.platform !== 'win32') return out;
  for (const letter of 'CDEFGHIJKLMNOPQRSTUVWXYZ') {
    const space = await diskSpace(`${letter}:\\`);
    if (space) out.push({ path: `${letter}:\\`, ...space });
  }
  return out;
}

export async function walk(dir, test = (n) => VIDEO.test(n)) {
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

export function resolveRecording(p) {
  const abs = path.resolve(P.root, String(p || ''));
  if (!abs.startsWith(P.rec + path.sep) || !VIDEO.test(abs) || !fs.existsSync(abs)) return null;
  return abs;
}

export async function moveToTrash(abs, why = 'DELETE') {
  const rel = path.relative(P.rec, abs);
  let dest = path.join(P.trash, rel);
  if (fs.existsSync(dest)) dest = dest.replace(VIDEO, (ext) => `_deleted-${Date.now()}${ext}`);
  await fsp.mkdir(path.dirname(dest), { recursive: true });
  const now = new Date();
  const move = async (from, to) => { await renameRetry(from, to); await fsp.utimes(to, now, now); };
  await move(abs, dest);
  const meta = abs.replace(VIDEO, '.json');
  if (fs.existsSync(meta)) await move(meta, dest.replace(VIDEO, '.json'));
  idx.remove(relOf(abs));
  log(`${why} ${toPosix(rel)} → trash`);
}

export async function saveOrphan(segmentId, seq, buf, cabin, why) {
  const dir = path.join(P.logs, 'orphan_pieces', safe(segmentId));
  await fsp.mkdir(dir, { recursive: true });
  const info = path.join(dir, 'info.json');
  if (!fs.existsSync(info)) {
    await writeFileAtomic(info, JSON.stringify({ segmentId, cabin, why, firstPieceAt: new Date().toISOString() }, null, 2));
    log(`ORPHAN pieces of recording ${segmentId} from ${cabin} (${why}): kept in system_logs/orphan_pieces`);
  }
  await writeFileAtomic(path.join(dir, `${String(seq).padStart(6, '0')}.piece`), buf);
}

