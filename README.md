# Taleem Lens

> New on this project? Read [HANDOVER.md](HANDOVER.md) first: context, decisions, test status, delivery and next steps.

Class recording for an online academy. Each teacher sits in a cabin and records their full screen and voice from Chrome (Chromebooks); the recording is sent in small pieces to the admin laptop and saved as one file per 30 minutes:

```
EDUCATION_SERVER/recordings/Cabin_03/11-12-2026/09-00-04.webm   (cabin / day / start time)
```

Everything runs on the academy network, without internet. The academy configures the product itself on first start (setup wizard, on the admin laptop): academy name, administrator account, storage drive, academy code. Each Chromebook asks once for its cabin number and the academy code; there are no teacher accounts. **The administration (dashboard, videos, settings, admin sign-in) answers only on the admin laptop itself (`localhost`)**; every other device gets the recorder only, and the server refuses admin requests from them even with a valid password or cookie.

## Run it locally

Requires Node.js 22.13+ (developed with Node 24): the recordings index uses Node's built-in SQLite.

```bash
npm install
npm start          # builds the web app, then serves on http://localhost:4000 (and https://<LAN-IP>:4443)
```

The first start opens the setup wizard. Local settings go to `data/` (git-ignored). Test accounts: `tests/TEST-ACCOUNTS.md`.

During UI work: `npm run server` in one terminal and `npx vite` in another (Vite proxies `/api` and `/media` to port 4000).

## Test and package

```bash
npm test           # API tests on a throw-away server + certificate/settings unit tests (also run by GitHub Actions on Linux and Windows)
npm run package    # release/TaleemLens-<version>.zip — Node.js included, installer, guides
```

Bump `version` in `package.json` before packaging a new release. Installing a newer ZIP keeps the academy's settings and recordings.

### Build the ZIP on any computer (Mac, Linux or Windows)

`npm run package` downloads the official Windows `node.exe` from nodejs.org (latest 24.x LTS, SHA-256 checked, cached in `release/.node`) and zips everything with the system's `zip` (PowerShell on Windows). Copy `release/TaleemLens-<version>.zip` to the admin laptop (USB stick, Google Drive), Extract All, `INSTALL.bat`. Offline: `TL_NODE_EXE=/path/to/node.exe npm run package`.

### Release for the admin laptop (GitHub Actions, when billing allows)

The admin laptop needs no Git, Node.js or npm. GitHub builds the package on a clean Windows machine, **installs it there for real** (scheduled task, firewall, server start, restart) and publishes it (`.github/workflows/package.yml`):

```bash
git tag v1.1.0 && git push origin v1.1.0   # same number as "version" in package.json
```

Then on the admin laptop: GitHub → **Releases** → download `TaleemLens-1.1.0.zip` → Extract All → `INSTALL.bat`. Every push to `main` also attaches the ZIP to its run (Actions → run → Artifacts) for testing.

## Layout

| Path | What |
|------|------|
| `server/index.js` | HTTP + HTTPS server, all API routes |
| `server/settings.js` | `data/settings.json`, password/PIN hashing (scrypt), signed session cookies, brute-force lock |
| `server/store.js` | recordings folder (cabin / day / time), one file per 30 minutes, hide / trash, index sync with the drive |
| `server/db.js` | recordings index `system_logs/index.db` (SQLite): rebuilt from the files if lost or damaged |
| `server/jobs.js` | backup copy to a second drive, automatic clean-up, closing interrupted files, settings copy to the drive |
| `server/certs.js` | local certificate authority + server certificate for the LAN IP (Chrome needs HTTPS for screen capture) |
| `server/reset-admin.js` | recovery tool used by `RESET-ADMIN.bat` |
| `src/` | React app: `Setup` wizard, `Login` (admin password), `Recorder` (cabin set-up + Start/Stop), `Admin` dashboard, `Settings`, `System`, `uploader.js` (IndexedDB queue: nothing is lost on Wi-Fi/power cuts) |
| `installer/` | `INSTALL.bat` / `install.ps1` (scheduled task as SYSTEM at startup, firewall 4000/4443, no sleep, shortcuts), uninstall, reset-admin |
| `docs/` | client guides (English), served in the app under Help |
| `delivery/` | delivery guide and acceptance checklist |
| `tests/` | API test suite |

## How recording works

1. Once per Chromebook: cabin number + academy code (`/api/cabin/join`) → a signed cabin token kept in the browser and sent with every request (`X-Upload-Token`).
2. `getDisplayMedia` (entire screen) + microphone are mixed; `MediaRecorder` (VP8/Opus) emits a piece every 5 s.
3. Each piece is stored in IndexedDB first, then posted in order (`/api/segments/:id/chunks/:seq`); the server appends it to `Cabin_NN/DD-MM-YYYY/HH-MM-SS.webm.part`. Duplicates are ignored, so resending is always safe.
4. Every 30 minutes a new recorder starts before the old one stops: no gap (3 hours = 6 files). Stop pauses; Start begins a new file. `finish` renames the file and writes its `.json` (metadata).
5. If the tab is closed or the power goes out, the remaining pieces are sent the next time the page opens; files without news for 2 hours are closed automatically.

Installer scripts change Windows settings (scheduled task, firewall, power): test them in Windows Sandbox, not on a development PC.
