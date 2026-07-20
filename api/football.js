// Vercel Serverless Function — football-data.org proxy
// FREE tier covers FIFA World Cup 2026. No paid plan needed.
// Register at football-data.org → get your free token → set FOOTBALL_DATA_KEY in Vercel env vars

const ALLOWED = ['matches', 'standings', 'match'];
const API_BASE = 'https://api.football-data.org/v4/competitions/WC';

export default async function handler(req, res) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });

  const { endpoint, matchId, ...params } = req.query;
  if (!endpoint || !ALLOWED.includes(endpoint)) {
    return res.status(403).json({ error: 'Endpoint not allowed' });
  }

  const key = (process.env.FOOTBALL_DATA_KEY || '').replace(/^﻿/, '').trim();
  // Temporary debug header — remove after confirming key is read
  res.setHeader('X-Key-Found', key ? 'yes' : 'no');
  if (!key) {
    return res.status(200).json({ matches: [], standings: [], _debug: 'no_key' });
  }

  try {
    let url;
    if (endpoint === 'match') {
      if (!matchId || !/^\d+$/.test(matchId)) {
        return res.status(403).json({ error: 'Invalid match ID' });
      }
      url = `https://api.football-data.org/v4/matches/${matchId}`;
    } else {
      const qs = new URLSearchParams(params).toString();
      url = `${API_BASE}/${endpoint}${qs ? '?' + qs : ''}`;
    }

    const upstream = await fetch(url, {
      headers: { 'X-Auth-Token': key }
    });

    if (!upstream.ok) {
      const errBody = await upstream.text();
      return res.status(200).json({ matches: [], standings: [], _debug: `upstream_${upstream.status}`, _error: errBody.slice(0,200) });
    }

    const data = await upstream.json();

    // Cache 60s on Vercel CDN — stays within free tier rate limit (10 req/min)
    res.setHeader('Cache-Control', 's-maxage=60, stale-while-revalidate=120');
    return res.status(200).json(data);

  } catch(e) {
    return res.status(200).json({ matches: [], standings: [], _debug: 'exception', _error: e.message });
  }
}
