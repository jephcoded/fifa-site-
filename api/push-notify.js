import webpush from 'web-push';
import { createClient } from '@supabase/supabase-js';

const FD_BASE = 'https://api.football-data.org/v4/competitions/WC';

webpush.setVapidDetails(
  'mailto:jephcoding@gmail.com',
  process.env.VAPID_PUBLIC_KEY,
  process.env.VAPID_PRIVATE_KEY
);

export default async function handler(req, res) {
  // Allow manual trigger from admin panel too
  const secret = req.headers['x-cron-secret'] || req.query.secret;
  if (secret !== process.env.CRON_SECRET) {
    return res.status(401).json({ error: 'Unauthorized' });
  }

  const sb = createClient(process.env.SB_URL, process.env.SB_SERVICE_KEY);

  // Fetch upcoming matches from football-data.org
  let matches = [];
  try {
    const r = await fetch(`${FD_BASE}/matches?status=SCHEDULED`, {
      headers: { 'X-Auth-Token': process.env.FOOTBALL_DATA_KEY }
    });
    const d = await r.json();
    matches = d.matches || [];
  } catch (e) {
    return res.status(500).json({ error: 'Failed to fetch matches: ' + e.message });
  }

  // Find matches kicking off in the next 10–15 minutes
  const now = Date.now();
  const alerts = matches.filter(m => {
    const ko = new Date(m.utcDate).getTime();
    const diff = ko - now;
    return diff > 9 * 60 * 1000 && diff < 16 * 60 * 1000; // 9–16 min window
  });

  if (!alerts.length) {
    return res.status(200).json({ sent: 0, message: 'No matches in window' });
  }

  // Load all push subscriptions
  const { data: subs, error } = await sb.from('push_subscriptions').select('*');
  if (error || !subs?.length) {
    return res.status(200).json({ sent: 0, message: 'No subscribers' });
  }

  let sent = 0, failed = 0;
  const dead = [];

  for (const match of alerts) {
    const home = match.homeTeam.shortName || match.homeTeam.name;
    const away = match.awayTeam.shortName || match.awayTeam.name;
    const koTime = new Date(match.utcDate).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'UTC' });
    const group = (match.group || match.stage || '').replace('GROUP_', 'Group ').replace(/_/g, ' ');

    const payload = JSON.stringify({
      title: `⚽ Kicks off in ~10 min!`,
      body: `${home} vs ${away} · ${group} · KO ${koTime} UTC`,
      tag: `ko_${match.id}`,
      url: 'https://www.kickgrid.live/#scores',
    });

    for (const sub of subs) {
      try {
        await webpush.sendNotification(
          { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
          payload
        );
        sent++;
      } catch (e) {
        if (e.statusCode === 404 || e.statusCode === 410) {
          dead.push(sub.endpoint); // subscription expired
        }
        failed++;
      }
    }
  }

  // Clean up dead subscriptions
  for (const ep of dead) {
    await sb.from('push_subscriptions').delete().eq('endpoint', ep);
  }

  return res.status(200).json({ sent, failed, matches: alerts.length, cleaned: dead.length });
}
