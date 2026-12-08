/**
 * GET /api/spotify/authorize: owner-only start of the Spotify consent flow.
 *
 * Protected by HTTP Basic auth (any username; password = TOKEN_ADMIN_SECRET)
 * so the secret never appears in a URL or access log. Returns 404 when no
 * admin secret is configured. Sets a short-lived state cookie (CSRF guard)
 * and redirects to Spotify; /api/spotify/callback finishes the flow.
 */
import { randomBytes } from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { secretsMatch } from "@/lib/secrets";
import {
  CALLBACK_PATH,
  SPOTIFY_AUTHORIZE_URL,
  SPOTIFY_SCOPES,
  STATE_COOKIE,
  STATE_TTL_SECONDS,
  getRedirectUri,
} from "@/lib/spotify-oauth";

function text(body: string, status: number, headers: HeadersInit = {}) {
  return new NextResponse(body, {
    status,
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "no-store",
      ...headers,
    },
  });
}

/** Extracts the password from an `Authorization: Basic …` header. */
function basicAuthPassword(header: string | null): string | null {
  if (!header?.startsWith("Basic ")) return null;
  const decoded = Buffer.from(header.slice(6), "base64").toString("utf8");
  const separator = decoded.indexOf(":");
  return separator === -1 ? null : decoded.slice(separator + 1);
}

export async function GET(request: NextRequest) {
  const adminSecret = process.env.TOKEN_ADMIN_SECRET;
  if (!adminSecret) return text("Not found", 404);

  const password = basicAuthPassword(request.headers.get("authorization"));
  if (!secretsMatch(password, adminSecret)) {
    return text("Authentication required", 401, {
      "WWW-Authenticate": 'Basic realm="sunny-stack admin", charset="UTF-8"',
    });
  }

  const clientId = process.env.SPOTIFY_CLIENT_ID;
  const siteUrl = process.env.SITE_URL;
  if (!clientId || !siteUrl) {
    return text(
      "Spotify authorization is not configured: set SPOTIFY_CLIENT_ID and SITE_URL.",
      500,
    );
  }

  const state = randomBytes(32).toString("hex");
  const authorizeUrl = new URL(SPOTIFY_AUTHORIZE_URL);
  authorizeUrl.search = new URLSearchParams({
    response_type: "code",
    client_id: clientId,
    scope: SPOTIFY_SCOPES,
    redirect_uri: getRedirectUri(siteUrl),
    state,
    // Always show the consent screen so the right account can be chosen.
    show_dialog: "true",
  }).toString();

  const response = NextResponse.redirect(authorizeUrl, 302);
  response.headers.set("Cache-Control", "no-store");
  response.cookies.set(STATE_COOKIE, state, {
    httpOnly: true,
    secure: siteUrl.startsWith("https://"),
    sameSite: "lax",
    path: CALLBACK_PATH,
    maxAge: STATE_TTL_SECONDS,
  });
  return response;
}
