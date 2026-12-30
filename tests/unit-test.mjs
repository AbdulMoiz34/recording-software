// Certificate and settings-copy checks: node tests/unit-test.mjs
// Real TLS connections check that Chrome-like clients accept the school certificate,
// and that the school CA cannot vouch for an outside website.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import tls from 'node:tls';
import forge from 'node-forge';

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'lqa-unit-'));
process.env.LQA_DATA = path.join(TMP, 'data');
const { ensureCerts } = await import('../server/certs.js');
const { addLength } = await import('../server/media.js');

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
  const copied = path.join(STORE, 'system_logs', 'config_backup', 'certs');
  await jobs.saveConfigCopy();
  const copy = JSON.parse(fs.readFileSync(path.join(STORE, 'system_logs', 'config_backup', 'settings.json'), 'utf8'));
  ok(copy.configured === true && !('secret' in copy), 'settings copied without the session secret');
  ok(fs.existsSync(path.join(copied, 'ca.crt')) && !fs.existsSync(path.join(copied, 'ca.key')) && !fs.existsSync(path.join(copied, 'server.key')), 'no private key on the drive');

  console.log('Length of a recording, added while sending');
  const header = Buffer.concat([Buffer.from('1549a966992ad7b1830f42404d8086', 'hex'), Buffer.from('Chrome'), Buffer.from('574186', 'hex'), Buffer.from('Chrome'), Buffer.alloc(40, 7)]);
  const sent = addLength(header, 1800);
  const at = header.indexOf(Buffer.from('574186', 'hex'));
  ok(sent.length === header.length && sent.readFloatBE(at + 3) === 1800e3 && sent.subarray(at + 9).equals(header.subarray(at + 9)) && sent.subarray(0, at).equals(header.subarray(0, at)), 'only the 9 bytes for the length change');
  ok(header.indexOf(Buffer.from('574186', 'hex')) === at && addLength(Buffer.alloc(100, 7), 1800).equals(Buffer.alloc(100, 7)), 'original untouched; an unknown header is sent as it is');

  console.log('Recording numbers');
  const N = await import('../server/numbers.js');
  const list = path.join(TMP, 'numbers.csv'), rec = (cabin, n) => `Cabin_${cabin}/30-12-2026/0${n}-00-00.webm`;
  N.open(list);
  N.give([rec(18, 1), rec(18, 2), rec(3, 1)]);
  N.give([rec(18, 1), rec(18, 3)]);
  ok(N.numberOf(rec(18, 1)) === 1 && N.numberOf(rec(18, 3)) === 3 && N.numberOf(rec(3, 1)) === 1, 'each cabin counts 1, 2, 3; a number already given stays');
  fs.appendFileSync(list, '\n4,Cabin_18/30-12-2026/04-0'); // power cut in the middle of a line
  N.open(list);
  N.give([rec(18, 4)]);
  N.open(list);
  ok(N.numberOf(rec(18, 2)) === 2 && N.numberOf(rec(18, 4)) === 4, 'same numbers after a restart, also after a half-written line');
  N.open(path.join(TMP, 'other-drive.csv'));
  N.give([rec(18, 5)]);
  ok(N.numberOf(rec(18, 1)) === 1 && N.numberOf(rec(18, 5)) === 5, 'another recordings folder: numbers kept, counting goes on');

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
