/**
 * Optional persistent store for credentials that rotate at runtime
 * (Instagram long-lived token, Spotify refresh token).
 *
 * Backed by Upstash Redis. When the Redis env vars are absent (e.g. local
 * dev), reads return null and writes are no-ops, so callers fall back to the
 * static env-var tokens exactly as before.
 */
import { Redis } from "@upstash/redis";

export type TokenName = "instagram" | "spotify";

export interface StoredToken {
  /** The credential itself. Never log or return this. */
  value: string;
  /** ISO timestamp of the last write. */
  updatedAt: string;
  /** ISO timestamp when the token stops working (Instagram). */
  expiresAt?: string;
  /** ISO timestamp of the owner's OAuth consent (Spotify's 6-month clock). */
  authorizedAt?: string;
}

const KEY_PREFIX = "sunny-stack:tokens:";

function getConnection(): { url: string; token: string } | null {
  // Same precedence as Redis.fromEnv(); KV_* is what the Vercel Marketplace injects.
  const url = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
  const token =
    process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;
  return url && token ? { url, token } : null;
}

export function isTokenStoreConfigured(): boolean {
  return getConnection() !== null;
}

function getClient(): Redis | null {
  const connection = getConnection();
  return connection ? new Redis(connection) : null;
}

function isStoredToken(value: unknown): value is StoredToken {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as StoredToken).value === "string" &&
    typeof (value as StoredToken).updatedAt === "string"
  );
}

export async function readToken(name: TokenName): Promise<StoredToken | null> {
  const client = getClient();
  if (!client) return null;

  try {
    const stored = await client.get<unknown>(KEY_PREFIX + name);
    return isStoredToken(stored) ? stored : null;
  } catch (error) {
    console.error(
      `[token-store] Failed to read "${name}":`,
      error instanceof Error ? error.message : "unknown error",
    );
    return null;
  }
}

export async function writeToken(
  name: TokenName,
  data: StoredToken,
): Promise<boolean> {
  const client = getClient();
  if (!client) return false;

  try {
    await client.set(KEY_PREFIX + name, data);
    return true;
  } catch (error) {
    console.error(
      `[token-store] Failed to write "${name}":`,
      error instanceof Error ? error.message : "unknown error",
    );
    return false;
  }
}
