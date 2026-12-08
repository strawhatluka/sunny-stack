/**
 * @jest-environment node
 */
import { NextRequest } from "next/server";

const mockWriteToken = jest.fn();
const mockIsConfigured = jest.fn();
const mockClearCache = jest.fn();

// Relative paths: next/jest rewrites "@/" in imports but not in jest.mock().
jest.mock("../../src/lib/token-store", () => ({
  writeToken: (name: string, data: unknown) => mockWriteToken(name, data),
  isTokenStoreConfigured: () => mockIsConfigured(),
  readToken: jest.fn(),
}));
jest.mock("../../src/app/api/spotify/token", () => ({
  clearSpotifyTokenCache: () => mockClearCache(),
}));

import { GET as authorize } from "@/app/api/spotify/authorize/route";
import { GET as callback } from "@/app/api/spotify/callback/route";
import { STATE_COOKIE } from "@/lib/spotify-oauth";

const mockFetch = jest.fn();
global.fetch = mockFetch;

const originalEnv = { ...process.env };
const NOW = new Date("2026-12-08T12:00:00.000Z");
const SITE = "https://sunny-stack.com";

beforeEach(() => {
  jest.useFakeTimers({ now: NOW, doNotFake: ["nextTick", "setImmediate"] });
  process.env = {
    ...originalEnv,
    TOKEN_ADMIN_SECRET: "admin-secret",
    SPOTIFY_CLIENT_ID: "client-id",
    SPOTIFY_CLIENT_SECRET: "client-secret",
    SPOTIFY_OWNER_ID: "luka-spotify",
    SITE_URL: SITE + "/",
  };
  mockFetch.mockReset();
  mockWriteToken.mockReset().mockResolvedValue(true);
  mockIsConfigured.mockReset().mockReturnValue(true);
  mockClearCache.mockReset();
});

afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

afterAll(() => {
  process.env = originalEnv;
});

function basic(user: string, password: string) {
  return "Basic " + Buffer.from(`${user}:${password}`).toString("base64");
}

function authorizeRequest(authorization?: string) {
  return new NextRequest(`${SITE}/api/spotify/authorize`, {
    headers: authorization ? { authorization } : {},
  });
}

// ─────────────────────────── /api/spotify/authorize ───────────────────────────

describe("GET /api/spotify/authorize", () => {
  it("returns 404 when no admin secret is configured", async () => {
    delete process.env.TOKEN_ADMIN_SECRET;

    const res = await authorize(authorizeRequest(basic("x", "anything")));

    expect(res.status).toBe(404);
  });

  it("challenges with Basic auth when no credentials are sent", async () => {
    const res = await authorize(authorizeRequest());

    expect(res.status).toBe(401);
    expect(res.headers.get("www-authenticate")).toMatch(/^Basic realm=/);
    expect(res.cookies.get(STATE_COOKIE)).toBeUndefined();
  });

  it("rejects a wrong password", async () => {
    const res = await authorize(authorizeRequest(basic("luka", "wrong")));
    expect(res.status).toBe(401);
  });

  it("rejects non-Basic schemes and malformed credentials", async () => {
    expect(
      (await authorize(authorizeRequest("Bearer admin-secret"))).status,
    ).toBe(401);
    const noColon = "Basic " + Buffer.from("admin-secret").toString("base64");
    expect((await authorize(authorizeRequest(noColon))).status).toBe(401);
  });

  it("returns 500 when the client id or site URL is missing", async () => {
    delete process.env.SITE_URL;
    const res = await authorize(
      authorizeRequest(basic("luka", "admin-secret")),
    );
    expect(res.status).toBe(500);
    expect(await res.text()).toContain("SITE_URL");
  });

  it("redirects to Spotify with a fresh state cookie", async () => {
    const res = await authorize(
      authorizeRequest(basic("luka", "admin-secret")),
    );

    expect(res.status).toBe(302);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const location = new URL(res.headers.get("location")!);
    expect(location.origin + location.pathname).toBe(
      "https://accounts.spotify.com/authorize",
    );
    expect(location.searchParams.get("client_id")).toBe("client-id");
    expect(location.searchParams.get("response_type")).toBe("code");
    expect(location.searchParams.get("scope")).toBe("user-top-read");
    expect(location.searchParams.get("show_dialog")).toBe("true");
    expect(location.searchParams.get("redirect_uri")).toBe(
      "https://sunny-stack.com/api/spotify/callback",
    );

    const state = location.searchParams.get("state")!;
    expect(state).toMatch(/^[0-9a-f]{64}$/);
    const cookie = res.cookies.get(STATE_COOKIE)!;
    expect(cookie.value).toBe(state);
    expect(cookie.httpOnly).toBe(true);
    expect(cookie.secure).toBe(true);
    expect(cookie.sameSite).toBe("lax");
    expect(cookie.path).toBe("/api/spotify/callback");
    expect(cookie.maxAge).toBe(600);
  });

  it("does not mark the cookie Secure for a plain-http local SITE_URL", async () => {
    process.env.SITE_URL = "http://127.0.0.1:3000";

    const res = await authorize(
      authorizeRequest(basic("luka", "admin-secret")),
    );

    expect(res.cookies.get(STATE_COOKIE)!.secure).toBe(false);
  });

  it("generates a different state each time", async () => {
    const a = await authorize(authorizeRequest(basic("luka", "admin-secret")));
    const b = await authorize(authorizeRequest(basic("luka", "admin-secret")));
    expect(a.cookies.get(STATE_COOKIE)!.value).not.toBe(
      b.cookies.get(STATE_COOKIE)!.value,
    );
  });
});

