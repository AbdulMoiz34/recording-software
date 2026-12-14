# LQA Recorder — production audit

Version reviewed: **1.1.0** (source on `main`). Date: **14 December 2026**.

Scope: the server (`server/`), the teacher and admin app (`src/`), the installer (`installer/`), and the tests (`tests/`). This is a read of the code, not a run on a Chromebook or on the Windows laptop the product ships to. `HANDOVER.md` already says those two have never been done. Several findings below are the reason that gap matters.

Audience: ten teachers recording at once, one admin laptop, one external drive, no internet. The product promise is that a parent complaint can be watched later, and that Wi-Fi drops, power cuts, and a closed tab do not lose the class.

**Verdict: do not put ten cabins on this yet.** The normal path (one Chromebook, healthy index, pieces in order, Mac-like filesystem) is unusually carefully built. The failure paths the product claims to survive are not. Four of them lose video, lose audio, or lock the administrator out, and the UI reports success while that happens.

Counts: **4 critical, 12 high, 18 medium, 16 minor.**

---

## How it actually works

One Node process on the admin laptop listens on `0.0.0.0:4000` (HTTP) and `:4443` (HTTPS). Administration is accepted only from `127.0.0.1` / `::1`. Every other device gets the recorder, and admin routes return 403 even with a valid cookie (`server/index.js`).

A Chromebook joins once with a cabin number and an academy code, stores a signed token in `localStorage` (`tl-cabin`), and sends it as `X-Upload-Token`. There are no teacher accounts.

`getDisplayMedia` plus the microphone are mixed in an `AudioContext`. `MediaRecorder` emits a WebM/VP8/Opus blob every 5 seconds. Each blob is written to IndexedDB (`taleem-lens` / `queue`) and then posted, in order, to `/api/segments/:id/chunks/:seq`. The server appends it to `Cabin_NN/DD-MM-YYYY/HH-MM-SS.webm.part` and `fsync`s before answering. Every 30 minutes a second recorder starts, then the first stops. `finish` renames `.part` to `.webm` and writes a sidecar `.json`.

The videos and the `.json` files are the source of truth. `system_logs/index.db` (SQLite, WAL, synchronous FULL) is only an index. A missing or damaged index is rebuilt by walking the drive.

That design is the right one for a school with bad power and bad Wi-Fi. The bugs are in what the server tells the Chromebook, and in a few Windows-only tools the Mac test suite cannot see.

---

## What is already solid

Worth keeping. These are not padding; they are why the rewrite should be small.

- Admin APIs and `/media` are refused off localhost, including a copied session cookie. Tested.
- Passwords and the academy code are scrypt. Cookie and cabin token are HMAC-SHA256. Password compare is timing-safe. Forged cabin tokens are rejected.
- Chunks are serialized per recording (`withLock`). A duplicate sequence number is not written twice. Tested, including two parallel posts of the same piece.
- A power cut after a piece is on disk but not in the index truncates the file back to the indexed size on the next start, and the Chromebook sends that piece again. Tested.
- The drive carries `system_logs/drive-id`. A different USB stick that inherited the old letter is not used. An unplugged drive returns 503 and the piece stays on the Chromebook. Tested.
- Path traversal on delete is rejected (`recordings/../../…`). Tested.
- The school CA is name-constrained to private addresses. A cert for `www.google.com` signed with the stolen CA key is refused by TLS. Tested.
- The config copy on the recordings drive strips `secret` and does not copy private keys.
- Client log lines cannot inject extra log lines (newlines stripped, 60 lines/minute/IP).
- Security headers: `X-Content-Type-Options`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`. Cookies are `HttpOnly` and `SameSite=Strict`.
- Installer ACLs: `data\` is SYSTEM and Administrators only. The server runs as SYSTEM at boot, restarts on failure, and the installer turns off sleep and USB selective suspend.
- Empty files stay out of the dashboard until the first real piece. Late pieces of a **closed** file whose `.json` still matches are accepted after an index rebuild. Tested.

The test suite (98 API tests + 12 unit tests) matches that happy path and several failure paths. It does not run in CI. It has never run on Windows. It treats one data-loss behavior as a passing test (see C1 and H2).

---

## Critical

### C1 — An index rebuild silently throws away the rest of every class that is still recording

`server/store.js`, the rebuild inside `doSync`. A `.webm.part` file is imported as:

- `segment_id = null` (the Chromebook's id is dropped even when the sidecar `.json` has it)
- `status = 'stray'`
- `next_seq = null`

`addChunk` then refuses the piece (`unknown` when `nextSeq == null` or `status === 'stray'`). The route in `server/index.js` saves the bytes under `system_logs/orphan_pieces` and returns **HTTP 200** `{ orphaned: true }`.

`src/uploader.js` treats every 2xx as success and **deletes the piece from IndexedDB**. The teacher UI sets `online: true` and shows "Synced with the academy laptop".

So the file on the drive stops at whatever it contained at rebuild time. Every later 5-second piece is removed from the only automatic copy, and nobody is told. There is no tool that appends `.piece` files back onto the WebM. Piece 0 is the WebM header; if that piece is the one orphaned, the file on disk is an empty `.part` and the class is not playable at all.

The sidecar `.json` is not updated on each piece, only at create and at finish (`writeMeta` is called from `addChunk` only when the row is already `closed`). A rebuild cannot recover the piece count of an open file even if the segment id were kept.

This runs when `index.db` is missing, fails `quick_check`, or the schema version changes (`db.js` drops the table when `version !== '2'`). Yanking the USB cable during a write is a realistic way to get there. SQLite WAL on exFAT (the usual filesystem on a 1 TB stick) makes that more likely, not less. A version bump shipped during the school day does it to all ten cabins at once.

The API test rebuilds the index only after files are **finished**, then posts a late piece to a closed file. That passes. An open `.part` is never rebuilt in the test.

**What teachers see:** the red REC badge, "Synced", and a file that ends early. A parent complaint for the second half of the class cannot be answered.

### C2 — A failed chunk is not rolled back, so the retry corrupts the WebM

`addChunk` appends and `datasync`s, then updates SQLite. If the append works and `idx.addPiece` throws (SQLite `busy_timeout` of 5 seconds, disk full, locked index), the extra bytes stay in the file and `next_seq` does not move.

The Chromebook gets 500 or 507 and sends the **same sequence number** again. The server sees `seq === nextSeq` and appends the piece a second time. The WebM now contains a partial cluster plus a full duplicate. Players stop at the tear or play garbage.

The startup reconcile truncates unconfirmed bytes, but only when the process opens the drive again. This bug is the case where the process stays up. Disk-full is exactly when ten cabins are writing and the stick fills. The error handler returns 507 and does not truncate.

### C3 — The class can be recorded with no sound

`src/Recorder.jsx` `start()`:

1. `await getDisplayMedia` (the teacher spends several seconds in Chrome's share dialog)
2. `await getUserMedia` for the microphone (a second prompt)
3. only then `new AudioContext()`, then the mic and the system-audio track are connected into it

Chrome starts an `AudioContext` in the `suspended` state when the user-activation window has expired. Nothing calls `audioCtx.resume()` or checks `audioCtx.state`. A suspended context emits silence. The WebM has a picture and no voice.

The level meter is wired only to the microphone, not to system audio (the student's voice). A suspended context also holds the meter at zero. A teacher who does not stare at the meter will not know.

`HANDOVER.md` says a real Chromebook, including the student's voice, has not been tested. This is the first thing to test, and the code should resume the context before `MediaRecorder.start` regardless.

Related, same function: if system audio was not shared, the mic is opened with `echoCancellation: true`. Chrome's canceller will treat the student's voice coming out of the speakers as echo and strip it. The on-screen warning does not stop the recording.

### C4 — RESET-ADMIN.bat can replace the password with one nobody typed

`installer/RESET-ADMIN.bat` is the only recovery when every administrator password is lost. It runs:

```bat
powershell -NoProfile -Command "... Read-Host ... SecureStringToBSTR ..." > "%TEMP%\tl_pw.txt"
set /p TL_PASS=<"%TEMP%\tl_pw.txt"
"%~dp0node\node.exe" "...\reset-admin.js" "%TL_USER%" "%TL_PASS%"
```

`powershell` on Windows 10/11 is Windows PowerShell 5.1. When **cmd** redirects that process's stdout, PowerShell 5.1 writes UTF-16 LE. `set /p` reads the file in the console code page and stops at the first null. The string that reaches `reset-admin.js` is not the password that was typed. `reset-admin.js` then overwrites the account and prints "Done".

A password that contains `%` or `"` (both legal in Settings; the batch prompt says "letters and digits only" but the server does not enforce that) is expanded or breaks out of the quotes.

