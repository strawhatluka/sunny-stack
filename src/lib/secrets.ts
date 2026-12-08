import { createHash, timingSafeEqual } from "crypto";

/**
 * Constant-time comparison for shared secrets (cron secret, admin password,
 * OAuth state). Both values are hashed first so differing lengths don't leak
 * through timing. Missing or empty values never match (fail closed).
 */
export function secretsMatch(
  provided: string | null | undefined,
  expected: string | null | undefined,
): boolean {
  if (!provided || !expected) return false;
  const a = createHash("sha256").update(provided).digest();
  const b = createHash("sha256").update(expected).digest();
  return timingSafeEqual(a, b);
}
