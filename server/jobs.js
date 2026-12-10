// Background jobs: backup copy, automatic clean-up, closing interrupted files.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import * as S from './settings.js';
import * as st from './store.js';

export const status = {
  backup: { lastRun: null, lastOk: null, copied: 0, error: '' },
  retention: { lastRun: null, moved: 0, purged: 0 },
};
let backupRun = null;

// Copy every saved lesson that is not yet in the backup folder (same path, same size).
// If a copy is already running, wait for it instead of starting a second one.
export function runBackup() {
  if (!backupRun) backupRun = doBackup().finally(() => { backupRun = null; });
  return backupRun;
}

async function doBackup() {
  const cfg = S.get().backup;
  if (!cfg.enabled || !cfg.path || !st.P) return status.backup;
  status.backup.lastRun = new Date().toISOString();
  let copied = 0;
  try {
    const target = path.resolve(cfg.path);
    if ((target + path.sep).toLowerCase().startsWith((st.P.root + path.sep).toLowerCase())) throw new Error('The backup folder cannot be inside the recordings folder. Use another drive.');
    await fsp.mkdir(target, { recursive: true });
    const files = await st.walk(st.P.rec, (n) => /\.(webm|json)$/.test(n));
    for (const f of files) {
      const rel = path.relative(st.P.rec, f);
      const dest = path.join(target, 'recordings', rel);
      const a = await fsp.stat(f);
      let b = null;
      try { b = await fsp.stat(dest); } catch {}
      if (b && b.size === a.size) continue;
      await fsp.mkdir(path.dirname(dest), { recursive: true });
      await fsp.copyFile(f, dest + '.copying');
      await fsp.rename(dest + '.copying', dest);
      copied++;
    }
    status.backup = { ...status.backup, lastOk: new Date().toISOString(), copied, error: '' };
    if (copied) st.log(`BACKUP ${copied} file(s) copied to ${target}`);
  } catch (e) {
    status.backup = { ...status.backup, error: e.message, copied };
    st.log(`BACKUP failed: ${e.message}`);
  }
  return status.backup;
}

// Lessons older than N days go to the trash; the trash is emptied after M days
export async function runRetention() {
  const { days, trashDays } = S.get().retention;
  if (!st.P) return;
  status.retention.lastRun = new Date().toISOString();
  let moved = 0, purged = 0;
  if (days > 0) {
    const limit = Date.now() - days * 86400e3;
    for (const f of await st.walk(st.P.rec, (n) => n.endsWith('.webm'))) {
      const s = await fsp.stat(f);
      if (s.mtimeMs < limit) { await st.moveToTrash(f, `AUTO-CLEAN (older than ${days} days)`); moved++; }
    }
  }
  if (trashDays > 0 && fs.existsSync(st.P.trash)) {
    const limit = Date.now() - trashDays * 86400e3;
    for (const f of await st.walk(st.P.trash, () => true)) {
      const s = await fsp.stat(f);
      // ctime = when the file was moved into the trash
      if (Math.max(s.ctimeMs, s.mtimeMs) < limit) { await fsp.unlink(f); purged++; }
    }
    if (purged) st.log(`TRASH emptied: ${purged} file(s) older than ${trashDays} days removed`);
  }
  status.retention = { ...status.retention, moved, purged };
}

// A teacher closed the tab or the laptop died: close files that got nothing for 2 hours.
// Closing is not the end: if the Chromebook comes back later, its pieces are still added.
export async function closeStaleSegments() {
  if (!st.P || !st.available) return;
  for (const seg of [...st.segments.values()]) {
    if (Date.now() - seg.lastChunkAt > 2 * 3600e3) {
      await st.finishSegment(seg, null, 'interrupted (closed automatically)');
    }
  }
  await st.pruneClosed();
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
  // copies made by version 1.0.0 contained the private keys: remove them
  for (const f of ['ca.key', 'server.key', 'server.crt', 'server.json']) await fsp.rm(path.join(dest, 'certs', f), { force: true });
}

export function startJobs() {
  const safeRun = (fn) => () => fn().catch((e) => st.log(`JOB error: ${e.message}`));
  setTimeout(safeRun(saveConfigCopy), 30_000);
  setInterval(safeRun(saveConfigCopy), 60 * 60_000);
  setTimeout(safeRun(runBackup), 60_000);
  setInterval(safeRun(runBackup), 15 * 60_000);
  setInterval(safeRun(runRetention), 60 * 60_000);
  setTimeout(safeRun(runRetention), 5 * 60_000);
  setInterval(safeRun(closeStaleSegments), 10 * 60_000);
}
