import { useEffect, useRef, useState } from 'react';
import Icon, { Logo } from './icons.jsx';
import { Alert, Splash } from './components.jsx';
import Recorder from './Recorder.jsx';
import Admin from './Admin.jsx';
import Setup from './Setup.jsx';
import Settings from './Settings.jsx';
import { AdminLogin } from './Login.jsx';
import { get, post } from './api.js';
import { APP_NAME, initials, tone } from './format.js';

const IDLE_MS = 30 * 60_000; // administrator signed out after 30 minutes without use

const ADMIN_DOCS = [
  { file: 'admin-guide.html', title: 'Administrator guide', text: 'Watch recordings by cabin and date, academy code, storage, backups.', icon: 'grid', who: 'Admin' },
  { file: 'chromebook-setup.html', title: 'Chromebook setup', text: 'Certificate, bookmark, cabin number: once per Chromebook.', icon: 'laptop', who: 'IT / admin' },
  { file: 'teacher-guide.html', title: 'Teacher guide', text: 'Start and stop the recording of the classes.', icon: 'video', who: 'Teachers' },
  { file: 'installation-guide.html', title: 'Installation guide', text: 'Install the server on the admin laptop.', icon: 'server', who: 'IT' },
  { file: 'troubleshooting.html', title: 'Troubleshooting', text: 'The most common problems and how to fix them.', icon: 'help', who: 'Everyone' },
];

// Two apps in one page, chosen by the SERVER (status.admin):
//   - on the admin laptop itself: the administration (sign-in, dashboard, settings, system)
//   - on any other device (the cabins' Chromebooks): the recorder only. No admin page, menu or
//     sign-in exists there, and the server refuses every admin request from them anyway.
export default function App() {
  const [status, setStatus] = useState(null);
  const [server, setServer] = useState(null); // reachable? (the chip in the corner)

  // /api/status now and every 5 s: who this device is, and whether the server answers
  const check = () => get('/api/status').then((s) => { setStatus(s); setServer(true); }).catch(() => setServer(false));
  useEffect(() => { check(); const t = setInterval(check, 5000); return () => clearInterval(t); }, []);

  if (status === null) return <Splash>{server === false ? `Waiting for the ${APP_NAME} server…` : 'Loading…'}</Splash>;

  // Any device requesting #/admin explicitly gets the admin UI (login protects it).
  // Otherwise: admin laptop (status.admin) gets admin UI, everything else gets recorder.
  const wantsAdmin = status.admin || location.hash.startsWith('#/admin') || location.hash.startsWith('#/settings') || location.hash.startsWith('#/help');

  if (!wantsAdmin) {
    if (!status.configured) return <Splash>{APP_NAME} is not set up yet. Finish the setup on the admin laptop (the {APP_NAME} shortcut on its desktop), then reload this page.</Splash>;
    return <RecorderApp status={status} server={server} />;
  }
  if (!status.configured) return <Setup onDone={() => { location.hash = '#/admin'; check(); }} />;
  return <AdminApp status={status} server={server} />;
}

// ---- cabins' Chromebooks ----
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

// ---- the admin laptop ----
const routeOf = () => { const r = location.hash.replace('#/', '').split('?')[0]; return ['admin', 'settings', 'help'].includes(r) ? r : 'admin'; };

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
    { id: 'help', label: 'Help', icon: 'help' },
  ];
  if (admin === undefined) return <Splash>Loading…</Splash>;
  if (!admin) {
    return (
      <>
        {notice && <div className="top-notice"><Alert kind="info" icon="shield">{notice}</Alert></div>}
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
