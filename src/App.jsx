import { useEffect, useState } from 'react';
import Icon, { Logo } from './icons.jsx';
import Teacher from './Teacher.jsx';
import Admin from './Admin.jsx';
import Setup from './Setup.jsx';
import Settings from './Settings.jsx';
import System from './System.jsx';
import { AdminLogin, TeacherLogin } from './Login.jsx';
import { get, post } from './api.js';
import { hms } from './format.js';
import { initials, tone } from './ui.js';

export const APP_NAME = 'Taleem Lens';
const route = () => (location.hash.replace('#/', '').split('?')[0] || 'home');
const ADMIN_PAGES = ['admin', 'settings', 'system'];

const DOCS = [
  { file: 'teacher-guide.html', title: 'Teacher guide', text: 'Sign in with your code, start and stop a recording.', icon: 'video', who: 'Teachers' },
  { file: 'chromebook-setup.html', title: 'Chromebook setup', text: 'Install the school certificate and bookmark Taleem Lens.', icon: 'laptop', who: 'IT / admin' },
  { file: 'admin-guide.html', title: 'Administrator guide', text: 'Dashboard, teachers and codes, storage, backups.', icon: 'grid', who: 'Admin' },
  { file: 'installation-guide.html', title: 'Installation guide', text: 'Install Taleem Lens on the admin laptop.', icon: 'server', who: 'IT' },
  { file: 'troubleshooting.html', title: 'Troubleshooting', text: 'The most common problems and how to fix them.', icon: 'help', who: 'Everyone' },
];

export default function App() {
  const [page, setPage] = useState(route());
  const [status, setStatus] = useState(null);
  const [admin, setAdmin] = useState(undefined);
  const [teacher, setTeacher] = useState(undefined);
  const [rec, setRec] = useState({ state: 'idle', elapsed: 0 });
  const [server, setServer] = useState(null);

  useEffect(() => {
    const f = () => { setPage(route()); window.scrollTo(0, 0); };
    addEventListener('hashchange', f);
    return () => removeEventListener('hashchange', f);
  }, []);

  async function boot() {
    try {
      const s = await get('/api/status');
      setStatus(s); setServer(true);
      if (s.configured) {
        get('/api/admin/me').then(setAdmin).catch(() => setAdmin(null));
        get('/api/teacher/me').then(setTeacher).catch(() => setTeacher(null));
      }
    } catch { setServer(false); setTimeout(boot, 3000); }
  }
  useEffect(() => { boot(); }, []);

  // an admin session that expired while the page was open
  useEffect(() => {
    const lost = (e) => { if (!/\/me$/.test(e.detail) && !/segments|teacher/.test(e.detail)) setAdmin(null); };
    addEventListener('tl-auth-lost', lost);
    return () => removeEventListener('tl-auth-lost', lost);
  }, []);

  useEffect(() => {
    const ping = () => fetch('/api/status').then((r) => setServer(r.ok)).catch(() => setServer(false));
    const t = setInterval(ping, 5000);
    return () => clearInterval(t);
  }, []);

  if (status === null) {
    return <div className="boot"><Logo size={48} /><p>{server === false ? 'Waiting for the Taleem Lens server…' : 'Loading…'}</p></div>;
  }
  if (!status.configured) return <Setup onDone={() => { location.hash = '#/admin'; boot(); }} />;

  const recording = rec.state === 'recording' || rec.state === 'stopping';
  const nav = [
    { id: 'home', label: 'Home', icon: 'home' },
    { id: 'teacher', label: 'Record a lesson', icon: 'video' },
    { id: 'admin', label: 'Dashboard', icon: 'grid', admin: true },
    { id: 'settings', label: 'Settings', icon: 'settings', admin: true },
    { id: 'system', label: 'System', icon: 'server', admin: true },
    { id: 'help', label: 'Help', icon: 'help' },
  ];
  const signOutAdmin = async () => { await post('/api/admin/logout').catch(() => {}); setAdmin(null); location.hash = '#/'; };
  const signOutTeacher = async () => { await post('/api/teacher/logout').catch(() => {}); setTeacher(null); };
  const needsAdmin = ADMIN_PAGES.includes(page);

  return (
    <div className="shell">
      <aside className="sidebar">
        <a href="#/" className="brand">
          <Logo />
          <span><b>{APP_NAME}</b><small>{status.schoolName}</small></span>
        </a>
        <nav>
          {nav.map((n) => (
            <a key={n.id} href={'#/' + n.id} className={(page === n.id ? 'on' : '') + (n.admin && !admin ? ' locked' : '')}>
              <Icon name={n.icon} />
              <span>{n.label}</span>
              {n.id === 'teacher' && recording && <em className="nav-rec"><i />{hms(rec.elapsed)}</em>}
            </a>
          ))}
        </nav>
        <div className="side-foot">
          {admin && (
            <div className="side-user">
              <span className={'avatar sm tone-' + tone(admin.name)}>{initials(admin.name)}</span>
              <span className="grow"><b>{admin.name}</b><small>Administrator</small></span>
              <button className="icon-btn dark" title="Sign out" aria-label="Sign out" onClick={signOutAdmin}><Icon name="logout" size={16} /></button>
            </div>
          )}
          <div className={'server-chip ' + (server ? 'ok' : server === false ? 'down' : '')}>
            <Icon name="server" size={16} />
            <span><b>School server</b><small>{server ? 'Online' : server === false ? 'Not reachable' : 'Checking…'}</small></span>
            <i />
          </div>
        </div>
      </aside>

      <main className="content">
        {/* the recorder stays mounted so a lesson keeps recording while other pages are open */}
        {teacher && <div hidden={page !== 'teacher'}><Teacher key={teacher.id} teacher={teacher} onSignOut={signOutTeacher} onStatus={setRec} /></div>}
        {page === 'teacher' && teacher === null && <TeacherLogin onSignedIn={setTeacher} />}

        {needsAdmin && admin === null && <AdminLogin schoolName={status.schoolName} onSignedIn={setAdmin} />}
        {admin && page === 'admin' && <Admin />}
        {admin && page === 'settings' && <Settings me={admin} />}
        {admin && page === 'system' && <System />}

        {page === 'help' && <Help />}
        {page === 'home' && <Home schoolName={status.schoolName} admin={admin} teacher={teacher} />}
      </main>
    </div>
  );
}

