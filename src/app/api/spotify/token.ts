/**
 * Spotify access tokens via the refresh-token grant.
 *
 * The refresh token comes from the token store (written by the one-click
 * re-authorization flow at /api/spotify/authorize) and falls back to
 * SPOTIFY_REFRESH_TOKEN. Since 2026-07-20 Spotify refresh tokens expire six
 * months after the owner's consent and refreshing does not extend that, so
 * the owner must re-authorize periodically; the weekly cron alerts ahead of
 * time. If Spotify rotates the refresh token in a response, the new one is
 * persisted.
 */
import { readToken, writeToken } from "@/lib/token-store";

const TOKEN_URL = "https://accounts.spotify.com/api/token";
/** Refresh this many seconds before Spotify's stated expiry. */
const EXPIRY_BUFFER_SECONDS = 60;

let cachedToken: { accessToken: string; expiresAt: number } | null = null;

type RefreshOutcome =
  | { ok: true; accessToken: string; expiresIn: number }
  | { ok: false; reason: "missing" | "revoked" | "error"; detail: string };

export type SpotifyVerifyResult =
  | { status: "ok" }
  | { status: "missing" | "revoked" | "error"; detail: string };

export function hasSpotifyCredentials(): boolean {
  return !!(process.env.SPOTIFY_CLIENT_ID && process.env.SPOTIFY_CLIENT_SECRET);
}

export function clearSpotifyTokenCache(): void {
  cachedToken = null;
}

async function readJson(
  res: Response,
): Promise<Record<string, unknown> | null> {
  try {
    return (await res.json()) as Record<string, unknown>;
  } catch {
    return null;
  }
}

async function requestAccessToken(): Promise<RefreshOutcome> {
  const stored = await readToken("spotify");
  const refreshToken = stored?.value ?? process.env.SPOTIFY_REFRESH_TOKEN;

  if (!hasSpotifyCredentials() || !refreshToken) {
    return {
      ok: false,
      reason: "missing",
      detail: "Spotify client credentials or refresh token not configured",
    };
  }

  const clientId = process.env.SPOTIFY_CLIENT_ID!;
  const clientSecret = process.env.SPOTIFY_CLIENT_SECRET!;

  try {
    const res = await fetch(TOKEN_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Authorization: `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString("base64")}`,
      },
      body: new URLSearchParams({
        grant_type: "refresh_token",
        refresh_token: refreshToken,
      }),
      // Token requests must never be served from Next's data cache.
      cache: "no-store",
    });
    const body = await readJson(res);

    if (!res.ok) {
      if (body?.error === "invalid_grant") {
        return {
          ok: false,
          reason: "revoked",
          detail: String(body.error_description ?? body.error),
        };
      }
      return { ok: false, reason: "error", detail: `HTTP ${res.status}` };
    }

    if (typeof body?.access_token !== "string") {
      return {
        ok: false,
        reason: "error",
        detail: "Token response had no access token",
      };
    }

    // Spotify may rotate the refresh token. Keep the original consent date:
    // rotation does not restart the 6-month clock.
    if (
      typeof body.refresh_token === "string" &&
      body.refresh_token !== refreshToken
    ) {
      await writeToken("spotify", {
        value: body.refresh_token,
        updatedAt: new Date().toISOString(),
        authorizedAt: stored?.authorizedAt,
      });
    }

    return {
      ok: true,
      accessToken: body.access_token,
      expiresIn: Number(body.expires_in ?? 3600),
    };
  } catch (error) {
    return {
      ok: false,
      reason: "error",
      detail: error instanceof Error ? error.message : "unknown error",
    };
  }
}

function cacheAccessToken(accessToken: string, expiresIn: number): void {
  cachedToken = {
    accessToken,
    expiresAt: Date.now() + (expiresIn - EXPIRY_BUFFER_SECONDS) * 1000,
  };
}

export async function getSpotifyAccessToken(): Promise<string | null> {
  if (cachedToken && Date.now() < cachedToken.expiresAt) {
    return cachedToken.accessToken;
  }

  const outcome = await requestAccessToken();
  if (!outcome.ok) {
    if (outcome.reason !== "missing") {
      const hint =
        outcome.reason === "revoked"
          ? " The owner must re-authorize at /api/spotify/authorize."
          : "";
      console.error(
        `[spotify] Token refresh failed (${outcome.reason}): ${outcome.detail}.${hint}`,
      );
    }
    return null;
  }

  cacheAccessToken(outcome.accessToken, outcome.expiresIn);
  return outcome.accessToken;
}

/** Performs a real refresh (for the weekly health check). */
export async function verifySpotifyRefreshToken(): Promise<SpotifyVerifyResult> {
  const outcome = await requestAccessToken();
  if (!outcome.ok) return { status: outcome.reason, detail: outcome.detail };
  cacheAccessToken(outcome.accessToken, outcome.expiresIn);
  return { status: "ok" };
}
