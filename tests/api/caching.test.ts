/**
 * Verifies every upstream fetch in every API route uses Next's data cache
 * (`next.revalidate`) with the agreed TTL instead of `cache: "no-store"`.
 * The Spotify OAuth token POST is excluded: it is never cached by design.
 */
export {};

jest.mock("next/server", () => ({
  NextResponse: {
    json: (data: unknown, init?: { status?: number }) => ({
      json: async () => data,
      status: init?.status ?? 200,
    }),
  },
}));

const mockFetch = jest.fn();
global.fetch = mockFetch;

const originalEnv = { ...process.env };

const ISO = "2026-01-01T00:00:00Z";

/** Minimal successful upstream payloads, keyed by URL substring. */
function upstreamPayload(url: string): unknown {
  if (url.includes("api.github.com/graphql"))
    return {
      data: {
        user: {
          avatarUrl: "a",
          repositories: { nodes: [{ pushedAt: ISO }] },
        },
      },
    };
  if (url.includes("bsky.app"))
    return {
      feed: [
        {
          post: {
            uri: "at://did/app.bsky.feed.post/abc",
            author: { handle: "h" },
            record: { text: "t", createdAt: ISO },
          },
        },
      ],
    };
  if (url.includes("graph.instagram.com"))
    return {
      data: [
        {
          id: "1",
          media_type: "IMAGE",
          media_url: "u",
          timestamp: ISO,
          permalink: "p",
        },
      ],
    };
  if (url.includes("youtube/v3/channels"))
    return {
      items: [{ contentDetails: { relatedPlaylists: { uploads: "UU1" } } }],
    };
  if (url.includes("youtube/v3/playlistItems"))
    return {
      items: [
        {
          snippet: {
            resourceId: { videoId: "v1" },
            title: "",
            description: "",
            thumbnails: {},
            publishedAt: ISO,
          },
        },
      ],
    };
  if (url.includes("youtube/v3/videos")) return { items: [] };
  if (url.includes("accounts.spotify.com"))
    return { access_token: "tok", expires_in: 3600 };
  if (url.includes("api.spotify.com/v1/me/top/tracks"))
    return {
      items: [
        {
          id: "1",
          name: "n",
          artists: [{ name: "a" }],
          album: { name: "al", images: [] },
          external_urls: { spotify: "s" },
        },
      ],
    };
  if (url.includes("api.spotify.com/v1/me/top/artists")) return { items: [] };
  if (url.includes("GetOwnedGames"))
    return {
      response: { games: [{ appid: 1, name: "g", playtime_forever: 1 }] },
    };
  if (url.includes("appdetails")) return {};
  if (url.includes("GetPlayerAchievements"))
    return {
      playerstats: {
        achievements: [{ apiname: "a", achieved: 1, unlocktime: 1 }],
      },
    };
  if (url.includes("GetSchemaForGame")) return {};
  throw new Error(`Unexpected upstream URL in test: ${url}`);
}

beforeEach(() => {
  jest.resetModules();
  mockFetch.mockReset();
  mockFetch.mockImplementation(async (url: string) => ({
    ok: true,
    json: async () => upstreamPayload(url),
    text: async () => "",
  }));
  jest.spyOn(console, "error").mockImplementation(() => {});
  process.env = {
    ...originalEnv,
    GITHUB_TOKEN: "gh",
    BLUESKY_HANDLE: "h.bsky.social",
    INSTAGRAM_ACCESS_TOKEN: "ig-secret",
    YOUTUBE_API_KEY: "yt",
    YOUTUBE_CHANNEL_ID: "UC1",
    SPOTIFY_CLIENT_ID: "id",
    SPOTIFY_CLIENT_SECRET: "secret",
    SPOTIFY_REFRESH_TOKEN: "refresh",
    STEAM_API_KEY: "steam",
    STEAM_ID: "123",
  };
});

afterEach(() => {
  jest.restoreAllMocks();
});

afterAll(() => {
  process.env = originalEnv;
});

const achievementsRequest = {
  nextUrl: new URL("http://localhost:3000/api/steam/achievements?appid=730"),
};

const ROUTES: Array<{
  name: string;
  // `never` param accepts both GET() and GET(request: NextRequest) handlers.
  load: () => Promise<{ GET: (req: never) => Promise<unknown> }>;
  ttl: number;
  minUpstreamCalls: number;
}> = [
  {
    name: "github",
    load: () => import("@/app/api/github/route"),
    ttl: 3600,
    minUpstreamCalls: 1,
  },
  {
    name: "bluesky",
    load: () => import("@/app/api/bluesky/route"),
    ttl: 600,
    minUpstreamCalls: 1,
  },
  {
    name: "instagram",
    load: () => import("@/app/api/instagram/route"),
    ttl: 3600,
    minUpstreamCalls: 1,
  },
  {
    name: "youtube",
    load: () => import("@/app/api/youtube/route"),
    ttl: 3600,
    minUpstreamCalls: 3,
  },
  {
    name: "spotify/top-track",
    load: () => import("@/app/api/spotify/top-track/route"),
    ttl: 3600,
    minUpstreamCalls: 1,
  },
  {
    name: "spotify/wrapped",
    load: () => import("@/app/api/spotify/wrapped/route"),
    ttl: 3600,
    minUpstreamCalls: 2,
  },
  {
    name: "steam",
    load: () => import("@/app/api/steam/route"),
    ttl: 3600,
    minUpstreamCalls: 2,
  },
  {
    name: "steam/achievements",
    load: () => import("@/app/api/steam/achievements/route"),
    ttl: 3600,
    minUpstreamCalls: 2,
  },
  {
    name: "activity",
    load: () => import("@/app/api/activity/route"),
    ttl: 300,
    minUpstreamCalls: 5,
  },
];

describe("API route upstream caching", () => {
  it.each(ROUTES)(
    "$name caches every upstream fetch for $ttl seconds",
    async ({ load, ttl, minUpstreamCalls }) => {
      const { GET } = await load();
      await GET(achievementsRequest as never);

      const upstreamCalls = mockFetch.mock.calls.filter(
        ([url]) => !String(url).includes("accounts.spotify.com"),
      );
      expect(upstreamCalls.length).toBeGreaterThanOrEqual(minUpstreamCalls);
      for (const [url, options] of upstreamCalls) {
        expect({ url, next: options?.next, cache: options?.cache }).toEqual({
          url,
          next: { revalidate: ttl },
          cache: undefined,
        });
      }
    },
  );
});

describe("GET /api/activity Instagram auth", () => {
  it("sends the Instagram token in a header, never in the URL", async () => {
    const { GET } = await import("@/app/api/activity/route");
    await GET();

    const igCall = mockFetch.mock.calls.find(([url]) =>
      String(url).includes("graph.instagram.com"),
    );
    expect(igCall).toBeDefined();
    const [url, options] = igCall!;
    expect(url).not.toContain("access_token=");
    expect(url).not.toContain("ig-secret");
    expect(options.headers).toEqual(
      expect.objectContaining({ Authorization: "Bearer ig-secret" }),
    );
  });
});
