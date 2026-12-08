/**
 * The Neon branch's default owner (NEON_BOOTSTRAP_URL) administers roles and databases.
 * Administration needs a direct session (the pooler runs in transaction mode), and Neon's
 * console copies the pooled string by default, so a pooled URL is turned into the direct
 * one, which takes the same credentials. TLS always verifies the certificate and host name
 * (Neon uses public CA certificates); explicit because pg's "require" will weaken to
 * libpq semantics in its next major version.
 */
export function neonAdminUrl(raw: string): { url: string; wasPooled: boolean } {
  const u = new URL(raw);
  const [first = "", ...rest] = u.hostname.split(".");
  const direct = [first.replace(/-pooler$/, ""), ...rest].join(".");
  const wasPooled = direct !== u.hostname;
  u.hostname = direct;
  u.searchParams.set("sslmode", "verify-full");
  return { url: u.toString(), wasPooled };
}
