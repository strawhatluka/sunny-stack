/** Shared constants for the owner-only Spotify re-authorization flow. */

export const SPOTIFY_AUTHORIZE_URL = "https://accounts.spotify.com/authorize";
export const SPOTIFY_TOKEN_URL = "https://accounts.spotify.com/api/token";
export const SPOTIFY_ME_URL = "https://api.spotify.com/v1/me";

/** Only top tracks/artists are read. */
export const SPOTIFY_SCOPES = "user-top-read";

export const STATE_COOKIE = "spotify_oauth_state";
export const CALLBACK_PATH = "/api/spotify/callback";
export const STATE_TTL_SECONDS = 10 * 60;

/** Spotify refresh tokens expire this long after the owner's consent. */
export const SPOTIFY_AUTH_LIFETIME_DAYS = 180;

/** Redirect URI built from SITE_URL (never from the request Host header). */
export function getRedirectUri(siteUrl: string): string {
  return `${siteUrl.replace(/\/+$/, "")}${CALLBACK_PATH}`;
}
