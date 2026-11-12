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

// ---- state kept on the drive, so a restart or a power cut resumes cleanly ----
export const segments = new Map();
export let hidden = new Set();

export function useStorage(root) {
  const next = paths(root);
  for (const d of [next.rec, next.backups, next.logs]) fs.mkdirSync(d, { recursive: true });
  P = next;
  segments.clear();
  try { for (const s of JSON.parse(fs.readFileSync(path.join(P.logs, 'active_segments.json'), 'utf8'))) segments.set(s.id, s); } catch {}
  try { hidden = new Set(JSON.parse(fs.readFileSync(path.join(P.logs, 'hidden.json'), 'utf8'))); } catch { hidden = new Set(); }
  if (segments.size) log(`Restored ${segments.size} unfinished file(s) after restart`);
}

export function saveSegments() {
  fs.writeFileSync(path.join(P.logs, 'active_segments.json'), JSON.stringify([...segments.values()], null, 1));
}
export function saveHidden() {
  fs.writeFileSync(path.join(P.logs, 'hidden.json'), JSON.stringify([...hidden], null, 1));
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
export async function finishSegment(seg, durationSec, reason = '') {
  const dir = path.join(P.rec, seg.rel);
  const part = path.join(dir, seg.file + '.part');
  if (fs.existsSync(part)) await fsp.rename(part, path.join(dir, seg.file));
  const meta = {
    teacherId: seg.teacherId, teacherName: seg.teacherName, subject: seg.subject, className: seg.className,
    sessionId: seg.sessionId, startedAt: seg.startedAt, endedAt: new Date(reason ? seg.lastChunkAt : Date.now()).toISOString(),
    durationSec: durationSec != null ? Math.round(durationSec) : Math.round((seg.lastChunkAt - Date.parse(seg.startedAt)) / 1000),
    bytes: seg.bytes, ...(reason ? { note: reason } : {}),
  };
  await fsp.writeFile(path.join(dir, seg.file.replace(/\.webm$/, '.json')), JSON.stringify(meta, null, 2));
  segments.delete(seg.id);
  saveSegments();
  log(`SAVED ${toPosix(path.join(seg.rel, seg.file))} (${(seg.bytes / 1e6).toFixed(1)} MB, ${meta.durationSec}s)${reason ? ' — ' + reason : ''}`);
  return toPosix(path.join('recordings', seg.rel, seg.file));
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
    let meta = {};
    if (f.endsWith('.webm')) {
      try { meta = JSON.parse(await fsp.readFile(f.replace(/\.webm$/, '.json'), 'utf8')); } catch {}
    }
    const seg = active.get(f);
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
  await fsp.rename(abs, dest);
  const meta = abs.replace(/\.webm(\.part)?$/, '.json');
  if (fs.existsSync(meta)) await fsp.rename(meta, dest.replace(/\.webm(\.part)?$/, '.json'));
  for (const [id, s] of segments) if (path.join(P.rec, s.rel, s.file + '.part') === abs) segments.delete(id);
  saveSegments();
  hidden.delete(toPosix(rel).replace(/\.part$/, ''));
  saveHidden();
  log(`${why} ${toPosix(rel)} → trash`);
}
