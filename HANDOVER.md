# Handover — LQA Recorder

What was built, the decisions behind it, what is tested and what is left.
Commands, file layout and how recording works are in [README.md](README.md).

## 1. The need

Learning Quran Academy teaches online: each teacher sits in an assigned **cabin** and gives **30-minute classes**, one student at a time. Parents sometimes complain; the admin must be able to **watch or listen to any class**.

- Teachers use **Chromebooks** on the same Wi-Fi as the **admin laptop**, which is the server. Recordings go to an external **1 TB drive** plugged into it.
- Each cabin always has the same teacher: recordings are filed **by cabin**. No subjects, classes or teacher accounts.
- The teacher presses **Start** once; **Stop** pauses; a file is saved **every 30 minutes** (3 hours = 6 files).
- Recordings are kept until an admin deletes them.

```
EDUCATION_SERVER/
├── recordings/Cabin_01/11-12-2026/09-00-04.webm   (cabin / DD-MM-YYYY / start time)
├── trash/            deleted recordings, removed for good after 30 days
├── backups/
└── system_logs/      logs, index.db, drive-id, config_backup
```

## 2. Decisions (please keep them)

| Decision | Why |
|---|---|
| The academy configures everything itself: a setup wizard on first start, then Settings. | Nothing hard-coded for one academy. |
| Local storage, not cloud. | Unstable internet and power cuts. 10 cabins × 6 h ≈ 8 GB a day in Class mode. |
| Pieces every 5 s, kept on the Chromebook (IndexedDB) until the laptop confirms them. | Wi-Fi drops, power cuts and closed tabs lose nothing. |
| HTTPS with a local certificate authority, installed once per Chromebook. | Chrome only allows screen capture on HTTPS. |
| Administration only on the admin laptop itself, with a password. Chromebooks get the recorder only. | A password or cookie is useless from another device. |
| Chromebooks join with cabin number + academy code. | No teacher accounts to manage. |
| Class mode by default: 5 images/s, ≈ 134 MB per hour. Smooth: 15 images/s, ≈ 480 MB per hour. | Enough to see and hear a class; light for entry-level Chromebooks. |
| Recording is always visible (Chrome's sharing banner). | No hidden recording; informing teachers and parents is the academy's responsibility. |

## 3. What is delivered

| Item | Where |
|---|---|
| Installation package (Windows Node.js included) | `npm run package` → `release/LQARecorder-<version>.zip`, built on any computer. Not in git. |
| Guides (also in the app → Help) | `docs/`: installation, Chromebook setup, teacher, administrator, troubleshooting |
| Acceptance checklist | `delivery/acceptance-checklist.html` |

`INSTALL.bat` copies the program to `C:\LQARecorder`, registers the scheduled task **"LQA Recorder Server"** (SYSTEM, at startup, restarts on failure), opens TCP 4000/4443 on private networks, keeps the laptop and the USB drive awake, creates the "LQA Recorder" shortcut, starts the server and opens the setup. An earlier "Taleem Lens" install is replaced and its settings kept. Settings live in `C:\LQARecorder\data`; an hourly copy goes to `EDUCATION_SERVER\system_logs\config_backup`. `RESET-ADMIN.bat` recovers a lost admin password.

## 4. Delivery

1. Install on the admin laptop: unzip, `INSTALL.bat`, follow the setup (academy, admin, drive, academy code).
2. One Chromebook together: certificate, bookmark, cabin number + code, a 2-minute recording, watched in the dashboard.
3. Restart the laptop: everything must come back by itself.
4. Pilot with 1–2 cabins for a week, then all cabins.
5. Go through `delivery/acceptance-checklist.html` and sign.

Support: ask for a photo of the **System** page and the logs `EDUCATION_SERVER\system_logs\server.log`, `client.log` and `C:\LQARecorder\data\server-console.log`. Never ask for `data\settings.json` or `data\certs` (security keys).

## 5. Test status

| Area | Status |
|---|---|
| API: setup, cabins, recording, duplicates and gaps, power cut, drive unplugged and back, index rebuild, hide/delete, trash, settings, backup, lockouts, path safety, network access | 98 automated tests pass (`npm test`), plus 12 unit tests |
| Every screen, 161 recordings, unplugged drive | Checked in Chrome (Playwright) |
| `INSTALL.bat` on the academy's Windows laptop | **Not done yet** |
| Real Chromebook: certificate, the student's voice (system audio), 3-hour session | **Not done yet** |

## 6. Known risks on site

1. Certificate install on each Chromebook: easy with a Google Admin console, otherwise do the first one together.
2. The laptop's Wi-Fi address changes (no DHCP reservation): bookmarks break. Reserve the address in the router.
3. The laptop is the server: keep it plugged in, on a UPS, with the drive connected.
4. Teachers forgetting to press Start: someone on site follows up during the pilot.

## 7. Next steps (not started)

1. **Go to a moment**: open a cabin's recording at a given time (for complaints).
2. **Continuous playback**: the next 30-minute file starts by itself.
3. **"Who did not record today"** on the dashboard.

Repository: `AbdulMoiz34/recording-software`.
