export {};

const mockReadToken = jest.fn();
const mockWriteToken = jest.fn();

// Relative path: next/jest rewrites "@/" in imports but not in jest.mock().
jest.mock("../../src/lib/token-store", () => ({
  readToken: (name: string) => mockReadToken(name),
  writeToken: (name: string, data: unknown) => mockWriteToken(name, data),
}));

const mockFetch = jest.fn();
global.fetch = mockFetch;

const originalEnv = { ...process.env };
const NOW = new Date("2026-12-08T12:00:00.000Z");

type TokenModule = typeof import("@/app/api/spotify/token");
let mod: TokenModule;

beforeEach(async () => {
  jest.resetModules();
  jest.useFakeTimers({ now: NOW, doNotFake: ["nextTick", "setImmediate"] });
  process.env = {
    ...originalEnv,
    SPOTIFY_CLIENT_ID: "client-id",
    SPOTIFY_CLIENT_SECRET: "client-secret",
    SPOTIFY_REFRESH_TOKEN: "env-refresh",
  };
  mockReadToken.mockReset().mockResolvedValue(null);
  mockWriteToken.mockReset().mockResolvedValue(true);
  mockFetch.mockReset();
  jest.spyOn(console, "error").mockImplementation(() => {});
  mod = await import("@/app/api/spotify/token");
});

afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

afterAll(() => {
  process.env = originalEnv;
});

function tokenResponse(body: unknown, ok = true, status = 200) {
  return { ok, status, json: async () => body };
}

describe("hasSpotifyCredentials", () => {
  it("requires the client id and secret", () => {
    expect(mod.hasSpotifyCredentials()).toBe(true);
    delete process.env.SPOTIFY_CLIENT_SECRET;
    expect(mod.hasSpotifyCredentials()).toBe(false);
  });

  it("does not require the env refresh token (it may come from the store)", () => {
    delete process.env.SPOTIFY_REFRESH_TOKEN;
    expect(mod.hasSpotifyCredentials()).toBe(true);
  });
});

