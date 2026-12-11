import { useEffect, useRef, useState } from 'react';
import Icon, { Logo } from './icons.jsx';
import Recorder from './Recorder.jsx';
import Admin from './Admin.jsx';
import Setup from './Setup.jsx';
import Settings from './Settings.jsx';
import System from './System.jsx';
import { AdminLogin } from './Login.jsx';
import { get, post } from './api.js';
import { initials, tone } from './ui.js';

export const APP_NAME = 'Taleem Lens';
const IDLE_MS = 30 * 60_000; // administrator signed out after 30 minutes without use

const ADMIN_DOCS = [
  { file: 'admin-guide.html', title: 'Administrator guide', text: 'Watch recordings by cabin and date, academy code, storage, backups.', icon: 'grid', who: 'Admin' },
  { file: 'chromebook-setup.html', title: 'Chromebook setup', text: 'Certificate, bookmark, cabin number: once per Chromebook.', icon: 'laptop', who: 'IT / admin' },
  { file: 'teacher-guide.html', title: 'Teacher guide', text: 'Start and stop the recording of the classes.', icon: 'video', who: 'Teachers' },
  { file: 'installation-guide.html', title: 'Installation guide', text: 'Install Taleem Lens on the admin laptop.', icon: 'server', who: 'IT' },
  { file: 'troubleshooting.html', title: 'Troubleshooting', text: 'The most common problems and how to fix them.', icon: 'help', who: 'Everyone' },
];

// Two apps in one page, chosen by the SERVER (status.admin):
//   - on the admin laptop itself: the administration (sign-in, dashboard, settings, system)
//   - on any other device (the cabins' Chromebooks): the recorder only. No admin page, menu or
//     sign-in exists there, and the server refuses every admin request from them anyway.
export default function App() {
  const [status, setStatus] = useState(null);
  const [server, setServer] = useState(null);

  async function boot() {
    try { const s = await get('/api/status'); setStatus(s); setServer(true); } catch { setServer(false); setTimeout(boot, 3000); }
  }
  useEffect(() => { boot(); }, []);
  useEffect(() => {
    const ping = () => fetch('/api/status').then((r) => setServer(r.ok)).catch(() => setServer(false));
    const t = setInterval(ping, 5000);
    return () => clearInterval(t);
  }, []);

  if (status === null) return <div className="boot"><Logo size={48} /><p>{server === false ? 'Waiting for the Taleem Lens server…' : 'Loading…'}</p></div>;
  if (!status.admin) {
    if (!status.configured) return <div className="boot"><Logo size={48} /><p>Taleem Lens is being set up on the admin laptop. Try again in a few minutes.</p></div>;
    return <RecorderApp status={status} server={server} />;
  }
  if (!status.configured) return <Setup onDone={() => { location.hash = '#/admin'; boot(); }} />;
  return <AdminApp status={status} server={server} />;
}

// ---------------------------------------------------------------- cabins' Chromebooks
function RecorderApp({ status, server }) {
  return (
    <div className="rec-app">
      <header className="rec-bar">
        <span className="brand"><Logo /><span><b>{APP_NAME}</b><small>{status.schoolName}</small></span></span>
        <span className="grow" />
        <a className="help-link" href="/docs/teacher-guide.html" target="_blank" rel="noreferrer"><Icon name="help" size={15} />Help</a>
        <ServerChip server={server} />
      </header>
      <main className="content"><Recorder /></main>
    </div>
  );
}

// ---------------------------------------------------------------- the admin laptop
const routeOf = () => { const r = location.hash.replace('#/', '').split('?')[0]; return ['admin', 'settings', 'system', 'help'].includes(r) ? r : 'admin'; };

