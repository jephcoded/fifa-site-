// Match detail proxy using ESPN's public API (no key needed)
// Provides: starting XI, bench, goals, cards, substitutions for WC 2026
// Cache: 24h for finished matches, 60s for live

const ESPN = 'https://site.api.espn.com/apis/site/v2/sports/soccer/fifa.world';

const norm = s => (s || '').toLowerCase().replace(/[^a-z]/g, '');

// Match an ESPN team name against a football-data.org team name (fuzzy)
function teamsMatch(espnName, fdName) {
  const en = norm(espnName), fn = norm(fdName);
  if (en === fn) return true;
  // "Cape Verde" ↔ "Cape Verde Islands", "Korea Republic" ↔ "South Korea" etc.
  if (en.includes(fn) || fn.includes(en)) return true;
  // handle common short forms
  const SHORT = { spain:'spain', brazil:'brazil', france:'france', germany:'germany',
    england:'england', argentina:'argentina', portugal:'portugal', netherlands:'netherlands',
    korearepublic:'southkorea', southkorea:'korearepublic',
    capeverde:'capeverdeislands', capeverdeislands:'capeverde',
    unitedstates:'usa', usa:'unitedstates', czechia:'czechrepublic', czechrepublic:'czechia',
    ivorycoast:'cotedivoire', cotedivoire:'ivorycoast',
  };
  return SHORT[en] === fn || SHORT[fn] === en;
}

function parseMinute(displayValue) {
  if (!displayValue) return 0;
  const m = displayValue.match(/^(\d+)'[\+]?(\d+)?/);
  return m ? parseInt(m[1]) + (m[2] ? parseInt(m[2]) : 0) : 0;
}

function buildTeam(roster) {
  if (!roster) return { id: null, name: '', formation: '', lineup: [], bench: [] };
  const players = roster.roster || [];
  return {
    id:        roster.team?.id,
    name:      roster.team?.displayName || '',
    formation: roster.formation || '',
    lineup: players
      .filter(p => p.starter)
      .map(p => ({
        id:          p.athlete?.id,
        name:        p.athlete?.displayName || '',
        shirtNumber: p.jersey || '',
        position:    p.position?.displayName || '',
      })),
    bench: players
      .filter(p => !p.starter)
      .map(p => ({
        id:          p.athlete?.id,
        name:        p.athlete?.displayName || '',
        shirtNumber: p.jersey || '',
        position:    p.position?.displayName || '',
      })),
  };
}

export default async function handler(req, res) {
  if (req.method !== 'GET') return res.status(405).end();

  const { date, home, away } = req.query;
  if (!date || !home || !away) return res.status(400).json({ error: 'Missing date/home/away' });

  try {
    // ── Step 1: find ESPN event ID from the scoreboard ────────────────────────
    const espnDate = date.replace(/-/g, '');
    const sbRes  = await fetch(`${ESPN}/scoreboard?dates=${espnDate}`);
    if (!sbRes.ok) return res.status(200).json({ _debug: `scoreboard_${sbRes.status}` });
    const sbData = await sbRes.json();

    const events = sbData.events || [];
    let eventId = null;
    for (const ev of events) {
      const comps = ev.competitions?.[0]?.competitors || [];
      const hComp = comps.find(c => c.homeAway === 'home');
      const aComp = comps.find(c => c.homeAway === 'away');
      if (hComp && aComp &&
          teamsMatch(hComp.team?.displayName, home) &&
          teamsMatch(aComp.team?.displayName, away)) {
        eventId = ev.id;
        break;
      }
    }

    if (!eventId) {
      return res.status(200).json({ _debug: 'no_espn_event', available: events.length });
    }

    // ── Step 2: fetch full match summary ──────────────────────────────────────
    const sumRes  = await fetch(`${ESPN}/summary?event=${eventId}`);
    if (!sumRes.ok) return res.status(200).json({ _debug: `summary_${sumRes.status}` });
    const sumData = await sumRes.json();

    // ── Rosters → lineups ─────────────────────────────────────────────────────
    const rosters   = sumData.rosters || [];
    const homeRoster = rosters.find(r => r.homeAway === 'home') || rosters[0];
    const awayRoster = rosters.find(r => r.homeAway === 'away') || rosters[1];

    const homeTeam = buildTeam(homeRoster);
    const awayTeam = buildTeam(awayRoster);

    // ── Key events → goals / bookings / substitutions ─────────────────────────
    const goals = [], bookings = [], substitutions = [];
    (sumData.keyEvents || []).forEach(e => {
      const type  = e.type?.type;
      const min   = parseMinute(e.clock?.displayValue);
      const team  = { id: e.team?.id, name: e.team?.displayName };
      const parts = e.participants || [];
      const p0    = parts[0]?.athlete;
      const p1    = parts[1]?.athlete;

      if (type === 'goal' || e.scoringPlay) {
        goals.push({
          minute:  min,
          type:    'REGULAR',
          team,
          scorer:  p0 ? { id: p0.id, name: p0.displayName } : null,
          assist:  p1 ? { id: p1.id, name: p1.displayName } : null,
        });
      } else if (type === 'yellow-card') {
        bookings.push({ minute: min, team, player: p0 ? { id: p0.id, name: p0.displayName } : null, card: 'YELLOW' });
      } else if (type === 'red-card') {
        bookings.push({ minute: min, team, player: p0 ? { id: p0.id, name: p0.displayName } : null, card: 'RED' });
      } else if (type === 'substitution') {
        substitutions.push({
          minute:    min,
          team,
          playerIn:  p0 ? { id: p0.id, name: p0.displayName } : null,
          playerOut: p1 ? { id: p1.id, name: p1.displayName } : null,
        });
      }
    });

    // ── Half-time score from header linescores ────────────────────────────────
    const headerComp  = sumData.header?.competitions?.[0];
    const hComp       = headerComp?.competitors?.find(c => c.team?.id === homeTeam.id);
    const aComp       = headerComp?.competitors?.find(c => c.team?.id === awayTeam.id);
    const homeHT      = hComp?.linescores?.[0]?.value;
    const awayHT      = aComp?.linescores?.[0]?.value;

    const result = {
      homeTeam,
      awayTeam,
      goals,
      bookings,
      substitutions,
      score: {
        halfTime: (homeHT != null && awayHT != null) ? { home: homeHT, away: awayHT } : null,
      },
    };

    const isLive = headerComp?.status?.type?.state === 'in';
    res.setHeader('Cache-Control', isLive
      ? 's-maxage=60, stale-while-revalidate=30'
      : 's-maxage=86400, stale-while-revalidate=3600');

    return res.status(200).json(result);

  } catch (e) {
    return res.status(200).json({ _debug: 'exception', _error: e.message });
  }
}
