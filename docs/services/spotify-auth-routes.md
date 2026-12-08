# Spotify Authorize and Callback Routes

## Overview

These two routes are the owner-only, one-click Spotify re-authorization flow. Spotify refresh tokens expire 180 days after consent (policy since 2026-07-20), and refreshing doesn't extend them. So the site owner approves the app again about twice a year, and these routes save the new refresh token in the token store automatically.

**Sources:** `src/app/api/spotify/authorize/route.ts`, `src/app/api/spotify/callback/route.ts`, `src/lib/spotify-oauth.ts`

## `GET /api/spotify/authorize`

| Condition                               | Response                                  |
| --------------------------------------- | ----------------------------------------- |
| `TOKEN_ADMIN_SECRET` unset              | `404`                                     |
| Missing or wrong Basic-auth password    | `401` with `WWW-Authenticate: Basic`      |
| `SPOTIFY_CLIENT_ID` or `SITE_URL` unset | `500` naming the missing variables        |
| Otherwise                               | `302` to `accounts.spotify.com/authorize` |

- **Auth:** HTTP Basic, so the browser prompts. Any username works; the password is `TOKEN_ADMIN_SECRET`, compared in constant time. The secret never appears in a URL.
- **State:** 32 random bytes (hex) are stored in an `httpOnly`, `SameSite=Lax` cookie `spotify_oauth_state` with `Path=/api/spotify/callback` and `Max-Age=600`. The cookie is `Secure` when `SITE_URL` is https.
- **Spotify parameters:** `scope=user-top-read` and `show_dialog=true`. The redirect URI is `${SITE_URL}/api/spotify/callback`; the request `Host` header is never used.

## `GET /api/spotify/callback`

The checks run in order, and any failure stops the flow with **nothing saved**:

| Check                                                                                | Failure response                             |
| ------------------------------------------------------------------------------------ | -------------------------------------------- |
| `error` query param (consent declined)                                               | `400` (error code sanitized)                 |
| `state` param matches the cookie (constant-time)                                     | `400`                                        |
| `code` present                                                                       | `400`                                        |
| `SPOTIFY_CLIENT_ID`, `SPOTIFY_CLIENT_SECRET`, `SITE_URL`, `SPOTIFY_OWNER_ID` all set | `500` naming the missing ones (fails closed) |
| Token store configured                                                               | `503`                                        |
| Code exchange returns access and refresh tokens                                      | `502`                                        |
| `GET /v1/me` succeeds                                                                | `502`                                        |
| Account `id` equals `SPOTIFY_OWNER_ID`                                               | `403`, showing the returned id               |
| Token store write succeeds                                                           | `503`                                        |

On success, the route stores `{ value: refresh_token, updatedAt, authorizedAt }` (both timestamps are now), clears the in-memory access-token cache, and returns `200` with the approximate expiry date. Every response is `text/plain` and `Cache-Control: no-store`, clears the state cookie, and never contains a token.

## Related

- [Token store](token-store.md)
- [Spotify token module](spotify-token.md)
- [Token maintenance runbook](../guides/token-maintenance.md)
