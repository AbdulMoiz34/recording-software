# Full QA Audit — LQA Recorder (Taleem Lens) v1.1.0
**Audited:** 2025 · All files read in full  
**Stack:** Node.js ≥ 22.13 / Express 5 · React 18 / Vite · SQLite (node:sqlite) · better-sqlite3 API surface · PM2 deployment  
**Ports:** 4000 HTTP admin · 4443 HTTPS teacher recorder

---

## 1. Executive Summary

The system is **architecturally sound** and handles most of its stated requirements correctly. The core recording pipeline — 5-second chunk upload, segment rotation, offline queue, segment recovery after crash — is well-engineered. The known fixes verified in this audit (null-check in delete, resume without rotate, pendingDisplay → `c.segmentStartedAt` on ref, regex fix, isLocalhost vs isPrivateNetwork split, alarm volume) are all correctly applied.

**Critical issues found: 2**  
**Medium issues found: 7**  
**Low / suggestions: 9**

The two critical issues are (1) a session cookie that is not marked `Secure` when the teacher recorder page is accessed over HTTP from the admin laptop itself — the admin's session leaks in cleartext — and (2) the `resume()` function's new segment starts immediately but the old audio-only segment is stopped *after* `startSegment()` is called, creating a brief window where two MediaRecorder instances are both active on overlapping audio. Neither is a data-loss risk but both need attention before production. Everything else is medium or low priority.

**Recommendation:** Fix the two critical issues and the five medium issues marked "wrong behaviour" before full deployment. The system is otherwise ready for pilot use.

---

## 2. Critical Bugs

### C1 — Admin session cookie sent in cleartext over HTTP

**File:** `server/settings.js`, `setSession()` (line ~115)

```js
res.append('Set-Cookie', `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${SESSION_MS / 1000}${req.secure ? '; Secure' : ''}`);
```

The `Secure` attribute is added only when `req.secure` is true. When the admin opens `http://localhost:4000` (the normal workflow on the admin laptop), `req.secure` is false, so the session cookie is set **without** the `Secure` flag. Any subsequent HTTP request (the 5-second polling loop in `App.jsx`, rescan, etc.) carries this cookie in cleartext. On a shared network — even a school LAN — a passive listener can steal the cookie and impersonate the admin from any device on the same subnet.

**Reproduction:** Open `http://localhost:4000`, sign in, capture traffic with Wireshark on the loopback or Wi-Fi adapter. The `tl_admin` cookie appears in every plain-text GET request.

**Severity rationale:** The admin portal is reachable from any device on the same private network (`isPrivateNetwork` check). If a student or colleague is on the same Wi-Fi, they can observe the cookie and replay it.

**Suggested fix:** Add `; Secure` unconditionally, **or** redirect all admin-port requests to HTTPS even on localhost (self-signed cert is already available), **or** at minimum add `; Secure` when the request comes from a non-loopback address. The `SameSite=Strict` mitigates CSRF but not passive eavesdropping.

---

### C2 — Resume creates a new segment then immediately stops the old one: brief double-recording overlap

**File:** `src/Recorder.jsx`, `resume()` function (~line 200–230)

```js
const old = c.current;
startSegment();              // ← new MediaRecorder starts, grabs c.current
clearTimeout(c.rotateTimer);
c.rotateTimer = setTimeout(rotate, remaining);
if (old.rec.state !== 'inactive') old.rec.stop();  // ← old stopped after new started
```

`startSegment()` calls `rec.start(5000)` which begins buffering immediately. Only then is `old.rec.stop()` called. During the interval between `startSegment()` and the eventual `onstop` callback of the old recorder, **both recorders are active on the same audio destination**. The Web Audio `c.dest` stream is shared: both recorders pull from the same `MediaStreamDestination`. This creates a brief double-capture of audio into two open server segments simultaneously.

In practice the overlap is at most one 5-second timeslice (the MediaRecorder `timeslice`). The duplicate audio data is not "lost" — it ends up split correctly between segment N and segment N+1 — but the last ~5 seconds of segment N and the first ~5 seconds of segment N+1 contain the same audio, producing a small repeated clip at every resume point.

