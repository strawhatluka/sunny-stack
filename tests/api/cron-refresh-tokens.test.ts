/**
 * @jest-environment node
 */
import { NextRequest } from "next/server";

const mockRefreshInstagram = jest.fn();
const mockVerifySpotify = jest.fn();
const mockReadToken = jest.fn();
const mockRaiseAlert = jest.fn();

// Relative paths: next/jest rewrites "@/" in imports but not in jest.mock().
jest.mock("../../src/lib/instagram-token", () => ({
  refreshInstagramToken: () => mockRefreshInstagram(),
}));
jest.mock("../../src/app/api/spotify/token", () => ({
  verifySpotifyRefreshToken: () => mockVerifySpotify(),
}));
jest.mock("../../src/lib/token-store", () => ({
  readToken: (name: string) => mockReadToken(name),
}));
jest.mock("../../src/lib/alerts", () => ({
  raiseAlert: (alert: unknown) => mockRaiseAlert(alert),
}));

import { GET } from "@/app/api/cron/refresh-tokens/route";

const mockFetch = jest.fn();
global.fetch = mockFetch;

const originalEnv = { ...process.env };
const NOW = new Date("2026-12-08T15:00:00.000Z");
const DAY = 24 * 60 * 60 * 1000;

function cronRequest(authorization?: string) {
  return new NextRequest("https://sunny-stack.com/api/cron/refresh-tokens", {
    headers: authorization ? { authorization } : {},
  });
}

const AUTH = "Bearer cron-secret";

function githubResponse(status = 200, expiration?: string) {
  const headers = new Headers();
  if (expiration)
    headers.set("github-authentication-token-expiration", expiration);
  return { ok: status === 200, status, headers };
}

beforeEach(() => {
  jest.useFakeTimers({ now: NOW, doNotFake: ["nextTick", "setImmediate"] });
  process.env = {
    ...originalEnv,
    CRON_SECRET: "cron-secret",
    GITHUB_TOKEN: "gh-token",
  };
  mockRefreshInstagram
    .mockReset()
    .mockResolvedValue({ status: "ok", expiresAt: "2027-02-06T15:00:00.000Z" });
  mockVerifySpotify.mockReset().mockResolvedValue({ status: "ok" });
  mockReadToken.mockReset().mockResolvedValue({
    value: "refresh",
    updatedAt: NOW.toISOString(),
    authorizedAt: new Date(NOW.getTime() - 10 * DAY).toISOString(),
  });
  mockRaiseAlert.mockReset().mockResolvedValue("created");
  mockFetch.mockReset().mockResolvedValue(githubResponse(200));
});

afterEach(() => {
  jest.useRealTimers();
});

afterAll(() => {
  process.env = originalEnv;
});

function alertTitles(): string[] {
  return mockRaiseAlert.mock.calls.map(([a]) => a.title);
}

async function run() {
  const res = await GET(cronRequest(AUTH));
  return { res, body: await res.json() };
}

describe("cron authentication", () => {
  it("rejects requests without the secret", async () => {
    const res = await GET(cronRequest());

    expect(res.status).toBe(401);
    expect(mockRefreshInstagram).not.toHaveBeenCalled();
  });

  it("rejects a wrong secret", async () => {
    const res = await GET(cronRequest("Bearer nope"));
    expect(res.status).toBe(401);
  });

  it("fails closed when CRON_SECRET is not configured", async () => {
    delete process.env.CRON_SECRET;

    const res = await GET(cronRequest("Bearer undefined"));

    expect(res.status).toBe(401);
    expect(mockRefreshInstagram).not.toHaveBeenCalled();
  });
});

describe("healthy run", () => {
  it("refreshes Instagram, checks everything, and raises no alerts", async () => {
    const { res, body } = await run();

    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(mockRefreshInstagram).toHaveBeenCalledTimes(1);
    expect(mockVerifySpotify).toHaveBeenCalledTimes(1);
    expect(mockRaiseAlert).not.toHaveBeenCalled();
    expect(body).toEqual({
      instagram: { status: "ok", expiresAt: "2027-02-06T15:00:00.000Z" },
      spotify: { status: "ok", expiresAt: "2027-05-27T15:00:00.000Z" },
      github: { status: "ok", expiresAt: null },
      alerts: [],
    });

    const [url, init] = mockFetch.mock.calls[0];
    expect(url).toBe("https://api.github.com/rate_limit");
    expect(init.headers.Authorization).toBe("Bearer gh-token");
    expect(init.cache).toBe("no-store");
  });

  it("never includes secrets in the response", async () => {
    const { body } = await run();
    const text = JSON.stringify(body);
    expect(text).not.toContain("cron-secret");
    expect(text).not.toContain("gh-token");
    expect(text).not.toContain("refresh");
  });
});

describe("Instagram alerts", () => {
  it.each([
    ["expired", "Instagram: token expired"],
    ["missing", "Instagram: no token configured"],
    ["store-not-configured", "token store is not configured"],
    ["error", "Instagram: token refresh failed"],
  ])("alerts on %s", async (status, titlePart) => {
    mockRefreshInstagram.mockResolvedValue({ status, detail: "details here" });

    const { body } = await run();

    expect(alertTitles()).toEqual([expect.stringContaining(titlePart)]);
    expect(alertTitles()[0]).toMatch(/^\[token-alert\] /);
    expect(mockRaiseAlert.mock.calls[0][0].body).toContain("details here");
    expect(body.instagram).toEqual({ status, detail: "details here" });
    expect(body.alerts).toEqual([
      { title: alertTitles()[0], result: "created" },
    ]);
  });
});

