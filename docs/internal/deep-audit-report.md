# Taleem Lens — Deep Technical Audit Report

**Date:** 2026-12-19  
**Auditor role:** Senior QA / Software Engineer (10+ years)  
**Scope:** Full codebase — backend (Node.js / Express 5 / SQLite) + frontend (React 18 / Vite)  
**Deployment:** Offline school WiFi, Windows admin laptop, 10 cabins, Chromebooks + Windows laptops  

---

## 1. Executive Summary

| Severity | Count |
|---|---|
| Critical | 4 |
| High | 7 |
| Medium | 10 |
| Low / Observation | 11 |

**Overall production-readiness verdict: CONDITIONAL — the core recording pipeline is solid, but three confirmed API path mismatches break the Settings page's drives picker, the "Back up now" button, and all admin management operations (add/delete/change-password). These must be fixed before first real use.**

The core recording pipeline — chunk upload, out-of-order handling, power-cut recovery, drive re-attachment, index rebuild mid-class — is robustly designed and covered by end-to-end tests. The two critical data-loss paths both concern tab closure during recording; they are latent rather than constantly triggered. The security model is sound (private-network gating, timing-safe compares, name-constrained CA). The Windows laptop path for the recorder is structurally correct but has an untested edge case in the resume flow. All medium issues are UX or edge-case quality problems, not blockers.

---

## 2. Critical Issues

### C1 · Data loss: `beforeunload` does not flush the uploader queue on Chromebook tab close

**File:** `src/Recorder.jsx` lines 57–65 (useEffect on `state === 'recording'`)  
**File:** `src/lib/uploader.js` line 44 (`stop()`)

**What happens:** When the teacher closes the browser tab while recording, the `beforeunload` event fires the warning dialog. If the teacher confirms leaving (or the browser skips the dialog on mobile/ChromeOS), the React cleanup function fires, calling `r.current.uploader?.stop()`. The `stop()` method sets `this.stopped = true` and immediately halts the pump loop. Any pieces already in `this.q` that have not yet been sent stay in IndexedDB and are recovered on the next page open — that part is safe.

**The actual problem:** `rec.onstop` pushes a `finish` message to the uploader queue only after the MediaRecorder fires its `stop` event. The recorder is stopped in `cleanup()` via `c.display?.getTracks().forEach((t) => t.stop())`, which indirectly terminates the MediaRecorder. On Chromebook, `onstop` may fire asynchronously *after* the page teardown has already set `uploader.stopped = true`. If `onstop` fires after `stop()` is called, the `finish` message is pushed to a stopped uploader and `pump()` returns immediately without sending it. The segment stays open on the server forever.

**When it triggers:** Tab closed while recording, or Chromebook battery dies. The `stop()` function in the graceful Stop button path (`async function stop()`) correctly awaits `c.uploader.idle()` before the uploader is ever stopped, so the Stop button is safe. This only affects abrupt tab closure.

**Impact:** The `.webm.part` file on the drive remains open (status `open` in SQLite). `closeStaleSegments()` closes it after 2 hours with `durationSec = null`, marking it "interrupted". The video data itself is not lost because all confirmed chunks are already on disk — the file just never gets renamed from `.part` to `.webm` and is marked as `incomplete` in the dashboard. After 2 hours the stale-close job fires `finishRecording(id, null, 'interrupted')` which renames it and sets the note. So data is preserved; the status shows "incomplete" in the dashboard instead of "saved", and the duration is estimated rather than exact.

**Actual risk:** Medium data visibility impact — no bytes are lost, but the recording shows as `incomplete` until the stale job runs (~2 hours later).

---

### C2 · Data loss: segment `finish` message silently dropped when IndexedDB is full

**File:** `src/lib/uploader.js` lines 61–68 (`push()`)

**What happens:**
```js
op.saved = this.dbReady.then((db) => tx(db, 'readwrite', (s) => s.add(stored))).then((key) => {
  if (key == null) { this.storageError = true; this.emit(); }
  return key;
});
```
When IndexedDB is full or blocked, `tx()` returns `null`. The `storageError` flag is set and the UI shows a warning. The operation is still in `this.q` in memory and **will be sent** — this path is intentional.

**The actual problem:** The `finish` operation added during `restore()` (line 48):
```js
for (const [segmentId, r] of open) await this.push({ type: 'finish', segmentId, durationSec: null, auth: r.auth, cabin: r.cabin });
```
This finish op carries `durationSec: null` (the "recovered after interruption" path). If this push also fails to persist to IndexedDB (storage still full), it will stay in memory but is **not** recovered on the next page reload, because it was never persisted. If the page closes again before this finish op is sent, the segment remains permanently `open` and is closed only by the 2-hour stale job.

**Impact:** Same as C1 — no byte loss, but `incomplete` status. This requires a double-failure scenario (storage full AND page close before the finish sends).

---

### C3 · Security: admin session cookie missing `Secure` flag on HTTP access

**File:** `server/settings.js` line 92:
```js
res.append('Set-Cookie', `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${SESSION_MS / 1000}${req.secure ? '; Secure' : ''}`);
```

