import { useEffect, useRef, useState } from 'react';
import { Icon } from '../components/index.js';
import { cabinLabel as label, hm, ago } from '../lib/format.js';
import { get } from '../lib/api.js';

export default function Cabins() {
  const [storage, setStorage] = useState(null);
  const [live, setLive] = useState([]);
  const [day, setDay] = useState({ date: '', cabins: [] });
  const [totals, setTotals] = useState({});
  const [loading, setLoading] = useState(true);
  const [offline, setOffline] = useState(false);
  const asked = useRef(0);
  // Tracks the cabin list used for the last totals fetch so we don't refetch
  // when the cabin set hasn't changed.
  const totalsCabins = useRef('');

  async function fetchTotals(all) {
    const key = all.slice().sort().join(',');
    if (key === totalsCabins.current || all.length === 0) return;
    totalsCabins.current = key;
    const results = await Promise.allSettled(
      all.map((cabin) => get(`/api/recordings?cabin=${encodeURIComponent(cabin)}&limit=1`))
    );
    const map = {};
    all.forEach((cabin, i) => {
      const r = results[i];
      if (r.status === 'fulfilled') map[cabin] = r.value?.total ?? 0;
    });
    setTotals(map);
  }

  async function load() {
    const mine = ++asked.current;
    try {
      const [s, l, d] = await Promise.all([
        get('/api/recordings/storage'),
        get('/api/recordings/live'),
        get('/api/recordings/day'),
      ]);
      if (mine !== asked.current) return;
      setStorage(s);
      setLive(l);
      setDay(d);
      setOffline(false);
      setLoading(false);

      // Build the full cabin list from storage facets + live + day
      const facetCabins = Array.isArray(s.facets?.cabins) ? s.facets.cabins : [];
      const liveCabins = l.map((x) => x.cabin);
      const dayCabins = d.cabins.map((x) => x.cabin);
      const all = [...new Set([...facetCabins, ...liveCabins, ...dayCabins])].sort();

      // Fetch per-cabin totals only when the cabin set changes (not every poll).
      fetchTotals(all);
    } catch (e) {
      if (mine !== asked.current) return;
      if (e.status !== 401) setOffline(true);
      setLoading(false);
    }
  }

  useEffect(() => { load(); }, []);
  useEffect(() => { const t = setInterval(load, 5000); return () => clearInterval(t); }, []);

  const recordingNow = new Set(live.map((l) => l.cabin));

  // Build unified cabin list
  const facetCabins = Array.isArray(storage?.facets?.cabins) ? storage.facets.cabins : [];
  const liveCabins = live.map((x) => x.cabin);
  const dayCabins = day.cabins.map((x) => x.cabin);
  const allCabins = [...new Set([...facetCabins, ...liveCabins, ...dayCabins])].sort();

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <span className="crumb">Admin</span>
          <h1>Cabins</h1>
          <p>Overview of all cabins and their recording activity.</p>
        </div>
        <div className="head-live">
          {offline
            ? <span className="badge warn"><Icon name="wifiOff" size={14} />Server not reachable</span>
            : <span className="badge ok"><i className="pulse" />Live · refreshes every 5 s</span>}
        </div>
      </header>

      {loading ? (
        <div className="empty">
          <div className="empty-ic"><Icon name="laptop" size={22} /></div>
          <b>Loading cabins…</b>
        </div>
      ) : allCabins.length === 0 ? (
        <div className="empty">
          <div className="empty-ic"><Icon name="laptop" size={22} /></div>
          <b>No cabins found</b>
          <span>Cabins appear here once a recording has been made.</span>
        </div>
      ) : (
        <div className="cabins">
          {allCabins.map((cabin) => {
            const on = recordingNow.has(cabin);
            const liveEntry = live.find((x) => x.cabin === cabin);
            const dayEntry = day.cabins.find((x) => x.cabin === cabin);
            const totalCount = totals[cabin] ?? '—';
            const todaySecs = dayEntry?.seconds ?? 0;
            // Show '—' when the cabin has no data for today rather than '0 min',
            // which would falsely imply it recorded zero minutes today.
            const todayDisplay = (todaySecs === 0 && !dayEntry) ? '—' : hm(todaySecs);

            return (
              <button
                key={cabin}
                className={'cabin' + (on ? ' on' : '')}
                onClick={() => { location.hash = '#/recordings?cabin=' + encodeURIComponent(cabin); }}
              >
                <b>{label(cabin)}</b>
                <span className="big">{todayDisplay}</span>
                <small>{totalCount !== '—' ? `${totalCount} recording${totalCount === 1 ? '' : 's'} total` : 'total unknown'}</small>
                {on ? (
                  <em className={liveEntry && liveEntry.secondsSinceLastChunk > 12 ? 'warn-text' : ''}>
                    <i />{liveEntry && liveEntry.secondsSinceLastChunk > 12
                      ? `recording · no data ${liveEntry.secondsSinceLastChunk}s`
                      : 'recording now'}
                  </em>
                ) : (
                  <em>{ago(liveEntry?.startedAt ?? dayEntry?.lastAt ?? null)}</em>
                )}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
