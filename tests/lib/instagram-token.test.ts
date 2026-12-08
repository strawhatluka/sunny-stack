const mockReadToken = jest.fn();
const mockWriteToken = jest.fn();
const mockIsConfigured = jest.fn();

// Relative path: next/jest rewrites "@/" in imports but not in jest.mock().
jest.mock("../../src/lib/token-store", () => ({
  readToken: (name: string) => mockReadToken(name),
  writeToken: (name: string, data: unknown) => mockWriteToken(name, data),
  isTokenStoreConfigured: () => mockIsConfigured(),
}));

import {
  getInstagramToken,
  refreshInstagramToken,
} from "@/lib/instagram-token";

const mockFetch = jest.fn();
global.fetch = mockFetch;

const originalEnv = { ...process.env };
const NOW = new Date("2026-12-08T12:00:00.000Z");

beforeEach(() => {
  jest.useFakeTimers({ now: NOW, doNotFake: ["nextTick", "setImmediate"] });
  process.env = { ...originalEnv };
  delete process.env.INSTAGRAM_ACCESS_TOKEN;
  mockReadToken.mockReset().mockResolvedValue(null);
  mockWriteToken.mockReset().mockResolvedValue(true);
  mockIsConfigured.mockReset().mockReturnValue(true);
  mockFetch.mockReset();
});

afterEach(() => {
  jest.useRealTimers();
});

afterAll(() => {
  process.env = originalEnv;
});

describe("getInstagramToken", () => {
  it("prefers the stored token", async () => {
    process.env.INSTAGRAM_ACCESS_TOKEN = "env-token";
    mockReadToken.mockResolvedValueOnce({
      value: "stored-token",
      updatedAt: NOW.toISOString(),
    });

    await expect(getInstagramToken()).resolves.toBe("stored-token");
    expect(mockReadToken).toHaveBeenCalledWith("instagram");
  });

  it("falls back to the env var", async () => {
    process.env.INSTAGRAM_ACCESS_TOKEN = "env-token";
    await expect(getInstagramToken()).resolves.toBe("env-token");
  });

  it("returns null when neither exists", async () => {
    await expect(getInstagramToken()).resolves.toBeNull();
  });
});

describe("refreshInstagramToken", () => {
  it("does nothing when the store is not configured", async () => {
    mockIsConfigured.mockReturnValue(false);
    process.env.INSTAGRAM_ACCESS_TOKEN = "env-token";

    const result = await refreshInstagramToken();

    expect(result.status).toBe("store-not-configured");
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("reports missing when there is no token", async () => {
    const result = await refreshInstagramToken();

    expect(result.status).toBe("missing");
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("refreshes, persists the new token with its expiry, and never caches", async () => {
    process.env.INSTAGRAM_ACCESS_TOKEN = "old-token";
    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        access_token: "new-token",
        token_type: "bearer",
        expires_in: 5184000,
      }),
    });

    const result = await refreshInstagramToken();

    expect(result).toEqual({
      status: "ok",
      expiresAt: "2027-02-06T12:00:00.000Z",
    });
    const [url, init] = mockFetch.mock.calls[0];
    expect(url).toBe(
      "https://graph.instagram.com/refresh_access_token?grant_type=ig_refresh_token&access_token=old-token",
    );
    expect(init).toEqual({ cache: "no-store" });
    expect(mockWriteToken).toHaveBeenCalledWith("instagram", {
      value: "new-token",
      updatedAt: NOW.toISOString(),
      expiresAt: "2027-02-06T12:00:00.000Z",
    });
  });

  it("reports expired for OAuth error code 190", async () => {
    process.env.INSTAGRAM_ACCESS_TOKEN = "old-token";
    mockFetch.mockResolvedValueOnce({
      ok: false,
      status: 400,
      json: async () => ({
        error: { message: "Session has expired", code: 190 },
      }),
    });

    const result = await refreshInstagramToken();

    expect(result).toEqual({
      status: "expired",
      detail: "Session has expired",
    });
    expect(mockWriteToken).not.toHaveBeenCalled();
  });

  it("uses a default message when an expired-token error has none", async () => {
    process.env.INSTAGRAM_ACCESS_TOKEN = "old-token";
    mockFetch.mockResolvedValueOnce({
      ok: false,
      status: 400,
      json: async () => ({ error: { code: 190 } }),
    });

    const result = await refreshInstagramToken();

    expect(result).toEqual({ status: "expired", detail: "Token expired" });
  });

  it("assumes the documented 60-day lifetime when expires_in is absent", async () => {
    process.env.INSTAGRAM_ACCESS_TOKEN = "old-token";
    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: async () => ({ access_token: "new-token" }),
    });

    const result = await refreshInstagramToken();

    expect(result).toEqual({
      status: "ok",
      expiresAt: "2027-02-06T12:00:00.000Z",
    });
  });

  it("reports other API errors with the HTTP status", async () => {
    process.env.INSTAGRAM_ACCESS_TOKEN = "old-token";
    mockFetch.mockResolvedValueOnce({
      ok: false,
      status: 500,
      json: async () => {
        throw new Error("not json");
      },
    });

    const result = await refreshInstagramToken();

    expect(result).toEqual({ status: "error", detail: "HTTP 500" });
  });

  it("reports an error when the response has no token", async () => {
    process.env.INSTAGRAM_ACCESS_TOKEN = "old-token";
    mockFetch.mockResolvedValueOnce({ ok: true, json: async () => ({}) });

    const result = await refreshInstagramToken();

    expect(result.status).toBe("error");
    expect(mockWriteToken).not.toHaveBeenCalled();
  });

  it("reports an error when the refreshed token cannot be saved", async () => {
    process.env.INSTAGRAM_ACCESS_TOKEN = "old-token";
    mockWriteToken.mockResolvedValueOnce(false);
    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: async () => ({ access_token: "new-token", expires_in: 100 }),
    });

    const result = await refreshInstagramToken();

    expect(result.status).toBe("error");
  });

  it("reports network failures without exposing the token", async () => {
    process.env.INSTAGRAM_ACCESS_TOKEN = "old-token";
    mockFetch.mockRejectedValueOnce(new Error("offline"));

    const result = await refreshInstagramToken();

    expect(result).toEqual({ status: "error", detail: "offline" });
    expect(JSON.stringify(result)).not.toContain("old-token");
  });

  it("handles non-Error network failures", async () => {
    process.env.INSTAGRAM_ACCESS_TOKEN = "old-token";
    mockFetch.mockRejectedValueOnce("offline");

    const result = await refreshInstagramToken();

    expect(result).toEqual({ status: "error", detail: "unknown error" });
  });
});
