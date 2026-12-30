// Background jobs: backup copy, automatic clean-up, closing interrupted files.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import * as S from './settings.js';
import * as st from './store.js';

export const status = {
  backup: { lastRun: null, lastOk: null, copied: 0, error: '' },
  trash: { lastRun: null, purged: 0 },
};
let backupRun = null;

// Copy saved recordings to the backup folder. Every 15 minutes: only what changed, from the index.
// Once a day, at night (22:00–06:00, never during classes), and when the backup folder changes:
// a full check of every file on both drives, by size. Its date is kept in the index.
export const BACKUP_INSIDE = 'The backup folder cannot be inside the recordings folder. Use another drive.';
const atNight = () => { const h = new Date().getHours(); return h >= 22 || h < 6; };
export function runBackup({ full = false } = {}) {
  if (!backupRun) backupRun = doBackup(full).finally(() => { backupRun = null; });
  return backupRun;
}

async function copyOne(src, dest) {
  await fsp.mkdir(path.dirname(dest), { recursive: true });
  await fsp.copyFile(src, dest + '.copying');
  await st.renameRetry(dest + '.copying', dest);
}

async function doBackup(full) {
  const cfg = S.get().backup;
  if (!cfg.enabled || !cfg.path || !st.P || !st.available) return status.backup;
  status.backup.lastRun = new Date().toISOString();
  let copied = 0;
  try {
    const target = path.resolve(cfg.path);
    if (st.isInside(target, st.P.root)) throw new Error(BACKUP_INSIDE);
    await fsp.mkdir(target, { recursive: true });
    if (st.backupTarget() !== target) { st.resetBackups(); st.setBackupTarget(target); full = true; }
    if (atNight() && Date.now() - st.lastFullBackup() > 20 * 3600e3) full = true;
    if (full) {
      for (const f of await st.walk(st.P.rec, (n) => /\.(webm|json)$/.test(n))) {
        const dest = path.join(target, 'recordings', path.relative(st.P.rec, f));
        const a = await fsp.stat(f);
        const b = await fsp.stat(dest).catch(() => null);
        if (b && b.size === a.size) continue;
        await copyOne(f, dest);
        copied++;
      }
      st.setLastFullBackup(Date.now());
    }
    const todo = st.recordingsToBackUp();
    const numbers = path.join(st.P.logs, 'numbers.csv');
    if ((full || todo.length) && fs.existsSync(numbers)) await copyOne(numbers, path.join(target, 'system_logs', 'numbers.csv'));
    for (const l of todo) {
      const src = st.finalPath(l);
      if (!fs.existsSync(src)) continue; // removed by hand: the daily index sync forgets it
      const dest = path.join(target, 'recordings', ...l.relPath.split('/'));
      if (!full) { await copyOne(src, dest); copied++; }
      const meta = src.replace(/\.webm$/, '.json');
      if (fs.existsSync(meta)) await copyOne(meta, dest.replace(/\.webm$/, '.json'));
      st.backedUp(l);
    }
    status.backup = { ...status.backup, lastOk: new Date().toISOString(), copied, error: '' };
    if (copied) st.log(`BACKUP ${copied} file(s) copied to ${target}`);
  } catch (e) {
    status.backup = { ...status.backup, error: e.message, copied };
    st.log(`BACKUP failed: ${e.message}`);
  }
  return status.backup;
}

// Recordings are kept until an admin deletes them. Deleted ones wait 30 days in the trash
// folder (to undo a mistake), then are removed for good.
export const TRASH_DAYS = 30;
export async function emptyTrash() {
  if (!st.P || !st.available || !fs.existsSync(st.P.trash)) return;
  status.trash.lastRun = new Date().toISOString();
  const limit = Date.now() - TRASH_DAYS * 86400e3;
  let purged = 0;
  for (const f of await st.walk(st.P.trash, () => true)) {
    const s = await fsp.stat(f);
    // dated when it was moved to the trash (store.js moveToTrash)
    if (Math.max(s.ctimeMs, s.mtimeMs) < limit) { await fsp.unlink(f); purged++; }
  }
  if (purged) st.log(`TRASH emptied: ${purged} file(s) deleted more than ${TRASH_DAYS} days ago removed`);
  status.trash = { ...status.trash, purged };
}

// The teacher closed the tab or the laptop died: close files that got nothing for 2 hours.
// Closing is not the end: if the Chromebook comes back later, its pieces are still added.
export async function closeStaleSegments() {
  for (const l of st.staleRecordings(Date.now() - 2 * 3600e3)) {
    await st.finishRecording(l.id, null, 'interrupted (closed automatically)');
  }
}

// Once a day: compare the index with the files (videos moved or deleted by hand)
export async function dailySync() {
  if (st.available && Date.now() - st.lastSync() > 24 * 3600e3) await st.syncIndex('daily check');
}

// A copy of the settings on the recordings drive: if the admin laptop dies, plug the drive into a
// new laptop and restore it. The copy leaves out what would let a thief act as the school:
// the session secret and the private keys. (Restoring = everyone signs in again, and the
// Chromebooks install the new certificate once.)
export async function saveConfigCopy() {
  if (!st.P || !st.available || !S.get().configured) return;
  const dest = path.join(st.P.logs, 'config_backup');
  await fsp.mkdir(path.join(dest, 'certs'), { recursive: true });
  const { secret, ...safeSettings } = S.get();
  await st.writeFileAtomic(path.join(dest, 'settings.json'), JSON.stringify(safeSettings, null, 2));
  const ca = path.join(S.DATA_DIR, 'certs', 'ca.crt');
  if (fs.existsSync(ca)) await fsp.copyFile(ca, path.join(dest, 'certs', 'ca.crt'));
}

export function startJobs() {
  const safeRun = (fn) => () => fn().catch((e) => st.log(`JOB error: ${e.message}`));
  setTimeout(safeRun(saveConfigCopy), 30_000);
  setInterval(safeRun(saveConfigCopy), 60 * 60_000);
  setTimeout(safeRun(runBackup), 60_000);
  setInterval(safeRun(runBackup), 15 * 60_000);
  setInterval(safeRun(emptyTrash), 6 * 60 * 60_000);
  setTimeout(safeRun(emptyTrash), 5 * 60_000);
  setInterval(safeRun(closeStaleSegments), 10 * 60_000);
  setTimeout(safeRun(dailySync), 2 * 60_000);
  setInterval(safeRun(dailySync), 60 * 60_000);
}
