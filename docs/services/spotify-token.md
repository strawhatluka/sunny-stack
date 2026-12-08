# Spotify Token Module

## Overview

This module manages Spotify OAuth 2.0 access tokens for both Spotify routes. It uses the refresh-token grant, caches the access token in memory with a 60-second expiry buffer, reads the refresh token from the token store first, and saves any rotated refresh token Spotify returns.

**Source:** `src/app/api/spotify/token.ts`

Since 2026-07-20, Spotify refresh tokens expire **180 days after the owner's consent**, and refreshing does not extend that. Renewal is a one-click flow at [`/api/spotify/authorize`](spotify-auth-routes.md), and the [weekly cron](cron-refresh-tokens.md) opens an alert 30 days ahead.

## Exports

| Export                        | Description                                                                                                                 |
| ----------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `hasSpotifyCredentials()`     | `true` when `SPOTIFY_CLIENT_ID` and `SPOTIFY_CLIENT_SECRET` are set (the refresh token may come from the store)             |
| `getSpotifyAccessToken()`     | Returns the cached access token, or performs a refresh; `null` on any failure                                               |
| `verifySpotifyRefreshToken()` | Performs a real refresh for the health check: `{ status: "ok" }` or `{ status: "missing" \| "revoked" \| "error", detail }` |
| `clearSpotifyTokenCache()`    | Drops the cached access token (called after a new refresh token is saved)                                                   |

## Refresh flow

1. The refresh token is `readToken("spotify")?.value`, falling back to `SPOTIFY_REFRESH_TOKEN`. With no client credentials or no refresh token, the result is `missing` and Spotify isn't called.
2. `POST https://accounts.spotify.com/api/token` with `grant_type=refresh_token`, Basic client auth, and `cache: "no-store"`.
3. Error handling:
   - `invalid_grant` maps to `revoked`, and `getSpotifyAccessToken()` logs a hint to re-authorize at `/api/spotify/authorize`.
   - Other HTTP failures map to `error` (`HTTP <status>`).
4. If the response has a different `refresh_token`, it's saved with `writeToken("spotify", …)`, keeping the original `authorizedAt`, because rotation doesn't restart Spotify's 180-day clock.
5. The access token is cached until `expires_in - 60` seconds.

The cache is per serverless instance, so a cold start triggers one refresh. Logs never include tokens or the client secret.

## Usage

```typescript
import { getSpotifyAccessToken, hasSpotifyCredentials } from "../token";

if (!hasSpotifyCredentials()) {
  return NextResponse.json(null, { status: 200 });
}
const accessToken = await getSpotifyAccessToken();
if (!accessToken) {
  return NextResponse.json(null, { status: 200 });
}
```

## Dependencies

- **External API:** Spotify Accounts Service (`accounts.spotify.com/api/token`)
- **Internal:** `src/lib/token-store.ts`
- **Environment variables:** `SPOTIFY_CLIENT_ID`, `SPOTIFY_CLIENT_SECRET`, `SPOTIFY_REFRESH_TOKEN` (fallback only)
