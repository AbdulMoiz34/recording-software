// The lesson index: system_logs/index.db (SQLite, built into Node.js) on the recordings drive.
// It is an INDEX of the files, not the truth: the videos and their lesson_NNN.json details are.
// Lost or damaged → rebuilt from the files (store.js: syncIndex). Only this server opens it.
import fs from 'node:fs';

const { DatabaseSync } = await import('node:sqlite'); // after quiet.js: version check first

let db = null;
let q = null; // prepared statements of the open database

const SCHEMA = `
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT);
CREATE TABLE IF NOT EXISTS lessons (
  rel_path      TEXT PRIMARY KEY,   -- 2026/December/Teacher_001/Mathematics/Class_6A/2026-12-11/lesson_001.webm
  segment_id    TEXT UNIQUE,        -- the Chromebook's id for this file (NULL: found on the drive, unknown)
  session_id    TEXT,
  year          TEXT NOT NULL,
  month         TEXT NOT NULL,
  date          TEXT NOT NULL,
  teacher_id    TEXT NOT NULL,
  teacher_name  TEXT NOT NULL DEFAULT '',
  subject       TEXT NOT NULL DEFAULT '',
  class_name    TEXT NOT NULL DEFAULT '',
  started_at    TEXT NOT NULL,
  last_chunk_at INTEGER NOT NULL,   -- ms
  closed_at     INTEGER,
  duration_sec  INTEGER,            -- from the teacher's page; NULL = computed from the pieces' times
  by_teacher    INTEGER NOT NULL DEFAULT 0,
  note          TEXT NOT NULL DEFAULT '',
  bytes         INTEGER NOT NULL DEFAULT 0,
  next_seq      INTEGER,            -- next piece expected; NULL = unknown (rebuilt): late pieces are kept aside
  status        TEXT NOT NULL CHECK (status IN ('open', 'closed', 'stray')), -- stray: a .part file nobody is sending
  hidden        INTEGER NOT NULL DEFAULT 0,
  backup_bytes  INTEGER             -- size last copied to the backup drive
);
CREATE INDEX IF NOT EXISTS lessons_started ON lessons (started_at DESC);
CREATE INDEX IF NOT EXISTS lessons_status ON lessons (status, last_chunk_at);
CREATE INDEX IF NOT EXISTS lessons_teacher ON lessons (teacher_id);
CREATE INDEX IF NOT EXISTS lessons_subject ON lessons (subject);
CREATE INDEX IF NOT EXISTS lessons_class ON lessons (class_name);
CREATE INDEX IF NOT EXISTS lessons_date ON lessons (date);
`;
const VERSION = '1';

const COLS = ['rel_path', 'segment_id', 'session_id', 'year', 'month', 'date', 'teacher_id', 'teacher_name', 'subject', 'class_name',
  'started_at', 'last_chunk_at', 'closed_at', 'duration_sec', 'by_teacher', 'note', 'bytes', 'next_seq', 'status', 'hidden'];

const toLesson = (r) => r && {
  relPath: r.rel_path, id: r.segment_id, sessionId: r.session_id, year: r.year, month: r.month, date: r.date,
  teacherId: r.teacher_id, teacherName: r.teacher_name, subject: r.subject, className: r.class_name,
  startedAt: r.started_at, lastChunkAt: r.last_chunk_at, closedAt: r.closed_at, durationSec: r.duration_sec,
  byTeacher: !!r.by_teacher, note: r.note, bytes: r.bytes, nextSeq: r.next_seq, status: r.status, hidden: !!r.hidden,
  backupBytes: r.backup_bytes,
};
const toRow = (l) => [l.relPath, l.id ?? null, l.sessionId ?? null, l.year, l.month, l.date, l.teacherId, l.teacherName || '',
  l.subject || '', l.className || '', l.startedAt, l.lastChunkAt, l.closedAt ?? null, l.durationSec ?? null, l.byTeacher ? 1 : 0,
  l.note || '', l.bytes || 0, l.nextSeq ?? null, l.status, l.hidden ? 1 : 0];

