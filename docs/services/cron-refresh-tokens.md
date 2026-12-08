# Cron: Refresh Tokens

## Overview

This is weekly credential maintenance. It's scheduled in `vercel.json` (`0 15 * * 1`, Mondays 15:00 UTC); Vercel Cron only calls production deployments.

**Source:** `src/app/api/cron/refresh-tokens/route.ts`

## Endpoint

`GET /api/cron/refresh-tokens`

**Auth:** the request needs `Authorization: Bearer ${CRON_SECRET}`, which Vercel Cron sends automatically. Any other header gets `401`. If `CRON_SECRET` is unset, every request gets `401` (fails closed).

## What a run does

1. **Instagram:** `refreshInstagramToken()`. Anything other than `ok` raises an alert:
   - expired: regenerate manually
   - missing
   - store not configured
   - refresh failed
2. **Spotify:** `verifySpotifyRefreshToken()` does a real refresh.
   - On `revoked`, `missing` or `error` it raises "Spotify: re-authorization required".
   - Otherwise it reads `authorizedAt` from the token store:
     - unknown (env-only token): "Spotify: expiry date unknown"
     - 30 days or less before `authorizedAt + 180d`: "Spotify: authorization expires YYYY-MM-DD"
3. **GitHub:** `GET https://api.github.com/rate_limit` with `GITHUB_TOKEN`.
   - Not set, `401`, or another failure each raise their own alert.
   - The `github-authentication-token-expiration` header, when present, raises "GitHub: token expires YYYY-MM-DD" 30 days ahead.

Alerts go through `raiseAlert()`. Titles are stable (expiry dates in a title never change), so a weekly re-run finds the open issue instead of filing a duplicate.

## Response

```json
{
  "instagram": { "status": "ok", "expiresAt": "2027-02-06T15:00:00.000Z" },
  "spotify": { "status": "ok", "expiresAt": "2027-05-27T15:00:00.000Z" },
  "github": { "status": "ok", "expiresAt": null },
  "alerts": [{ "title": "[token-alert] ...", "result": "created" }]
}
```

`Cache-Control: no-store`. The response never includes token values.

## Related

- [Token store](token-store.md)
- [Token maintenance runbook](../guides/token-maintenance.md)
