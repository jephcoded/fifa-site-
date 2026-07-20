# ⚽ KickGrid

**Live football scores, predictions & leaderboard — built for fans.**

KickGrid is a real-time football platform covering 16+ leagues worldwide. Users can follow live scores across Premier League, Champions League, World Cup, La Liga, Serie A and more — all in one place.

## Features

- 🔴 **All Live** — scans all leagues in parallel, shows every match happening right now
- 📊 **Live Scores & Standings** — powered by the ESPN public API, updates every 60 seconds
- 🎯 **Prediction Game** — pick match winners, earn points, climb the leaderboard
- 🏆 **Public Leaderboard** — top predictors ranked by points and win streak
- 🔔 **Push Notifications** — goal alerts via Web Push (VAPID)
- 📱 **PWA** — installable on mobile, works offline
- 🔐 **Auth** — email/password + Google OAuth via Supabase
- 💰 **AdSense** — in-feed ads between match groups

## Tech Stack

| Layer | Tech |
|---|---|
| Frontend | React 18 (CDN + Babel standalone) — single `index.html` |
| Backend | Vercel Serverless Functions (ESM → CJS) |
| Database / Auth | Supabase (PostgreSQL + Auth) |
| Scores API | ESPN public scoreboard API |
| Push | Web Push / VAPID via `web-push` |
| Hosting | Vercel (Hobby) |
| Ads | Google AdSense |

## Project Structure

```
├── index.html          # Entire frontend (React, styles, components)
├── sw.js               # Service worker (PWA + push notifications)
├── manifest.json       # PWA manifest
├── sitemap.xml
├── robots.txt
├── ads.txt
├── api/
│   ├── espn.js         # ESPN scoreboard / standings / summary proxy
│   ├── cron-scores.js  # Goal alert cron (triggered by cron-job.org)
│   ├── push-subscribe.js
│   └── push-notify.js
└── vercel.json
```

## Environment Variables

Set these in Vercel dashboard (Settings → Environment Variables):

| Variable | Description |
|---|---|
| `SUPABASE_URL` | Your Supabase project URL |
| `SUPABASE_ANON_KEY` | Supabase anon/public key |
| `VAPID_PUBLIC_KEY` | Web Push VAPID public key |
| `VAPID_PRIVATE_KEY` | Web Push VAPID private key |
| `CRON_SECRET` | Secret token for cron endpoint auth |

## Local Development

This project has no build step — open `index.html` directly in a browser or serve it with any static server:

```bash
npx serve .
```

API functions require Vercel CLI:

```bash
npm i -g vercel
vercel dev
```

## Deployment

```bash
vercel --prod
```

## License

MIT — see [LICENSE](LICENSE)
