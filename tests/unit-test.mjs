// Certificate and settings-copy checks: node tests/unit-test.mjs
// Real TLS connections check that Chrome-like clients accept the school certificate,
// and that the school CA cannot vouch for an outside website.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import tls from 'node:tls';
import forge from 'node-forge';

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'taleem-unit-'));
process.env.TALEEM_DATA = path.join(TMP, 'data');
const { ensureCerts } = await import('../server/certs.js');

let pass = 0, fail = 0;
const ok = (cond, label) => { if (cond) { pass++; console.log('  ok   ' + label); } else { fail++; console.log('  FAIL ' + label); } };
const DAY = 86400e3;

// Serve one certificate, connect with only the school CA trusted: did the connection succeed?
function tryTls(cert, key, ca, servername) {
  return new Promise((resolve) => {
    const server = tls.createServer({ cert, key }, (s) => s.end());
    server.listen(0, '127.0.0.1', () => {
      const sock = tls.connect({ port: server.address().port, host: '127.0.0.1', servername, ca }, () => { sock.end(); server.close(); resolve({ ok: true }); });
      sock.on('error', (e) => { server.close(); resolve({ ok: false, error: e.message }); });
    });
  });
}
// A certificate for any name, signed with the school CA's key (what a thief could make)
function forge_(caDir, altNames) {
  const caKey = forge.pki.privateKeyFromPem(fs.readFileSync(path.join(caDir, 'ca.key'), 'utf8'));
  const caCert = forge.pki.certificateFromPem(fs.readFileSync(path.join(caDir, 'ca.crt'), 'utf8'));
  const keys = forge.pki.rsa.generateKeyPair(2048);
  const c = forge.pki.createCertificate();
  c.publicKey = keys.publicKey; c.serialNumber = '05';
  c.validity.notBefore = new Date(Date.now() - DAY); c.validity.notAfter = new Date(Date.now() + 30 * DAY);
  c.setSubject([{ name: 'commonName', value: 'fake' }]); c.setIssuer(caCert.subject.attributes);
  c.setExtensions([{ name: 'subjectAltName', altNames }, { name: 'extKeyUsage', serverAuth: true }]);
  c.sign(caKey, forge.md.sha256.create());
  return { cert: forge.pki.certificateToPem(c), key: forge.pki.privateKeyToPem(keys.privateKey) };
}

try {
  console.log('Certificates');
  const dir = path.join(TMP, 'certs');
  const a = ensureCerts(dir, ['192.168.1.20'], 'ADMIN-LAPTOP');
  ok(a.constrained && a.changed, 'new school CA is limited to the school network');
  const b = ensureCerts(dir, ['192.168.1.20'], 'ADMIN-LAPTOP');
  ok(!b.changed, 'same address, valid certificate: nothing renewed');
  const c = ensureCerts(dir, ['192.168.1.20'], 'ADMIN-LAPTOP', () => {}, Date.now() + 380 * DAY);
  ok(c.changed, 'certificate renewed 30 days before it expires (no address change needed)');
  const d = ensureCerts(dir, ['192.168.1.21'], 'ADMIN-LAPTOP');
  ok(d.changed, 'certificate renewed when the address changes');
  const ca = fs.readFileSync(d.caPath);
  let t = await tryTls(d.cert, d.key, ca, undefined);
  ok(t.ok, 'TLS client trusting the school CA accepts the server certificate' + (t.ok ? '' : ': ' + t.error));
  const fake = forge_(dir, [{ type: 2, value: 'www.google.com' }]);
  t = await tryTls(fake.cert, fake.key, ca, 'www.google.com');
  ok(!t.ok && /permitted|constraint/i.test(t.error), 'a certificate for an outside website, made with the CA key, is refused');
  const fakeIp = forge_(dir, [{ type: 7, ip: '8.8.8.8' }]);
  t = await tryTls(fakeIp.cert, fakeIp.key, ca, undefined);
  ok(!t.ok && /permitted|constraint/i.test(t.error), 'a certificate for a public address, made with the CA key, is refused');

  console.log('Settings copy on the recordings drive');
  const S = await import('../server/settings.js');
  const st = await import('../server/store.js');
  const jobs = await import('../server/jobs.js');
  const STORE = path.join(TMP, 'STORE');
  fs.mkdirSync(STORE, { recursive: true }); // made by the setup wizard
  S.update((s) => { s.configured = true; s.storagePath = STORE; });
  st.useStorage(STORE);
  ensureCerts(path.join(S.DATA_DIR, 'certs'), ['192.168.1.20'], 'X');
  const old = path.join(STORE, 'system_logs', 'config_backup', 'certs');
  fs.mkdirSync(old, { recursive: true });
  fs.writeFileSync(path.join(old, 'ca.key'), 'old private key'); // left by version 1.0.0
  await jobs.saveConfigCopy();
  const copy = JSON.parse(fs.readFileSync(path.join(STORE, 'system_logs', 'config_backup', 'settings.json'), 'utf8'));
  ok(copy.configured === true && !('secret' in copy), 'settings copied without the session secret');
  ok(fs.existsSync(path.join(old, 'ca.crt')) && !fs.existsSync(path.join(old, 'ca.key')) && !fs.existsSync(path.join(old, 'server.key')), 'no private key on the drive (old copy removed)');

  console.log('Sign-in limits and logs');
  for (let i = 0; i < 19; i++) S.failed('teacher-all:T', 20);
  ok(!S.blocked('teacher-all:T'), '19 wrong codes for one teacher across devices: not locked');
  S.failed('teacher-all:T', 20);
  ok(S.blocked('teacher-all:T') > 0, '20th wrong code: that teacher is locked on every device');
  const LOG = path.join(STORE, 'system_logs', 'client.log'); // not written yet by this process
  fs.writeFileSync(LOG, Buffer.alloc(10_000_100, 120));
  st.appendLog('client.log', 'after rotation');
  ok(fs.statSync(LOG + '.1').size > 10e6 && fs.readFileSync(LOG, 'utf8').includes('after rotation') && fs.statSync(LOG).size < 200, 'log over 10 MB rotated to <name>.1');
} catch (e) {
  fail++;
  console.log('CRASH', e);
} finally {
  console.log(`\n${pass} passed, ${fail} failed`);
  fs.rmSync(TMP, { recursive: true, force: true });
  process.exit(fail ? 1 : 0);
}
