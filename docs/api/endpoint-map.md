# API Endpoint Map

Visual map of the 10 public data endpoints across 8 resource groups in the sunny-stack portfolio application, plus 3 operational endpoints (see [Operational](#operational-3-endpoints)). All endpoints are **GET-only**. Rate-limited (best-effort, per serverless instance) at **30 requests per minute per IP** via `src/proxy.ts`.

## Endpoint Hierarchy

```mermaid
flowchart LR
    API["/api"]

    API --> Bluesky["Bluesky"]
    API --> YouTube["YouTube"]
    API --> GitHub["GitHub"]
    API --> Activity["Activity"]
    API --> Spotify["Spotify"]
    API --> Steam["Steam"]
    API --> Docs["Docs"]
    API --> Instagram["Instagram"]

    Bluesky --> BS1["/api/bluesky"]
    YouTube --> YT1["/api/youtube"]
    GitHub --> GH1["/api/github"]
    Activity --> AC1["/api/activity"]
    Spotify --> SP1["/api/spotify/top-track"]
    Spotify --> SP2["/api/spotify/wrapped"]
    Steam --> ST1["/api/steam"]
    Steam --> ST2["/api/steam/achievements"]
    Docs --> DC1["/api/docs?list=true"]
    Docs --> DC2["/api/docs?path=..."]
    Instagram --> IG1["/api/instagram"]

    style API fill:#1e293b,color:#f8fafc,stroke:#3b82f6,stroke-width:2px
    style Bluesky fill:#0285c7,color:#fff,stroke:#0285c7
    style YouTube fill:#dc2626,color:#fff,stroke:#dc2626
    style GitHub fill:#333,color:#fff,stroke:#333
    style Activity fill:#16a34a,color:#fff,stroke:#16a34a
    style Spotify fill:#1db954,color:#fff,stroke:#1db954
    style Steam fill:#1b2838,color:#fff,stroke:#1b2838
    style Docs fill:#6366f1,color:#fff,stroke:#6366f1
    style Instagram fill:#e1306c,color:#fff,stroke:#e1306c
```

## Endpoint Details

### Bluesky (1 endpoint)

| Method | Endpoint       | Description         | Parameters | Response Type         |
| ------ | -------------- | ------------------- | ---------- | --------------------- |
| GET    | `/api/bluesky` | Latest Bluesky post | None       | `BlueskyPost \| null` |

### YouTube (1 endpoint)

| Method | Endpoint       | Description                          | Parameters | Response Type    |
| ------ | -------------- | ------------------------------------ | ---------- | ---------------- |
| GET    | `/api/youtube` | 5 most recent videos with statistics | None       | `YouTubeVideo[]` |

### GitHub (1 endpoint)

| Method | Endpoint      | Description                                     | Parameters | Response Type           |
| ------ | ------------- | ----------------------------------------------- | ---------- | ----------------------- |
| GET    | `/api/github` | Profile card data (avatar, name, bio, location) | None       | `GitHubProfile \| null` |

### Activity (1 endpoint)

| Method | Endpoint        | Description                    | Parameters | Response Type    |
| ------ | --------------- | ------------------------------ | ---------- | ---------------- |
| GET    | `/api/activity` | Cross-platform activity status | None       | `ActivityStatus` |

### Spotify (2 endpoints)

| Method | Endpoint                 | Description                             | Parameters | Response Type                |
| ------ | ------------------------ | --------------------------------------- | ---------- | ---------------------------- |
| GET    | `/api/spotify/top-track` | Current top track                       | None       | `SpotifyTopTrack \| null`    |
| GET    | `/api/spotify/wrapped`   | Top 5 tracks, top 5 artists, top genres | None       | `SpotifyWrappedData \| null` |

### Steam (2 endpoints)

| Method | Endpoint                  | Description                                | Parameters                                                                                    | Response Type                                       |
| ------ | ------------------------- | ------------------------------------------ | --------------------------------------------------------------------------------------------- | --------------------------------------------------- |
| GET    | `/api/steam`              | Top 8 most-played games with header images | None                                                                                          | `SteamGamesData \| null` (`{ games: SteamGame[] }`) |
| GET    | `/api/steam/achievements` | Achievement data for a specific game       | `?appid={number}` (required, validated with `/^\d+$/`; missing or invalid returns `200 null`) | `SteamAchievementData \| null`                      |

### Docs (1 endpoint, 2 modes)

| Method | Endpoint    | Description                                      | Parameters                                            | Response Type          |
| ------ | ----------- | ------------------------------------------------ | ----------------------------------------------------- | ---------------------- |
| GET    | `/api/docs` | Documentation file tree                          | `?list=true`                                          | `{ files: DocFile[] }` |
| GET    | `/api/docs` | Markdown file content with Mermaid preprocessing | `?path={filepath}` (validated against path traversal) | `{ content: string }`  |

### Instagram (1 endpoint)

| Method | Endpoint         | Description               | Parameters | Response Type     |
| ------ | ---------------- | ------------------------- | ---------- | ----------------- |
| GET    | `/api/instagram` | 5 most recent image posts | None       | `InstagramPost[]` |

### Operational (3 endpoints)

| Method | Endpoint                   | Description                            | Auth                                | Response Type  |
| ------ | -------------------------- | -------------------------------------- | ----------------------------------- | -------------- |
| GET    | `/api/spotify/authorize`   | Start owner-only Spotify consent       | HTTP Basic (`TOKEN_ADMIN_SECRET`)   | `302` redirect |
| GET    | `/api/spotify/callback`    | Save the owner's Spotify refresh token | `state` cookie + `SPOTIFY_OWNER_ID` | `text/plain`   |
| GET    | `/api/cron/refresh-tokens` | Weekly token refresh and expiry alerts | `Bearer ${CRON_SECRET}`             | JSON summary   |

## Rate Limiting

All endpoints are protected by the rate limiter in `src/proxy.ts`:

- **Limit**: 30 requests per minute per IP address
- **Scope**: All routes matching `/api/*`
- **Exceeded response**: `429 Too Many Requests` with `Retry-After` header
- **Caveat**: counts are held in memory, so each serverless instance enforces the limit on its own (best-effort, not a global limit)

## Error Responses

| Status Code | Meaning           | When                                                                                    |
| ----------- | ----------------- | --------------------------------------------------------------------------------------- |
| 200         | Success           | Data returned (or `null`/empty array as graceful fallback when credentials are missing) |
| 400         | Bad Request       | Missing or invalid parameters (only from `/api/docs`)                                   |
| 404         | Not Found         | Requested file not found (only from `/api/docs`)                                        |
| 429         | Too Many Requests | Rate limit exceeded (includes `Retry-After` header)                                     |

## Authentication

No client-side authentication is required. API route handlers authenticate with external services using server-side environment variables (OAuth tokens and API keys stored in `process.env`).
