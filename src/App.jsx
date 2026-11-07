import { useEffect, useState } from 'react';
import Icon, { Logo } from './icons.jsx';
import Teacher from './Teacher.jsx';
import Admin from './Admin.jsx';
import { hms } from './format.js';

export const APP_NAME = 'Taleem Lens';
const route = () => (location.hash.replace('#/', '') || 'home');

export default function App() {
  const [page, setPage] = useState(route());
  const [rec, setRec] = useState({ state: 'idle', elapsed: 0 });
  const [server, setServer] = useState(null);

  useEffect(() => {
    const f = () => { setPage(route()); window.scrollTo(0, 0); };
    addEventListener('hashchange', f);
    return () => removeEventListener('hashchange', f);
  }, []);

  useEffect(() => {
    const ping = () => fetch('/api/config').then((r) => setServer(r.ok)).catch(() => setServer(false));
    ping();
    const t = setInterval(ping, 5000);
    return () => clearInterval(t);
  }, []);

  const nav = [
    { id: 'home', label: 'Overview', icon: 'home' },
    { id: 'teacher', label: 'Record a lesson', icon: 'video' },
    { id: 'admin', label: 'Admin dashboard', icon: 'grid' },
  ];
  const recording = rec.state === 'recording' || rec.state === 'stopping';

  return (
    <div className="shell">
      <aside className="sidebar">
        <a href="#/" className="brand">
          <Logo />
          <span><b>{APP_NAME}</b><small>Classroom recording</small></span>
        </a>
        <nav>
          {nav.map((n) => (
            <a key={n.id} href={'#/' + n.id} className={page === n.id ? 'on' : ''}>
              <Icon name={n.icon} />
              <span>{n.label}</span>
              {n.id === 'teacher' && recording && <em className="nav-rec"><i />{hms(rec.elapsed)}</em>}
            </a>
          ))}
        </nav>
        <div className="side-foot">
          <div className={'server-chip ' + (server ? 'ok' : server === false ? 'down' : '')}>
            <Icon name="server" size={16} />
            <span><b>School server</b><small>{server ? 'Online · admin laptop' : server === false ? 'Not reachable' : 'Checking…'}</small></span>
            <i />
          </div>
        </div>
      </aside>

      <main className="content">
        {/* Teacher stays mounted so a recording keeps running while you look at the other pages */}
        <div hidden={page !== 'teacher'}><Teacher onStatus={setRec} /></div>
        {page === 'admin' && <Admin />}
        {page === 'home' && <Home />}
      </main>
    </div>
  );
}

function Home() {
  return (
    <div className="home">
      <section className="hero">
        <div className="hero-text">
          <span className="eyebrow"><Icon name="shield" size={15} />For schools · Chromebooks &amp; laptops</span>
          <h1>Every lesson, recorded.<br /><span>Reviewed. Improved.</span></h1>
          <p>Teachers record their full screen and voice straight from Chrome, with nothing to install.
            Each lesson lands on the school&apos;s admin laptop, neatly filed by teacher, subject, class and date.</p>
          <div className="hero-cta">
            <a className="btn primary lg" href="#/teacher"><Icon name="record" size={14} />Start a recording</a>
            <a className="btn ghost lg" href="#/admin">Open the dashboard<Icon name="arrow" size={16} /></a>
          </div>
          <ul className="hero-points">
            <li><Icon name="check" size={16} />Works in Chrome</li>
            <li><Icon name="check" size={16} />Survives power cuts</li>
            <li><Icon name="check" size={16} />Stored on your own drive</li>
          </ul>
        </div>

        <div className="mock" aria-hidden="true">
          <div className="mock-window">
            <div className="mock-bar"><i /><i /><i /><span>taleem-lens.school</span></div>
            <div className="mock-screen">
              <div className="mock-rec"><b />REC 24:18</div>
              <div className="mock-slide">
                <small>Mathematics · Class 6A</small>
                <strong>Fractions: adding unlike denominators</strong>
                <div className="mock-eq"><span>1/3</span>+<span>1/4</span>=<span className="hl">7/12</span></div>
              </div>
              <div className="mock-wave">{Array.from({ length: 28 }, (_, i) => <i key={i} style={{ animationDelay: (i % 7) * 0.12 + 's' }} />)}</div>
            </div>
          </div>
          <div className="mock-float f1"><Icon name="checkCircle" size={18} /><span><b>lesson_001.webm</b><small>Saved · 238 MB</small></span></div>
          <div className="mock-float f2"><Icon name="wifi" size={18} /><span><b>Synced</b><small>every 5 seconds</small></span></div>
        </div>
      </section>

      <section className="pipeline">
        <h2>How it works</h2>
        <div className="pipe">
          <Step icon="laptop" title="Teacher's Chromebook" text="Press Start. Chrome asks to share the screen, so the teacher always knows." />
          <Arrow />
          <Step icon="wifi" title="School Wi-Fi" text="A small piece is sent every 5 seconds. If the network drops, pieces wait and resend." />
          <Arrow />
          <Step icon="server" title="Admin laptop" text="Receives the pieces and builds one video file per 30 minutes." />
          <Arrow />
          <Step icon="drive" title="1 TB drive" text="Filed by year, month, teacher, subject, class and date." />
        </div>
      </section>

      <section className="features">
        <Feature icon="bolt" tone="amber" title="Built for load-shedding" text="Nothing is lost when the power or Wi-Fi goes out. Recording continues, upload resumes on its own." />
        <Feature icon="layers" tone="sky" title="Your folder structure" text="Recordings follow the exact tree the school asked for. Open it in Windows Explorer anytime." />
        <Feature icon="shield" tone="emerald" title="Transparent by design" text="No hidden recording: Chrome shows a sharing banner for the whole lesson." />
      </section>
    </div>
  );
}

function Step({ icon, title, text }) {
  return (
    <div className="step">
      <div className="step-ic"><Icon name={icon} size={22} /></div>
      <b>{title}</b>
      <p>{text}</p>
    </div>
  );
}
const Arrow = () => <div className="pipe-arrow"><Icon name="chevron" size={18} /></div>;

function Feature({ icon, tone, title, text }) {
  return (
    <div className="feature">
      <div className={'ic tone-' + tone}><Icon name={icon} size={20} /></div>
      <b>{title}</b>
      <p>{text}</p>
    </div>
  );
}
