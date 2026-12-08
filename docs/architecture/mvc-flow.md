# Component-API Request Flow

This diagram illustrates the request flow in the sunny-stack portfolio application. Unlike traditional MVC, this project uses Next.js 16.5.1 App Router with React Server Components and API Route handlers that fetch data from external APIs.

## Request Flow Diagram

```mermaid
sequenceDiagram
    participant Browser as Browser (Client)
    participant Middleware as Middleware (Rate Limiter)
    participant Route as API Route Handler
    participant ExtAPI as External APIs
    participant RSC as React Server Component
    participant Page as Rendered Page

    Note over Browser,Page: Next.js 16.5.1 App Router Architecture

    Browser->>Middleware: HTTP GET Request
    Middleware->>Middleware: Check IP rate limit (30 req/min)

    alt Rate limit exceeded
        Middleware-->>Browser: 429 Too Many Requests + Retry-After
    else Within rate limit
        Middleware->>Route: Forward to API Route Handler
    end

    Note over Route: 10 Route Handlers in src/app/api/

    Route->>Route: Read credentials from process.env
    Route->>ExtAPI: Authenticated API Request

    Note over ExtAPI: GitHub GraphQL API<br/>Bluesky AT Protocol<br/>Instagram Graph API<br/>YouTube Data API v3<br/>Spotify Web API<br/>Steam Web API

    alt API credentials present
        ExtAPI-->>Route: JSON Response Data
        Route->>Route: Transform to TypeScript interface
    else Missing credentials
        Route->>Route: Return null / empty array (graceful fallback)
    end

    Route-->>RSC: NextResponse.json(data)

    Note over RSC: React 19.2.4 Server Components

    RSC->>RSC: Render with fetched data
    RSC-->>Page: HTML + Hydration
    Page-->>Browser: Rendered Page (home page: ISR, 1-hour revalidation)
```

## API Route Handlers (Controllers)

All 10 route handlers follow the same pattern: export an async `GET` function from `route.ts`.

| Route File                    | External API        | Response Type        |
| ----------------------------- | ------------------- | -------------------- |
| `bluesky/route.ts`            | Bluesky AT Protocol | BlueskyPost          |
| `youtube/route.ts`            | YouTube Data API v3 | YouTubeVideo[]       |
| `github/route.ts`             | GitHub GraphQL      | GitHubProfile        |
| `activity/route.ts`           | Multiple APIs       | ActivityStatus       |
| `spotify/top-track/route.ts`  | Spotify Web API     | SpotifyTopTrack      |
| `spotify/wrapped/route.ts`    | Spotify Web API     | SpotifyWrappedData   |
| `steam/route.ts`              | Steam Web API       | SteamGamesData       |
| `steam/achievements/route.ts` | Steam Web API       | SteamAchievementData |
| `docs/route.ts`               | Local filesystem    | DocFile              |
| `instagram/route.ts`          | Instagram Graph API | InstagramPost[]      |

## TypeScript Interfaces (Models)

Data flows through typed interfaces that enforce structure between the external API responses and the React components:

- **BlueskyPost** - Latest Bluesky post data
- **YouTubeVideo** - Video metadata with statistics
- **GitHubProfile** / **GitHubData** - Profile card and contribution data
- **ActivityStatus** - Cross-platform activity aggregation
- **SpotifyTopTrack** / **SpotifyWrappedData** - Music listening data
- **SteamGame** / **SteamAchievementData** - Gaming statistics
- **InstagramPost** - Social media content
- **DocFile** - Documentation file metadata
- **ProjectData** / **ProfileData** - Static data structures

## Pages (Views)

5 pages rendered by React Server Components:

| Page      | Route        | Description                                                                           |
| --------- | ------------ | ------------------------------------------------------------------------------------- |
| Home      | `/`          | Hero section, contribution heatmap, stats dashboard, tech arsenal, currently building |
| About     | `/about`     | Profile card, social feeds, music gallery, game stats, interests                      |
| Portfolio | `/portfolio` | Project cards organized by category                                                   |
| Docs      | `/docs`      | Documentation viewer with navigation and Markdown rendering                           |
| NotFound  | `/not-found` | 404 page with interactive ZoroGame                                                    |

## Key Architecture Notes

- **No database** -- all data sourced from external APIs at runtime or from static TypeScript data files
- **No ORM** -- direct `fetch` calls to external APIs with server-side authentication
- **Caching** -- the home page is ISR (1-hour revalidation); API routes cache upstream responses in the Next.js data cache (`next: { revalidate }`, 5 minutes to 1 hour), which caps external API load
- **Rate limiting** via `src/proxy.ts` (Next.js 16's renamed middleware) limits `/api/*` routes to 30 requests per minute per IP. It is best-effort: counts are per serverless instance
- **Security headers** (CSP, HSTS, X-Frame-Options) applied to every route via `headers()` in `next.config.ts`
- **Graceful degradation** -- all API routes return `null` or empty arrays when credentials are missing