describe("Spotify alerts", () => {
  it.each(["revoked", "missing", "error"])(
    "alerts that re-authorization is required when %s",
    async (status) => {
      mockVerifySpotify.mockResolvedValue({
        status,
        detail: "Refresh token revoked",
      });

      const { body } = await run();

      expect(alertTitles()).toEqual([
        expect.stringContaining("Spotify: re-authorization required"),
      ]);
      expect(mockRaiseAlert.mock.calls[0][0].body).toContain(
        "/api/spotify/authorize",
      );
      expect(body.spotify.status).toBe(status);
      expect(mockReadToken).not.toHaveBeenCalled();
    },
  );

  it("alerts when the consent date is unknown", async () => {
    mockReadToken.mockResolvedValue({
      value: "r",
      updatedAt: NOW.toISOString(),
    });

    const { body } = await run();

    expect(alertTitles()).toEqual([
      expect.stringContaining("Spotify: expiry date unknown"),
    ]);
    expect(body.spotify).toEqual({ status: "ok", expiresAt: null });
  });

  it("alerts when nothing is stored (env-only refresh token)", async () => {
    mockReadToken.mockResolvedValue(null);

    await run();

    expect(alertTitles()).toEqual([
      expect.stringContaining("Spotify: expiry date unknown"),
    ]);
  });

  it("alerts 30 days before the 180-day expiry, with a stable title", async () => {
    mockReadToken.mockResolvedValue({
      value: "r",
      updatedAt: NOW.toISOString(),
      authorizedAt: new Date(NOW.getTime() - 150 * DAY).toISOString(),
    });

    await run();

    expect(alertTitles()).toEqual([
      "[token-alert] Spotify: authorization expires 2027-01-07",
    ]);
  });

  it("does not alert 31 days before expiry", async () => {
    mockReadToken.mockResolvedValue({
      value: "r",
      updatedAt: NOW.toISOString(),
      authorizedAt: new Date(NOW.getTime() - 149 * DAY).toISOString(),
    });

    await run();

    expect(mockRaiseAlert).not.toHaveBeenCalled();
  });
});

describe("GitHub token alerts", () => {
  it("alerts when GITHUB_TOKEN is not set", async () => {
    delete process.env.GITHUB_TOKEN;

    const { body } = await run();

    expect(mockFetch).not.toHaveBeenCalled();
    expect(alertTitles()).toEqual([
      expect.stringContaining("GitHub: GITHUB_TOKEN not set"),
    ]);
    expect(body.github.status).toBe("missing");
  });

  it("alerts when GitHub rejects the token", async () => {
    mockFetch.mockResolvedValue(githubResponse(401));

    const { body } = await run();

    expect(alertTitles()).toEqual([
      expect.stringContaining("GitHub: token rejected"),
    ]);
    expect(body.github.status).toBe("invalid");
  });

  it("alerts on other GitHub failures", async () => {
    mockFetch.mockResolvedValue(githubResponse(503));

    const { body } = await run();

    expect(alertTitles()).toEqual([
      expect.stringContaining("GitHub: token check failed"),
    ]);
    expect(body.github).toEqual({ status: "error", detail: "HTTP 503" });
  });

  it("alerts on network errors", async () => {
    mockFetch.mockRejectedValueOnce(new Error("offline"));
    await run();
    expect(alertTitles()).toEqual([
      expect.stringContaining("GitHub: token check failed"),
    ]);

    mockRaiseAlert.mockClear();
    mockFetch.mockRejectedValueOnce("offline");
    const { body } = await run();
    expect(body.github).toEqual({ status: "error", detail: "unknown error" });
  });

  it("alerts when the token expires within 30 days", async () => {
    mockFetch.mockResolvedValue(githubResponse(200, "2026-12-20 08:00:00 UTC"));

    const { body } = await run();

    expect(alertTitles()).toEqual([
      "[token-alert] GitHub: token expires 2026-12-20",
    ]);
    expect(body.github).toEqual({
      status: "ok",
      expiresAt: "2026-12-20T08:00:00.000Z",
    });
  });

  it("does not alert when the token expires later", async () => {
    mockFetch.mockResolvedValue(githubResponse(200, "2027-06-01 00:00:00 UTC"));

    await run();

    expect(mockRaiseAlert).not.toHaveBeenCalled();
  });

  it("ignores an unparseable expiration header", async () => {
    mockFetch.mockResolvedValue(githubResponse(200, "soon"));

    const { body } = await run();

    expect(mockRaiseAlert).not.toHaveBeenCalled();
    expect(body.github).toEqual({ status: "ok", expiresAt: null });
  });
});

describe("multiple problems", () => {
  it("raises one alert per problem and reports each result", async () => {
    mockRefreshInstagram.mockResolvedValue({ status: "expired", detail: "x" });
    mockVerifySpotify.mockResolvedValue({ status: "revoked", detail: "y" });
    mockFetch.mockResolvedValue(githubResponse(401));
    mockRaiseAlert
      .mockResolvedValueOnce("created")
      .mockResolvedValueOnce("exists")
      .mockResolvedValueOnce("failed");

    const { res, body } = await run();

    expect(res.status).toBe(200);
    expect(body.alerts.map((a: { result: string }) => a.result)).toEqual([
      "created",
      "exists",
      "failed",
    ]);
  });
});