The new password is also a command-line argument, so it is visible to anyone who can read the process list for that moment, and it is written to `%TEMP%\tl_pw.txt` in the clear.

This has never been run on the academy laptop (`HANDOVER.md`). If it fails the way PowerShell 5.1 usually fails here, the school is locked out harder than before the reset.

---

## High

### H1 — A second tab closes the live file

`Uploader.restore()` loads every IndexedDB row and, for any segment that has no `finish` row yet, **enqueues a finish**. Opening the bookmark again, or refreshing, while a class is recording, starts a second uploader on the same queue. That finish renames `.part` to `.webm` while the first tab is still producing pieces.

There is no `BroadcastChannel` or `navigator.locks` guard. `beforeunload` only covers the tab that is recording.

After the premature finish, later pieces append to the `.webm` (the server allows late pieces). That can survive. It can also split the recording, write a second `.part` if finish failed halfway, and make the dashboard link point at the wrong file (`toApi` uses `.part` until status is `closed`). Two tabs also both delete IndexedDB keys. Do not assume this is harmless because duplicates are ignored.

### H2 — HTTP 200 plus "orphaned" deletes the only automatic copy

Same mechanism as C1, and it is intentional. `server/index.js` says a piece after a gap is kept aside so the queue does not block. The API test **asserts** that posting sequence 5 before sequence 1 returns 200, writes `orphan_pieces/…/000005.piece`, and leaves the WebM without that piece.

The queue is normally ordered, so a single healthy tab does not hit this. It is hit when:

- the index row is `stray` or has `next_seq` NULL (C1)
- the recording was deleted or never created
- another cabin posts the id
- two uploaders interleave and a sequence jumps

The Chromebook then deletes its copy. Recovery is a folder of raw blobs and a log line. No screen in the admin app mentions `orphan_pieces`. Backup does not copy that folder (`jobs.js` walks `.webm` and `.json` only).

Returning 200 was the wrong status. A retryable status (503) would have kept the piece on the device until the file could accept it.

### H3 — One bad piece blocks every later class on that Chromebook

`Uploader.pump` retries **every** failure, including 400, 401 that cannot be repaired, 404, and 413, with a backoff capped at 30 seconds. The head of the queue is never skipped and never parked.

A single oversized blob (MediaRecorder `start(5000)` is best-effort; if a browser emits the whole segment at Stop, class mode for 30 minutes is about 70 MB and smooth mode is about 250 MB, over the 100 MB body limit) returns 413 forever. Every class after that stays in IndexedDB and is never sent. The teacher sees "Not sent yet" with a growing queue and no way to drop the poison piece short of clearing site data, which also deletes the good pieces behind it.

