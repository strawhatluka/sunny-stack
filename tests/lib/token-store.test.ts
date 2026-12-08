const mockGet = jest.fn();
const mockSet = jest.fn();
const mockRedisCtor = jest.fn();

jest.mock("@upstash/redis", () => ({
  Redis: jest.fn().mockImplementation((config: unknown) => {
    mockRedisCtor(config);
    return { get: mockGet, set: mockSet };
  }),
}));

import {
  isTokenStoreConfigured,
  readToken,
  writeToken,
} from "@/lib/token-store";

const ENV_KEYS = [
  "UPSTASH_REDIS_REST_URL",
  "UPSTASH_REDIS_REST_TOKEN",
  "KV_REST_API_URL",
  "KV_REST_API_TOKEN",
];
const originalEnv = { ...process.env };

beforeEach(() => {
  for (const key of ENV_KEYS) delete process.env[key];
  mockGet.mockReset();
  mockSet.mockReset();
  mockRedisCtor.mockReset();
  jest.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  jest.restoreAllMocks();
});

afterAll(() => {
  process.env = originalEnv;
});

function configureKv() {
  process.env.KV_REST_API_URL = "https://kv.example.upstash.io";
  process.env.KV_REST_API_TOKEN = "kv-token";
}

const STORED = {
  value: "secret-token-value",
  updatedAt: "2026-12-01T00:00:00.000Z",
};

describe("token store when Redis is not configured", () => {
  it("reports not configured", () => {
    expect(isTokenStoreConfigured()).toBe(false);
  });

  it("requires both URL and token", () => {
    process.env.KV_REST_API_URL = "https://kv.example.upstash.io";
    expect(isTokenStoreConfigured()).toBe(false);
  });

  it("reads null without creating a client", async () => {
    await expect(readToken("instagram")).resolves.toBeNull();
    expect(mockRedisCtor).not.toHaveBeenCalled();
  });

  it("writes are no-ops that report false", async () => {
    await expect(writeToken("spotify", STORED)).resolves.toBe(false);
    expect(mockRedisCtor).not.toHaveBeenCalled();
  });
});

describe("token store when Redis is configured", () => {
  it("accepts the Vercel Marketplace KV_* variables", () => {
    configureKv();
    expect(isTokenStoreConfigured()).toBe(true);
  });

  it("prefers UPSTASH_* variables over KV_*", async () => {
    configureKv();
    process.env.UPSTASH_REDIS_REST_URL = "https://upstash.example.io";
    process.env.UPSTASH_REDIS_REST_TOKEN = "upstash-token";
    mockGet.mockResolvedValueOnce(null);

    await readToken("instagram");

    expect(mockRedisCtor).toHaveBeenCalledWith({
      url: "https://upstash.example.io",
      token: "upstash-token",
    });
  });

  it("reads a namespaced key", async () => {
    configureKv();
    mockGet.mockResolvedValueOnce(STORED);

    await expect(readToken("instagram")).resolves.toEqual(STORED);
    expect(mockGet).toHaveBeenCalledWith("sunny-stack:tokens:instagram");
  });

  it("returns null when the key is missing", async () => {
    configureKv();
    mockGet.mockResolvedValueOnce(null);

    await expect(readToken("spotify")).resolves.toBeNull();
  });

  it("ignores malformed stored values", async () => {
    configureKv();
    mockGet.mockResolvedValueOnce({ updatedAt: "x" });

    await expect(readToken("spotify")).resolves.toBeNull();
  });

  it("returns null and logs without leaking values when Redis fails", async () => {
    configureKv();
    mockGet.mockRejectedValueOnce(new Error("network down"));

    await expect(readToken("instagram")).resolves.toBeNull();
    const logged = JSON.stringify((console.error as jest.Mock).mock.calls);
    expect(logged).toContain("[token-store]");
    expect(logged).not.toContain("kv-token");
  });

  it("handles non-Error rejections on read and write", async () => {
    configureKv();
    mockGet.mockRejectedValueOnce("boom");
    mockSet.mockRejectedValueOnce("boom");

    await expect(readToken("instagram")).resolves.toBeNull();
    await expect(writeToken("instagram", STORED)).resolves.toBe(false);
    expect(console.error).toHaveBeenCalledWith(
      expect.stringContaining("[token-store]"),
      "unknown error",
    );
  });

  it("writes the token under a namespaced key", async () => {
    configureKv();
    mockSet.mockResolvedValueOnce("OK");

    await expect(writeToken("spotify", STORED)).resolves.toBe(true);
    expect(mockSet).toHaveBeenCalledWith("sunny-stack:tokens:spotify", STORED);
  });

  it("reports false when a write fails", async () => {
    configureKv();
    mockSet.mockRejectedValueOnce(new Error("network down"));

    await expect(writeToken("spotify", STORED)).resolves.toBe(false);
    const logged = JSON.stringify((console.error as jest.Mock).mock.calls);
    expect(logged).not.toContain(STORED.value);
  });
});
