# Token Store, Instagram Token, Alerts

## Overview

Credentials that change at runtime are kept in Upstash Redis so they survive between serverless invocations without a redeploy. This covers the Instagram long-lived token and the Spotify refresh token. The store is optional: when Redis isn't configured, reads return `null`, writes do nothing, and every caller falls back to its env var.

**Sources:** `src/lib/token-store.ts`, `src/lib/instagram-token.ts`, `src/lib/alerts.ts`, `src/lib/secrets.ts`

## `src/lib/token-store.ts`

| Export                     | Description                                                                                                     |
| -------------------------- | --------------------------------------------------------------------------------------------------------------- |
| `isTokenStoreConfigured()` | `true` when a Redis URL and token are both set                                                                  |
| `readToken(name)`          | Returns `StoredToken \| null`. Errors and malformed values return `null`, and only the error message is logged. |
| `writeToken(name, data)`   | Returns `true` on success, `false` when unconfigured or on error                                                |

- **Names:** `"instagram"`, `"spotify"`. Keys look like `sunny-stack:tokens:<name>`.
- **`StoredToken`:** `{ value, updatedAt, expiresAt?, authorizedAt? }`
  - `expiresAt` is written for Instagram.
  - `authorizedAt` is the Spotify consent date (the start of its 180-day clock).
- **Connection:** `UPSTASH_REDIS_REST_URL`/`_TOKEN`, falling back to `KV_REST_API_URL`/`_TOKEN` (injected by the Vercel Marketplace).
- **Caching:** the Upstash client always fetches with `cache: "no-store"`.

## `src/lib/instagram-token.ts`

- `getInstagramToken()` returns the stored token, or `INSTAGRAM_ACCESS_TOKEN`, or `null`. It's used by `/api/instagram` and `/api/activity`.
- `refreshInstagramToken()` calls `GET graph.instagram.com/refresh_access_token?grant_type=ig_refresh_token` with `cache: "no-store"` and saves `{ value, expiresAt }`. Possible results:

| Result                 | Meaning                                                     |
| ---------------------- | ----------------------------------------------------------- |
| `ok`                   | Refreshed and saved; includes `expiresAt` (60 days out)     |
| `store-not-configured` | No Redis, so the token isn't rotated (it couldn't be saved) |
| `missing`              | No token anywhere                                           |
| `expired`              | Meta OAuth error code 190; needs manual regeneration        |
| `error`                | Any other failure (HTTP status or network message)          |

## `src/lib/alerts.ts`

`raiseAlert({ title, body })` creates a GitHub issue labeled `token-alert` on `ALERTS_GITHUB_REPO` using `ALERTS_GITHUB_TOKEN`. If an open issue (not a pull request) already has the exact same title, it returns `exists` and does nothing. Results: `created` | `exists` | `not-configured` | `failed`. Callers must never put secrets in the title or body.

## `src/lib/secrets.ts`

`secretsMatch(provided, expected)` is a constant-time comparison (SHA-256 then `timingSafeEqual`). Missing or empty values never match. It's used for the cron secret, the admin password, and the OAuth state.

## Related

- [Spotify token module](spotify-token.md)
- [Spotify authorize/callback routes](spotify-auth-routes.md)
- [Cron: refresh tokens](cron-refresh-tokens.md)
- [Token maintenance runbook](../guides/token-maintenance.md)
