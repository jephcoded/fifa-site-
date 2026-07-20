/**
 * KickGrid Goal Alert Cron
 * Called every 60s by cron-job.org (free) or Vercel cron
 * Detects goals + match starts → sends push to all subscribers
 *
 * Supabase table needed (run once in SQL editor):
 *
 * CREATE TABLE IF NOT EXISTS match_scores (
 *   match_id   text PRIMARY KEY,
 *   home_score int  DEFAULT 0,
 *   away_score int  DEFAULT 0,
 *   status     text DEFAULT 'NS',
 *   league     text,
 *   home_team  text,
 *   away_team  text,
 *   updated_at timestamptz DEFAULT now()
 * );
 */

import webpush from 'web-push';
import { createClient } from '@supabase/supabase-js';

const LEAGUES = [
  { league: 'eng.1',          sport: 'soccer', name: 'Premier League' },
  { league: 'esp.1',          sport: 'soccer', name: 'La Liga'         },
  { league: 'uefa.champions', sport: 'soccer', name: 'Champions League'},
  { league: 'ger.1',          sport: 'soccer', name: 'Bundesliga'      },
  { league: 'ita.1',          sport: 'soccer', name: 'Serie A'         },
];

const ESPN = 'https://site.api.espn.com/apis/site/v2/sports';

webpush.setVapidDetails(
  'mailto:jephcoding@gmail.com',
  process.env.VAPID_PUBLIC_KEY,
  process.env.VAPID_PRIVATE_KEY
);

function parseMatch(ev, leagueName) {
  const comp  = ev.competitions?.[0];
  const home  = comp?.competitors?.find(c => c.homeAway === 'home');
  const away  = comp?.competitors?.find(c => c.homeAway === 'away');
  const state = comp?.status?.type?.state;
  return {
    id:        ev.id,
    league:    leagueName,
    home_team: home?.team?.shortDisplayName || home?.team?.displayName || 'Home',
    away_team: away?.team?.shortDisplayName || away?.team?.displayName || 'Away',
    home_score: parseInt(home?.score ?? 0),
    away_score: parseInt(away?.score ?? 0),
    status:    state === 'in' ? 'LIVE' : state === 'post' ? 'FT' : 'NS',
    clock:     comp?.status?.displayClock || '',
  };
}

async function fetchLiveMatches() {
  const today = new Date().toISOString().slice(0,10).replace(/-/g,'');
  const results = await Promise.all(
    LEAGUES.map(async ({ league, sport, name }) => {
      try {
        const r = await fetch(`${ESPN}/${sport}/${league}/scoreboard?dates=${today}`, {
          headers: { 'User-Agent': 'Mozilla/5.0' }
        });
        if (!r.ok) return [];
        const d = await r.json();
        return (d.events || []).map(ev => parseMatch(ev, name));
      } catch { return []; }
    })
  );
  return results.flat();
}

async function sendToAll(subs, payload, sb) {
  const dead = [];
  let sent = 0;
  for (const sub of subs) {
    try {
      await webpush.sendNotification(
        { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
        JSON.stringify(payload)
      );
      sent++;
    } catch (e) {
      if (e.statusCode === 404 || e.statusCode === 410) dead.push(sub.endpoint);
    }
  }
  // Clean expired subscriptions
  for (const ep of dead) {
    await sb.from('push_subscriptions').delete().eq('endpoint', ep);
  }
  return sent;
}

export default async function handler(req, res) {
  // Secure the endpoint
  const secret = req.headers['x-cron-secret'] || req.query.secret;
  if (secret !== process.env.CRON_SECRET) {
    return res.status(401).json({ error: 'Unauthorized' });
  }

  const sb = createClient(process.env.SB_URL, process.env.SB_SERVICE_KEY);

  // Fetch all subscribers
  const { data: subs } = await sb.from('push_subscriptions').select('*');
  if (!subs?.length) return res.status(200).json({ sent: 0, reason: 'no subscribers' });

  // Fetch current live matches
  const matches = await fetchLiveMatches();
  if (!matches.length) return res.status(200).json({ sent: 0, reason: 'no matches today' });

  // Load stored scores from Supabase
  const { data: stored } = await sb.from('match_scores').select('*');
  const storedMap = Object.fromEntries((stored || []).map(r => [r.match_id, r]));

  const notifications = [];
  const upserts = [];

  for (const m of matches) {
    const prev = storedMap[m.id];

    if (m.status === 'LIVE') {
      if (!prev || prev.status === 'NS') {
        // Match just kicked off
        notifications.push({
          title: `🔴 LIVE NOW: ${m.home_team} vs ${m.away_team}`,
          body:  `${m.league} — KickGrid Live`,
          tag:   `live_${m.id}`,
          url:   'https://www.kickgrid.live/#scores',
        });
      } else if (prev) {
        // Check for goals
        const homeGoal = m.home_score > (prev.home_score || 0);
        const awayGoal = m.away_score > (prev.away_score || 0);
        if (homeGoal || awayGoal) {
          notifications.push({
            title: `⚽ GOAL! ${m.home_team} ${m.home_score}–${m.away_score} ${m.away_team}`,
            body:  `${m.clock} · ${m.league}`,
            tag:   `goal_${m.id}_${m.home_score}_${m.away_score}`,
            url:   'https://www.kickgrid.live/#scores',
          });
        }
      }
    }

    if (m.status === 'FT' && prev?.status === 'LIVE') {
      // Full time
      notifications.push({
        title: `🏁 Full Time: ${m.home_team} ${m.home_score}–${m.away_score} ${m.away_team}`,
        body:  `${m.league} — Final Score`,
        tag:   `ft_${m.id}`,
        url:   'https://www.kickgrid.live/#scores',
      });
    }

    upserts.push({
      match_id:   m.id,
      home_score: m.home_score,
      away_score: m.away_score,
      status:     m.status,
      league:     m.league,
      home_team:  m.home_team,
      away_team:  m.away_team,
      updated_at: new Date().toISOString(),
    });
  }

  // Update stored scores
  if (upserts.length) {
    await sb.from('match_scores').upsert(upserts, { onConflict: 'match_id' });
  }

  // Send all notifications
  let totalSent = 0;
  for (const notif of notifications) {
    totalSent += await sendToAll(subs, notif, sb);
  }

  return res.status(200).json({
    sent: totalSent,
    notifications: notifications.length,
    matches: matches.filter(m => m.status === 'LIVE').length,
  });
}