503 and 507 should retry. 400 and 413 should not sit at the head of the queue forever.

### H4 — The 30-minute admin lock is only in the open tab

The session cookie lasts 12 hours (`SESSION_MS` in `server/settings.js`). The idle sign-out in `src/App.jsx` runs a timer **only while `AdminApp` is mounted and `admin` is set**. Closing the window, the lid, or the browser stops the timer. The cookie remains. Reopening the shortcut calls `/api/admin/me` and is still signed in.

`pointermove` counts as use, so a nudged mouse never signs out even when the tab is open.

Any signed-in administrator can set any other administrator's password, and their own, without the current password (`PUT /api/admins/:id/password`). Combined with a 12-hour leftover session on a laptop that sits in the office, that is the real exposure. The localhost boundary is otherwise good: a Chromebook cannot use the cookie.

Logout only clears the cookie. A copied cookie keeps working until it expires or the password's session version bumps. There is no server-side session list.

### H5 — Thirty wrong academy codes since boot, then one typo locks every new Chromebook

`/api/cabin/join` counts failures per IP (lock after 5) and on a global key `join-all` (lock after 30). `S.succeeded(key)` clears the per-IP counter only. **`join-all` is never cleared**, including after a correct code.

`failed()` does not reset `fails` when the lock expires. After 30 wrong codes in the life of the process, every later wrong code locks **all** joins for 10 minutes. Existing cabin tokens keep recording. New Chromebooks, and every Chromebook after "everyone must enter the new code", cannot join.

Ten teachers typing a code on rollout day, a few typos each, reaches 30. The counter lives in memory, so a restart also **clears** the brute-force protection. Both behaviors are wrong for a process that stays up for weeks.

### H6 — Deleting an "incomplete" file drops the class the Chromebook is still trying to send

The dashboard disables Delete only when `status === 'recording'`. Recording means "open and a piece in the last 60 seconds" (`isLive`). Anything older is "incomplete" and can be deleted.

If the drive was unplugged, or the Chromebook is in the 30-second backoff, `lastChunkAt` is older than 60 seconds. Delete moves the file to trash and removes the index row. The next pieces are unknown recordings, orphaned, and deleted off the Chromebook (H2). The class is gone from the playable file and from the device.

The server's own 409 ("being recorded right now") uses that same 60-second window, so it does not save you.

### H7 — Start accepts a window or a tab

`getDisplayMedia` is called with `displaySurface: 'monitor'`. Chrome treats that as a hint. The teacher can still pick a window or a tab. The code logs `displaySurface` and continues. A complaint review then shows a browser window, not the class.

Refuse to record unless `getSettings().displaySurface === 'monitor'`, and say so on screen. Same function never calls `navigator.wakeLock`. The admin laptop is set to never sleep. The Chromebooks are not. ChromeOS idle or a locked screen stops or freezes `getDisplayMedia` on many devices, and the only handling is the track `ended` event, which the teacher may not be looking at. A 3-hour session with the teacher not touching the Chromebook is the normal day.

### H8 — "Refresh" will not believe an empty recordings folder

`doSync` returns immediately when the walk finds zero videos but the index has rows ("the recordings folder looks empty"). That protects a half-read drive, which is good. It also means an administrator who moved or deleted **every** file in Explorer, then pressed Refresh, keeps every ghost row forever. Play returns 404. The test only deletes one file, so this path is untested.

A folder that cannot be read should abort the sync (that part is right). A folder that was read and is actually empty should be allowed to clear closed rows, with a confirmation.

### H9 — Settings are applied in memory before they are on disk, and the Windows replace can fail

`settings.update` runs the mutator, then `save()`. `save()` copies the old file to `.bak` and `fs.renameSync`s the temp file over `settings.json`. It does not retry.

On Windows, `MoveFileEx(MOVEFILE_REPLACE_EXISTING)` still returns `EPERM` when Defender or Search Indexer has the destination open. The recording renames retry for about two seconds (`renameRetry`, 8 attempts). The settings rename does not. `writeFileAtomic` (every sidecar `.json`, including the finish of a class) uses that short retry.

If `save()` throws, the API returns 500 and the UI shows an error, but the process already holds the new hash, the new academy code, or the new storage path. Until restart, behavior follows memory. After restart, it follows disk. A password change that "failed" can be live until the next reboot and then revert.

Finish of a class depends on overwriting the sidecar `.json`. If that rename loses the race with Defender, finish throws, the `.webm` may already have been renamed, and the index stays `open`. The dashboard then links to a `.part` that is empty or missing, while the real file is the `.webm`.

### H10 — HTTPS can be dead while System still prints the Chromebook URL

`httpsServer.on('error')` logs and continues. `network()` still lists `https://<ip>:4443` whenever a certificate exists, not when the port accepted connections. Port 4443 already in use, or a firewall the installer did not open, looks healthy on the System page. Teachers cannot start a recording (`isSecureContext` is false on the HTTP redirect target they never reach). Screen capture requires that URL.

### H11 — The library's folder view is one page, not the drive

`Tree` renders `shown`, which is the current page of 50 (`PAGE` in `src/Admin.jsx`). Ten cabins, 6 hours, one file per 30 minutes is about 120 files a day. The folder tree hides everything not on this page. There is no jump to a time of day. `HANDOVER.md` lists "go to a moment" and continuous playback as not started. For the stated job (a parent names a cabin and a time), the admin pages through a reverse-chronological list and watches one 30-minute file, then hunts for the next.

### H12 — Uploading a long outage can crash the Chromebook tab

