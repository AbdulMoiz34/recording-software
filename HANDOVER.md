# Handover — Taleem Lens 1.0

Read this first. It explains what was built, the decisions behind it, what is tested and what is left.
Technical details (commands, file layout, how recording works) are in [README.md](README.md).

---

## 1. The request

An **online Islamic academy** (Pakistan): each teacher sits in an assigned **cabin** and teaches students online, **30-minute classes**, one student at a time. Parents have complained; the admin wants to **watch or listen to what happened in any class**.

- Teachers use **Chromebooks**, on the same Wi-Fi as the admin laptop: no app possible, so it runs **in Chrome**.
- Each cabin always has the same teacher: recordings are organised **by cabin**, not by teacher. No subjects, classes or teacher accounts.
- The **full screen**, the teacher's microphone and the computer's sound (**the student's voice** in the class app) are recorded. The teacher presses Start once; **Stop pauses**; a file is saved **every 30 minutes** (3 hours = 6 files).
- The **admin laptop is the server**; recordings are stored on an external **1 TB drive**.
- Recordings are saved every **30 minutes**, filed in this exact tree (the school's own spec):

```
EDUCATION_SERVER/
├── recordings/Cabin_01/11-12-2026/09-00-04.webm      (cabin / DD-MM-YYYY / start time)
├── backups/
└── system_logs/
```

- Stack requested: **JavaScript + React**.
- The school asked "local disk or cloud?" → answer: **local first** (see 2).

## 2. Decisions already taken (please keep them)

| Decision | Why |
|---|---|
| **The school configures everything itself.** No question is asked to the client before delivery. | Explicit requirement. A first-start **setup wizard** collects academy name, admin account, drive, academy code. Cabins need no set-up on the admin side: each Chromebook enters its cabin number + the academy code once. Everything is editable later in Settings. Any new feature must be configurable in the app, never hard-coded. |
| **Local storage, not cloud.** | Unstable internet and load-shedding in Pakistan. 10 cabins × 6 h/day ≈ 9 GB/day in Class mode (5 fps): not realistic to upload. Cloud can come later for selected recordings only. |
| **Pieces every 5 s, kept on the Chromebook (IndexedDB) until the server confirms.** | Power and Wi-Fi cuts are frequent. Tested: server down + tab closed during a recording → it is complete once the page is reopened. |
| **HTTPS with a local certificate authority.** | Chrome only allows screen capture on HTTPS (or localhost). Each Chromebook installs `taleem-lens-ca.crt` once (or via Google Admin console). |
| **Administration only on the admin laptop (localhost), with a password; Chromebooks get the recorder only.** | Teachers never see an admin page or sign-in; a stolen password or cookie is useless from another device. Admin signed out after 30 min idle, 12 h max; passwords ≥ 8 characters. |
| **Chromebooks set up once with cabin number + academy code; admins sign in with username + password.** | No accounts to manage; one shared code stops other devices on the Wi-Fi. Code/passwords hashed (scrypt), lockout after 5 attempts. Only admins can watch videos. |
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
   - install (5 min) → **they** do the setup wizard (5 min; they choose their own admin password and academy code);
   - DHCP reservation for the admin laptop in the router (10 min; recommended, not blocking);
   - one Chromebook together: certificate, bookmark, real 2-minute recording, watch it in the dashboard (15 min);
   - restart the laptop: Taleem Lens must work without opening anything.
4. **Pilot: 1–2 cabins for one week**, then all cabins (each Chromebook: certificate, bookmark, cabin number + academy code).
5. **Acceptance**: go through `delivery/acceptance-checklist.html` together and sign.

Support: ask for a photo of the **System** page + `EDUCATION_SERVER\system_logs\server.log`, `client.log` and `C:\TaleemLens\data\server-console.log`. Never ask for `data\settings.json` or `data\certs` (security keys).

## 5. Test status

| Area | Status |
|---|---|
| API (setup, cabin set-up, recording, ordering/duplicates, power cut, drive unplugged, index rebuild, hide/delete, settings, backup, brute-force lock, path safety, network access) | **91 automated tests pass** (`npm test`; also on Windows via GitHub Actions), on the dev copy and on the packaged build (`npm test`, `TL_SERVER=…/release/…/app/server/index.js`) |
| Setup wizard, Chromebook cabin set-up, recorder, dashboard (today by cabin, by cabin and date), settings, system pages | Tested in Chrome (Playwright screenshots) |
| Power cut + tab closed during a recording → recording recovered | Tested with a simulated screen |
| Real screen capture on a Windows PC | Tested by Gamaliel (works) |
| Startup script, guides served, password recovery tool, packaged Node runtime | Tested from a copy of the package |
| **`INSTALL.bat` on a real/clean Windows** | **Not tested yet** — syntax checked only. Do it in Windows Sandbox before sending. |
| **Real Chromebook** (certificate import, system audio, performance) | **Not tested yet** — first real test during the remote installation / pilot. |
| Several cabins recording at the same time | Designed for it, covered by the acceptance checklist, not load-tested |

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
5. Later (phase 2): review tools — timestamped notes on a recording (for parents' complaints), per-cabin history; optional cloud copy of selected recordings.

## 8. Contacts and roles

- Client side: Isaac (school) — validated the demo.
- Development so far: Gamaliel (Benin).
- This repository: `mentorkidz1-stack/taleems`. The repository is **public** at the time of writing — consider making it private.