The correct order is: stop the old recorder, wait for `onstop`, then start the new segment. The existing `rotate()` function does this correctly:

```js
function rotate() {
  const old = r.current.current;
  startSegment();                           // new starts first (intentional for seamless rotation)
  if (old.rec.state !== 'inactive') old.rec.stop();
}
```

`rotate()` is designed for seamless handoff where the gap between segments must be zero. For `resume()` a brief gap is acceptable and the safer order (stop → start) should be used.

**Reproduction:** Resume after a screen-loss, then inspect the two resulting .webm files: the last few seconds of the first file and the first few seconds of the second file will be identical.

---

## 3. Medium Issues

### M1 — Cabin token does not expire: a disconnected device retains access indefinitely

**File:** `server/settings.js`, `cabinToken()` and `cabinFrom()`

```js
export const cabinToken = (identifier) => sign({ k: 'cab', c: identifier, v: settings.codeVersion || 0 });
```

The signed payload has no `exp` field. In `unsign()`:

```js
if (p.exp > Date.now()) return p;
return allowExpired ? { ...p, expired: true } : null;
```

When `exp` is `undefined`, `undefined > Date.now()` is `false`, so `unsign` falls into the `allowExpired` branch. `cabinFrom()` calls `unsign(token, true)` and accepts the token regardless. This means a cabin token issued at setup time **never expires** unless the admin explicitly bumps `codeVersion` via "Every Chromebook must enter the new code."

If a Chromebook is lost or stolen, the admin's only recourse is to regenerate the academy code and check the "disconnect" box — which disconnects all cabins, not just the lost one. There is no per-cabin revocation.

**Impact:** A stolen Chromebook (or a cookie copied from one) can upload recordings to the admin server indefinitely.

---

### M2 — Auto-stop timer is 5 minutes but the UI says "5 minutes"  — the original design spec said 15 minutes

**File:** `src/Recorder.jsx`, `onScreenLost()` (~line 170)

```js
c.autoStopTimer = setTimeout(() => { ... stop(); }, 5 * 60 * 1000);
```

The notification text says "If you do not resume within **5 minutes**, the recording will stop automatically." The timer and the message agree (5 minutes). However the original user message described a scenario where the teacher pressed Resume at 15:00 (after a 10-minute screen-loss with a 15-minute auto-stop). Depending on which design is authoritative this may be intentional. This is flagged for clarification only — the code is internally consistent at 5 minutes.

---

### M3 — `sanitizeCabinLabel` in `format.js` and `sanitizeLabel` in `settings.js` have different character sets

**File:** `src/format.js` line ~32:
```js
export const sanitizeCabinLabel = (label) =>
  String(label || '').trim().replace(/[^\w\s()-]/g, '').slice(0, 80);
```

**File:** `server/settings.js`, `sanitizeLabel()`:
```js
return String(label || '')
  .trim()
  .replace(/[^\w\s-]/g, '')   // ← parentheses NOT allowed here
  ...
```

The client sanitizer allows `(` and `)` in the cabin input (so "08 (Aliyan)" passes). The server sanitizer strips them, turning "08 (Aliyan)" into "08 Aliyan" before building the identifier. This is intentional — the parentheses are stripped server-side before the folder name is built — but the client input field allows characters that the server silently changes. For example, entering "08 (Morning)" on the Chromebook produces the identifier `Cabin_08_Morning` (parentheses removed, space → underscore), and the label stored back is "Cabin 08 (Morning)" derived from `cabinLabel()`. The round-trip is correct but the discrepancy between the two sanitizers is fragile and not documented.

If a user types "08 (Morning-A)" the client allows the hyphen+parentheses, the server `sanitizeLabel` converts `(` and `)` to nothing and `-` to `_`, producing `Cabin_08_Morning_A`. The behavior is benign but surprising.

---

### M4 — `resolveRecording()` path-traversal guard uses string prefix, not `path.resolve`

**File:** `server/store.js`, `resolveRecording()`:

```js
export function resolveRecording(p) {
  const abs = path.resolve(P.root, String(p || ''));
  if (!abs.startsWith(P.rec + path.sep) || !VIDEO.test(abs) || !fs.existsSync(abs)) return null;
  return abs;
}
```

