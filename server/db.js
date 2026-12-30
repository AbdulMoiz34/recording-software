// The recordings index: system_logs/index.db (SQLite, built into Node.js) on the recordings drive.
// It is an INDEX of the files, not the truth: the videos and their .json details are.
// Lost or damaged → rebuilt from the files (store.js: syncIndex). Only this server opens it.
import fs from 'node:fs';

const { DatabaseSync } = await import('node:sqlite');

let db = null;
let q = null;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT);
CREATE TABLE IF NOT EXISTS recordings (
  rel_path      TEXT PRIMARY KEY,
  segment_id    TEXT UNIQUE,
  session_id    TEXT,
  cabin         TEXT NOT NULL,
  date_key      TEXT NOT NULL,
  started_at    TEXT NOT NULL,
  last_chunk_at INTEGER NOT NULL,
  closed_at     INTEGER,
  duration_sec  INTEGER,
  by_client     INTEGER NOT NULL DEFAULT 0,
  note          TEXT NOT NULL DEFAULT '',
  bytes         INTEGER NOT NULL DEFAULT 0,
  next_seq      INTEGER,
  status        TEXT NOT NULL CHECK (status IN ('open', 'closed', 'stray')),
  hidden        INTEGER NOT NULL DEFAULT 0,
  backup_bytes  INTEGER,
  watched_by    TEXT,
  watched_at    INTEGER
);
CREATE INDEX IF NOT EXISTS rec_cabin_date ON recordings (cabin, date_key);
CREATE INDEX IF NOT EXISTS rec_date ON recordings (date_key);
CREATE INDEX IF NOT EXISTS rec_started ON recordings (started_at DESC);
CREATE INDEX IF NOT EXISTS rec_status ON recordings (status, last_chunk_at);
`;
const VERSION = '2';

const COLS = ['rel_path', 'segment_id', 'session_id', 'cabin', 'date_key', 'started_at', 'last_chunk_at', 'closed_at',
  'duration_sec', 'by_client', 'note', 'bytes', 'next_seq', 'status', 'hidden', 'watched_by', 'watched_at'];

const toRec = (r) => r && {
  relPath: r.rel_path, id: r.segment_id, sessionId: r.session_id, cabin: r.cabin, dateKey: r.date_key,
  startedAt: r.started_at, lastChunkAt: r.last_chunk_at, closedAt: r.closed_at, durationSec: r.duration_sec,
  byClient: !!r.by_client, note: r.note, bytes: r.bytes, nextSeq: r.next_seq, status: r.status, hidden: !!r.hidden,
  backupBytes: r.backup_bytes, watchedBy: r.watched_by, watchedAt: r.watched_at,
};
const toRow = (l) => [l.relPath, l.id ?? null, l.sessionId ?? null, l.cabin, l.dateKey, l.startedAt, l.lastChunkAt,
  l.closedAt ?? null, l.durationSec ?? null, l.byClient ? 1 : 0, l.note || '', l.bytes || 0, l.nextSeq ?? null, l.status, l.hidden ? 1 : 0,
  l.watchedBy ?? null, l.watchedAt ?? null];

function moveAside(file, why, log) {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  for (const ext of ['', '-wal', '-shm']) {
    if (fs.existsSync(file + ext)) fs.renameSync(file + ext, `${file}.broken-${stamp}${ext}`);
  }
  log(`INDEX damaged (${why}): set aside as index.db.broken-${stamp}, rebuilding from the files`);
}

function connect(file) {
  const d = new DatabaseSync(file);
  d.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL; PRAGMA busy_timeout = 5000;');
  const check = Object.values(d.prepare('PRAGMA quick_check').get())[0];
  if (check !== 'ok') { d.close(); throw new Error('integrity check: ' + check); }
  const v = d.prepare("SELECT name FROM sqlite_master WHERE name = 'meta'").get()
    ? d.prepare("SELECT value FROM meta WHERE key = 'version'").get()?.value : null;
  if (v && v !== VERSION) d.exec('DROP TABLE IF EXISTS recordings; DELETE FROM meta;');
  d.exec(SCHEMA);
  // Columns added later: added in place, so an existing index is kept and not rebuilt
  const have = new Set(d.prepare('PRAGMA table_info(recordings)').all().map((c) => c.name));
  if (!have.has('watched_by')) d.exec('ALTER TABLE recordings ADD COLUMN watched_by TEXT');
  if (!have.has('watched_at')) d.exec('ALTER TABLE recordings ADD COLUMN watched_at INTEGER');
  return d;
}

export function open(file, log = () => {}) {
  close();
  let fresh = !fs.existsSync(file);
  try {
    db = connect(file);
  } catch (e) {
    if (fresh) throw e;
    moveAside(file, e.message, log);
    fresh = true;
    db = connect(file);
  }
  prepare();
  if (getMeta('version') == null) fresh = true;
  return fresh;
}

export function close() {
  try { db?.close(); } catch { /* already gone */ }
  db = null; q = null;
}

function prepare() {
  q = {
    insert: db.prepare(`INSERT OR IGNORE INTO recordings (${COLS.join(', ')}) VALUES (${COLS.map(() => '?').join(', ')})`),
    bySegment: db.prepare('SELECT * FROM recordings WHERE segment_id = ?'),
    byRel: db.prepare('SELECT * FROM recordings WHERE rel_path = ?'),
    piece: db.prepare('UPDATE recordings SET next_seq = next_seq + 1, bytes = bytes + ?, last_chunk_at = ? WHERE segment_id = ?'),
    finish: db.prepare('UPDATE recordings SET status = ?, closed_at = ?, duration_sec = ?, note = ?, by_client = ? WHERE segment_id = ?'),
    hidden: db.prepare('UPDATE recordings SET hidden = ? WHERE rel_path = ?'),
    watched: db.prepare('UPDATE recordings SET watched_by = ?, watched_at = ? WHERE rel_path = ?'),
    remove: db.prepare('DELETE FROM recordings WHERE rel_path = ?'),
    open: db.prepare("SELECT * FROM recordings WHERE status = 'open'"),
    staleOpen: db.prepare("SELECT * FROM recordings WHERE status = 'open' AND last_chunk_at < ?"),
    needBackup: db.prepare("SELECT * FROM recordings WHERE status = 'closed' AND bytes > 0 AND (backup_bytes IS NULL OR backup_bytes <> bytes)"),
    backedUp: db.prepare('UPDATE recordings SET backup_bytes = ? WHERE rel_path = ?'),
    resetBackup: db.prepare('UPDATE recordings SET backup_bytes = NULL'),
    all: db.prepare('SELECT rel_path, status, bytes, closed_at, last_chunk_at FROM recordings'),
    setBytes: db.prepare('UPDATE recordings SET bytes = ? WHERE rel_path = ?'),
    markClosed: db.prepare("UPDATE recordings SET status = 'closed', closed_at = ? WHERE rel_path = ?"),
    getMeta: db.prepare('SELECT value FROM meta WHERE key = ?'),
    setMeta: db.prepare('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'),
  };
}

export const getMeta = (key) => q.getMeta.get(key)?.value ?? null;
export const setMeta = (key, value) => q.setMeta.run(key, String(value));
export const markBuilt = () => setMeta('version', VERSION);

export function transaction(fn) {
  db.exec('BEGIN IMMEDIATE');
  try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; }
}

export const insert = (l) => q.insert.run(...toRow(l)).changes > 0;
export const bySegment = (id) => toRec(q.bySegment.get(String(id)));
export const byRel = (rel) => toRec(q.byRel.get(rel));
export const addPiece = (id, size, at) => q.piece.run(size, at, id);
export const finish = (l) => q.finish.run(l.status, l.closedAt ?? null, l.durationSec ?? null, l.note || '', l.byClient ? 1 : 0, l.id);
export const setHidden = (rel, hidden) => q.hidden.run(hidden ? 1 : 0, rel).changes > 0;
export const setWatched = (rel, by, at) => q.watched.run(by, at, rel).changes > 0;
export const remove = (rel) => q?.remove?.run(rel);
export const openRecordings = () => q.open.all().map(toRec);
export const staleOpen = (before) => q.staleOpen.all(before).map(toRec);
export const needBackup = () => q.needBackup.all().map(toRec);
export const backedUp = (rel, bytes) => q.backedUp.run(bytes, rel);
export const resetBackup = () => q.resetBackup.run();
export const allBrief = () => q.all.all();
export const setBytes = (rel, bytes) => q.setBytes.run(bytes, rel);
export const markClosed = (rel, at) => q.markClosed.run(at, rel);

const LISTED = '(bytes > 0)';
const DURATION = 'COALESCE(duration_sec, MAX(0, last_chunk_at / 1000 - unixepoch(started_at)))';

function where({ cabin = '', dateKey = '', hidden = 'visible', watched = '' }) {
  const c = [LISTED], p = [];
  if (hidden === 'visible') c.push('hidden = 0');
  if (hidden === 'only') c.push('hidden = 1');
  if (watched === 'yes') c.push('watched_at IS NOT NULL');
  if (watched === 'no') c.push('watched_at IS NULL');
  if (cabin) { c.push('cabin = ?'); p.push(cabin); }
  if (dateKey) { c.push('date_key = ?'); p.push(dateKey); }
  return { sql: 'WHERE ' + c.join(' AND '), p };
}

export function list(filter = {}, limit = 50, offset = 0) {
  const w = where(filter);
  const items = db.prepare(`SELECT * FROM recordings ${w.sql} ORDER BY started_at DESC, rel_path DESC LIMIT ? OFFSET ?`).all(...w.p, limit, offset).map(toRec);
  const total = db.prepare(`SELECT COUNT(*) n FROM recordings ${w.sql}`).get(...w.p).n;
  const hw = where({ ...filter, hidden: 'only' });
  const hiddenCount = db.prepare(`SELECT COUNT(*) n FROM recordings ${hw.sql}`).get(...hw.p).n;
  return { items, total, hiddenCount };
}

// Every listed recording, the oldest first
export const listedPaths = () => db.prepare(`SELECT rel_path FROM recordings WHERE ${LISTED} ORDER BY started_at, rel_path`).all().map((r) => r.rel_path);

export function facets(cabin = '') {
  const w = where({ cabin, hidden: 'all' });
  const cabins = db.prepare(`SELECT DISTINCT cabin v FROM recordings WHERE ${LISTED} ORDER BY v`).all().map((r) => r.v);
  const dates = db.prepare(`SELECT DISTINCT date_key v FROM recordings ${w.sql} ORDER BY v DESC`).all(...w.p).map((r) => r.v);
  return { cabins, dates };
}

// Every cabin that has recordings: how many are visible, and when it last recorded
export function cabins() {
  return db.prepare(`SELECT cabin, SUM(hidden = 0) files, MAX(last_chunk_at) last FROM recordings WHERE ${LISTED} GROUP BY cabin ORDER BY cabin`).all();
}

export function day(dateKey) {
  return db.prepare(`SELECT cabin, COUNT(*) files, COALESCE(SUM(${DURATION}), 0) seconds, COALESCE(SUM(bytes), 0) bytes, MAX(last_chunk_at) last
    FROM recordings WHERE ${LISTED} AND date_key = ? GROUP BY cabin ORDER BY cabin`).all(dateKey);
}

export function stats() {
  const a = db.prepare(`SELECT COUNT(*) count, COALESCE(SUM(bytes), 0) used, COUNT(DISTINCT cabin) cabins FROM recordings WHERE ${LISTED}`).get();
  const t = db.prepare(`SELECT COALESCE(SUM(${DURATION}), 0) sec, COALESCE(SUM(bytes), 0) bytes FROM recordings WHERE status = 'closed' AND bytes > 0 AND ${DURATION} > 5`).get();
  const last = db.prepare("SELECT MAX(started_at) v FROM recordings WHERE status = 'closed' AND bytes > 0").get().v;
  return { count: a.count, used: a.used, cabins: a.cabins, timedSec: t.sec, timedBytes: t.bytes, lastSaved: last };
}