// ─────────────────────────── /api/spotify/callback ───────────────────────────

const STATE = "a".repeat(64);

function callbackRequest(
  params: Record<string, string>,
  cookieState: string | null = STATE,
) {
  const url = new URL(`${SITE}/api/spotify/callback`);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  return new NextRequest(url, {
    headers: cookieState ? { cookie: `${STATE_COOKIE}=${cookieState}` } : {},
  });
}

function mockSpotify({
  tokenOk = true,
  tokenBody = {
    access_token: "access-1",
    refresh_token: "new-refresh",
  } as unknown,
  meOk = true,
  meId = "luka-spotify",
} = {}) {
  mockFetch.mockImplementation(async (url: string) => {
    if (url.startsWith("https://accounts.spotify.com/api/token")) {
      return {
        ok: tokenOk,
        status: tokenOk ? 200 : 400,
        json: async () => tokenBody,
      };
    }
    if (url.startsWith("https://api.spotify.com/v1/me")) {
      return {
        ok: meOk,
        status: meOk ? 200 : 401,
        json: async () => ({ id: meId }),
      };
    }
    throw new Error(`Unexpected URL ${url}`);
  });
}

function expectNothingSaved() {
  expect(mockWriteToken).not.toHaveBeenCalled();
  expect(mockClearCache).not.toHaveBeenCalled();
}

