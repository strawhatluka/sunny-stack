import { raiseAlert } from "@/lib/alerts";
import { secretsMatch } from "@/lib/secrets";

const mockFetch = jest.fn();
global.fetch = mockFetch;

const originalEnv = { ...process.env };

beforeEach(() => {
  mockFetch.mockReset();
  process.env = { ...originalEnv };
  delete process.env.ALERTS_GITHUB_TOKEN;
  delete process.env.ALERTS_GITHUB_REPO;
  jest.spyOn(console, "error").mockImplementation(() => {});
  jest.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
  jest.restoreAllMocks();
});

afterAll(() => {
  process.env = originalEnv;
});

function configure() {
  process.env.ALERTS_GITHUB_TOKEN = "alerts-pat";
  process.env.ALERTS_GITHUB_REPO = "strawhatluka/sunny-stack";
}

const ALERT = {
  title: "[token-alert] Instagram: refresh failed",
  body: "The Instagram token could not be refreshed.",
};

function jsonResponse(body: unknown, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  };
}

describe("raiseAlert", () => {
  it("returns not-configured and logs the title when env vars are missing", async () => {
    await expect(raiseAlert(ALERT)).resolves.toBe("not-configured");
    expect(mockFetch).not.toHaveBeenCalled();
    expect(console.warn).toHaveBeenCalledWith(
      expect.stringContaining("[alerts]"),
      ALERT.title,
    );
  });

  it("rejects a malformed repo setting", async () => {
    configure();
    process.env.ALERTS_GITHUB_REPO = "not-a-repo";

    await expect(raiseAlert(ALERT)).resolves.toBe("not-configured");
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("skips creating an issue when an open one has the same title", async () => {
    configure();
    mockFetch.mockResolvedValueOnce(
      jsonResponse([{ title: "something else" }, { title: ALERT.title }]),
    );

    await expect(raiseAlert(ALERT)).resolves.toBe("exists");
    expect(mockFetch).toHaveBeenCalledTimes(1);
    const [url, init] = mockFetch.mock.calls[0];
    expect(url).toBe(
      "https://api.github.com/repos/strawhatluka/sunny-stack/issues?state=open&per_page=100",
    );
    expect(init.headers.Authorization).toBe("Bearer alerts-pat");
    expect(init.cache).toBe("no-store");
  });

  it("ignores pull requests when checking for duplicates", async () => {
    configure();
    mockFetch
      .mockResolvedValueOnce(
        jsonResponse([{ title: ALERT.title, pull_request: {} }]),
      )
      .mockResolvedValueOnce(jsonResponse({ number: 7 }, 201));

    await expect(raiseAlert(ALERT)).resolves.toBe("created");
  });

  it("creates a labeled issue when none exists", async () => {
    configure();
    mockFetch
      .mockResolvedValueOnce(jsonResponse([]))
      .mockResolvedValueOnce(jsonResponse({ number: 7 }, 201));

    await expect(raiseAlert(ALERT)).resolves.toBe("created");
    const [url, init] = mockFetch.mock.calls[1];
    expect(url).toBe(
      "https://api.github.com/repos/strawhatluka/sunny-stack/issues",
    );
    expect(init.method).toBe("POST");
    expect(JSON.parse(init.body)).toEqual({
      title: ALERT.title,
      body: ALERT.body,
      labels: ["token-alert"],
    });
  });

  it("returns failed when listing issues fails", async () => {
    configure();
    mockFetch.mockResolvedValueOnce(jsonResponse({}, 401));

    await expect(raiseAlert(ALERT)).resolves.toBe("failed");
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it("returns failed when creating the issue fails", async () => {
    configure();
    mockFetch
      .mockResolvedValueOnce(jsonResponse([]))
      .mockResolvedValueOnce(jsonResponse({}, 403));

    await expect(raiseAlert(ALERT)).resolves.toBe("failed");
  });

  it("returns failed on network errors without logging the token", async () => {
    configure();
    mockFetch.mockRejectedValueOnce(new Error("offline"));

    await expect(raiseAlert(ALERT)).resolves.toBe("failed");
    const logged = JSON.stringify((console.error as jest.Mock).mock.calls);
    expect(logged).not.toContain("alerts-pat");
  });

  it("handles non-Error network failures", async () => {
    configure();
    mockFetch.mockRejectedValueOnce("offline");

    await expect(raiseAlert(ALERT)).resolves.toBe("failed");
    expect(console.error).toHaveBeenCalledWith(
      expect.stringContaining("[alerts]"),
      "unknown error",
    );
  });
});

describe("secretsMatch", () => {
  it("matches identical secrets", () => {
    expect(secretsMatch("s3cret-value", "s3cret-value")).toBe(true);
  });

  it("rejects different secrets of the same length", () => {
    expect(secretsMatch("s3cret-value", "s3cret-valuX")).toBe(false);
  });

  it("rejects different lengths", () => {
    expect(secretsMatch("short", "much-longer-secret")).toBe(false);
  });

  it("rejects when either side is missing or empty", () => {
    expect(secretsMatch(undefined, "x")).toBe(false);
    expect(secretsMatch("x", undefined)).toBe(false);
    expect(secretsMatch(null, null)).toBe(false);
    expect(secretsMatch("", "")).toBe(false);
  });
});