function AdminApp({ status, server }) {
  const [page, setPage] = useState(routeOf());
  const [admin, setAdmin] = useState(undefined);
  const [notice, setNotice] = useState('');
  const lastUse = useRef(Date.now());

  useEffect(() => {
    const f = () => { setPage(routeOf()); window.scrollTo(0, 0); };
    addEventListener('hashchange', f);
    return () => removeEventListener('hashchange', f);
  }, []);
  useEffect(() => { get('/api/admin/me').then(setAdmin).catch(() => setAdmin(null)); }, []);
  // the session ended while the page was open (12 hours, or a password change)
  useEffect(() => {
    const lost = (e) => { if (!/\/me$/.test(e.detail)) setAdmin(null); };
    addEventListener('tl-auth-lost', lost);
    return () => removeEventListener('tl-auth-lost', lost);
  }, []);
  // nobody used the laptop for 30 minutes: sign out (the dashboard's refresh does not count as use)
  useEffect(() => {
    if (!admin) return;
    lastUse.current = Date.now();
    const used = () => { lastUse.current = Date.now(); };
    const events = ['pointerdown', 'keydown', 'wheel', 'pointermove'];
    events.forEach((ev) => addEventListener(ev, used, { passive: true }));
    const t = setInterval(() => {
      if (Date.now() - lastUse.current > IDLE_MS) { signOut('Signed out after 30 minutes without use.'); }
    }, 20_000);
    return () => { clearInterval(t); events.forEach((ev) => removeEventListener(ev, used)); };
  }, [admin]);

  async function signOut(msg = '') {
    await post('/api/admin/logout').catch(() => {});
    setAdmin(null); setNotice(msg);
  }

  const nav = [
    { id: 'admin', label: 'Dashboard', icon: 'grid' },
    { id: 'settings', label: 'Settings', icon: 'settings' },
    { id: 'system', label: 'System', icon: 'server' },
    { id: 'help', label: 'Help', icon: 'help' },
  ];
  if (admin === undefined) return <div className="boot"><Logo size={48} /><p>Loading…</p></div>;
  if (!admin) {
    return (
      <>
        {notice && <div className="alert info top-notice"><Icon name="shield" />{notice}</div>}
        <AdminLogin schoolName={status.schoolName} onSignedIn={(a) => { setNotice(''); setAdmin(a); }} />
      </>
    );
  }
  return (
    <div className="shell">
      <aside className="sidebar">
        <a href="#/admin" className="brand"><Logo /><span><b>{APP_NAME}</b><small>{status.schoolName}</small></span></a>
        <nav>
          {nav.map((n) => (
            <a key={n.id} href={'#/' + n.id} className={page === n.id ? 'on' : ''}><Icon name={n.icon} /><span>{n.label}</span></a>
          ))}
        </nav>
        <div className="side-foot">
          <div className="side-user">
            <span className={'avatar sm tone-' + tone(admin.name)}>{initials(admin.name)}</span>
            <span className="grow"><b>{admin.name}</b><small>Administrator</small></span>
            <button className="icon-btn dark" title="Sign out" aria-label="Sign out" onClick={() => signOut()}><Icon name="logout" size={16} /></button>
          </div>
          <ServerChip server={server} />
        </div>
      </aside>
      <main className="content">
        {page === 'admin' && <Admin />}
        {page === 'settings' && <Settings me={admin} />}
        {page === 'system' && <System />}
        {page === 'help' && <Help />}
      </main>
    </div>
  );
}

function ServerChip({ server }) {
  return (
    <div className={'server-chip ' + (server ? 'ok' : server === false ? 'down' : '')}>
      <Icon name="server" size={16} />
      <span><b>Academy server</b><small>{server ? 'Online' : server === false ? 'Not reachable' : 'Checking…'}</small></span>
      <i />
    </div>
  );
}

function Help() {
  return (
    <div className="page">
      <header className="page-head"><div><span className="crumb">{APP_NAME}</span><h1>Help</h1><p>Guides open in a new tab and can be printed.</p></div></header>
      <div className="docs-grid">
        {ADMIN_DOCS.map((d) => (
          <a key={d.file} className="doc-card" href={'/docs/' + d.file} target="_blank" rel="noreferrer">
            <div className="ic tone-sky"><Icon name={d.icon} size={20} /></div>
            <div><span className="muted small">{d.who}</span><b>{d.title}</b><p>{d.text}</p></div>
          </a>
        ))}
      </div>
    </div>
  );
}
