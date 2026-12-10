// Builds the delivery package: npm run package  →  release/TaleemLens-<version>.zip
// The ZIP contains everything the school needs (Node.js included): unzip, run INSTALL.bat.
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const NAME = `TaleemLens-${pkg.version}`;
const REL = path.join(ROOT, 'release');
const OUT = path.join(REL, NAME);
const ZIP = path.join(REL, `${NAME}.zip`);
const run = (cmd, cwd = ROOT) => execSync(cmd, { cwd, stdio: 'inherit' });
const copy = (from, to) => fs.cpSync(path.join(ROOT, from), path.join(OUT, to), { recursive: true });
const say = (m) => console.log(`\n> ${m}`);

// The lesson index uses Node's built-in SQLite (node:sqlite, without a flag since 22.13).
// The package ships THIS Node.js: build with a pinned LTS version (22.13+ or 24.x).
const [maj, min] = process.versions.node.split('.').map(Number);
if (maj < 22 || (maj === 22 && min < 13)) throw new Error(`Build with Node.js 22.13 or newer (this is ${process.version}).`);

say(`Building ${NAME}`);
fs.rmSync(OUT, { recursive: true, force: true });
fs.rmSync(ZIP, { force: true });
fs.mkdirSync(OUT, { recursive: true });

say('Web app (vite build)');
run('npx vite build');

say('Program files');
for (const f of ['server/index.js', 'server/check-node.js', 'server/db.js', 'server/settings.js', 'server/store.js', 'server/jobs.js', 'server/certs.js', 'server/reset-admin.js']) copy(f, 'app/' + f);
copy('dist', 'app/dist');
copy('docs', 'app/docs');
copy('package.json', 'app/package.json');
copy('package-lock.json', 'app/package-lock.json');

say('Production libraries only (npm ci --omit=dev)');
run('npm ci --omit=dev --no-audit --no-fund --ignore-scripts', path.join(OUT, 'app'));
fs.rmSync(path.join(OUT, 'app', 'package-lock.json'));

say(`Node.js runtime ${process.version} (from this PC, no download)`);
fs.mkdirSync(path.join(OUT, 'node'));
fs.copyFileSync(process.execPath, path.join(OUT, 'node', 'node.exe'));
const nodeLicense = path.join(path.dirname(process.execPath), 'LICENSE');
if (fs.existsSync(nodeLicense)) fs.copyFileSync(nodeLicense, path.join(OUT, 'node', 'LICENSE'));

say('Installer, guides, icon');
for (const f of ['INSTALL.bat', 'UNINSTALL.bat', 'RESET-ADMIN.bat', 'README.txt']) copy('installer/' + f, f);
copy('installer/scripts', 'scripts');
copy('docs', 'docs');
copy('taleem-lens.ico', 'taleem-lens.ico');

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
run(`powershell -NoProfile -Command "Compress-Archive -Path '${OUT}' -DestinationPath '${ZIP}' -CompressionLevel Optimal -Force"`);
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
