/**
 * GET /api/cron/refresh-tokens: weekly credential maintenance (vercel.json).
 *
 * Vercel Cron sends `Authorization: Bearer ${CRON_SECRET}`; anything else gets
 * 401 (and so does everything when CRON_SECRET is unset). Each run:
 *  1. refreshes the Instagram long-lived token (persisted in the token store)
 *  2. verifies the Spotify refresh token and checks its 180-day consent clock
 *  3. checks the GitHub token is accepted and when it expires
 * and raises a de-duplicated GitHub issue for anything failing or expiring
 * within 30 days. The JSON summary never contains token values.
 */
import { NextRequest, NextResponse } from "next/server";
import { raiseAlert, type Alert, type AlertResult } from "@/lib/alerts";
import { refreshInstagramToken } from "@/lib/instagram-token";
import { secretsMatch } from "@/lib/secrets";
import { SPOTIFY_AUTH_LIFETIME_DAYS } from "@/lib/spotify-oauth";
import { readToken } from "@/lib/token-store";
import { verifySpotifyRefreshToken } from "@/app/api/spotify/token";

const DAY_MS = 24 * 60 * 60 * 1000;
/** Raise "expires soon" alerts this many days ahead. */
const WARN_DAYS = 30;
const RUNBOOK = "docs/guides/token-maintenance.md";

type GitHubCheck =
  | { status: "ok"; expiresAt: string | null }
  | { status: "missing" | "invalid" | "error"; detail: string };

function alertTitle(subject: string): string {
  return `[token-alert] ${subject}`;
}

function isoDate(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

/** Parses GitHub's "2026-12-31 08:00:00 UTC" expiration header. */
function parseGitHubExpiration(value: string | null): number | null {
  if (!value) return null;
  const ms = Date.parse(value.replace(" UTC", "Z").replace(" ", "T"));
  return Number.isNaN(ms) ? null : ms;
}

async function checkGitHubToken(): Promise<GitHubCheck> {
  const token = process.env.GITHUB_TOKEN;
  if (!token) return { status: "missing", detail: "GITHUB_TOKEN is not set" };

  try {
    // /rate_limit works for any token type and doesn't count against the limit.
    const res = await fetch("https://api.github.com/rate_limit", {
      headers: { Authorization: `Bearer ${token}` },
      cache: "no-store",
    });
    if (res.status === 401) {
      return { status: "invalid", detail: "GitHub returned 401" };
    }
    if (!res.ok) return { status: "error", detail: `HTTP ${res.status}` };

    const expires = parseGitHubExpiration(
      res.headers.get("github-authentication-token-expiration"),
    );
    return {
      status: "ok",
      expiresAt: expires === null ? null : new Date(expires).toISOString(),
    };
  } catch (error) {
    return {
      status: "error",
      detail: error instanceof Error ? error.message : "unknown error",
    };
  }
}

export async function GET(request: NextRequest) {
  const cronSecret = process.env.CRON_SECRET;
  if (
    !secretsMatch(
      request.headers.get("authorization"),
      cronSecret ? `Bearer ${cronSecret}` : undefined,
    )
  ) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const now = Date.now();
  const alerts: Alert[] = [];

  // 1. Instagram: refresh weekly so the 60-day token never lapses.
  const instagram = await refreshInstagramToken();
  if (instagram.status !== "ok") {
    const subjects = {
      expired: "Instagram: token expired, regenerate it manually",
      missing: "Instagram: no token configured",
      "store-not-configured":
        "Instagram: token store is not configured, tokens cannot be refreshed",
      error: "Instagram: token refresh failed",
    } as const;
    alerts.push({
      title: alertTitle(subjects[instagram.status]),
      body:
        `The weekly Instagram token refresh did not succeed (${instagram.status}).\n\n` +
        `Detail: ${instagram.detail}\n\n` +
        `See ${RUNBOOK} for how to regenerate the token.`,
    });
  }

  // 2. Spotify: verify the refresh token, then watch the 180-day consent clock.
  const spotifyCheck = await verifySpotifyRefreshToken();
  let spotify:
    | { status: "ok"; expiresAt: string | null }
    | typeof spotifyCheck = spotifyCheck;

  if (spotifyCheck.status !== "ok") {
    alerts.push({
      title: alertTitle("Spotify: re-authorization required"),
      body:
        `Spotify rejected the stored refresh token (${spotifyCheck.status}): ${spotifyCheck.detail}\n\n` +
        "Sign in at /api/spotify/authorize (admin password = TOKEN_ADMIN_SECRET) and approve access. " +
        `See ${RUNBOOK}.`,
    });
  } else {
    const authorizedAt = (await readToken("spotify"))?.authorizedAt;
    if (!authorizedAt) {
      spotify = { status: "ok", expiresAt: null };
      alerts.push({
        title: alertTitle("Spotify: expiry date unknown"),
        body:
          "The Spotify refresh token works, but its consent date is unknown, so expiry can't be tracked. " +
          "Spotify refresh tokens stop working 180 days after consent.\n\n" +
          `Re-authorize once at /api/spotify/authorize to start tracking. See ${RUNBOOK}.`,
      });
    } else {
      const expiresMs =
        Date.parse(authorizedAt) + SPOTIFY_AUTH_LIFETIME_DAYS * DAY_MS;
      spotify = { status: "ok", expiresAt: new Date(expiresMs).toISOString() };
      if (expiresMs - now <= WARN_DAYS * DAY_MS) {
        alerts.push({
          title: alertTitle(
            `Spotify: authorization expires ${isoDate(expiresMs)}`,
          ),
          body:
            `Spotify's refresh token stops working on ${isoDate(expiresMs)} (180 days after consent; ` +
            "refreshing does not extend it).\n\n" +
            `Re-authorize at /api/spotify/authorize before then. See ${RUNBOOK}.`,
        });
      }
    }
  }

  // 3. GitHub token: accepted, and not about to expire.
  const github = await checkGitHubToken();
  if (github.status === "missing") {
    alerts.push({
      title: alertTitle("GitHub: GITHUB_TOKEN not set"),
      body: `The home page and profile card need GITHUB_TOKEN. See ${RUNBOOK}.`,
    });
  } else if (github.status === "invalid") {
    alerts.push({
      title: alertTitle("GitHub: token rejected"),
      body: `GitHub rejected GITHUB_TOKEN (401). Create a new token and update it in Vercel. See ${RUNBOOK}.`,
    });
  } else if (github.status === "error") {
    alerts.push({
      title: alertTitle("GitHub: token check failed"),
      body: `Could not verify GITHUB_TOKEN: ${github.detail}`,
    });
  } else if (
    github.status === "ok" &&
    github.expiresAt &&
    Date.parse(github.expiresAt) - now <= WARN_DAYS * DAY_MS
  ) {
    const date = github.expiresAt.slice(0, 10);
    alerts.push({
      title: alertTitle(`GitHub: token expires ${date}`),
      body: `GITHUB_TOKEN expires on ${date}. Create a new token and update it in Vercel before then. See ${RUNBOOK}.`,
    });
  }

  const results: Array<{ title: string; result: AlertResult }> = [];
  for (const alert of alerts) {
    results.push({ title: alert.title, result: await raiseAlert(alert) });
  }

  return NextResponse.json(
    { instagram, spotify, github, alerts: results },
    { headers: { "Cache-Control": "no-store" } },
  );
}