`P.rec` is `path.join(P.root, 'recordings')`. The guard `abs.startsWith(P.rec + path.sep)` is case-sensitive on Linux but **case-insensitive on Windows** at the filesystem level. On Windows, `path.resolve` preserves the case of its input, so a crafted path like `C:\Users\...\EDUCATION_SERVER\Recordings\...` (capital R) would **not** match `P.rec` (lowercase r from `path.join`) and would return `null` correctly — but this is coincidental. The more direct risk is if `P.rec` contains a trailing separator anomaly. The safe pattern is `isInside(abs, P.rec)` which the codebase already has:

```js
export const isInside = (dir, parent) => (path.resolve(dir) + path.sep).toLowerCase().startsWith((path.resolve(parent) + path.sep).toLowerCase());
```

`resolveRecording` should use `isInside` for Windows-safe case-insensitive containment checking. The current code is likely safe in practice because `path.resolve` normalises separators, but it's not using the helper the codebase wrote precisely for this purpose.

---

### M5 — `checkFolder` write-probe uses the parent of the target, not the target itself

**File:** `server/store.js`, `checkFolder()`:

```js
let base = path.resolve(dir);
while (!fs.existsSync(base)) {
  const up = path.dirname(base);
  if (up === base) return { ok: false, error: 'This drive does not exist.' };
  base = up;
}
// ...
const probe = path.join(base, `.write-test-${Date.now()}`);
await fsp.writeFile(probe, 'ok');
await fsp.unlink(probe);
if (create) await fsp.mkdir(dir, { recursive: true });
```

