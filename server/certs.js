// Local HTTPS certificates for the school network.
// Chrome only allows screen capture on HTTPS pages (or localhost). Teachers'
// Chromebooks reach the admin laptop by its Wi-Fi IP, so the server needs a
// certificate for that IP. We create:
//   - a small local certificate authority (ca.crt), installed ONCE on each Chromebook
//   - a server certificate signed by it, renewed automatically if the laptop's IP changes
import fs from 'node:fs';
import path from 'node:path';
import forge from 'node-forge';

const pki = forge.pki;

function serial() {
  return '01' + forge.util.bytesToHex(forge.random.getBytesSync(15));
}

function makeCa() {
  const keys = pki.rsa.generateKeyPair(2048);
  const cert = pki.createCertificate();
  cert.publicKey = keys.publicKey;
  cert.serialNumber = serial();
  cert.validity.notBefore = new Date(Date.now() - 86400e3);
  cert.validity.notAfter = new Date(Date.now() + 10 * 365 * 86400e3);
  const attrs = [{ name: 'commonName', value: 'Taleem Lens School CA' }, { name: 'organizationName', value: 'Taleem Lens' }];
  cert.setSubject(attrs);
  cert.setIssuer(attrs);
  cert.setExtensions([
    { name: 'basicConstraints', cA: true, critical: true },
    { name: 'keyUsage', keyCertSign: true, cRLSign: true, critical: true },
    { name: 'subjectKeyIdentifier' },
  ]);
  cert.sign(keys.privateKey, forge.md.sha256.create());
  return { key: pki.privateKeyToPem(keys.privateKey), cert: pki.certificateToPem(cert) };
}

function makeServerCert(ca, ips, hostname) {
  const caKey = pki.privateKeyFromPem(ca.key);
  const caCert = pki.certificateFromPem(ca.cert);
  const keys = pki.rsa.generateKeyPair(2048);
  const cert = pki.createCertificate();
  cert.publicKey = keys.publicKey;
  cert.serialNumber = serial();
  cert.validity.notBefore = new Date(Date.now() - 86400e3);
  cert.validity.notAfter = new Date(Date.now() + 397 * 86400e3);
  cert.setSubject([{ name: 'commonName', value: 'Taleem Lens server' }]);
  cert.setIssuer(caCert.subject.attributes);
  const altNames = [
    { type: 2, value: 'localhost' },
    { type: 7, ip: '127.0.0.1' },
    ...(hostname ? [{ type: 2, value: hostname }, { type: 2, value: hostname + '.local' }] : []),
    ...ips.map((ip) => ({ type: 7, ip })),
  ];
  cert.setExtensions([
    { name: 'basicConstraints', cA: false },
    { name: 'keyUsage', digitalSignature: true, keyEncipherment: true, critical: true },
    { name: 'extKeyUsage', serverAuth: true },
    { name: 'subjectAltName', altNames },
  ]);
  cert.sign(caKey, forge.md.sha256.create());
  return { key: pki.privateKeyToPem(keys.privateKey), cert: pki.certificateToPem(cert) };
}

export function ensureCerts(dir, ips, hostname, log = () => {}) {
  fs.mkdirSync(dir, { recursive: true });
  const f = (n) => path.join(dir, n);
  let ca;
  if (fs.existsSync(f('ca.key')) && fs.existsSync(f('ca.crt'))) {
    ca = { key: fs.readFileSync(f('ca.key'), 'utf8'), cert: fs.readFileSync(f('ca.crt'), 'utf8') };
  } else {
    log('Creating the school certificate authority (once)…');
    ca = makeCa();
    fs.writeFileSync(f('ca.key'), ca.key);
    fs.writeFileSync(f('ca.crt'), ca.cert);
  }

  const wanted = JSON.stringify({ ips: [...ips].sort(), hostname });
  let current = '';
  try { current = fs.readFileSync(f('server.json'), 'utf8'); } catch {}
  if (current !== wanted || !fs.existsSync(f('server.key')) || !fs.existsSync(f('server.crt'))) {
    log(`Creating the HTTPS certificate for ${ips.join(', ') || 'localhost'}…`);
    const s = makeServerCert(ca, ips, hostname);
    fs.writeFileSync(f('server.key'), s.key);
    fs.writeFileSync(f('server.crt'), s.cert);
    fs.writeFileSync(f('server.json'), wanted);
  }
  return {
    key: fs.readFileSync(f('server.key')),
    cert: fs.readFileSync(f('server.crt')),
    caPath: f('ca.crt'),
  };
}