`restore()` does `getAll()` on the queue. Six hours offline at class bitrate is on the order of 800 MB of blobs (the handover's own 8 GB/day figure for ten cabins is ~800 MB per cabin). IndexedDB will hold that. Pulling it all into one Chrome tab on a 4 GB Chromebook can kill the tab. The queue is still there, so the next open tries again. The cabin is stuck, and the teacher thinks the earlier class is "sending".

There is no cap, no streaming read, and no "pause capture when the device is low on space". If `indexedDB.add` fails, `storageError` is set and pieces exist only in the tab's memory. The warning is easy to miss under the REC badge. A crash then loses everything not yet confirmed.

---

## Medium

### M1 — Recording quality is not what Settings just saved

`/api/public` is fetched in the background. `start()` uses `config?.recording?.quality` or **class** if that request has not returned. A teacher who presses Start in the first seconds after opening the page ignores Smooth mode.

Quality is captured once per Start. The 30-minute rotation reuses it, which is right. The Settings page says "Changes apply at once." A class already running does not change bitrate until the next Start.

The bitrate table exists twice: `QUALITY` in `src/Recorder.jsx` and `BYTES_PER_HOUR` in `src/format.js`. They match today (250 kbps + 48 kbps, and 1000 + 64). The storage estimate will lie the day someone edits only one.

`width` / `height` / `frameRate` on `getDisplayMedia` are hints. Chrome often captures the full panel. 250 kbps at 1080p and 5 fps can be too blocky to see what a parent is asking about. Confirm on the real Chromebook panel, not on a desktop monitor.

### M2 — The duration on the dashboard is whatever the Chromebook says

`finishRecording` stores `durationSec` from the client whenever it is not `null`, and clears the note. There is no check against `lastChunkAt - startedAt` or against the file size. A clock step on the Chromebook, or a modified page, files a 30-minute class as a few seconds (or the reverse). The SQL fallback that computes duration from piece times is only used when the client sent `null`.

Negative durations are possible if the clock jumps backwards. `hms()` clamps for display. `SUM(duration)` for "today by cabin" does not.

### M3 — Backup is not a second copy you can trust in the moment

`copyOne` uses `copyFile` and `rename`, no `fsync`. A power cut can leave a backup file that is short while `backup_bytes` may already match, or a `.copying` file that is retried later. The retry path is fine when the size differs. It is not fine when a torn write happens to match the expected size, which is rare, or when the process dies after `backedUp` and before the data hits the stick.

Incremental backup runs every 15 minutes and only for **closed** files with `bytes > 0`. A class deleted from the dashboard before that runs never reaches the backup drive. Trash is the only copy, for 30 days. `orphan_pieces` and open `.part` files are not in the backup walk.

Deleting a recording does not delete the backup. That is a stated choice. Say it to the academy again: the backup drive is an archive, not a mirror, and it lags.

### M4 — Setup is two saves, and the backup path is not checked on the server

`POST /api/setup` sets `configured: true` and the admin account, saves, then `setStorage()` saves again with the chosen drive. A power cut between the two leaves the school "configured" with the default folder next to the app (`DATA_DIR/../EDUCATION_SERVER`), which on the installed laptop is on `C:`, not the 1 TB stick. New classes fill the laptop disk. The UI thinks setup finished only if the response was received, but a crash after the first save still boots as configured.

The backup folder is checked in the browser (`onDrive`) and **not** in `POST /api/setup`. Settings → Backup does check. A bad path from setup is stored with `enabled: true` and fails every 15 minutes.

### M5 — The academy code is a short secret, and its hash sits on the USB drive

Minimum length is 4 letters or digits. Setup suggests 6 digits from `Math.random`, not `crypto`. The hash is copied hourly to `EDUCATION_SERVER/system_logs/config_backup/settings.json` (the session secret is correctly removed).

Scrypt makes a 6-digit code annoying to guess and a 4-character code realistic offline. The cracked code is not a forged cookie: the attacker still needs the live server. On the school Wi-Fi it is enough to join as any cabin and upload, including filling the disk. Cabin tokens do not expire. Revocation is "change the code and tick disconnect", which also hits H5 if people mistype the new one.

`Math.random` for the suggested code is predictable only if script state leaks. Still use `crypto.getRandomValues`. There is no per-cabin quota and each request may be 100 MB (`express.raw` limit). Ten honest teachers are fine. One laptop on the Wi-Fi with the code is not.

### M6 — Certificate renewal freezes the process, and bookmarks rot when DHCP does

Every 60 seconds the server rebuilds the certificate if the LAN address list changed or the cert is inside 30 days of expiry. `node-forge` generates a 2048-bit RSA key **on the main thread**. Uploads stall for that whole generation. A laptop whose Wi-Fi address flaps will do this during class.

Chromebooks bookmark `https://<ip>:4443`. The new cert is trusted (the CA does not change), but the bookmark still has the old IP. `HANDOVER.md` already says to reserve the address. The System page does not show a stable `hostname.local` URL even though that name is put on the certificate. This will be the first support call after the router reboots.

### M7 — Watching a file is fragile

`Player` sets `currentTime = 1e101` when `duration === Infinity`, which is normal for MediaRecorder WebM, then seeks back to 0. That hack fails on some Chrome versions and on a `.part` that is still growing. The element is also `autoPlay`, so a failed seek starts at the end or errors.

The player does not advance to the next 30-minute file. A complaint about "the class at 10:40" may be the second file of the hour, and nothing tells the admin that.

In-progress playback uses the `.part` URL captured when the row was opened. The modal does not follow new bytes (`key` includes `rec.bytes`, but `playing` is a snapshot).

### M8 — Rotation has no safety net

`rotate()` calls `startSegment()` and then `old.rec.stop()`. If the second `MediaRecorder` throws, the exception escapes the timeout, the old recorder is not stopped, and `rotateTimer` is not scheduled again. One file then runs until Stop. That is not data loss. It is a multi-hour WebM the dashboard did not expect, and it is more likely on a low-end Chromebook (the handover's own reason for class mode).

Two `MediaRecorder`s on one `MediaStream` is the intended gapless handoff. It works in desktop Chrome often enough to be a pattern. It is not proven on the academy's ChromeOS version. The 3-hour session in `HANDOVER.md` is still unchecked. Schedule that before the pilot, including the 30-minute boundary.

`stop()` during the handoff only stops `c.current`, which `startSegment` has already replaced. The old recorder is stopped by `rotate` unless `stop` has already torn down the tracks.

### M9 — Log rotation dies quietly on Windows

`appendLog` renames `client.log` to `client.log.1` when it passes 10 MB. The second time, `.1` already exists. Windows will not replace it while Defender has it open, the `catch` swallows the error, and that line is dropped. Later lines keep hitting the same full file and the same failed rename. `server.log` has the same path. The console log in `run-server.cmd` rotates with `move /y`, which is fine. The drive logs are the ones support is told to photograph (`HANDOVER.md`).

The unit test rotates once, on a Mac-style rename, and stops.

### M10 — "Today" and "recording now" are good; nobody is told when a cabin is absent

`/api/cabins/day` and the live list are the right model, and a cabin with no piece for 12 seconds is marked on the card. That only helps if an administrator is looking at the dashboard. There is no list of cabins that have not pressed Start today (the handover lists this as not started), and no sound or persisted alert. Ten teachers will forget Start. The pilot note in the handover ("someone on site follows up") is the only control.

The 3-second poll is four requests. That is nothing at this scale. The poll's `load` from the first render is safe because it reads a ref. A 503 sets `driveMissing` but leaves the previous recording list on screen, so the dashboard can show files the drive no longer has until the next successful load.

### M11 — System audio on ChromeOS is an untested product requirement

The student's voice is supposed to be the Chromebook's system audio (`audio: true`, `systemAudio: 'include'`). ChromeOS support for loopback capture depends on the OS version and on the teacher ticking "Also share system audio". The code warns and keeps going. The meter does not include that track, so a successful mic and a missing student look the same as long as the teacher is talking.

Do the Chromebook test in the handover with a real Meet/Zoom call, headphones unplugged and plugged, before calling class mode acceptable.

### M12 — Windows path case, IPv6, and the public-network firewall

`resolveRecording` uses `startsWith` on the absolute path. `isInside` lowercases. On Windows a path that differs only by case can 404 a hide or delete that should work. Unlikely if every path is born inside this process. Real if someone pastes from Explorer.

The HTTP→HTTPS redirect allows only `[A-Za-z0-9.-]` in the host. An IPv6 `Host` is rejected with 403. Fine on an IPv4 school LAN. Not fine if the laptop only has an IPv6 address.

The firewall rule is Private and Domain only. The installer warns if a network is Public **at install time**. Windows often flips a Wi-Fi profile back to Public later. Every Chromebook then fails, and the app says the server cannot be reached. Nothing on the System page checks the current firewall profile.

### M13 — Trash timestamps

`moveToTrash` sets mtime/atime to now so a 30-day purge does not use the recording's original date (exFAT does not update that on rename). `emptyTrash` deletes when `max(ctime, mtime)` is older than 30 days. Anything that touches mtime (antivirus, a copy) postpones deletion forever. Empty directories are left behind. A restore is "move it back with Explorer and Refresh", which works for one file and does not work if Refresh hits H8.

### M14 — Installer and the SYSTEM account

Running as SYSTEM is what makes the server survive sign-out. Consequences:

- A USB volume that is mapped only for the signed-in user is invisible to session 0. A normal drive letter usually is visible. BitLocker-unlocked-by-the-user is not. `watchDrive` retries every 5 seconds, so a late USB stick is handled. A drive that never appears to SYSTEM just looks "not connected" forever.
- `check-folder` writes and deletes a probe file in the nearest existing parent, as SYSTEM. After setup that route requires an admin cookie and localhost. Before setup it requires only localhost. The probe content is the bytes `ok`. Limited, but it is a SYSTEM write anywhere the service can write.
- `powercfg` changes (never sleep, lid does nothing, disk never spins down) are machine-wide and are **not** undone by uninstall. The uninstall script says so. The next owner of the laptop will not know why it never sleeps.
- `robocopy /MIR` on update deletes files under `C:\LQARecorder\app` that are not in the new package. `data\` is not mirrored. Good. A locked file fails the install after 3 retries. Good.

### M15 — Reset races the scheduled task

`RESET-ADMIN.bat` ends the task, kills `node.exe` and `cmd.exe`, writes settings, then starts the task. The task's restart interval is 1 minute, so a kill usually does not race the script. If the kill misses the SYSTEM process (the filter is `ExecutablePath -like` the install folder), the server and `reset-admin.js` write `settings.json` at the same time. `save()` is not locked. One write can lose the new password or produce a torn file. The `.bak` logic then matters, and C4's torn password matters more.

### M16 — No CI, and the tests bless a data-loss status

`npm test` is not run from any workflow (no `.github/`). The API test encodes H2 as success (`orphaned` and the piece **not** in the WebM). The index-rebuild test uses finished files only. Certificate tests run on the dev machine. Nothing covers: open `.part` rebuild, second tab, AudioContext state, wake lock, `displaySurface`, Windows rename under lock, RESET-ADMIN, or a 30-minute rotation.

A green `npm test` on a Mac does not mean a school day will survive.

### M17 — Client duration, clock, and file names

Skew correction (`X-Client-Time` versus the laptop, applied to `startedAt`) is right, and the test for a 5-hour-wrong clock passes. Skew above 365 days is ignored. A start time outside "30 days ago … 10 minutes from now" is replaced with the laptop's now, so a Chromebook that was offline for a month files the class under today. Rare. A clock change **during** the class changes `durationSec` and the on-screen timer (`Date.now() - sessionStart`) without changing pieces already sent.

File names use the laptop's local time. That is correct if every device is in the academy's timezone. Pakistan does not observe DST; a laptop whose timezone is wrong files the class in the wrong hour. The dashboard shows the file name, not the ISO `startedAt`, so at least the label matches the folder.

### M18 — Error text and log forging

The error middleware returns `Server error: ` plus `e.message`. SQLite and filesystem errors include paths. Admin-only in practice for most routes; cabin routes can also 500.

The academy name is written into `server.log` with no newline stripping (client logs are stripped). An admin who puts a newline in the school name forges a log line. Low, because they are already admin.

---

## Minor

### L1 — Duplicated rules

Cabin parsing, date flipping (`2026-12-11` versus `11-12-2026`), and zero-padding exist in `src/format.js` and again in `server/store.js` / `server/settings.js`. The tests copy the padding too. Bitrate constants are duplicated (M1). The UI and the server both check the academy code shape; the cabin form uses `inputMode="numeric"` while Settings allows letters, so a letter code brings up the wrong keyboard on a Chromebook.

### L2 — One bundle for both apps

`Admin.jsx`, `Settings.jsx`, and the recorder are one Vite bundle. A Chromebook downloads the admin UI. The server still refuses those APIs. This is not a break-in. It makes the teacher page heavier than it needs to be on a cheap Chromebook, and it shows the route list to anyone who opens devtools. Split the entry points when convenient.

### L3 — Headers and cookies

No Content-Security-Policy. React text is escaped, so this is defense in depth, not an open XSS. The session cookie is not `Secure` on http://localhost, which is correct for the shortcut. Do not later put the admin UI on the LAN HTTP port.

### L4 — Account edges

Passwords have a minimum length and no maximum, no complexity check, and `"        "` (8 spaces) is legal. Usernames have no maximum (the JSON body cap is 1 MB). Adding an administrator does not require re-entering your own password. You cannot delete yourself. Deleting someone else drops their access on the next request because the id is gone, not because sessions are explicitly ended. That works.

Two setup requests at once can both see `configured === false` and both write. Last write wins. Only localhost can call it. Still a double-click bug.

### L5 — Files left behind

A segment that is created and finished with no pieces is an empty `.webm` plus `.json`, hidden from the list (`bytes > 0`) and still on the drive. Stray `.part` rows are never auto-closed (`closeStaleSegments` only selects `status = 'open'`). They show as Incomplete forever.

`saveOrphan` writes `info.json` once and does not update `why` if a later piece fails for a different reason.

### L6 — Small server edges

`/api/segments` returns the existing path and `nextSeq` for a known segment id without checking that this cabin owns it. The other cabin still cannot append (those pieces are orphaned). They do learn the path and how many pieces exist.

`list` offset is clamped at 0 but not to a sane maximum. A huge offset is just a slow empty page.

Client-log rate limits live in a `Map` that is **cleared entirely** at 1000 keys. That resets every device's limit. Hard to hit on a school LAN. Still a bug.

`express.static` for `/media` is constructed per request so a storage move is picked up. Fine at ten users. Wasteful, not wrong.

The ring chart compares recording bytes with the whole disk capacity, so other files on the stick do not appear in the ring. The "almost full" alert uses real free space and is the one to trust.

### L7 — Tab kill loses at most one slice, by design

If Chrome kills the tab, the last `MediaRecorder` slice (up to 5 seconds, sometimes more if the timeslice is late) may never reach IndexedDB. Confirmed pieces are safe. Do not promise "nothing is lost" for a killed tab; promise it for a killed network.

`visibilitychange` is not handled. A hidden Chromebook tab can have timers throttled. The 30-minute rotation can fire late and produce a long file (see M8).

### L8 — No record of who watched a video

For a parent complaint about a teacher, you will want to know which administrator opened the file. There is a log line for hide, delete, settings, and sign-in. There is no log line for `GET /media/…`. Add one when you touch that route.

### L9 — Installer copy of guides

Docs are copied both into the app (served by the server) and to the package root. Fine. `open.ps1` launches Chrome or Edge in `--app=http://localhost:4000`. Teachers are not supposed to use that shortcut. If someone bookmarks the HTTP URL from the laptop onto a Chromebook, the redirect to HTTPS depends on H10 and on the certificate already being installed.

### L10 — `unhandledRejection` does not exit

`uncaughtException` logs and exits so the scheduled task can restart clean. `unhandledRejection` only logs. A rejection that leaves `backupRun` or a lock in a bad state will not restart the process. `withLock` does recover after a thrown body (the lock is released in `finally`). Worth knowing, not urgent.

### L11 — Suggested storage on setup

On Windows the wizard picks the largest non-`C:` drive. On a Mac dev machine `listDrives()` returns nothing and the path stays empty until typed. Expected. The free-space line uses class-mode bitrate only, even if the admin will switch to Smooth.

### L12 — Hide is index-first

`setHidden` updates SQLite, then the sidecar. If the sidecar write fails, a later rebuild can unhide the file. The dashboard and the drive disagree until the next successful hide.

### L13 — Same cabin on two Chromebooks

Nothing binds a cabin to one device. Two Chromebooks with cabin 3 produce two files in the same folder (different segment ids, `_2` if they start in the same second). Not corruption. Confusing on the day view, which sums them as one cabin.

### L14 — Chunk clock header is per request, correction is only at create

`X-Client-Time` is sent on every piece and used only when the segment is created. That is correct (skew is a clock offset, not a delay). A clock change between create and the first request is absorbed. A clock change after the file is named is not (M17).

### L15 — Service worker

There is none. The teacher page must stay open. Say that in the teacher guide in one sentence if it is not already loud: closing the tab stops recording; the pieces already queued will send next time; the class from then on is not recorded.

### L16 — Package contents

`tools/build-package.mjs` refuses to ship `data/`, certs, or `EDUCATION_SERVER`. It checks the Windows `node.exe` against `SHASUMS256.txt`. Good. The packaged server is what `LQA_SERVER` can point the API test at. Run that once per release; nothing in `package.json` does it automatically.

---

## Walkthrough, one path at a time

### Teacher presses Start

1. Secure context is required. HTTP on the LAN is redirected to HTTPS except `/ca.crt` and `/docs/`. If HTTPS never bound (H10), Start fails with the secure-address message. Good failure.
2. Screen picker. Window and tab are accepted (H7). System audio may be off (M11, C3).
3. Mic prompt. Denial is non-fatal. Echo cancellation can remove the student if system audio is off (C3).
4. `AudioContext` may be suspended (C3). No wake lock (H7).
5. A segment id is a UUID. Create is queued **before** `MediaRecorder.start`, and the uploader is FIFO, so the create is on the wire before piece 0. Good.
6. If create's response is lost, the retry finds the row and returns `nextSeq`. The client still numbers from 0 and the server ignores duplicates. Good.
7. Piece 0 is the WebM header. Losing it (C1, H2) makes the file unplayable.

### Every 5 seconds

1. Empty blobs do not advance `seq`. Good.
2. The piece is in IndexedDB before the POST returns. A crash after `add` and before the POST is recovered by `restore()`. Good.
3. The server fsyncs, then increments `next_seq`, then responds. A crash in between is repaired on the next process start. A **live** error in between corrupts the file (C2).
4. Ten cabins is twenty fsyncs every 5 seconds, in parallel, on one stick, through a libuv pool of 4 threads. That is acceptable on USB 3 and NTFS. It is the wrong workload for exFAT plus SQLite WAL (C1).

### Every 30 minutes

1. New recorder, then stop the old one (M8). Overlap is a few frames, not a gap, **if** the second recorder starts. Untested on ChromeOS.
2. Finish writes duration from the client (M2), renames `.part` → `.webm`, overwrites `.json` (H9 on Windows), then updates the index.
3. The next file is a new segment. A failure of the old finish does not block the new file's pieces, because they are later in the same queue. A poison piece in front of them does (H3).

### Teacher presses Stop, or Chrome's "Stop sharing"

1. The video track `ended` event calls `stop()`. Good.
2. `idle()` waits at most 20 seconds. If the laptop is offline, Stop still returns to the idle screen. The queued-pieces banner remains. Good, if the teacher reads it.
3. `beforeunload` is registered only while `state === 'recording'`. It is not registered during "Saving last pieces…". Data is in IndexedDB unless storage already failed (H12).
4. Unmount calls `cleanup()` and `uploader.stop()` and does **not** call `rec.stop()`. The last slice may still land in IndexedDB because `push` writes the database even after `stop()`. The next page's `restore()` sends it and adds a finish. Good for a refresh. Bad if another tab is still recording (H1).

### Drive unplugged

1. The 5-second watcher and the failed syscall both drop the index handles. Pieces get 503 and stay on the Chromebook. Tested.
2. A different disk with the same letter and a different `drive-id` is refused. Tested.
3. While it is gone, an "incomplete" row can be deleted (H6).
4. If the index file itself is torn, the next open rebuilds and C1 fires for every cabin that was mid-class.

### Index and File Explorer

1. Daily sync and Refresh compare the walk to the index. Open rows are left alone. Closed rows missing from disk are removed. Sizes are corrected.
2. Zero files aborts the whole sync (H8).
3. A `.part` discovered only by the walk becomes `stray` with no segment id (C1).
4. Copied files with a duplicate segment id have the id cleared so the original keeps it. Good. The copy then cannot take late pieces.

### Admin laptop

1. Sign-in is localhost-only, locks after 5 failures, same error for unknown user and bad password. Good.
2. Idle logout is client-only (H4).
3. Hide, delete, backup, storage move, academy code, and extra admins do what they say, with the bugs above attached.
4. Storage cannot be changed while `liveRecordings()` is non-empty. A stalled class older than 60 seconds does not count as live, so the folder can be changed underneath a Chromebook that is about to resume. Those pieces then orphan (H2) against the old ids on a drive the server is no longer using.

### Install, boot, reset

1. Scheduled task as SYSTEM, ports 4000 and 4443, no sleep. Right shape. Never executed on the target OS.
2. Password reset (C4, M15).
3. Settings damage: a bad `settings.json` falls back to `.bak` and does **not** reopen setup. Both bad: the process exits. Tested. Good. Deleting both files **does** reopen setup and creates a new `secret`, which invalidates every cabin token. Protect `data\` (the installer does).

---

## Code reuse

The split is already sane for a program this size. Do not merge it into a framework. Fix the drifts.

| What | Where it is repeated | Risk |
|---|---|---|
| Video and audio bitrates | `QUALITY` in `src/Recorder.jsx`, `BYTES_PER_HOUR` in `src/format.js` | Storage "days left" stops matching the files |
| Cabin id (`3` → `Cabin_03`) and labels | `server/settings.js`, `src/format.js` | A new padding rule files classes in two folders |
| Day key vs folder date | `flipDate` / `localKey` in `server/store.js`, `dmy` / `todayKey` in `src/format.js` | Dashboard date and folder date disagree |
| "Retry forever" vs "retry if the drive is down" | only in `src/uploader.js`, but every caller inherits it | H3 |
| Atomic replace | `settings.save` (no retry), `writeFileAtomic` (short retry), `run-server.cmd` (`move /y`) | H9, M9 |
| Drive-letter check | `onDrive` in the client, `isInside` and `checkFolder` on the server | Setup backup path is not the same check (M4) |

Shared pieces that should stay shared: `src/api.js`, `src/components.jsx` (`Modal`, `useAction`, `DrivePicker`), `src/format.js` for display, `server/settings.js` for hashing and cookies, `server/store.js` for the drive. The uploader is rightly one class. The server route file is 445 lines and still readable; splitting it is optional.

What is missing is not a library. It is one function, used by the chunk route and the uploader, with three outcomes: **stored**, **duplicate**, **try again later**. "Orphaned, but OK" should not be an outcome the device treats as stored.

Types would have caught the op-shape drift (`segmentId` vs `body.segmentId`) that `restore()` papers over with `r.segmentId || r.body?.segmentId`. A JSDoc `@typedef` is enough. A TypeScript migration is not required to ship.

---

## Ten teachers at once

Rough budget, class mode, from the constants in the code (250 kbps video + 48 kbps audio):

| | One cabin | Ten cabins |
|---|---|---|
| Piece every 5 s | ~190 KB | ~1.9 MB per 5 s, about 2.3 MB/s average while all ten are in class |
| Per hour | ~134 MB | ~1.3 GB |
| 6-hour day | ~800 MB | ~8 GB |
| 1 TB, nothing deleted | | on the order of 4 months |

Smooth mode is about four times that (~32 GB/day, a 1 TB stick fills in about a month). The dashboard planner uses measured bytes/hour once any finished file longer than 5 seconds exists, otherwise the class-mode constant. Trust the planner only after a real day; until then it is the constant.

The Node process can do this. The risks at ten are not CPU.

- One USB stick, ten parallel `datasync`s. USB 3 and NTFS: fine. USB 2 or exFAT: the 90-second chunk timeout will start firing, retries will pile up, and C2 gets more likely.
- One laptop. Sleep is disabled by the installer. A Windows Update reboot still happens. Pieces wait on the Chromebooks, which is the design, until H12 (memory) or H3 (a stuck head) gets in the way.
- Index rebuild (C1) hits all ten open files in one shot.
- `join-all` (H5) is global, so ten people mistyping a new code lock the whole rollout.
- Backup every 15 minutes of a full day is ~8 GB of copying on the same machine that is recording. The full check at night (22:00–06:00) walks every file. Do not point the backup at a slow stick and also record onto a slow stick without watching the first week.
- The admin poll (4 requests every 3 seconds) is irrelevant next to the media writes.

Ten teachers is a reasonable load **after** C1, C2, C3, H1, H2, and H3 are fixed, and after one Chromebook has survived a 3-hour call, a Wi-Fi drop, a second tab, and a pulled USB cable.

---

## Fix order

Do these before the pilot. Everything else can wait for a second release.

1. **C1 and H2 together.** Keep the segment id on `.part` files. Do not mark a file the Chromebook is still sending as `stray`. Return **503** (or another retryable code) when a piece cannot be appended yet. Delete from IndexedDB only when the piece is in the WebM or is a true duplicate. Add a test that deletes `index.db` while a `.part` is open and asserts the next piece extends that file.
2. **C2.** On any failure after `appendDurable`, truncate back to the indexed size before responding. Test it by forcing `addPiece` to throw.
3. **C3.** `await audioCtx.resume()`, abort Start if the state is not `running`, and put system audio on the meter. Refuse Start unless the surface is the monitor (H7) and take a screen wake lock.
4. **C4.** Pass the new password into `reset-admin.js` on stdin, UTF-8, no temp file, no `%` expansion. Run it once on Windows 10 and Windows 11 and sign in with the password you typed.
5. **H1.** One recorder tab per Chromebook (`navigator.locks` or a `BroadcastChannel`). `restore()` must not finish a segment that another live tab owns.
6. **H3.** Retry 503, 507, and network errors only. Park or surface 400/413 so the queue can continue.
7. **H5.** Clear `join-all` on a successful join, or do not use a process-lifetime counter.
8. **H6.** Do not delete a file that is `open` or that still has a cabin uploading. "Incomplete" is not the same as abandoned.
9. **H9.** One `replaceFile` helper with a real Windows retry, used by settings and by sidecar writes. Save settings to disk and only then swap the in-memory object, or roll the memory back if `save()` throws.
10. Then the Chromebook day: system audio, 30-minute boundary, Wi-Fi off for ten minutes, USB cable pulled and replugged, bookmark after a DHCP change, Reset Admin.

---

## Test gaps to add with those fixes

- Rebuild `index.db` while `status = 'open'` and a `.part` has data. The next sequence must append, must not be orphaned, and must remain in a fake queue if the server returns a retryable error.
- `addPiece` throws after a successful append. File size must equal the indexed size, and the retry must write the piece once.
- Two `Uploader`s on one queue must not both finish a live segment.
- A 413 at the head of the queue must not block a later segment.
- `join-all` must not lock a correct code on another IP after unrelated failures, and a success must clear the global count.
- Delete of an open segment older than 60 seconds must 409 while pieces are still expected.
- Windows: overwrite `settings.json` and a sidecar `.json` while the destination is open; the operation must retry and the in-memory settings must match disk.
- Windows: `RESET-ADMIN.bat` with a password that includes mixed case; sign-in must use exactly that password.
- A unit test that the recorder module refuses a non-monitor `displaySurface` is not possible without a browser. A Playwright check is. The handover says Playwright was used for screens; extend it to this, or do it by hand on the Chromebook and write down the result.