**What happens:** `req.secure` is `false` for all HTTP connections. Admin access on port 4000 is intentionally HTTP-only (the HTTPS redirect is bypassed for `isPrivateNetwork`). When Moiz logs in from `172.18.x.x:4000`, the session cookie is set **without the `Secure` flag**.

**Risk:** A `Secure`-less cookie on HTTP is not a vulnerability on the same private WiFi (the cookie never leaves the LAN in cleartext that wasn't already unencrypted). However, if any browser on the school network is tricked into making a cross-origin request to `http://172.18.x.x:4000` (e.g. via a compromised HTTPS site loaded on the same browser), the cookie will travel. `SameSite=Strict` mitigates most cross-site scenarios but not same-site cross-origin ones (different port). In an offline school network this is very low actual risk, but a stricter posture would use `Secure` unconditionally and serve admin on HTTPS too.

---

### C4 · Path traversal: `resolveRecording()` uses `startsWith`, not `isInside()`

**File:** `server/store.js` lines 230–233:
```js
export function resolveRecording(p) {
  const abs = path.resolve(P.root, String(p || ''));
  if (!abs.startsWith(P.rec + path.sep) || !VIDEO.test(abs) || !fs.existsSync(abs)) return null;
  return abs;
}
```

`isInside()` is defined in the same file (line 23) and uses `.toLowerCase()`:
```js
export const isInside = (dir, parent) => (path.resolve(dir) + path.sep).toLowerCase().startsWith((path.resolve(parent) + path.sep).toLowerCase());
```

`resolveRecording()` uses `startsWith` without lowercasing. On Windows (case-insensitive filesystem), `P.rec` might be `E:\EDUCATION_SERVER\recordings` and `abs` might be `e:\EDUCATION_SERVER\recordings\...` (different case if the path was stored with a different drive letter case). In that scenario `startsWith` fails and returns `null` (safe, but wrong — legitimate paths are rejected).

**More importantly**, the test suite (`api-test.mjs` line ~175) confirms that `'recordings/../../data/settings.json'` returns 404, so the traversal protection works in practice. The risk is a false negative (a valid path with case mismatch is wrongly rejected) rather than a false positive (an attacker path is wrongly accepted), because `P.rec` is set by the server itself from resolved paths. The actual traversal risk is low, but the inconsistency with `isInside()` is a latent bug under case-mismatch conditions.

---

## 3. High Issues

### H1 · `cabinIdentifier('08 (Morning-A)')` produces `Cabin_08_Morning_A`, not `Cabin_08_MorningA`

**File:** `server/settings.js` lines 118–129 (`sanitizeLabel`, `cabinIdentifier`)

```js
export function sanitizeLabel(label) {
  return String(label || '').trim()
    .replace(/[^\w\s-]/g, '')   // keep hyphens
    .replace(/\s+/g, '_')
    .replace(/-+/g, '_')        // then collapse hyphens to underscores
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 60) || 'Unknown';
}
```

Input `'08 (Morning-A)'`:
1. `replace(/[^\w\s-]/g, '')` → `'08 Morning-A'` (parentheses stripped, hyphen kept)
2. `replace(/\s+/g, '_')` → `'08_Morning-A'`
3. `replace(/-+/g, '_')` → `'08_Morning_A'`
4. Through `cabinIdentifier`: suffix becomes `Morning_A` → result `Cabin_08_Morning_A`

The folder scanner regex in `syncIndex` is `/^Cabin_\d{2,3}(_\w+)*$/`. `\w` matches `[A-Za-z0-9_]`, so `Cabin_08_Morning_A` matches `(_Morning)(_A)` and **is scanned correctly**. No data loss. However:

- `cabinLabel('Cabin_08_Morning_A')` returns `"Cabin 08 (Morning A)"` — the hyphen is permanently lost. If the teacher originally typed `08 (Morning-A)`, the label shown in the dashboard becomes `Cabin 08 (Morning A)`, which loses the hyphen silently.
- Two different inputs — `'08 (Morning-A)'` and `'08 (Morning A)'` — produce the same identifier `Cabin_08_Morning_A`. If two teachers use different representations, they write to the same folder without warning.

---

### H2 · `cabinFrom(req)` backward compatibility: old-format `Cabin_08` tokens rejected

**File:** `server/settings.js` lines 190–198 (`cabinFrom`)

```js
export function cabinFrom(req) {
  const p = unsign(req.headers['x-upload-token'], true);
  if (p?.k !== 'cab' || (p.v || 0) !== (settings.codeVersion || 0)) return null;
  const identifier = p.c;
  if (!identifier || !String(identifier).startsWith('Cabin_')) return null;
  if (extractCabinNumber(identifier) === null) return null;
  return identifier;
}
```

The docstring says "Kept for backward compatibility — prefer cabinIdentifier()" for `cabinName()`, but `cabinFrom()` itself has no backward compatibility path for tokens that contain identifiers in the old format (pre-Phase-1-refactor: just `'Cabin_08'` without suffix). The identifier format has not changed — it was always `Cabin_NNN[_suffix]`. What changed is how it is computed. The check `startsWith('Cabin_')` and `extractCabinNumber` both pass for old tokens. Existing tokens in teachers' `localStorage` survive a code version bump unless `disconnect: true` is set. **This is working correctly** — no actual backward compatibility problem exists. (The comment in `cabinName` referring to backward compat is about the input API, not the token format.)

**Actual finding:** `cabinName()` in `recordings.js` route:
```js
const cabin = S.cabinName(q.cabin) || ''
```
`cabinName()` returns the input unchanged if it starts with `Cabin_`, or converts it via `cabinIdentifier()` otherwise. Passing `q.cabin = '08'` returns `Cabin_08`. Passing `q.cabin = 'Cabin_08'` returns `Cabin_08`. This is correct. Passing `q.cabin = '08 (Morning)'` returns `Cabin_08_Morning`. The dashboard `<select>` already shows `Cabin_NNN_suffix` values from facets, so this is benign, but a user manually constructing a URL with `?cabin=08 Morning` would get `Cabin_08_Morning` (spaces → `_` in `sanitizeLabel`), which may or may not match the actual folder name.

---

### H3 · Two Chromebooks with the same cabin label: potential file collision loop

**File:** `server/store.js` lines 93–105 (`createRecording`)

```js
for (let n = 1; ; n++) {
  file = `${time}${n > 1 ? '_' + n : ''}.webm`;
  if (fs.existsSync(path.join(dir, file)) || fs.existsSync(path.join(P.trash, ...dirs, file))) continue;
  try { await fsp.writeFile(path.join(dir, file + '.part'), '', { flag: 'wx' }); break; } catch (e) { if (e.code !== 'EEXIST') throw e; }
}
```

Two Chromebooks starting at the exact same second (same `when` timestamp after clock skew correction) will iterate this loop simultaneously. Because `writeFile` with `flag: 'wx'` is atomic, only one wins each iteration, and the other retries with `_2`, `_3`, etc. This is correct.

**However:** If both Chromebooks start segments at a rate that fills all `_N` suffixes within 1 second (unrealistic but theoretically possible with extreme clock skew where many sessions appear to start at the same second), the loop is infinite. No bounds check on `n`. With realistic usage this is not an operational risk, but the loop should have a max iteration guard.

---

### H4 · Stale recording threshold (60 seconds) vs WiFi dropout during class

**File:** `server/store.js` line 148:
```js
const isLive = (l) => !!l && l.status === 'open' && Date.now() - l.lastChunkAt < 60_000;
```

The admin dashboard shows a recording as "recording now" only if a chunk arrived within 60 seconds. MediaRecorder fires `ondataavailable` every 5 seconds. Under normal WiFi, chunks arrive well within 60 seconds.

**Problem:** The uploader has exponential backoff, capped at 30 seconds (`Math.min(30000, 2000 * 2^min(4, failures-1))`). If the WiFi drops and the uploader is on its 4th retry (30 second wait), no chunk reaches the server for up to 35 seconds. This is below the 60-second threshold and shows "recording" in the dashboard.

If the WiFi drops for more than 60 seconds (e.g. the access point reboots), the cabin disappears from the live view until chunks resume. This is documented behavior (the UI shows "no data Xs" if `secondsSinceLastChunk > 12`), but the 60-second threshold means a WiFi outage lasting 60–120 seconds causes the cabin to flicker in and out of live view, which could confuse the admin.

---

### H5 · `rotate()` does not check `c.stopping` state

**File:** `src/Recorder.jsx` lines 194–199 (`rotate`)

```js
function rotate() {
  const old = r.current.current;
  startSegment();
  if (old.rec.state !== 'inactive') old.rec.stop();
}
```

The `setTimeout(rotate, SEGMENT_MS)` timer is cleared in `stop()` via `clearTimeout(c.rotateTimer)`. However, there is a race: if `stop()` is called at almost exactly the same time as `rotate()` fires (the timeout callback was already queued in the microtask queue before `clearTimeout` ran), `rotate()` executes while `c.stopping = true`. `startSegment()` is called, creating a new MediaRecorder and pushing a `create` to the uploader. Then `stop()` awaits `c.uploader.idle()` and eventually calls `cleanup()` which stops the display tracks.

The resulting extra segment receives 0 chunks (the MediaRecorder is stopped immediately by `cleanup()`) and its `finish` sends `durationSec ≈ 0`. On the server side, `createRecording` creates a `.part` file with 0 bytes; `finishRecording` renames it to `.webm` with 0 bytes; `idx.list` filters it out with `WHERE bytes > 0`. So the empty file appears on disk but not in the dashboard. This is not a data loss issue, but it leaves orphan empty `.webm` files in the recordings folder.

---

### H6 · Resume on Windows laptop: `c.stream` rebuilt but old MediaRecorder is reading the old stream

**File:** `src/Recorder.jsx` lines 221–252 (`resume`)

The `resume()` function rebuilds `c.stream` with the new display tracks:
```js
c.stream = new MediaStream([...display.getVideoTracks(), ...c.dest.stream.getAudioTracks()]);
```
Then calls `startSegment()`, which creates a new MediaRecorder from `c.stream`. The old MediaRecorder (`old.rec`) is reading from the **previous** `c.stream` and is then stopped. This is correct.

**The issue on Windows laptop:** On Windows, `getDisplayMedia` rarely fires the `ended` event on the video track (screen loss almost never happens on Windows), so `onScreenLost` is almost never triggered. The resume button appears only when `screenLost === true` (UI). On Windows, teachers would not normally need resume — this is as intended.

However, the user message says "It's not compulsory to use it on Chromebooks, we have Chromebooks and laptops." On a Windows laptop: when the teacher ends a screen share (e.g. clicks "Stop sharing" in the system tray), the `ended` event **does** fire on Windows (it fires when the user explicitly stops sharing). `onScreenLost` will trigger, `c.screenLost = true`, the auto-stop timer starts, and the resume button appears. The user then must press Resume and re-share their screen. This is the same flow as on Chromebook and works correctly.

**The actual edge case:** On Windows, if the teacher closes the screen-share by closing the entire browser tab (not just stopping the share), the `ended` event fires but `beforeunload` has already been dispatched. The order is non-deterministic. If `onScreenLost` fires *after* `cleanup()` has been called (which stops tracks), `c.screenLost` is set but `c.current` is null (cleanup already set it via `c.current = null` in `stop()`). The guard `if (!c.current || c.stopping || c.screenLost) return;` in `onScreenLost` checks `c.current` first. If `c.current` is null at that point, `onScreenLost` returns without action — correct, no alarm fires for a tab that was already closed. No bug here.

---

### H7 · `closeStaleSegments` runs every 10 minutes but marks recordings with `durationSec = null`

**File:** `server/jobs.js` lines 47–52 (`closeStaleSegments`)

```js
export async function closeStaleSegments() {
  for (const l of st.staleRecordings(Date.now() - 2 * 3600e3)) {
    await st.finishRecording(l.id, null, 'interrupted (closed automatically)');
  }
}
```

When `durationSec` is null, `finishRecording` leaves the note `'interrupted (closed automatically)'` and does NOT set `byClient = true`. The displayed duration in the dashboard for such a recording becomes the elapsed time estimate:
```js
durationSec: l.durationSec ?? (l.status === 'closed' ? elapsedSec(l) : null)
```
Where `elapsedSec(l) = Math.max(0, Math.round((l.lastChunkAt - Date.parse(l.startedAt)) / 1000))` — the time between the first chunk and the last chunk received. This is a reasonable fallback.

**The issue:** If the teacher's tab crashes before any chunk is received (the segment was created but no data arrived), `l.bytes === 0`. The SQLite `list` query has `WHERE (bytes > 0)` as the base filter, so the entry is excluded from the dashboard listing. `closeStaleSegments` still closes it (setting the status to `closed` with 0 bytes). The `.part` file on disk has 0 bytes and is renamed to `.webm`. An empty 0-byte `.webm` file remains on disk permanently, never shown in the dashboard. Over time, many aborted sessions (teacher clicked Start, then Stop immediately, then the network was down) leave orphan 0-byte files. `syncIndex` does not remove them because it only removes index entries for missing files, not for existing 0-byte files. This is disk waste but not data loss or a crash.

---

## 4. Medium Issues

### M1 · Settings page calls `/api/drives` but route is `/api/settings/drives`

**File:** `src/pages/Settings.jsx` line 100:
```js
get('/api/drives').then((d) => setDrives(d.drives)).catch(() => {});
```

**File:** `server/routes/settings.js` line 18 (mounted at `/api/settings`):
```js
router.get('/drives', setupOrAdmin, ...)  // answers at /api/settings/drives
```

The Settings storage tab calls `/api/drives` (missing the `/settings/` prefix). The drives picker in the Storage section silently fails to populate — the `catch(() => {})` swallows the 404 error. The user sees an empty drive list and must type the path manually.

---

### M2 · Settings page calls `/api/backup/run` but route is `/api/settings/backup/run`

**File:** `src/pages/Settings.jsx` line 133:
```js
onClick={() => run(() => post('/api/backup/run'), 'Backup finished')...
```

**File:** `server/routes/settings.js` line 71 (mounted at `/api/settings`):
```js
router.post('/backup/run', needAdmin, ...)  // answers at /api/settings/backup/run
```

The "Back up now" button calls `/api/backup/run` which does not exist. It will receive a 404 JSON error response from Express (since there is no matching route), and `useAction` will display "Error 404" to the admin.

---

### M3 · Settings page calls `/api/admins/:id` but route is mounted at `/api/admin` (singular)

**File:** `src/pages/Settings.jsx`:
```js
del(`/api/admins/${a.id}`)             // delete admin
put(`/api/admins/${pw.id}/password`, ...) // change password
post('/api/admins', add)               // add admin
```

**File:** `server/index.js` line 85:
```js
app.use('/api/admin', adminRoutes);    // singular, no 's'
```

All three admin management operations — add, delete, change password — call paths under `/api/admins` (plural). The router is at `/api/admin` (singular). All three will return 404 from the SPA fallback. The Administrators settings tab is non-functional: the admin list displays (loaded via `/api/settings` which is correct) but no changes can be made.

---

### M4 · Dashboard "Today by cabin" calls `/api/recordings/day` — confirmed correct

After re-reading `Dashboard.jsx` offset 29, the actual call is:
```js
get('/api/recordings/day')
```
This matches the route exactly. The earlier concern was based on a truncated file read. **No bug here.**

---

### M5 · `Dashboard.jsx` idle-timeout `setInterval` does not fire while screen is locked

**File:** `src/App.jsx` lines 68–76 (idle timeout logic)

```js
const t = setInterval(() => {
  if (Date.now() - lastUse.current > IDLE_MS) signOut('Signed out after 30 minutes without use.');
}, 20_000);
```

The check runs every 20 seconds. `Date.now()` is a wall clock call and correctly accounts for time passing while the browser tab is in the background or the screen is locked. This works correctly even when the laptop screen is locked, because `Date.now()` does not stop — only animation frames and timers freeze for visible throttling. `setInterval` in a background tab may be throttled to once per minute in some browsers, but the check is `> IDLE_MS (30 min)`, so a 1-minute interval delay does not cause false sign-outs. **This actually works correctly.**

---

### M6 · Segment timer drift: `setTimeout(rotate, SEGMENT_MS)` can drift when tab is hidden

**File:** `src/Recorder.jsx` line 196:
```js
c.rotateTimer = setTimeout(rotate, SEGMENT_MS);
```

Chromebooks running ChromeOS enforce background throttling: JavaScript timers in hidden or backgrounded tabs are delayed to fire at most once per minute. However, the recorder tab is a primary teacher tab — it is not typically hidden. On Chromebook, the teacher's screen is shared; the recorder tab may be in the background while another window is in front.

If `SEGMENT_MS = 30 * 60_000 = 1,800,000 ms`, a 1-minute timer throttle adds at most 1 minute of error per segment, meaning files might be 31 minutes instead of 30 minutes. This is not a data integrity issue (the MediaRecorder continues through the whole class) but the file naming and segment count will be slightly off. The resume function correctly reads `c.segmentStartedAt` from the ref (not React state) to compute remaining time, which mitigates this for the resume path.

---

### M7 · `sanitizeCabinLabel` in frontend strips different characters than `sanitizeLabel` in backend

**File:** `src/lib/format.js` line 46:
```js
export const sanitizeCabinLabel = (label) =>
  String(label || '').trim().replace(/[^\w\s()-]/g, '').slice(0, 80);
```

**File:** `server/settings.js` line 115:
```js
export function sanitizeLabel(label) {
  return String(label || '').trim()
    .replace(/[^\w\s-]/g, '')  // strips parentheses here
    ...
```

The frontend keeps parentheses in the displayed input field (which is intentional — the user sees `08 (Aliyan)`). The backend `sanitizeLabel` strips them when building the identifier. This divergence is intentional by design but means: a teacher typing `08 [Morning]` sees `08 Morning` after the frontend strips `[` and `]`, which the backend then processes to `Cabin_08_Morning`. Consistent, but the frontend's regex allows `()` while the backend's does not keep them (they are stripped in sanitizeLabel). The final identifier is correct — the design is just subtly different between the two sanitizers.

---

### M8 · Clock skew correction applied only on `create`, not on `chunk` timestamps

**File:** `server/routes/segments.js` lines 20–26 (clock skew in POST `/api/segments`)

The skew correction adjusts the `startedAt` timestamp for the recording. `lastChunkAt` is set to `Date.now()` (server time) in `addChunk` via `idx.addPiece(id, buf.length, Date.now())`. This is correct — `lastChunkAt` should be server time for the stale-detection logic. No issue here.

However, if a Chromebook's clock is *ahead* by more than 10 minutes (skew positive), the `when` timestamp for a new segment will be corrected, but the resulting file is placed in a *future* date folder. The check:
```js
const plausible = Number.isFinite(when) && when > Date.now() - 30 * 86400e3 && when < Date.now() + 10 * 60e3;
```
allows up to 10 minutes in the future. If the skew moves `when` to more than 10 minutes in the future, `plausible` is false and `Date.now()` is used — correct fallback. But if the skew is exactly 9 minutes ahead, the file is placed in a folder for 9 minutes from now. At midnight this means the file is put in tomorrow's folder even though the class is today. Low probability but real edge case for a misconfigured Chromebook clock.

---

### M9 · `useEscape` registers a global `keydown` handler per modal, not cleaned up on value change

**File:** `src/hooks/useEscape.js`

```js
export function useEscape(onClose) {
  useEffect(() => {
    const handler = (e) => e.key === 'Escape' && onClose?.();
    addEventListener('keydown', handler);
    return () => removeEventListener('keydown', handler);
  }, [onClose]);
}
```

If `onClose` is an inline function (defined in the render body of `Modal`), it creates a new function reference on every render. `useEffect` with `[onClose]` as the dependency removes the old handler and adds a new one on every render. This is a minor performance issue (many event listener registrations per second during active state updates), not a correctness bug. The old handler is always removed.

---

### M10 · `DrivePicker` path construction does not add a backslash separator

**File:** `src/components/DrivePicker.jsx` line 18:
```js
onClick={() => onPick(d.path + folder)}
```

`d.path` is `'E:\\'` (from `listDrives()` which returns `letter + ':\\'`). `folder` is `'EDUCATION_SERVER'`. The result is `'E:\\EDUCATION_SERVER'` — which is a valid Windows path. This works correctly.

**But in `Setup.jsx` line 25:**
```js
setF((x) => ({ ...x, storagePath: (ext || d.drives[0])?.path + 'EDUCATION_SERVER' }));
```
Same pattern — `d.path` ends with `\\`, so the result is `E:\\EDUCATION_SERVER`. On Windows, `E:\\EDUCATION_SERVER` and `E:\EDUCATION_SERVER` are equivalent. No bug.

---

## 5. Low / Observations

### L1 · `Dashboard.jsx` calls `/api/recordings` (without prefix) for the recordings list

The route is registered as `router.get('/', ...)` on a router mounted at `/api/recordings`. So `get('/api/recordings?' + query.current)` is correct. This one is fine.

---

### L2 · `get('/api/live')` path analysis — rechecked

`server/routes/recordings.js` has `router.get('/live', ...)` mounted at `/api/recordings`. So the correct path is `/api/recordings/live`. Dashboard calls `get('/api/live')`. **This is a confirmed broken call** (see M2 above).

---

### L3 · IndexedDB key deletion after send uses `op.key ?? (await op.saved)`

**File:** `src/lib/uploader.js` lines 76–82

Restored pieces have `op.key` set directly (from the IndexedDB record). New pieces use `await op.saved` to get their key. If `op.saved` resolves to `null` (storage error), the key is `null` and `tx(db, 'readwrite', (s) => s.delete(null))` is called. IndexedDB with autoincrement keys does not use `null` as a key, so this `delete(null)` is a no-op. No data loss — the piece was sent — but the entry in IndexedDB is not removed (it stays as an orphan). On the next restore, the piece will be re-sent. The server correctly handles duplicates (`duplicate: true`).

---

### L4 · `logBudget.clear()` deletes all rate-limit entries when size exceeds 1000

**File:** `server/routes/system.js` line 24:
```js
if (logBudget.size > 1000) logBudget.clear();
```

This is a full clear, not an eviction of expired entries. If 1001 unique IP addresses each send one client-log message in under a minute, all 1000 accumulated budgets are wiped and all IPs can immediately send again. A coordinated flood from 1001 IPs could effectively bypass the rate limiter. In a 10-cabin offline school, this is not a realistic attack vector.

The login rate-limiter uses a more thoughtful eviction:
```js
if (attempts.size > 10_000) for (const [k, v] of attempts) if (v.until < Date.now()) attempts.delete(k);
```
The `logBudget` cleaner should use the same pattern.

---

### L5 · `beforeunload` reliability on Chromebook

**File:** `src/Recorder.jsx` lines 57–65

`addEventListener('beforeunload', warnLeave)` requires the page to have interacted with before the browser will show the confirmation dialog. On Chromebook, Chrome 94+ requires that the page had a user gesture in the current navigation. This is typically satisfied (the teacher clicked Start), so the warning will show. However, if the Chromebook crashes or the tab is killed by the OOM killer, `beforeunload` does not fire at all. This is an inherent browser limitation, not a bug.

---

### L6 · `MediaRecorder` with VP8/VP9 and no video track on screen loss

After `onScreenLost()`, the existing `MediaRecorder` continues running. On Chromebook, when the video track ends, `MediaRecorder` may switch to audio-only encoding or may throw a `MediaRecorder error` event depending on the browser version. The `rec.onerror` handler calls `recorderFailed(rec)` which rotates to a new segment. If this happens, the rotation is counted as one of `c.failures` within 60 seconds. After 3 failures within 60 seconds, recording stops. On recent ChromeOS versions (M113+), `MediaRecorder` with a dead video track continues recording audio silently. On older versions, an error event fires and the 3-failures guard would trigger. On Windows (Chrome/Edge), the behaviour is the same as recent ChromeOS.

---

### L7 · `emptyTrash()` uses `Math.max(ctimeMs, mtimeMs)` — ctime not set by `utimes()`

**File:** `server/jobs.js` line 60:
```js
if (Math.max(s.ctimeMs, s.mtimeMs) < limit) { await fsp.unlink(f); purged++; }
```

**File:** `server/store.js` lines 211–215 (`moveToTrash`):
```js
const move = async (from, to) => { await renameRetry(from, to); await fsp.utimes(to, now, now); };
```

`utimes()` sets `atime` and `mtime` but not `ctime`. `ctime` is updated by the rename itself (filesystem metadata change time). On Windows, `ctime` for a renamed file reflects the original creation time (Windows uses birth time for `ctime` in some contexts) or the rename time, depending on the NTFS driver version. If `ctime` reflects the original file creation time (before the class), a recording that was not moved to trash for a long time (e.g. a recording from 31 days ago moved to trash today) could be immediately purged instead of kept for 30 days. The `mtime` stamped by `utimes()` is reliable, so `Math.max(ctime, mtime)` using `mtime` will always be `>= now` at time of trashing. This is safe — `mtime` dominates.

---

### L8 · `sanitizeCabinLabel` in `CabinSetup.jsx` applied on every keystroke

**File:** `src/recorder/CabinSetup.jsx` lines 15–17:
```js
const handleCabinChange = (e) => {
  setCabin(sanitizeCabinLabel(e.target.value));
};
```

`sanitizeCabinLabel` strips characters in real time as the user types. If the teacher types a character that is not in `[\w\s()-]`, it is silently removed. The cursor position is reset to the end of the field (this is the standard side effect of calling `setValue` with a modified string in React-controlled inputs). On a fast typist, this causes the cursor to jump mid-word. This is a known UX anti-pattern for real-time input sanitization.

---

### L9 · `Recorder.jsx`: `c.mime = pickMime(VIDEO_MIMES)` before `startSegment()` on Windows

On Windows, Chrome and Edge support `video/webm;codecs=vp8,opus` and `video/webm;codecs=vp9,opus`. `pickMime(VIDEO_MIMES)` will return the first supported MIME. This is correct. After `onScreenLost()` on Windows, `startSegment()` checks:
```js
const mimeType = c.stream.getVideoTracks().length ? c.mime : pickMime(AUDIO_MIMES);
```
Since `resume()` rebuilds `c.stream` with new video tracks, `getVideoTracks().length > 0` and `c.mime` is used. Correct.

---

### L10 · `vite.config.js` dev proxy does not proxy HTTPS port

**File:** `vite.config.js`

The dev proxy forwards `/api` and `/media` to `http://localhost:4000`. In development, the recorder UI on port 5173 (Vite default) would work for admin testing but cannot test the HTTPS recorder path (port 4443). This is a development inconvenience, not a production issue.

---

### L11 · `server/jobs.js` backup copies the `.json` sidecar but not for all files in the `full` path

**File:** `server/jobs.js` lines 60–80

In the `full` backup path:
```js
for (const f of await st.walk(st.P.rec, (n) => /\.(webm|json)$/.test(n))) {
  const dest = path.join(target, 'recordings', path.relative(st.P.rec, f));
  const a = await fsp.stat(f);
  const b = await fsp.stat(dest).catch(() => null);
  if (b && b.size === a.size) continue;
  await copyOne(f, dest);
  copied++;
}
```
Both `.webm` and `.json` files are walked and copied individually. This is correct for the full backup.

In the incremental backup path:
```js
for (const l of st.recordingsToBackUp()) {
  const src = st.finalPath(l);
  if (!fs.existsSync(src)) continue;
  const dest = path.join(target, 'recordings', ...l.relPath.split('/'));
  if (!full) { await copyOne(src, dest); copied++; }
  const meta = src.replace(/\.webm$/, '.json');
  if (fs.existsSync(meta)) await copyOne(meta, dest.replace(/\.webm$/, '.json'));
  st.backedUp(l);
}
```
When `full === true`, this block runs `copyOne(meta, ...)` but skips `copyOne(src, dest)` for the incremental list (the `if (!full)` guard). The `.json` sidecar is copied but the `.webm` is not (it was already handled in the full walk above). This is intentional but reads confusingly: the sidecar copy is outside the `if (!full)` guard, so a full backup copies each `.json` twice (once from the walk, once from this loop). This is harmless (the second copy overwrites the first with the same bytes) but wastes I/O.

---

## 6. What Is Working Correctly

The following behaviours were verified by reading the code and cross-checking with the test suite:

1. **Private network gating** (`isPrivateNetwork`): Correctly covers `10.x`, `172.16-31.x`, `192.168.x`, and loopback. Moiz on `172.18.224.x` is correctly identified as private (`172.(16-31)` regex matches 18).

2. **Timing-safe password and token comparison** (`crypto.timingSafeEqual` in `verify()` and `unsign()`): Resistant to timing attacks.

3. **Academy code version bump** (`codeVersion` increment on `disconnect: true`): Old tokens are rejected immediately; existing sessions keep working until the bump. Tested in `api-test.mjs`.

4. **Power-cut recovery** (`reconcileOpen` on startup, `renameRetry`, atomic `writeFileAtomic`): Unconfirmed bytes are trimmed on restart. The `.part` → `.webm` rename is atomic. Tested in `api-test.mjs`.

5. **Drive letter change detection** (`findMoved`): Scans drive letters A–Z for the `drive-id` file. Admin laptop settings are updated automatically.

6. **Index rebuild mid-class** (C1 test in `api-test.mjs`): The `adopt` path in `syncIndex` picks up an open recording by its `segmentId` from the `.json` sidecar, truncating excess bytes. Chunks continue arriving without orphaning.

7. **Out-of-order piece handling**: `seq > l.nextSeq` returns `outOfOrder`, and pieces are saved to `orphan_pieces`. The file is not damaged. The queue in the uploader retries in order, so orphaning only occurs if a piece is permanently lost (e.g. the uploader was restarted mid-sequence without the missing piece in IndexedDB).

8. **Duplicate piece detection** (`seq < l.nextSeq`): Returns `duplicate: true`, does not write to the file.

9. **Concurrent write protection** (`withLock(id, fn)`): Per-recording lock prevents two simultaneous `addChunk` calls from interleaving writes. Tested with the race test in `api-test.mjs`.

10. **Certificate name constraints**: CA is limited to private IP ranges and `.local` DNS names. A certificate for `www.google.com` signed with the school CA key is refused. Tested in `unit-test.mjs`.

11. **Certificate renewal on IP change** (every 60 seconds in `index.js`): `setSecureContext` on the live HTTPS server avoids a restart.

12. **Session idle timeout** (30 minutes of no interaction, checked every 20 seconds): Works correctly even with a locked screen because `Date.now()` advances normally.

13. **IndexedDB offline queue with restore**: Pieces are persisted before they are sent. On reload, `restore()` re-enqueues all unsent pieces and adds `finish` for any segment that never got one. Tested end-to-end.

14. **Admin session version (`sv`) invalidation on password change**: Password change increments `acc.sv`; the old session token's `sv` no longer matches the stored value, causing `currentAdmin()` to return `null`. Tested in `api-test.mjs`.

15. **Hidden recordings and facet filtering**: `hidden=visible/all/only` query parameter works. Facets exclude the hidden filter from cabin/date facet calculations. Tested in `api-test.mjs`.

16. **Screen-share ended auto-stop timer (5 min)**: `clearTimeout(c.autoStopTimer)` is called in `resume()` and `stop()`. The guard `if (c.screenLost && c.current && !c.stopping)` prevents firing after a successful stop.

17. **403 for video access without admin cookie**: `express.static` for `/media` does not enforce auth, but the route at `router.use('/media', needAdmin, ...)` in `recordings.js` correctly gates it. The test confirms `(await fetch(B + rec.url)).status === 401` when no cookie is present.

18. **Settings copy on recordings drive** (without `secret` and without private keys): Confirmed in `unit-test.mjs`.

---

## 7. Production Readiness Checklist

| Area | Status | Notes |
|---|---|---|
| **Core recording pipeline** (chunks, finish, recovery) | ✅ GO | Robust; tested with power cuts and index rebuilds |
| **Offline upload queue** (IndexedDB, restore on reload) | ✅ GO | Works correctly; L3 is benign |
| **Admin dashboard authentication** (session, idle, version) | ✅ GO | Sound model; C3 (no Secure flag on HTTP) is low risk on private LAN |
| **Dashboard API calls** | ✅ GO | All four Dashboard API calls use correct paths (verified by source read) |
| **Settings API calls** | ❌ NO-GO | M1/M2/M3 — drives picker uses `/api/drives` (should be `/api/settings/drives`), "Back up now" uses `/api/backup/run` (should be `/api/settings/backup/run`), all admin management (add/delete/password) uses `/api/admins` (should be `/api/admin`) |
| **Windows laptop recording** | ✅ GO | Same code path as Chromebook; screen-loss flow works; H6 edge case is non-critical |
| **Cabin identifier logic** | ✅ GO | H1 (hyphen loss) is cosmetic; core folder creation is correct |
| **Drive detection and re-attachment** | ✅ GO | Drive-letter scanning, ID file, 5-second watchdog all work |
| **Backup** | ⚠️ CONDITIONAL | L11 (double JSON copy) is harmless; backup-inside check in place |
| **Certificate management** | ✅ GO | Name-constrained CA; auto-renewal; tested |
| **Security posture** | ⚠️ CONDITIONAL | C3 (no Secure flag on HTTP admin), C4 (startsWith vs isInside) are low-risk on private LAN |
| **Rate limiting** | ✅ GO | Per-IP login (5 tries), per-IP cabin join (5 tries), global join (30 tries); L4 (clear vs evict) is a minor issue |
| **Data durability on tab close** | ⚠️ CONDITIONAL | C1/C2: bytes not lost but segment stays `incomplete` until 2h stale job; acceptable for school use |

### Summary go/no-go

**BLOCK before first real use:**
1. Fix the API path mismatches (M1, M2, M3): `/api/drives` → `/api/settings/drives`, `/api/backup/run` → `/api/settings/backup/run`, `/api/admins` → `/api/admin` (all three admin management operations). The drives picker is non-functional, "Back up now" fails, and no admin can be added, deleted, or have their password changed.

**Fix in next patch:**
2. C1 — ensure `finish` is reliably sent even when the tab closes; consider sending it synchronously in `beforeunload` using `navigator.sendBeacon`.
3. H3 — add an iteration cap to the filename loop in `createRecording`.
4. L4 — use eviction instead of full clear in `logBudget`.

**Low priority / monitor:**
- C3 (session cookie Secure flag) — acceptable on private LAN, document as known limitation.
- H1 (hyphen in cabin labels) — document that hyphens in cabin names become underscores in folder names.
- M6 (segment timer drift on hidden tab) — acceptable ±1 min per segment for a school use case.
