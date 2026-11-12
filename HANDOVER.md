# Handover — Taleem Lens 1.0

Read this first. It explains what was built, the decisions behind it, what is tested and what is left.
Technical details (commands, file layout, how recording works) are in [README.md](README.md).

---

## 1. The request

A school (in Pakistan) wants to record lessons to review how teachers teach and improve teaching quality.

- Teachers use **Chromebooks** (and some laptops): no Windows app possible, so it runs **in Chrome**.
- The **full screen and the teacher's voice** are recorded.
- The **admin laptop is the server**; recordings are stored on an external **1 TB drive**.
- Recordings are saved every **30 minutes**, filed in this exact tree (the school's own spec):

```
EDUCATION_SERVER/
├── recordings/YEAR/Month/Teacher_001/Mathematics/Class_6A/2026-11-04/lesson_001.webm
├── backups/
└── system_logs/
```

- Stack requested: **JavaScript + React**.
- The school asked "local disk or cloud?" → answer: **local first** (see 2).

## 2. Decisions already taken (please keep them)

| Decision | Why |
|---|---|
| **The school configures everything itself.** No question is asked to the client before delivery. | Explicit requirement. A first-start **setup wizard** collects school name, admin account, drive, subjects, classes, teachers. Everything is editable later in Settings. Any new feature must be configurable in the app, never hard-coded. |
| **Local storage, not cloud.** | Unstable internet and load-shedding in Pakistan. 10 teachers × 5 h/day ≈ 10–25 GB/day: not realistic to upload. Cloud can come later for selected lessons only. |
| **Pieces every 5 s, kept on the Chromebook (IndexedDB) until the server confirms.** | Power and Wi-Fi cuts are frequent. Tested: server down + tab closed during a lesson → the lesson is complete once the page is reopened. |
| **HTTPS with a local certificate authority.** | Chrome only allows screen capture on HTTPS (or localhost). Each Chromebook installs `taleem-lens-ca.crt` once (or via Google Admin console). |
| **Teachers sign in with a 4-digit code; admins with username + password.** | A teacher cannot record under another name. Codes/passwords hashed (scrypt), lockout after 5 attempts. Only admins can watch videos. |
| **Product name "Taleem Lens"** (fictional). | Do not rename it to the client's or the intermediary's name. |
| **No emojis in the UI**, plain SVG icons. | Professional look. |
| **Recording is always visible** (Chrome's sharing banner). | No hidden recording. Teachers and parents must be informed and give consent — the school's responsibility, mentioned in the admin guide. |
| **VP8 video, 720p, 15 fps, ~1 Mbps** ("Economy" ≈ half). | Light enough for entry-level Chromebooks; ≈ 480 MB per hour in Standard. |

## 3. What is delivered

| Item | Where |
|---|---|
| Installation package (Node.js included) | `npm run package` → `release/TaleemLens-1.0.0.zip` (~36 MB). Not in git. **Must be built on Windows** (it copies the local `node.exe` and uses PowerShell). |
| Client guides (English, printable, also in the app → Help) | `docs/`: installation, Chromebook setup, teacher, administrator, troubleshooting |
| Acceptance checklist + sign-off (to do with the client after the pilot) | `delivery/acceptance-checklist.html` |
| Internal delivery guide (French, for Gamaliel) | `delivery/GUIDE-DE-LIVRAISON.html` — section 4 below is its English summary |

What `INSTALL.bat` does on the school's admin laptop: copies to `C:\TaleemLens`, registers the scheduled task **"Taleem Lens Server"** (SYSTEM, at startup, runs on battery, restarts on failure), firewall rule for TCP 4000/4443 on private/domain networks (offers to switch a Public Wi-Fi to Private), disables sleep and lid action, creates the "Taleem Lens" shortcut, starts the server and opens the setup wizard. Settings live in `C:\TaleemLens\data` and are kept on update; an hourly copy goes to `EDUCATION_SERVER\system_logs\config_backup`. `RESET-ADMIN.bat` recovers a lost admin password (run on the laptop itself).

## 4. Delivery procedure

1. **Test the installer in Windows Sandbox** (Windows 11 Pro feature, disposable VM): unzip, `INSTALL.bat`, complete the wizard. Never test it on a dev PC (it changes Windows settings).
2. Send the ZIP to the client (Drive/WeTransfer) with short instructions: plug the drive, school Wi-Fi, unzip, `INSTALL.bat`, follow the setup.
3. **Remote installation session, ~1 h** (AnyDesk or screen share), with someone on site:
   - install (5 min) → **they** do the setup wizard (10 min; they choose their own admin password) → print teacher code cards;
   - DHCP reservation for the admin laptop in the router (10 min; recommended, not blocking);
   - one Chromebook together: certificate, bookmark, real 2-minute recording, watch it in the dashboard (15 min);
   - restart the laptop: Taleem Lens must work without opening anything.
4. **Pilot: 1–2 teachers for one week**, then all teachers (they set up the other Chromebooks with the guide).
5. **Acceptance**: go through `delivery/acceptance-checklist.html` together and sign.

Support: ask for a photo of the **System** page + `EDUCATION_SERVER\system_logs\server.log`, `client.log` and `C:\TaleemLens\data\server-console.log`. Never ask for `data\settings.json` or `data\certs` (security keys).

## 5. Test status

| Area | Status |
|---|---|
| API (setup, sign-in, codes, recording, ordering/duplicates, hide/delete, settings, backup, brute-force lock, path safety) | **34/34 automated tests pass**, on the dev copy and on the packaged build (`npm test`, `TL_SERVER=…/release/…/app/server/index.js`) |
| Setup wizard, teacher PIN sign-in, dashboard, settings, system pages | Tested in Chrome (desktop + phone width) |
| Power cut + tab closed during a lesson → lesson recovered | Tested with a simulated screen |
| Real screen capture on a Windows PC | Tested by Gamaliel (works) |
| Startup script, guides served, password recovery tool, packaged Node runtime | Tested from a copy of the package |
| **`INSTALL.bat` on a real/clean Windows** | **Not tested yet** — syntax checked only. Do it in Windows Sandbox before sending. |
| **Real Chromebook** (certificate import, system audio, performance) | **Not tested yet** — first real test during the remote installation / pilot. |
| Several teachers recording at the same time | Designed for it, covered by the acceptance checklist, not load-tested |

## 6. Known risks on site

1. **Certificate install on each Chromebook** — the most technical step for the school. Easy if Chromebooks are managed by a Google Admin console (push once). Otherwise do the first one together.
2. **Admin laptop address changes** (no DHCP reservation) → bookmarks break. The certificate renews itself; the bookmark must be updated from the System page.
3. **The admin laptop is a laptop**: someone may shut it down, unplug the drive, or drain the battery. Put a note on it; use a UPS.
4. **Windows marks the Wi-Fi as Public** → Chromebooks can't connect. The installer asks to switch it.
5. **Adoption**: teachers forgetting to press Start. Needs someone on site to follow up.

## 7. Suggested next steps (not started)

By impact:

1. **Remove the certificate step**: a real domain (~10 $/year) + Let's Encrypt certificate (DNS-01) pointing to the laptop's LAN IP → Chromebooks only need a bookmark. Needs internet every ~60 days for renewal; some routers block private-IP DNS answers (DNS rebinding protection) → test during the pilot.
2. **"Who did not record today"** report on the dashboard.
3. **Alerts** on the admin screen when the drive is unplugged or the address changed.
4. **Screenshots in the guides**, and 2–3 minute videos (teacher / Chromebook / admin).
5. Later (phase 2): pedagogical review tools — timestamped notes on a lesson, observation grid, per-teacher history; optional webcam to see students; optional cloud copy of selected lessons.

## 8. Contacts and roles

- Client side: Isaac (school) — validated the demo.
- Development so far: Gamaliel (Benin).
- This repository: `mentorkidz1-stack/taleems`. The repository is **public** at the time of writing — consider making it private.
