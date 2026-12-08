/**
 * Instagram long-lived access token: lookup and refresh.
 *
 * Long-lived tokens last 60 days and can be refreshed (for another 60 days)
 * once they are at least 24 hours old and not yet expired. The weekly cron
 * calls refreshInstagramToken() and persists the result in the token store;
 * INSTAGRAM_ACCESS_TOKEN only seeds the first refresh. An expired token
 * cannot be refreshed and must be regenerated manually (see the runbook).
 */
import { isTokenStoreConfigured, readToken, writeToken } from "./token-store";

const REFRESH_URL = "https://graph.instagram.com/refresh_access_token";
const OAUTH_EXPIRED_CODE = 190;
/** Documented lifetime of a refreshed long-lived token. */
const DEFAULT_LIFETIME_SECONDS = 60 * 24 * 60 * 60;

export type InstagramRefreshResult =
  | { status: "ok"; expiresAt: string }
  | {
      status: "missing" | "expired" | "store-not-configured" | "error";
      detail: string;
    };

export async function getInstagramToken(): Promise<string | null> {
  const stored = await readToken("instagram");
  return stored?.value ?? process.env.INSTAGRAM_ACCESS_TOKEN ?? null;
}

export async function refreshInstagramToken(): Promise<InstagramRefreshResult> {
  // Without a store the refreshed token could not be kept, so don't rotate it.
  if (!isTokenStoreConfigured()) {
    return {
      status: "store-not-configured",
      detail: "Token store (Upstash Redis) is not configured",
    };
  }

  const current = await getInstagramToken();
  if (!current) {
    return { status: "missing", detail: "No Instagram token configured" };
  }

  try {
    // The API requires the token as a query parameter. no-store keeps this
    // URL out of Next's data cache.
    const res = await fetch(
      `${REFRESH_URL}?grant_type=ig_refresh_token&access_token=${encodeURIComponent(current)}`,
      { cache: "no-store" },
    );
    const body = await res.json().catch(() => null);

    if (!res.ok) {
      const apiError = body?.error;
      if (apiError?.code === OAUTH_EXPIRED_CODE) {
        return {
          status: "expired",
          detail: apiError.message ?? "Token expired",
        };
      }
      return { status: "error", detail: `HTTP ${res.status}` };
    }

    if (typeof body?.access_token !== "string") {
      return { status: "error", detail: "Refresh response had no token" };
    }

    const now = Date.now();
    const expiresAt = new Date(
      now + Number(body.expires_in ?? DEFAULT_LIFETIME_SECONDS) * 1000,
    ).toISOString();
    const saved = await writeToken("instagram", {
      value: body.access_token,
      updatedAt: new Date(now).toISOString(),
      expiresAt,
    });
    if (!saved) {
      return {
        status: "error",
        detail: "Token refreshed but could not be saved",
      };
    }
    return { status: "ok", expiresAt };
  } catch (error) {
    return {
      status: "error",
      detail: error instanceof Error ? error.message : "unknown error",
    };
  }
}