describe("GET /api/spotify/callback rejections", () => {
  it("reports a declined consent", async () => {
    const res = await callback(
      callbackRequest({ error: "access_denied", state: STATE }),
    );

    expect(res.status).toBe(400);
    expect(await res.text()).toContain("access_denied");
    expectNothingSaved();
  });

  it("sanitizes the error parameter", async () => {
    const res = await callback(
      callbackRequest({ error: "<script>x</script>", state: STATE }),
    );
    const text = await res.text();
    expect(text).not.toContain("<script>");
  });

  it("rejects a missing state cookie", async () => {
    mockSpotify();
    const res = await callback(
      callbackRequest({ code: "c", state: STATE }, null),
    );

    expect(res.status).toBe(400);
    expect(mockFetch).not.toHaveBeenCalled();
    expectNothingSaved();
  });

  it("rejects a mismatched state", async () => {
    mockSpotify();
    const res = await callback(
      callbackRequest({ code: "c", state: "b".repeat(64) }),
    );

    expect(res.status).toBe(400);
    expect(mockFetch).not.toHaveBeenCalled();
    expectNothingSaved();
  });

  it("rejects a missing code", async () => {
    const res = await callback(callbackRequest({ state: STATE }));

    expect(res.status).toBe(400);
    expectNothingSaved();
  });

  it.each([
    "SPOTIFY_CLIENT_ID",
    "SPOTIFY_CLIENT_SECRET",
    "SITE_URL",
    "SPOTIFY_OWNER_ID",
  ])("fails closed when %s is not configured", async (name) => {
    delete process.env[name];
    mockSpotify();

    const res = await callback(callbackRequest({ code: "c", state: STATE }));

    expect(res.status).toBe(500);
    expect(await res.text()).toContain(name);
    expect(mockFetch).not.toHaveBeenCalled();
    expectNothingSaved();
  });

  it("refuses when the token store is not configured", async () => {
    mockIsConfigured.mockReturnValue(false);
    mockSpotify();

    const res = await callback(callbackRequest({ code: "c", state: STATE }));

    expect(res.status).toBe(503);
    expect(mockFetch).not.toHaveBeenCalled();
    expectNothingSaved();
  });

  it("reports a failed code exchange", async () => {
    mockSpotify({ tokenOk: false, tokenBody: { error: "invalid_grant" } });

    const res = await callback(callbackRequest({ code: "c", state: STATE }));

    expect(res.status).toBe(502);
    expectNothingSaved();
  });

  it("reports an exchange response without tokens", async () => {
    mockSpotify({ tokenBody: { access_token: "access-1" } });

    const res = await callback(callbackRequest({ code: "c", state: STATE }));

    expect(res.status).toBe(502);
    expectNothingSaved();
  });

  it("reports a failed profile lookup", async () => {
    mockSpotify({ meOk: false });

    const res = await callback(callbackRequest({ code: "c", state: STATE }));

    expect(res.status).toBe(502);
    expectNothingSaved();
  });

  it("refuses a Spotify account that is not the owner, showing its id", async () => {
    mockSpotify({ meId: "someone-else" });

    const res = await callback(callbackRequest({ code: "c", state: STATE }));

    expect(res.status).toBe(403);
    const text = await res.text();
    expect(text).toContain("someone-else");
    expect(text).not.toContain("new-refresh");
    expectNothingSaved();
  });

  it("refuses a profile response with no id", async () => {
    mockFetch.mockImplementation(async (url: string) =>
      url.includes("/v1/me")
        ? { ok: true, status: 200, json: async () => ({}) }
        : {
            ok: true,
            status: 200,
            json: async () => ({ access_token: "a", refresh_token: "r" }),
          },
    );

    const res = await callback(callbackRequest({ code: "c", state: STATE }));

    expect(res.status).toBe(403);
    expectNothingSaved();
  });

  it("reports non-Error network failures", async () => {
    jest.spyOn(console, "error").mockImplementation(() => {});
    mockFetch.mockRejectedValue("offline");

    const res = await callback(callbackRequest({ code: "c", state: STATE }));

    expect(res.status).toBe(502);
    expect(console.error).toHaveBeenCalledWith(
      expect.stringContaining("[spotify/callback]"),
      "unknown error",
    );
    expectNothingSaved();
  });

  it("reports network failures", async () => {
    jest.spyOn(console, "error").mockImplementation(() => {});
    mockFetch.mockRejectedValue(new Error("offline"));

    const res = await callback(callbackRequest({ code: "c", state: STATE }));

    expect(res.status).toBe(502);
    expectNothingSaved();
  });

  it("reports a failed save", async () => {
    mockSpotify();
    mockWriteToken.mockResolvedValueOnce(false);

    const res = await callback(callbackRequest({ code: "c", state: STATE }));

    expect(res.status).toBe(503);
    expect(mockClearCache).not.toHaveBeenCalled();
  });
});

describe("GET /api/spotify/callback success", () => {
  it("saves the owner's refresh token with the consent date", async () => {
    mockSpotify();

    const res = await callback(
      callbackRequest({ code: "the-code", state: STATE }),
    );

    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const text = await res.text();
    expect(text).toContain("Spotify connected");
    expect(text).toContain("2027-06-06"); // 180 days after consent
    expect(text).not.toContain("new-refresh");
    expect(text).not.toContain("access-1");

    expect(mockWriteToken).toHaveBeenCalledWith("spotify", {
      value: "new-refresh",
      updatedAt: NOW.toISOString(),
      authorizedAt: NOW.toISOString(),
    });
    expect(mockClearCache).toHaveBeenCalled();

    // Code exchange used the configured redirect URI and never cached
    const [tokenUrl, tokenInit] = mockFetch.mock.calls[0];
    expect(tokenUrl).toBe("https://accounts.spotify.com/api/token");
    expect(tokenInit.cache).toBe("no-store");
    const body = tokenInit.body as URLSearchParams;
    expect(body.get("grant_type")).toBe("authorization_code");
    expect(body.get("code")).toBe("the-code");
    expect(body.get("redirect_uri")).toBe(
      "https://sunny-stack.com/api/spotify/callback",
    );
  });

  it("clears the state cookie on every response", async () => {
    mockSpotify();
    const ok = await callback(callbackRequest({ code: "c", state: STATE }));
    const bad = await callback(callbackRequest({ code: "c", state: "x" }));

    for (const res of [ok, bad]) {
      const cookie = res.cookies.get(STATE_COOKIE)!;
      expect(cookie.value).toBe("");
      expect(cookie.maxAge).toBe(0);
      expect(cookie.path).toBe("/api/spotify/callback");
    }
  });
});
