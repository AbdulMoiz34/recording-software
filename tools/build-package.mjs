// Builds the delivery package: npm run package  →  release/LQARecorder-<version>.zip
// The ZIP contains everything the academy needs (Node.js for Windows included): unzip, run INSTALL.bat.
// Works on a Mac, Linux or Windows: the app's libraries are plain JavaScript, and the Windows
// node.exe is the official one from nodejs.org (checked against its SHA-256), not the builder's.
//   LQA_NODE_VERSION=v24.12.0   pin an exact Node.js version (default: latest 24.x LTS)
//   LQA_NODE_EXE=C:\path\node.exe  use this Windows node.exe instead of downloading (offline)
import { execFileSync, execSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const NAME = `LQARecorder-${pkg.version}`;
const REL = path.join(ROOT, 'release');
const OUT = path.join(REL, NAME);
const ZIP = path.join(REL, `${NAME}.zip`);
const run = (cmd, cwd = ROOT) => execSync(cmd, { cwd, stdio: 'inherit' });
const copy = (from, to) => fs.cpSync(path.join(ROOT, from), path.join(OUT, to), { recursive: true });
const say = (m) => console.log(`\n> ${m}`);

// The recordings index uses Node's built-in SQLite: the shipped Node.js must be 22.13+ (24.x LTS).
const tooOld = (v) => { const [a, b] = v.replace('v', '').split('.').map(Number); return a < 22 || (a === 22 && b < 13); };

say(`Building ${NAME}`);
fs.rmSync(OUT, { recursive: true, force: true });
fs.rmSync(ZIP, { force: true });
fs.mkdirSync(OUT, { recursive: true });

say('Web app (vite build)');
run('npx vite build');

say('Program files');
copy('server', 'app/server');
copy('dist', 'app/dist');
copy('docs', 'app/docs');
copy('package.json', 'app/package.json');
copy('package-lock.json', 'app/package-lock.json');

say('Production libraries only (npm ci --omit=dev)');
run('npm ci --omit=dev --no-audit --no-fund --ignore-scripts', path.join(OUT, 'app'));
fs.rmSync(path.join(OUT, 'app', 'package-lock.json'));

// INSTALL.bat replaces the running version: a package that cannot start must never leave this computer
say('Check: the packaged server starts');
if (tooOld(process.version)) throw new Error(`This computer has Node.js ${process.version}: 22.13 or newer is needed to build and check the package.`);
const checkData = fs.mkdtempSync(path.join(os.tmpdir(), 'lqa-package-'));
try {
  execFileSync(process.execPath, ['server/index.js', '--check'], { cwd: path.join(OUT, 'app'), stdio: 'inherit', env: { ...process.env, LQA_DATA: checkData } });
} finally {
  fs.rmSync(checkData, { recursive: true, force: true });
}

say('Node.js for Windows (official build)');
fs.mkdirSync(path.join(OUT, 'node'));
await windowsNode(path.join(OUT, 'node'));

say('Installer, guides, icon');
for (const f of ['INSTALL.bat', 'UNINSTALL.bat', 'RESET-ADMIN.bat', 'README.txt']) copy('installer/' + f, f);
copy('installer/scripts', 'scripts');
copy('docs', 'docs');
copy('installer/lqa-recorder.ico', 'lqa-recorder.ico');

// Windows scripts must use CRLF line endings (labels and goto break otherwise)
for (const f of walk(OUT)) {
  if (/\.(bat|cmd|ps1|txt)$/i.test(f) && !f.includes('node_modules')) {
    const t = fs.readFileSync(f, 'utf8').replace(/\r?\n/g, '\r\n');
    fs.writeFileSync(f, t);
  }
}

// Nothing personal may ship: no settings, no certificates, no recordings
for (const bad of ['data', 'certs', 'EDUCATION_SERVER', 'test-storage']) {
  if (walk(OUT).some((f) => f.split(path.sep).includes(bad) && !f.includes('node_modules'))) throw new Error(`Package contains "${bad}" — stop.`);
}

say('ZIP');
if (process.platform === 'win32') run(`powershell -NoProfile -Command "Compress-Archive -Path '${OUT}' -DestinationPath '${ZIP}' -CompressionLevel Optimal -Force"`);
else run(`zip -r -q -X "${ZIP}" "${NAME}"`, REL); // macOS and Linux
const mb = (b) => (b / 1e6).toFixed(1) + ' MB';
console.log(`\nDone: ${ZIP} (${mb(fs.statSync(ZIP).size)})`);

function walk(dir) {
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...walk(p)); else out.push(p);
  }
  return out;
}

// Official Windows node.exe from nodejs.org, checked against SHASUMS256.txt, cached in release/.node
async function windowsNode(dest) {
  if (process.env.LQA_NODE_EXE) {
    fs.copyFileSync(process.env.LQA_NODE_EXE, path.join(dest, 'node.exe'));
    console.log(`  node.exe from ${process.env.LQA_NODE_EXE} (LQA_NODE_EXE)`);
    return;
  }
  const get = async (url) => { const r = await fetch(url); if (!r.ok) throw new Error(`Download failed (${r.status}): ${url}`); return r; };
  let version = process.env.LQA_NODE_VERSION;
  if (!version) {
    const list = await (await get('https://nodejs.org/dist/index.json')).json();
    version = list.find((x) => x.version.startsWith('v24.') && x.lts)?.version;
    if (!version) throw new Error('No Node.js 24 LTS found on nodejs.org');
  }
  if (tooOld(version)) throw new Error(`Node.js ${version} is too old: 22.13 or newer is needed.`);
  const cache = path.join(REL, '.node', version);
  const exe = path.join(cache, 'node.exe');
  const sums = await (await get(`https://nodejs.org/dist/${version}/SHASUMS256.txt`)).text();
  const want = sums.split('\n').find((l) => l.trim().endsWith(' win-x64/node.exe'))?.split(/\s+/)[0];
  if (!want) throw new Error(`No checksum for win-x64/node.exe in ${version}`);
  const sha = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
  if (!fs.existsSync(exe) || sha(exe) !== want) {
    console.log(`  downloading Node.js ${version} for Windows (about 80 MB)…`);
    fs.mkdirSync(cache, { recursive: true });
    fs.writeFileSync(exe, Buffer.from(await (await get(`https://nodejs.org/dist/${version}/win-x64/node.exe`)).arrayBuffer()));
    if (sha(exe) !== want) { fs.rmSync(exe); throw new Error('node.exe checksum mismatch: download refused'); }
  }
  fs.copyFileSync(exe, path.join(dest, 'node.exe'));
  try { fs.writeFileSync(path.join(dest, 'LICENSE'), await (await get(`https://raw.githubusercontent.com/nodejs/node/${version}/LICENSE`)).text()); } catch { console.log('  (Node.js LICENSE not downloaded)'); }
  console.log(`  Node.js ${version} for Windows, SHA-256 checked`);
}
