# Token Maintenance Runbook

How the site keeps its third-party credentials working, what you set up once, and what you still do by hand.

## At a glance

| Credential                 | Lifetime                                                           | Automation                                                        | Your job                                                                |
| -------------------------- | ------------------------------------------------------------------ | ----------------------------------------------------------------- | ----------------------------------------------------------------------- |
| Instagram long-lived token | 60 days, renewable while still valid                               | Weekly cron refreshes it and saves the new token in Upstash Redis | Nothing, unless it lapses (then regenerate it once)                     |
| Spotify refresh token      | 180 days after you approve the app (refreshing does not extend it) | Rotated tokens are saved; cron alerts 30 days before expiry       | Re-authorize about twice a year at `/api/spotify/authorize` (one click) |
| `GITHUB_TOKEN`             | Whatever you chose when creating it                                | Cron alerts 30 days before expiry and on 401                      | Create a new token and update Vercel when alerted                       |

Alerts arrive as GitHub issues titled `[token-alert] ...` on the repo in `ALERTS_GITHUB_REPO`. The same problem never opens a second issue while the first is still open. Close the issue once it's fixed.

## One-time setup

1. **Token store.** In Vercel, go to the project's **Storage** tab, then **Marketplace**, then **Upstash Redis**, then **Create** and connect it to the project. This injects `KV_REST_API_URL` and `KV_REST_API_TOKEN`.
2. **Secrets.** Generate two random values (`openssl rand -hex 32`) and add them in Vercel as `CRON_SECRET` and `TOKEN_ADMIN_SECRET`.
3. **Site URL.** Add `SITE_URL=https://sunny-stack.com`.
4. **Spotify app.** In the Spotify Developer Dashboard, open your app's settings and add these redirect URIs:
   - `https://sunny-stack.com/api/spotify/callback`
   - `http://127.0.0.1:3000/api/spotify/callback` (local only. Spotify rejects `localhost`, so use `127.0.0.1`.)
5. **Spotify owner.** Add `SPOTIFY_OWNER_ID`. It's your Spotify username from spotify.com, under Account and then Edit profile ("Username"). The callback refuses any other account. If it refuses yours, the message shows the id Spotify returned.
6. **Alerts.** Create a fine-grained GitHub token limited to this repository with **Issues: Read and write**. Add it as `ALERTS_GITHUB_TOKEN`, and set `ALERTS_GITHUB_REPO=strawhatluka/sunny-stack`.
7. **Instagram.** Generate a new long-lived token (see below) and set `INSTAGRAM_ACCESS_TOKEN`.
8. **GitHub data token.** Create a new `GITHUB_TOKEN` (read-only access to your public profile and repos is enough) and note its expiry.
9. **Deploy.** Environment variable changes only reach the live site on the next deployment.
10. **Connect Spotify** (see below).

The cron (`vercel.json`, Mondays 15:00 UTC) runs only on the production deployment. After the first Monday, the Instagram token lives in Redis and `INSTAGRAM_ACCESS_TOKEN` is only a fallback.

## Connect or re-authorize Spotify

1. Visit `https://sunny-stack.com/api/spotify/authorize`.
2. The browser asks for a username and password. Use any username; the password is `TOKEN_ADMIN_SECRET`.
3. Choose your Spotify account and approve.
4. You'll see "Spotify connected ... should keep working until about YYYY-MM-DD." The refresh token is now in Redis, and the 180-day clock starts again.

Do this whenever a `[token-alert] Spotify: ...` issue opens. Nothing needs to be copied into Vercel.

## Regenerate an Instagram token

Only needed the first time, or if a `[token-alert] Instagram: token expired` issue opens. An expired token can't be refreshed.

1. In the Meta app dashboard, use the Instagram product's **Generate token** for your account. You can also run the Business Login flow and exchange the short-lived token: `GET https://graph.instagram.com/access_token?grant_type=ig_exchange_token&client_secret=…&access_token=…`.
2. Put the long-lived token in Vercel as `INSTAGRAM_ACCESS_TOKEN` and redeploy.
3. Either wait for the next Monday cron run, or trigger it now (below). The refreshed token then moves into Redis.

## Run the cron manually

```bash
curl -H "Authorization: Bearer $CRON_SECRET" https://sunny-stack.com/api/cron/refresh-tokens
```

It returns a JSON summary (`instagram`, `spotify`, `github`, `alerts`) and never includes token values. Vercel's **Cron Jobs** settings page also has a **Run** button.

## Local development

Leave the Upstash variables unset in `.env.local`. Without them the app uses the plain env-var tokens, writes nothing, and the cron reports `store-not-configured`. That way local runs never touch production's stored tokens.