describe("getSpotifyAccessToken", () => {
  it("uses the stored refresh token in preference to the env var", async () => {
    mockReadToken.mockResolvedValueOnce({
      value: "stored-refresh",
      updatedAt: NOW.toISOString(),
    });
    mockFetch.mockResolvedValueOnce(
      tokenResponse({ access_token: "access-1", expires_in: 3600 }),
    );

    await expect(mod.getSpotifyAccessToken()).resolves.toBe("access-1");
    const body = mockFetch.mock.calls[0][1].body as URLSearchParams;
    expect(body.get("refresh_token")).toBe("stored-refresh");
    expect(mockFetch.mock.calls[0][1].cache).toBe("no-store");
  });

  it("falls back to the env refresh token", async () => {
    mockFetch.mockResolvedValueOnce(
      tokenResponse({ access_token: "access-1", expires_in: 3600 }),
    );

    await mod.getSpotifyAccessToken();

    const body = mockFetch.mock.calls[0][1].body as URLSearchParams;
    expect(body.get("refresh_token")).toBe("env-refresh");
  });

  it("returns null without calling Spotify when no refresh token exists", async () => {
    delete process.env.SPOTIFY_REFRESH_TOKEN;

    await expect(mod.getSpotifyAccessToken()).resolves.toBeNull();
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("caches the access token until shortly before it expires", async () => {
    mockFetch.mockResolvedValue(
      tokenResponse({ access_token: "access-1", expires_in: 3600 }),
    );

    await mod.getSpotifyAccessToken();
    await mod.getSpotifyAccessToken();
    expect(mockFetch).toHaveBeenCalledTimes(1);

    jest.setSystemTime(new Date(NOW.getTime() + 3541 * 1000));
    await mod.getSpotifyAccessToken();
    expect(mockFetch).toHaveBeenCalledTimes(2);
  });

  it("persists a rotated refresh token, keeping the authorization date", async () => {
    mockReadToken.mockResolvedValueOnce({
      value: "stored-refresh",
      updatedAt: "2026-11-01T00:00:00.000Z",
      authorizedAt: "2026-10-01T00:00:00.000Z",
    });
    mockFetch.mockResolvedValueOnce(
      tokenResponse({
        access_token: "access-1",
        expires_in: 3600,
        refresh_token: "rotated-refresh",
      }),
    );

    await mod.getSpotifyAccessToken();

    expect(mockWriteToken).toHaveBeenCalledWith("spotify", {
      value: "rotated-refresh",
      updatedAt: NOW.toISOString(),
      authorizedAt: "2026-10-01T00:00:00.000Z",
    });
  });

  it("does not write when Spotify returns the same refresh token", async () => {
    mockFetch.mockResolvedValueOnce(
      tokenResponse({
        access_token: "access-1",
        expires_in: 3600,
        refresh_token: "env-refresh",
      }),
    );

    await mod.getSpotifyAccessToken();

    expect(mockWriteToken).not.toHaveBeenCalled();
  });

  it("logs a re-authorization hint (without secrets) when the token is revoked", async () => {
    mockFetch.mockResolvedValueOnce(
      tokenResponse(
        { error: "invalid_grant", error_description: "Refresh token revoked" },
        false,
        400,
      ),
    );

    await expect(mod.getSpotifyAccessToken()).resolves.toBeNull();
    const logged = JSON.stringify((console.error as jest.Mock).mock.calls);
    expect(logged).toContain("revoked");
    expect(logged).toContain("/api/spotify/authorize");
    expect(logged).not.toContain("env-refresh");
    expect(logged).not.toContain("client-secret");
  });
});

describe("verifySpotifyRefreshToken", () => {
  it("reports ok on a successful refresh", async () => {
    mockFetch.mockResolvedValueOnce(
      tokenResponse({ access_token: "access-1", expires_in: 3600 }),
    );

    await expect(mod.verifySpotifyRefreshToken()).resolves.toEqual({
      status: "ok",
    });
  });

  it("reports missing when no refresh token exists", async () => {
    delete process.env.SPOTIFY_REFRESH_TOKEN;

    const result = await mod.verifySpotifyRefreshToken();

    expect(result.status).toBe("missing");
  });

  it("reports missing when client credentials are absent", async () => {
    delete process.env.SPOTIFY_CLIENT_ID;

    const result = await mod.verifySpotifyRefreshToken();

    expect(result.status).toBe("missing");
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("reports revoked for invalid_grant", async () => {
    mockFetch.mockResolvedValueOnce(
      tokenResponse({ error: "invalid_grant" }, false, 400),
    );

    await expect(mod.verifySpotifyRefreshToken()).resolves.toEqual({
      status: "revoked",
      detail: "invalid_grant",
    });
  });

  it("reports other HTTP failures as errors", async () => {
    mockFetch.mockResolvedValueOnce({
      ok: false,
      status: 503,
      json: async () => {
        throw new Error("not json");
      },
    });

    await expect(mod.verifySpotifyRefreshToken()).resolves.toEqual({
      status: "error",
      detail: "HTTP 503",
    });
  });

  it("reports a response without an access token as an error", async () => {
    mockFetch.mockResolvedValueOnce(tokenResponse({}));

    const result = await mod.verifySpotifyRefreshToken();

    expect(result.status).toBe("error");
  });

  it("reports network failures as errors", async () => {
    mockFetch.mockRejectedValueOnce(new Error("offline"));
    await expect(mod.verifySpotifyRefreshToken()).resolves.toEqual({
      status: "error",
      detail: "offline",
    });

    mockFetch.mockRejectedValueOnce("offline");
    await expect(mod.verifySpotifyRefreshToken()).resolves.toEqual({
      status: "error",
      detail: "unknown error",
    });
  });

  it("forgets the cached access token when asked", async () => {
    mockFetch.mockResolvedValue(
      tokenResponse({ access_token: "access-1", expires_in: 3600 }),
    );

    await mod.getSpotifyAccessToken();
    mod.clearSpotifyTokenCache();
    await mod.getSpotifyAccessToken();

    expect(mockFetch).toHaveBeenCalledTimes(2);
  });
});
