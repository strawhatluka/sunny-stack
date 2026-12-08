/**
 * GET /api/spotify/callback: finishes the owner-only Spotify consent flow.
 *
 * Checks the state cookie set by /api/spotify/authorize, exchanges the code,
 * and only saves the refresh token when the consenting Spotify account is
 * SPOTIFY_OWNER_ID (so a visitor can't connect their own account). Fails
 * closed on any missing configuration. Responses never contain tokens.
 */
import { NextRequest, NextResponse } from "next/server";
import { secretsMatch } from "@/lib/secrets";
import {
  CALLBACK_PATH,
  SPOTIFY_AUTH_LIFETIME_DAYS,
  SPOTIFY_ME_URL,
  SPOTIFY_TOKEN_URL,
  STATE_COOKIE,
  getRedirectUri,
} from "@/lib/spotify-oauth";
import { isTokenStoreConfigured, writeToken } from "@/lib/token-store";
import { clearSpotifyTokenCache } from "@/app/api/spotify/token";

const REQUIRED_ENV = [
  "SPOTIFY_CLIENT_ID",
  "SPOTIFY_CLIENT_SECRET",
  "SITE_URL",
  "SPOTIFY_OWNER_ID",
] as const;

const DAY_MS = 24 * 60 * 60 * 1000;

/** Plain-text, uncached response that always clears the one-time state cookie. */
function respond(status: number, body: string) {
  const response = new NextResponse(body, {
    status,
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
  response.cookies.set(STATE_COOKIE, "", { path: CALLBACK_PATH, maxAge: 0 });
  return response;
}

/** Keeps only characters that are safe to echo back (OAuth error codes, Spotify ids). */
function safe(value: string): string {
  return value.replace(/[^\w.-]/g, "").slice(0, 100);
}

export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;

  const oauthError = params.get("error");
  if (oauthError) {
    return respond(
      400,
      `Spotify authorization was not completed (${safe(oauthError)}). Nothing was saved.`,
    );
  }

  const cookieState = request.cookies.get(STATE_COOKIE)?.value;
  if (!secretsMatch(params.get("state"), cookieState)) {
    return respond(
      400,
      "Invalid or expired authorization state. Start again at /api/spotify/authorize.",
    );
  }

  const code = params.get("code");
  if (!code) return respond(400, "Missing authorization code.");

  const missing = REQUIRED_ENV.filter((name) => !process.env[name]);
  if (missing.length > 0) {
    return respond(
      500,
      `Spotify authorization is not configured: set ${missing.join(", ")}.`,
    );
  }
  if (!isTokenStoreConfigured()) {
    return respond(
      503,
      "The token store (Upstash Redis) is not configured, so the token could not be saved.",
    );
  }

  const clientId = process.env.SPOTIFY_CLIENT_ID!;
  const clientSecret = process.env.SPOTIFY_CLIENT_SECRET!;
  const ownerId = process.env.SPOTIFY_OWNER_ID!;

  try {
    const tokenRes = await fetch(SPOTIFY_TOKEN_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Authorization: `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString("base64")}`,
      },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code,
        redirect_uri: getRedirectUri(process.env.SITE_URL!),
      }),
      cache: "no-store",
    });
    const tokens = tokenRes.ok ? await tokenRes.json() : null;
    if (
      typeof tokens?.access_token !== "string" ||
      typeof tokens?.refresh_token !== "string"
    ) {
      return respond(
        502,
        `Spotify token exchange failed (HTTP ${tokenRes.status}). Nothing was saved.`,
      );
    }

    const meRes = await fetch(SPOTIFY_ME_URL, {
      headers: { Authorization: `Bearer ${tokens.access_token}` },
      cache: "no-store",
    });
    if (!meRes.ok) {
      return respond(
        502,
        `Could not read the Spotify profile (HTTP ${meRes.status}). Nothing was saved.`,
      );
    }
    const me = await meRes.json();
    const accountId = String(me?.id ?? "");
    if (accountId !== ownerId) {
      return respond(
        403,
        `This Spotify account (${safe(accountId)}) is not the site owner. Nothing was saved. ` +
          "If this is your account, set SPOTIFY_OWNER_ID to that id.",
      );
    }

    const now = new Date();
    const saved = await writeToken("spotify", {
      value: tokens.refresh_token,
      updatedAt: now.toISOString(),
      authorizedAt: now.toISOString(),
    });
    if (!saved) {
      return respond(503, "Could not save the token to the token store.");
    }

    clearSpotifyTokenCache();
    const expires = new Date(
      now.getTime() + SPOTIFY_AUTH_LIFETIME_DAYS * DAY_MS,
    );
    return respond(
      200,
      `Spotify connected. The refresh token was saved and should keep working until about ` +
        `${expires.toISOString().slice(0, 10)}; you'll get a GitHub issue before then. You can close this tab.`,
    );
  } catch (error) {
    console.error(
      "[spotify/callback] Request failed:",
      error instanceof Error ? error.message : "unknown error",
    );
    return respond(502, "Could not reach Spotify. Nothing was saved.");
  }
}