function moveAside(file, why, log) {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  for (const ext of ['', '-wal', '-shm']) {
    if (fs.existsSync(file + ext)) fs.renameSync(file + ext, `${file}.broken-${stamp}${ext}`);
  }
  log(`INDEX damaged (${why}): set aside as index.db.broken-${stamp}, rebuilding from the files`);
}

function connect(file) {
  const d = new DatabaseSync(file);
  // WAL + FULL: every change is on the disk before the server answers, and a power cut
  // never leaves a half-applied change. busy_timeout: antivirus may hold the file a moment.
  d.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL; PRAGMA busy_timeout = 5000;');
  const check = Object.values(d.prepare('PRAGMA quick_check').get())[0];
  if (check !== 'ok') { d.close(); throw new Error('integrity check: ' + check); }
  d.exec(SCHEMA);
  return d;
}

// Returns true when the index is new (first start, or rebuilt): it must be filled from the files.
export function open(file, log = () => {}) {
  close();
  let fresh = !fs.existsSync(file);
  try {
    db = connect(file);
  } catch (e) {
    if (fresh) throw e; // cannot even create it: the drive refuses writes
    moveAside(file, e.message, log);
    fresh = true;
    db = connect(file);
  }
  if (getMeta('version') == null) fresh = true; // created but never filled (power cut during the first build)
  prepare();
  return fresh;
}

export function close() {
  try { db?.close(); } catch { /* already gone with the drive */ }
  db = null; q = null;
}
export const isOpen = () => !!db;

function prepare() {
  q = {
    insert: db.prepare(`INSERT OR IGNORE INTO lessons (${COLS.join(', ')}) VALUES (${COLS.map(() => '?').join(', ')})`),
    bySegment: db.prepare('SELECT * FROM lessons WHERE segment_id = ?'),
    byRel: db.prepare('SELECT * FROM lessons WHERE rel_path = ?'),
    piece: db.prepare('UPDATE lessons SET next_seq = next_seq + 1, bytes = bytes + ?, last_chunk_at = ? WHERE segment_id = ?'),
    finish: db.prepare('UPDATE lessons SET status = ?, closed_at = ?, duration_sec = ?, note = ?, by_teacher = ? WHERE segment_id = ?'),
    hidden: db.prepare('UPDATE lessons SET hidden = ? WHERE rel_path = ?'),
    remove: db.prepare('DELETE FROM lessons WHERE rel_path = ?'),
    open: db.prepare("SELECT * FROM lessons WHERE status = 'open'"),
    staleOpen: db.prepare("SELECT * FROM lessons WHERE status = 'open' AND last_chunk_at < ?"),
    closedBefore: db.prepare("SELECT * FROM lessons WHERE status = 'closed' AND last_chunk_at < ?"),
    needBackup: db.prepare("SELECT * FROM lessons WHERE status = 'closed' AND bytes > 0 AND (backup_bytes IS NULL OR backup_bytes <> bytes)"),
    backedUp: db.prepare('UPDATE lessons SET backup_bytes = ? WHERE rel_path = ?'),
    resetBackup: db.prepare('UPDATE lessons SET backup_bytes = NULL'),
    all: db.prepare('SELECT rel_path, status, bytes, closed_at, last_chunk_at FROM lessons'),
    setBytes: db.prepare('UPDATE lessons SET bytes = ? WHERE rel_path = ?'),
    markClosed: db.prepare("UPDATE lessons SET status = 'closed', closed_at = ? WHERE rel_path = ?"),
    getMeta: db.prepare('SELECT value FROM meta WHERE key = ?'),
    setMeta: db.prepare('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'),
  };
}

export const getMeta = (key) => (q ? q.getMeta : db.prepare('SELECT value FROM meta WHERE key = ?')).get(key)?.value ?? null;
export const setMeta = (key, value) => q.setMeta.run(key, String(value));
export const markBuilt = () => setMeta('version', VERSION);

export function transaction(fn) {
  db.exec('BEGIN IMMEDIATE');
  try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; }
}

