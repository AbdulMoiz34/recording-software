// Local HTTPS certificates for the school network.
// Chrome only allows screen capture on HTTPS pages (or localhost). Teachers'
// Chromebooks reach the admin laptop by its Wi-Fi IP, so the server needs a
// certificate for that IP. We create:
//   - a small local certificate authority (ca.crt), installed ONCE on each Chromebook.
//     It is limited ("name constraints") to private network addresses and .local names:
//     even if its key were stolen, it could not be used to impersonate real websites.
//   - a server certificate signed by it, renewed automatically when the laptop's IP
//     changes and 30 days before it expires (server certificates last 397 days).
import fs from 'node:fs';
import path from 'node:path';
import forge from 'node-forge';

const pki = forge.pki;
const asn1 = forge.asn1;
const DAY = 86400e3;
const SERVER_DAYS = 397;    // the most Chrome accepts
const RENEW_BEFORE_DAYS = 30;
const NAME_CONSTRAINTS = '2.5.29.30';

// What the school CA may vouch for
const PERMITTED_IPS = [['10.0.0.0', 8], ['172.16.0.0', 12], ['192.168.0.0', 16], ['100.64.0.0', 10], ['127.0.0.0', 8]];
const PERMITTED_DNS = ['localhost', 'local'];

function serial() {
  return '01' + forge.util.bytesToHex(forge.random.getBytesSync(15));
}

const ipNum = (ip) => ip.split('.').reduce((a, b) => a * 256 + Number(b), 0);
export const isPermittedIp = (ip) => PERMITTED_IPS.some(([base, bits]) => {
  const size = 2 ** (32 - bits);
  return Math.floor(ipNum(ip) / size) === Math.floor(ipNum(base) / size);
});

// NameConstraints ::= SEQUENCE { permittedSubtrees [0] GeneralSubtrees }  (RFC 5280, 4.2.1.10)
function nameConstraints() {
  const subtree = (generalName) => asn1.create(asn1.Class.UNIVERSAL, asn1.Type.SEQUENCE, true, [generalName]);
  const ips = PERMITTED_IPS.map(([base, bits]) => {
    const mask = [0, 1, 2, 3].map((i) => (0xff << (8 - Math.max(0, Math.min(8, bits - i * 8)))) & 0xff);
    const bytes = String.fromCharCode(...base.split('.').map(Number), ...mask);
    return subtree(asn1.create(asn1.Class.CONTEXT_SPECIFIC, 7, false, bytes)); // iPAddress
  });
  const dns = PERMITTED_DNS.map((d) => subtree(asn1.create(asn1.Class.CONTEXT_SPECIFIC, 2, false, d))); // dNSName
  const permitted = asn1.create(asn1.Class.CONTEXT_SPECIFIC, 0, true, [...dns, ...ips]);
  return { id: NAME_CONSTRAINTS, critical: true, value: asn1.create(asn1.Class.UNIVERSAL, asn1.Type.SEQUENCE, true, [permitted]) };
}

function makeCa() {
  const keys = pki.rsa.generateKeyPair(2048);
  const cert = pki.createCertificate();
  cert.publicKey = keys.publicKey;
  cert.serialNumber = serial();
  cert.validity.notBefore = new Date(Date.now() - DAY);
  cert.validity.notAfter = new Date(Date.now() + 10 * 365 * DAY);
  const attrs = [{ name: 'commonName', value: 'Taleem Lens School CA' }, { name: 'organizationName', value: 'Taleem Lens' }];
  cert.setSubject(attrs);
  cert.setIssuer(attrs);
  cert.setExtensions([
    { name: 'basicConstraints', cA: true, pathLenConstraint: 0, critical: true },
    { name: 'keyUsage', keyCertSign: true, cRLSign: true, critical: true },
    { name: 'subjectKeyIdentifier' },
    nameConstraints(),
  ]);
  cert.sign(keys.privateKey, forge.md.sha256.create());
  return { key: pki.privateKeyToPem(keys.privateKey), cert: pki.certificateToPem(cert) };
}

