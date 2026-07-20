// ESPN public API proxy — no key needed
// Covers: scoreboard, summary, standings, leaders, bracket for all major leagues

const BASE = 'https://site.api.espn.com/apis/site/v2/sports';
const ALLOWED = ['scoreboard', 'standings', 'summary', 'leaders', 'bracket'];

export default async function handler(req, res) {
  if (req.method !== 'GET') return res.status(405).end();

  const { action, sport, league, dates, event } = req.query;
  if (!ALLOWED.includes(action)) return res.status(403).end();

  const s = (sport || 'soccer').replace(/[^a-z.]/g, '');
  const l = (league || 'fifa.world').replace(/[^a-z0-9.]/g, '');

  // ── Bracket: fetch all WC 2026 knockout dates in parallel ────────────────
  if (action === 'bracket') {
    const KNOCKOUT_DATES = [
      '20260629','20260630','20260701','20260702', // R32
      '20260703','20260704','20260705','20260706', // R16
      '20260707','20260708','20260709','20260710', // QF
      '20260711','20260712','20260713','20260714', // SF
      '20260719',                                  // Final
    ];
    try {
      const responses = await Promise.all(
        KNOCKOUT_DATES.map(d =>
          fetch(`${BASE}/soccer/fifa.world/scoreboard?dates=${d}`, { headers: { 'User-Agent': 'Mozilla/5.0' } })
            .then(r => r.ok ? r.json() : { events: [] })
            .catch(() => ({ events: [] }))
        )
      );
      const allEvents = responses.flatMap(d => d.events || []);

      const getStage = ev => {
        const note  = (ev.competitions?.[0]?.notes?.[0]?.headline || '').toLowerCase();
        const dated = ev.date?.slice(0, 10) || '';
        if (note.includes('final') && !note.includes('semi') && !note.includes('quarter')) return 'Final';
        if (note.includes('semi')) return 'Semi-finals';
        if (note.includes('quarter')) return 'Quarter-finals';
        if (note.includes('round of 16'))  return 'Round of 16';
        if (note.includes('round of 32'))  return 'Round of 32';
        // fallback by date
        if (dated >= '2026-07-19') return 'Final';
        if (dated >= '2026-07-11') return 'Semi-finals';
        if (dated >= '2026-07-07') return 'Quarter-finals';
        if (dated >= '2026-07-03') return 'Round of 16';
        if (dated >= '2026-06-29') return 'Round of 32';
        return null;
      };

      const bracket = {};
      for (const ev of allEvents) {
        const stage = getStage(ev);
        if (!stage) continue;
        if (!bracket[stage]) bracket[stage] = [];
        const comp = ev.competitions?.[0];
        const home = comp?.competitors?.find(c => c.homeAway === 'home');
        const away = comp?.competitors?.find(c => c.homeAway === 'away');
        const state = comp?.status?.type?.state;
        bracket[stage].push({
          id: ev.id,
          date: ev.date,
          status: state === 'in' ? 'LIVE' : state === 'post' ? 'FT' : 'NS',
          clock: comp?.status?.displayClock || null,
          homeTeam: {
            name:   home?.team?.displayName || 'TBD',
            logo:   home?.team?.id ? `https://a.espncdn.com/i/teamlogos/soccer/500/${home.team.id}.png` : null,
            score:  home?.score ?? null,
            winner: home?.winner || false,
          },
          awayTeam: {
            name:   away?.team?.displayName || 'TBD',
            logo:   away?.team?.id ? `https://a.espncdn.com/i/teamlogos/soccer/500/${away.team.id}.png` : null,
            score:  away?.score ?? null,
            winner: away?.winner || false,
          },
        });
      }

      res.setHeader('Cache-Control', 's-maxage=120, stale-while-revalidate=60');
      return res.status(200).json(bracket);
    } catch (e) {
      return res.status(200).json({ _debug: 'bracket_exception', _error: e.message });
    }
  }

  // ── Standard single-URL actions ─────────────────────────────────────────
  let url;
  if (action === 'scoreboard') {
    url = `${BASE}/${s}/${l}/scoreboard${dates ? `?dates=${dates.replace(/[^0-9]/g, '')}` : ''}`;
  } else if (action === 'standings') {
    url = `${BASE}/${s}/${l}/standings`;
  } else if (action === 'summary') {
    if (!event) return res.status(400).json({ _debug: 'no_event' });
    url = `${BASE}/${s}/${l}/summary?event=${String(event).replace(/[^0-9]/g, '')}`;
  } else if (action === 'leaders') {
    url = `${BASE}/${s}/${l}/leaders`;
  }

  try {
    const upstream = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0' } });
    if (!upstream.ok) return res.status(200).json({ _debug: `upstream_${upstream.status}` });
    const data = await upstream.json();
    const maxAge = action === 'standings' ? 3600 : action === 'summary' ? 90 : action === 'leaders' ? 300 : 60;
    res.setHeader('Cache-Control', `s-maxage=${maxAge}, stale-while-revalidate=30`);
    return res.status(200).json(data);
  } catch (e) {
    return res.status(200).json({ _debug: 'exception', _error: e.message });
  }
}
