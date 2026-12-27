import { useEffect, useRef, useState } from 'react';
import { Alert, Splash, Sidebar, ServerChip, Icon, Logo } from './components/index.js';
import Recorder from './Recorder.jsx';
import Dashboard from './pages/Dashboard.jsx';
import Cabins from './pages/Cabins.jsx';
import Recordings from './pages/Recordings.jsx';
import Setup from './pages/Setup.jsx';
import Settings from './pages/Settings.jsx';
import { AdminLogin } from './pages/Login.jsx';
import { get, post } from './lib/api.js';
import { APP_NAME, initials, tone } from './lib/format.js';

const IDLE_MS = 30 * 60_000;

export default function App() {
  const [status, setStatus] = useState(null);
  const [server, setServer] = useState(null);

  const check = () => get('/api/status').then((s) => { setStatus(s); setServer(true); }).catch(() => setServer(false));
  useEffect(() => { check(); const t = setInterval(check, 5000); return () => clearInterval(t); }, []);

  if (status === null) return <Splash>{server === false ? `Waiting for the ${APP_NAME} server…` : 'Loading…'}</Splash>;

  if (!status.admin) {
    if (!status.configured) return <Splash>{APP_NAME} is not set up yet. Finish the setup on the admin laptop (the {APP_NAME} shortcut on its desktop), then reload this page.</Splash>;
    return <RecorderApp status={status} server={server} />;
  }
  if (!status.configured) return <Setup onDone={() => { location.hash = '#/admin'; check(); }} />;
  return <AdminApp status={status} server={server} />;
}

function RecorderApp({ status, server }) {
  return (
    <div className="rec-app">
      <header className="rec-bar">
        <span className="brand"><Logo /><span><b>{APP_NAME}</b><small>{status.schoolName}</small></span></span>
        <span className="grow" />
        <ServerChip server={server} />
      </header>
      <main className="content"><Recorder /></main>
    </div>
  );
}

const routeOf = () => {
  const r = location.hash.replace('#/', '').split('?')[0];
  return ['admin', 'cabins', 'recordings', 'settings'].includes(r) ? r : 'admin';
};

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

  useEffect(() => {
    const lost = (e) => { if (!/\/me$/.test(e.detail)) setAdmin(null); };
    addEventListener('tl-auth-lost', lost);
    return () => removeEventListener('tl-auth-lost', lost);
  }, []);

  useEffect(() => {
    if (!admin) return;
    lastUse.current = Date.now();
    const used = () => { lastUse.current = Date.now(); };
    const events = ['pointerdown', 'keydown', 'wheel', 'pointermove', 'timeupdate']; // timeupdate: a recording is playing
    events.forEach((ev) => addEventListener(ev, used, { passive: true, capture: true }));
    const t = setInterval(() => {
      if (Date.now() - lastUse.current > IDLE_MS) signOut('Signed out after 30 minutes without use.');
    }, 20_000);
    return () => { clearInterval(t); events.forEach((ev) => removeEventListener(ev, used, true)); };
  }, [admin]);

  async function signOut(msg = '') {
    await post('/api/admin/logout').catch(() => {});
    setAdmin(null);
    setNotice(msg);
  }

  const nav = [
    { id: 'admin', label: 'Dashboard', icon: 'grid' },
    { id: 'cabins', label: 'Cabins', icon: 'laptop' },
    { id: 'recordings', label: 'Recordings', icon: 'video' },
    // Settings only on the admin laptop itself (the server refuses it from other devices too)
    ...(admin?.canSettings ? [{ id: 'settings', label: 'Settings', icon: 'settings' }] : []),
  ];
  const shown = nav.some((n) => n.id === page) ? page : 'admin';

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
      <Sidebar footer={(collapsed) => (
        <>
          {collapsed ? (
            <div className="side-foot-collapsed">
              <span className={'avatar sm tone-' + tone(admin.name)}>{initials(admin.name)}</span>
              <button className="icon-btn dark" title="Sign out" aria-label="Sign out" onClick={() => signOut()}>
                <Icon name="logout" size={16} />
              </button>
            </div>
          ) : (
            <>
              <div className="side-user">
                <span className={'avatar sm tone-' + tone(admin.name)}>{initials(admin.name)}</span>
                <span className="grow"><b>{admin.name}</b><small>Administrator</small></span>
                <button className="icon-btn dark" title="Sign out" aria-label="Sign out" onClick={() => signOut()}>
                  <Icon name="logout" size={16} />
                </button>
              </div>
              <ServerChip server={server} />
            </>
          )}
        </>
      )}>
        <a href="#/admin" className="brand">
          <Logo /><span><b>{APP_NAME}</b><small>{status.schoolName}</small></span>
        </a>
        <nav>
          {nav.map((n) => (
            <a key={n.id} href={'#/' + n.id} className={shown === n.id ? 'on' : ''}>
              <Icon name={n.icon} /><span>{n.label}</span>
            </a>
          ))}
        </nav>
      </Sidebar>
      <main className="content">
        {shown === 'admin' && <Dashboard />}
        {shown === 'cabins' && <Cabins />}
        {shown === 'recordings' && <Recordings />}
        {shown === 'settings' && <Settings me={admin} />}
      </main>
    </div>
  );
}