export const insert = (l) => q.insert.run(...toRow(l)).changes > 0;
export const bySegment = (id) => toLesson(q.bySegment.get(String(id)));
export const byRel = (rel) => toLesson(q.byRel.get(rel));
export const addPiece = (id, size, at) => q.piece.run(size, at, id);
export const finish = (l) => q.finish.run(l.status, l.closedAt ?? null, l.durationSec ?? null, l.note || '', l.byTeacher ? 1 : 0, l.id);
export const setHidden = (rel, hidden) => q.hidden.run(hidden ? 1 : 0, rel).changes > 0;
export const remove = (rel) => q.remove.run(rel);
export const openLessons = () => q.open.all().map(toLesson);
export const staleOpen = (before) => q.staleOpen.all(before).map(toLesson);
export const closedBefore = (before) => q.closedBefore.all(before).map(toLesson);
export const needBackup = () => q.needBackup.all().map(toLesson);
export const backedUp = (rel, bytes) => q.backedUp.run(bytes, rel);
export const resetBackup = () => q.resetBackup.run();
export const allBrief = () => q.all.all();
export const setBytes = (rel, bytes) => q.setBytes.run(bytes, rel);
export const markClosed = (rel, at) => q.markClosed.run(at, rel);

// ---- the dashboard ----
// Only lessons with data are listed: an empty file (started, no piece yet, or waiting for late
// pieces) appears as soon as its first piece arrives. Lessons in progress also show in "Live now".
const LISTED = '(bytes > 0)';

function where({ q: text = '', subject = '', className = '', date = '', teacherId = '', hidden = 'visible' }) {
  const c = [LISTED], p = [];
  if (hidden === 'visible') c.push('hidden = 0');
  if (hidden === 'only') c.push('hidden = 1');
  if (subject) { c.push('subject = ?'); p.push(subject); }
  if (className) { c.push('class_name = ?'); p.push(className); }
  if (date) { c.push('date = ?'); p.push(date); }
  if (teacherId) { c.push('teacher_id = ?'); p.push(teacherId); }
  if (text) {
    const like = '%' + String(text).replace(/[\\%_]/g, (m) => '\\' + m) + '%';
    c.push("(teacher_name LIKE ? ESCAPE '\\' OR teacher_id LIKE ? ESCAPE '\\')");
    p.push(like, like);
  }
  return { sql: 'WHERE ' + c.join(' AND '), p };
}

export function list(filter = {}, limit = 50, offset = 0) {
  const w = where(filter);
  const items = db.prepare(`SELECT * FROM lessons ${w.sql} ORDER BY started_at DESC, rel_path DESC LIMIT ? OFFSET ?`).all(...w.p, limit, offset).map(toLesson);
  const total = db.prepare(`SELECT COUNT(*) n FROM lessons ${w.sql}`).get(...w.p).n;
  const hw = where({ ...filter, hidden: 'only' });
  const hiddenCount = db.prepare(`SELECT COUNT(*) n FROM lessons ${hw.sql}`).get(...hw.p).n;
  return { items, total, hiddenCount };
}

export function facets() {
  const col = (c, order = 'ASC', max = 500) => db.prepare(`SELECT DISTINCT ${c} v FROM lessons WHERE ${LISTED} AND ${c} <> '' ORDER BY v ${order} LIMIT ${max}`).all().map((r) => r.v);
  return { subjects: col('subject'), classes: col('class_name'), dates: col('date', 'DESC', 120) };
}

export function stats() {
  const a = db.prepare(`SELECT COUNT(*) count, COALESCE(SUM(bytes), 0) used, COUNT(DISTINCT teacher_id) teachers FROM lessons WHERE ${LISTED}`).get();
  // closed without the teacher's own duration (interrupted): computed from the pieces' times
  const dur = "COALESCE(duration_sec, MAX(0, last_chunk_at / 1000 - unixepoch(started_at)))";
  const t = db.prepare(`SELECT COALESCE(SUM(${dur}), 0) sec, COALESCE(SUM(bytes), 0) bytes FROM lessons WHERE status = 'closed' AND bytes > 0 AND ${dur} > 5`).get();
  const last = db.prepare("SELECT MAX(started_at) v FROM lessons WHERE status = 'closed' AND bytes > 0").get().v;
  return { count: a.count, used: a.used, teachers: a.teachers, timedSec: t.sec, timedBytes: t.bytes, lastSaved: last };
}
