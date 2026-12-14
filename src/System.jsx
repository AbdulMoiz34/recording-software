import { useEffect, useState } from 'react';
import Icon from './icons.jsx';
import { get } from './api.js';
import { APP_NAME, ago, mb } from './format.js';

export default function System() {
  const [sys, setSys] = useState(null);
  useEffect(() => { const load = () => get('/api/system').then(setSys).catch(() => {}); load(); const t = setInterval(load, 10000); return () => clearInterval(t); }, []);
  if (!sys) return <div className="page"><p className="muted">Loading…</p></div>;
  const drive = sys.storage;
  const freePct = drive.total ? (drive.free / drive.total) * 100 : 0;
  const checks = [
    { ok: true, title: 'Server running', text: `Version ${sys.version} · on ${sys.hostname} · up for ${Math.round(sys.uptimeSec / 3600)} h` },
    drive.connected
      ? { ok: freePct > 10, warn: freePct <= 20, title: 'Recordings drive', text: `${mb(drive.free)} free of ${mb(drive.total)} · ${drive.path}` }
      : { ok: false, title: 'Recordings drive', text: `Not connected: looking for ${drive.path}. Plug in the drive; it is found within a few seconds.` },
    { ok: !sys.backup.enabled || (!sys.backup.error && sys.backup.lastOk), warn: !sys.backup.enabled, title: 'Backup', text: !sys.backup.enabled ? 'Not enabled. Recommended: Settings → Storage & backup.' : sys.backup.error || (sys.backup.lastOk ? `Last copy ${ago(sys.backup.lastOk)} → ${sys.backup.path}` : 'Waiting for the first copy…') },
    { ok: sys.network.urls.length > 0, title: 'Network', text: sys.network.urls.length ? sys.network.urls.join(' · ') : 'This laptop is not connected to a network.' },
    { ok: true, title: 'Last saved recording', text: drive.connected ? ago(sys.lastRecording) + (sys.live ? ` · ${sys.live} cabin(s) recording now` : '') : 'Shown when the recordings drive is connected.' },
    { ok: true, title: 'Keeping recordings', text: `Recordings are kept until you delete them. Deleted ones stay ${sys.trash.days} days in the trash folder.` },
  ];
  return (
    <div className="page">
      <header className="page-head"><div><span className="crumb">Admin</span><h1>System</h1><p>Health of the server, and how to connect the cabins&apos; Chromebooks.</p></div></header>
      <ConnectDevice net={sys.network} />
      <section className="card">
        <h3 className="card-title">Health check</h3>
        <ul className="checks">
          {checks.map((c) => (
            <li key={c.title} className={c.ok ? (c.warn ? 'warn' : 'ok') : 'bad'}>
              <Icon name={c.ok ? (c.warn ? 'shield' : 'checkCircle') : 'x'} size={19} />
              <div><b>{c.title}</b><span>{c.text}</span></div>
            </li>
          ))}
        </ul>
        <p className="muted small">Settings and certificates are kept in <code>{sys.dataFolder}</code>. Logs: <code>{sys.storage.path}\system_logs</code>.</p>
      </section>
    </div>
  );
}

export function ConnectDevice({ net }) {
  const [copied, setCopied] = useState('');
  const url = net.urls[0], cert = net.certUrls[0];
  const copy = (t) => { navigator.clipboard?.writeText(t).catch(() => {}); setCopied(t); setTimeout(() => setCopied(''), 1500); };
  const Row = ({ v }) => <div className="url-row"><code>{v}</code><button className="btn ghost sm" onClick={() => copy(v)}><Icon name="copy" size={14} />{copied === v ? 'Copied' : 'Copy'}</button></div>;
  return (
    <section className="card connect">
      <div className="card-head">
        <h3 className="card-title"><Icon name="laptop" size={18} />Connect a Chromebook</h3>
        <span className="muted small">once per device · same Wi-Fi as this laptop</span>
      </div>
      {!url ? <p className="muted">This laptop is not connected to a network. Connect it to the school Wi-Fi.</p> : (
        <ol className="steps">
          <li><span className="n">1</span><div><b>Download the school certificate</b><p>On the Chromebook, open this address in Chrome.</p><Row v={cert} /></div></li>
          <li><span className="n">2</span><div><b>Install it</b><p>Chrome Settings → Privacy and security → Security → Manage certificates → <b>Authorities</b> → Import. Choose <b>lqa-recorder-ca.crt</b> and tick <b>Trust this certificate for identifying websites</b>.</p>
            {net.caFingerprint && <p className="small">Before trusting it, open its details: the <b>SHA-256 fingerprint</b> must be exactly <code className="fp">{net.caFingerprint}</code>. If it is different, do not install it and tell the administrator.</p>}</div></li>
          <li><span className="n">3</span><div><b>Bookmark {APP_NAME}</b><p>Open this address and bookmark it. Teachers use it every day.</p><Row v={url} /></div></li>
          <li><span className="n">4</span><div><b>Set the cabin</b><p>On that page, enter the <b>cabin number</b> and the <b>academy code</b> (once). Then the teacher just presses Start.</p></div></li>
        </ol>
      )}
      <p className="muted small">Many Chromebooks managed with a Google Admin console? The certificate can be pushed to all of them at once: see the Chromebook guide in Help.</p>
    </section>
  );
}