function Home({ schoolName, admin, teacher }) {
  return (
    <div className="page home2">
      <header className="page-head"><div><span className="crumb">{APP_NAME}</span><h1>{schoolName}</h1><p>Classroom recording. Choose what you want to do.</p></div></header>
      <div className="role-grid">
        <a className="role" href="#/teacher">
          <div className="ic tone-rose"><Icon name="video" size={24} /></div>
          <b>I am a teacher</b>
          <p>{teacher ? `Signed in as ${teacher.name}.` : 'Choose your name, type your code, record your lesson.'}</p>
          <span className="go">Record a lesson<Icon name="arrow" size={16} /></span>
        </a>
        <a className="role" href="#/admin">
          <div className="ic tone-emerald"><Icon name="grid" size={24} /></div>
          <b>Administrator</b>
          <p>{admin ? `Signed in as ${admin.name}.` : 'Watch the lessons, manage teachers and settings.'}</p>
          <span className="go">Open the dashboard<Icon name="arrow" size={16} /></span>
        </a>
      </div>
    </div>
  );
}

function Help() {
  return (
    <div className="page">
      <header className="page-head"><div><span className="crumb">{APP_NAME}</span><h1>Help</h1><p>Guides open in a new tab and can be printed.</p></div></header>
      <div className="docs-grid">
        {DOCS.map((d) => (
          <a key={d.file} className="doc-card" href={'/docs/' + d.file} target="_blank" rel="noreferrer">
            <div className="ic tone-sky"><Icon name={d.icon} size={20} /></div>
            <div><span className="muted small">{d.who}</span><b>{d.title}</b><p>{d.text}</p></div>
          </a>
        ))}
      </div>
    </div>
  );
}
