import { useState } from 'react';
import { Icon } from '../components/index.js';
import { cabinLabel as label, hm, ago } from '../lib/format.js';
import { get } from '../lib/api.js';
import { useRefresh } from '../hooks/useRefresh.js';

export default function Cabins() {
  const [cabins, setCabins] = useState(null);
  const [live, setLive] = useState([]);
  const [problem, setProblem] = useState(null);

  async function load() {
    try {
      const [c, l] = await Promise.all([get('/api/recordings/cabins'), get('/api/recordings/live')]);
      setCabins(c);
      setLive(l);
      setProblem(null);
    } catch (e) {
      if (e.status === 503) setProblem({ icon: 'drive', text: 'Recordings drive not connected' });
      else if (e.status !== 401) setProblem({ icon: 'wifiOff', text: 'Server not reachable' });
    }
  }
  useRefresh(load, 5000);

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <span className="crumb">Admin</span>
          <h1>Cabins</h1>
          <p>Overview of all cabins and their recording activity.</p>
        </div>
        <div className="head-live">
          {problem
            ? <span className="badge warn"><Icon name={problem.icon} size={14} />{problem.text}</span>
            : <span className="badge ok"><i className="pulse" />Live · refreshes every 5 s</span>}
        </div>
      </header>

      {!cabins?.length ? (
        <div className="empty">
          <div className="empty-ic"><Icon name="laptop" size={22} /></div>
          <b>{cabins ? 'No cabins yet' : problem?.text || 'Loading cabins…'}</b>
          {cabins && <span>Cabins appear here once a recording has been made.</span>}
        </div>
      ) : (
        <div className="cabins">
          {cabins.map((c) => {
            const now = live.find((l) => l.cabin === c.cabin);
            const silent = now?.secondsSinceLastChunk > 12;
            return (
              <button
                key={c.cabin}
                className={'cabin' + (now ? ' on' : '')}
                onClick={() => { location.hash = '#/recordings?cabin=' + encodeURIComponent(c.cabin); }}
              >
                <b>{label(c.cabin)}</b>
                <span className="big">{c.todaySec ? hm(c.todaySec) : '—'}</span>
                <small>today</small>
                <small>{c.files.toLocaleString()} recording{c.files === 1 ? '' : 's'}</small>
                {now
                  ? <em className={silent ? 'warn-text' : ''}><i />{silent ? `recording · no data ${now.secondsSinceLastChunk}s` : 'recording now'}</em>
                  : <small>last {ago(c.lastAt)}</small>}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