// The names written in the server certificate
function altNamesFor(ips, hostname, constrained) {
  const okHost = hostname && /^[A-Za-z0-9-]{1,63}$/.test(hostname);
  if (!constrained) {
    // CA made by version 1.0.0 (no constraints): same names as before
    return [
      { type: 2, value: 'localhost' }, { type: 7, ip: '127.0.0.1' },
      ...(hostname ? [{ type: 2, value: hostname }, { type: 2, value: hostname + '.local' }] : []),
      ...ips.map((ip) => ({ type: 7, ip })),
    ];
  }
  // a limited CA cannot vouch for a bare hostname or a public address: leave them out
  return [
    { type: 2, value: 'localhost' }, { type: 7, ip: '127.0.0.1' },
    ...(okHost ? [{ type: 2, value: hostname.toLowerCase() + '.local' }] : []),
    ...ips.filter(isPermittedIp).map((ip) => ({ type: 7, ip })),
  ];
}

function makeServerCert(ca, altNames, now) {
  const caKey = pki.privateKeyFromPem(ca.key);
  const caCert = pki.certificateFromPem(ca.cert);
  const keys = pki.rsa.generateKeyPair(2048);
  const cert = pki.createCertificate();
  cert.publicKey = keys.publicKey;
  cert.serialNumber = serial();
  cert.validity.notBefore = new Date(now - DAY);
  cert.validity.notAfter = new Date(now + SERVER_DAYS * DAY);
  cert.setSubject([{ name: 'commonName', value: 'Taleem Lens server' }]);
  cert.setIssuer(caCert.subject.attributes);
  cert.setExtensions([
    { name: 'basicConstraints', cA: false },
    { name: 'keyUsage', digitalSignature: true, keyEncipherment: true, critical: true },
    { name: 'extKeyUsage', serverAuth: true },
    { name: 'subjectAltName', altNames },
  ]);
  cert.sign(caKey, forge.md.sha256.create());
  return { key: pki.privateKeyToPem(keys.privateKey), cert: pki.certificateToPem(cert) };
}

let warnedUnconstrained = false;
let warnedCaExpiry = false;

// Returns the certificate to use. `changed` = a new server certificate was just made.
// `now` can be moved forward by the tests to check renewal.
export function ensureCerts(dir, ips, hostname, log = () => {}, now = Date.now()) {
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
  const caCert = pki.certificateFromPem(ca.cert);
  const constrained = caCert.extensions.some((e) => e.id === NAME_CONSTRAINTS);
  if (!constrained && !warnedUnconstrained) {
    warnedUnconstrained = true;
    log('WARNING: the school certificate authority has no name limits (made by version 1.0.0). See the admin guide to replace it.');
  }
  const caDaysLeft = (caCert.validity.notAfter.getTime() - now) / DAY;
  if (caDaysLeft < 365 && !warnedCaExpiry) warnedCaExpiry = true, log(`WARNING: the school certificate authority expires in ${Math.max(0, Math.round(caDaysLeft))} days.`);

  const altNames = altNamesFor(ips, hostname, constrained);
  const wanted = JSON.stringify({ altNames });
  let current = '';
  try { current = fs.readFileSync(f('server.json'), 'utf8'); } catch {}
  let expiresSoon = true;
  try {
    const notAfter = pki.certificateFromPem(fs.readFileSync(f('server.crt'), 'utf8')).validity.notAfter.getTime();
    expiresSoon = notAfter - now < RENEW_BEFORE_DAYS * DAY;
  } catch { /* missing or unreadable: make a new one */ }

  let changed = false;
  if (current !== wanted || expiresSoon || !fs.existsSync(f('server.key'))) {
    const why = expiresSoon && current === wanted ? 'it expires soon' : 'new address or first start';
    log(`Creating the HTTPS certificate for ${ips.join(', ') || 'localhost'} (${why})…`);
    const s = makeServerCert(ca, altNames, now);
    fs.writeFileSync(f('server.key'), s.key);
    fs.writeFileSync(f('server.crt'), s.cert);
    fs.writeFileSync(f('server.json'), wanted);
    changed = true;
  }
  if (changed) for (const ip of ips) if (constrained && !isPermittedIp(ip)) log(`WARNING: ${ip} is not a private network address; Chromebooks cannot use it.`);
  return {
    key: fs.readFileSync(f('server.key')),
    cert: fs.readFileSync(f('server.crt')),
    caPath: f('ca.crt'),
    changed,
    constrained,
  };
}