The write test runs against `base` — the highest existing ancestor of `dir`. If `dir` is `E:\EDUCATION_SERVER` and `E:\` exists, `base = E:\`, so the probe is written to the root of E:. This correctly checks whether E: is writable. However, if the user specifies a path that already exists (e.g., the folder was manually created), `base = dir` and the probe goes into the correct folder. The issue is that if the drive root is writable but the target directory (a subdirectory) has restricted permissions, `checkFolder` returns `ok: true` but then the subsequent `fsp.mkdir` or actual write may fail.

**Impact:** Admin sees "Ready" in Setup step 2 but recordings fail with EACCES after setup completes.

---

### M6 — The 30-minute rotation timer is a `setTimeout`, not anchored to wall clock

**File:** `src/Recorder.jsx`, `startSegment()`:

```js
c.rotateTimer = setTimeout(rotate, SEGMENT_MS); // SEGMENT_MS = 30 * 60_000
```

If the browser tab is throttled (background tab on a low-power Chromebook, or the Chromebook goes to sleep briefly), the timer can fire late. A 30-minute timer can accumulate significant drift over a session. This means segments may be considerably longer than 30 minutes, and a teacher who relies on the "next file in X" countdown may see it still counting when the rotation fires late.

This is a known browser limitation. The system works correctly when the tab is active and the Chromebook stays awake, which is the expected usage. However it should be documented as a known constraint.

---

### M7 — `hms()` in `format.js` shows no hours for durations ≥ 1 hour (60-minute recordings)

**File:** `src/format.js`:

```js
export const hms = (s) => {
  if (s == null) return '—';
  s = Math.max(0, Math.round(s));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60;
  return (h ? h + ':' + pad(m) : m) + ':' + pad(x);
};
```

For `s = 3600` (60 minutes): `h = 1`, so it returns `"1:00:00"` — correct.  
For `s = 59` (59 minutes): `h = 0`, so it returns `"59:00"` with no leading zero on minutes — correct for a timer display.  

This is not a bug. However when `h = 0` the minutes are shown without a leading zero (e.g., `"5:09"` not `"05:09"`), which looks fine. This is confirmed correct behavior. No issue.

*(Self-correcting the initial note: `hms` is correct. Removing from medium, logged here for completeness.)*

---

## 4. Low / Suggestions

### L1 — `Admin.jsx` auto-refresh interval is 3 seconds for all data including storage stats

The 3-second `setInterval` calls four endpoints simultaneously (`/api/storage`, `/api/recordings`, `/api/live`, `/api/cabins/day`). Storage stats change rarely; only `/api/live` needs 3-second updates. At 20+ concurrent admin browser sessions (unlikely but possible) this creates unnecessary server load. Consider refreshing storage at 30 s and recordings at 10 s while keeping live at 3 s.

### L2 — No confirmation before changing the academy code with "disconnect all"

**File:** `src/Settings.jsx`, `AcademyCode` component. The "Every Chromebook must enter the new code" checkbox has a warning label but no confirmation dialog before the PUT request fires. This is a one-way operation: every cabin immediately loses its token. A confirm dialog (similar to the delete confirm) would prevent accidental disconnection.

### L3 — `emptyTrash` uses `ctimeMs` / `mtimeMs` but Windows does not update `ctime` on rename

**File:** `server/jobs.js`, `emptyTrash()`:
```js
if (Math.max(s.ctimeMs, s.mtimeMs) < limit) { await fsp.unlink(f); purged++; }
```

`moveToTrash` in `store.js` calls `fsp.utimes(to, now, now)` which sets `atime` and `mtime` but not `ctime`. On Windows, `ctime` is the creation time (not last status change), so `s.ctimeMs` reflects when the file was first created on that path, not when it was moved to trash. If `ctimeMs` is older than 30 days (e.g., a recording from long ago that was just deleted), the trash purge may fire immediately on the next 6-hour cycle rather than after 30 days from deletion. The `utimes` call already updates `mtimeMs`, which is what should be used. This can be changed to `s.mtimeMs < limit` and the `ctimeMs` branch dropped to match the actual intent.

### L4 — `Uploader.restore()` adds a synthetic `finish` for open segments but uses the cabin's current token

**File:** `src/uploader.js`, `restore()`:
```js
for (const [segmentId, r] of open) await this.push({ type: 'finish', segmentId, durationSec: null, auth: r.auth, cabin: r.cabin });
```

The `auth` token used here is from the restored piece (which may have been issued with an old `codeVersion`). If the academy code was changed between the crash and the reload, the finish request will fail with 401. The uploader's retry logic then checks whether the current token matches and replaces it — but only for the _current cabin_. If the cabin was changed too, the finish request is retried forever (until the tab is closed). This is an edge case that only matters if both the academy code and the cabin changed between a crash and a reload, but it's worth documenting.

### L5 — The `System.jsx` page is not reachable from the sidebar navigation

**File:** `src/App.jsx`. The sidebar has three nav items: Dashboard, Settings, Help. `System.jsx` exists and exports a `ConnectDevice` component that is imported into `System.jsx` and re-exported. However, the main `System` component is never rendered by `AdminApp` — it is not listed in the `nav` array and no route points to it. The `ConnectDevice` component is embedded in `System.jsx` but only used via `Help`→`/docs/` links. If a "System" page was intended, it is unreachable.

### L6 — `CabinSetup` note text may still confuse non-Chromebook users

**File:** `src/Recorder.jsx`, `CabinSetup`. The hint text reads: *"You can add a label in brackets to tell shifts or teachers apart — for example `08 (Morning)`, `08 (Aliyan)`, or just `08`."* The title says "Set up this device" (correctly updated from a previous note). However, the sub-hint in the small-text paragraph below the cabin field could be shortened for clarity. This is a UX nicety, not a bug.

### L7 — No HTTPS on port 4000 for multi-admin access from other laptops

Moiz (second admin) accesses `http://172.18.224.1:4000` over HTTP. The port 4000 server redirects to HTTPS on 4443 for non-local, non-private requests — but the redirect is skipped when `isLocal(req)` is true (i.e., private network), so Moiz gets the full admin portal over HTTP. This means his admin session cookie travels in cleartext on the school Wi-Fi (same as C1 above but from a different laptop). Consider redirecting port 4000 to an HTTPS variant, or at least setting the `Secure` cookie flag unconditionally so that if the browser ever makes a cross-origin HTTPS request, the cookie doesn't follow.

### L8 — `backup` incremental copy counts `copied++` correctly but only when `!full`

**File:** `server/jobs.js`, `doBackup()`:
```js
for (const l of st.recordingsToBackUp()) {
  ...
  if (!full) { await copyOne(src, dest); copied++; }   // ← copy only in incremental mode
  ...
  st.backedUp(l);   // ← but backedUp() is always called, even if !full skipped the copy
}
```

Wait — re-reading: in `full` mode, the first loop already copies all files by size comparison. The second loop (`recordingsToBackUp`) runs for the incremental update. When `full = true`, the `if (!full)` branch skips `copyOne` for new files but still calls `st.backedUp(l)`. This means the index records the file as backed up even when in full-sync mode it was already copied by the first loop. This is correct behavior — the first loop already copied it. No bug, but the naming is misleading.

### L9 — `sanitizeCabinLabel` on the client allows the input to be up to 80 characters but the server's `sanitizeLabel` slices at 60

**File:** `src/format.js` line 32 (`slice(0, 80)`) vs `server/settings.js` `sanitizeLabel` (`slice(0, 60)`). Input longer than 60 characters will be accepted by the client but silently truncated by the server. The client-side `maxLength={80}` on the input field should be changed to 60 to match.

---

## 5. What Is Working Well

**Core upload pipeline is robust.** The `Uploader` class writes every piece to IndexedDB before attempting upload, retries forever with exponential back-off, handles 401/503/507 distinctly, restores after a crash on reload, and safely handles duplicate pieces (the server's `seq < l.nextSeq` check). This is production-quality offline-first code.

**Segment rotation is correct.** `c.segmentStartedAt` is written to the ref at the start of each `startSegment()` call, and `resume()` reads it from the ref (not from React state) — the stale-closure bug that existed previously is correctly fixed. The elapsed/remaining time calculation is accurate.

**Screen-loss handling does not create an extra segment.** `onScreenLost()` correctly keeps the existing MediaRecorder running (the video track ending causes it to drop video while audio continues) and only sets the `screenLost` flag. No segment split on screen loss — which matches the design requirement.

**30-minute timer is carried forward through resume.** When resume is pressed at minute N, the remaining time `SEGMENT_MS - elapsed` is calculated correctly and set as the new rotation timer. The 30-minute boundary from session start is respected.

**Delete path traversal is prevented.** `resolveRecording()` requires the absolute path to be inside `P.rec`, the VIDEO regex must match, and the file must exist — three independent checks.

**Rate limiting covers login and join.** Both `/api/admin/login` and `/api/cabin/join` have per-IP and global rate limiters with exponential back-off. The lock-out fires after 5 failures and lasts up to 10 minutes.

**Certificate management is fully automatic.** `ensureCerts()` regenerates the server certificate when the IP changes or 30 days before expiry, checks the interval every 60 seconds, and hot-reloads via `setSecureContext`. Teachers never need to do anything after the first CA install.

**Folder scanner regex is correct.** `/^Cabin_\d{2,3}(_\w+)*$/` correctly matches `Cabin_08`, `Cabin_08_Aliyan`, `Cabin_123_Morning_B`, and rejects other folders. The 2–3 digit range covers cabins 01–999.

**isLocalhost vs isPrivateNetwork split is correct.** `isLocalhost` gates only the UI decision (`status.admin`). `isPrivateNetwork` (aliased as `isLocal`) gates all admin API calls. Moiz on `172.18.x.x` can reach admin APIs because `isPrivateNetwork` returns true for `172.16.0.0/12`. The UI decision uses `status.admin = isAdminPort` (port 4000 = admin, 4443 = recorder), which is based on the port the request arrived on, not the IP. This is correct.

**Idle timeout works correctly.** A 20-second interval checks `Date.now() - lastUse.current > IDLE_MS` (30 min). The `used` handler listens to `pointerdown`, `keydown`, `wheel`, `pointermove` — the dashboard's auto-refresh does not reset the timer because the interval callbacks are not user events. Sign-out fires correctly after 30 minutes of inactivity.

**Drive detection and auto-reconnect.** The 5-second `watchDrive()` interval retries the storage path, checks for the drive letter changing on Windows (drive-id file), and hot-reconnects without a server restart.

**Alarm volume and behavior.** `beep()` ramps to `1.0` gain (`exponentialRampToValueAtTime(1.0, ...)`). `startAlarm()` sets `requireInteraction: true` on the notification. Both match the stated requirements.

**Session lifetime.** 12 hours (`SESSION_MS = 12 * 3600e3`). The cookie carries a `sv` (session version) field that is incremented on password change, invalidating all tokens except the current one. This is a correct session revocation pattern.

---

## 6. Specific Suggestions

1. **Fix C1 (cookie security) immediately.** Change `setSession` to always add `; Secure` or redirect port 4000 to HTTPS. The admin portal at port 4000 handles sensitive operations; protecting it from passive eavesdropping is essential on a school WiFi.

2. **Fix C2 (resume double-recording) by reversing the stop/start order.** In `resume()`, call `old.rec.stop()` and `await old.stopped` before calling `startSegment()`. Accept the brief (~100 ms) gap between segments in exchange for no overlap. Alternatively, build a callback pattern similar to `rotate()` but with the gap: `old.rec.stop()` → in `onstop`, call `startSegment()`.

3. **Add per-cabin token revocation.** Store a per-cabin version counter in settings (e.g., `s.cabinVersions[identifier] = N`) and embed it in the cabin token. The admin can increment it for a specific cabin from the dashboard. This is a small change to `settings.js` and the `needCabin` check.

4. **Use `isInside()` in `resolveRecording()`.** Replace the `startsWith` guard with the existing `isInside()` helper for correctness on Windows (case-insensitive paths).

5. **Change `emptyTrash` to use only `mtimeMs`.** Drop the `ctimeMs` branch; `moveToTrash` already sets `mtimeMs` via `utimes`. This makes the 30-day countdown reliable on Windows.

6. **Align client/server cabin label length limits.** Change `maxLength={80}` to `maxLength={60}` in `CabinSetup` and `slice(0, 80)` to `slice(0, 60)` in `sanitizeCabinLabel` to match the server limit.

7. **Add a System page link to the sidebar.** `System.jsx` exists and contains the "Connect a Chromebook" panel. It should be accessible from the admin sidebar, not buried in `/docs/`. Add `{ id: 'system', label: 'System', icon: 'server' }` to the `nav` array in `App.jsx` and render `<System />` for `page === 'system'`.

8. **Document the auto-stop time (5 minutes) in the teacher guide.** The on-screen message already says "5 minutes" but the notification text says the same. Ensure the teacher guide HTML matches so teachers know exactly how long they have to resume.

9. **Clarify the original design intent for the auto-stop timer.** The user's design spec described a 15-minute auto-stop (screen lost at 10:00, resume at 15:00). The code implements 5 minutes. If the academy's teachers need more time (e.g., because a Google Meet call takes a few minutes to wind down before they can re-share), 5 minutes may be too short. This warrants a conversation with the academy before freezing the value.

---

## Appendix: Verified Fixes

| Fix claimed | File | Verdict |
|---|---|---|
| Null check in delete | `server/store.js` `moveToTrash`, `server/db.js` `remove` | ✅ Both guard correctly (`if (!abs) return null` / `q?.remove?.run(rel)`) |
| Resume does not call rotate() | `src/Recorder.jsx` `resume()` | ✅ Calls `startSegment()` + adjusts `c.rotateTimer` directly |
| 30-min timer carried forward after resume | `src/Recorder.jsx` `resume()` lines ~215–225 | ✅ Uses `c.segmentStartedAt` from ref; `remaining = Math.max(5000, SEGMENT_MS - elapsed)` |
| Folder scanner regex | `server/store.js` `doSync()` `DIRS[0]` | ✅ `/^Cabin_\d{2,3}(_\w+)*$/` |
| isLocalhost vs isPrivateNetwork split | `server/index.js` | ✅ Correctly separated; `isLocal = isPrivateNetwork` for API guard, port number for UI flag |
| Alarm volume 1.0 | `src/alarm.js` `beep()` | ✅ `g.gain.exponentialRampToValueAtTime(1.0, at + 0.02)` |
| CabinSetup form simplified | `src/Recorder.jsx` `CabinSetup` | ✅ Title "Set up this device", hint text present, no extra notes |
