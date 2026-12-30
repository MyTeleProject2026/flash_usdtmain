const TRANSIENT_HTTP_STATUSES = new Set([429, 502, 503, 504]);
const TRANSIENT_NETWORK_CODES = new Set(["ECONNRESET", "ETIMEDOUT", "ECONNABORTED", "EAI_AGAIN"]);

function readRetryAfterMs(error, now, fallbackMs, maximumMs) {
  const headers = error?.response?.headers || error?.headers || {};
  const raw = headers["retry-after"] ?? headers["Retry-After"] ?? error?.retryAfter;
  if (raw != null && String(raw).trim() !== "") {
    const value = String(raw).trim();
    const seconds = Number(value);
    const parsed = Number.isFinite(seconds)
      ? seconds * 1000
      : Date.parse(value) - now;
    if (Number.isFinite(parsed) && parsed > 0) {
      return Math.min(Math.ceil(parsed), maximumMs);
    }
  }
  return fallbackMs;
}

function isTransientProviderFailure(error) {
  const status = Number(error?.status ?? error?.statusCode ?? error?.response?.status);
  const code = String(error?.code || error?.cause?.code || "").toUpperCase();
  return TRANSIENT_HTTP_STATUSES.has(status) || TRANSIENT_NETWORK_CODES.has(code);
}

/**
 * Coalesces identical provider reads, caches successful values briefly, and
 * applies a bounded cooldown to transient upstream failures. This prevents
 * every dashboard refresh from retrying a provider that has already returned
 * HTTP 429/5xx. Permanent contract/authentication errors are never cached.
 */
export function createProviderReadCache({
  successTtlMs = 15_000,
  maxEntries = 500,
  failureCooldownMs = 2_000,
  maxFailureCooldownMs = 30_000,
  now = Date.now
} = {}) {
  const values = new Map();
  const inFlight = new Map();

  const remember = (key, entry) => {
    if (values.size >= maxEntries && !values.has(key)) {
      const oldest = values.keys().next().value;
      if (oldest !== undefined) values.delete(oldest);
    }
    values.delete(key);
    values.set(key, entry);
  };

  return async function cachedProviderRead(key, load) {
    const currentTime = now();
    const cached = values.get(key);
    if (cached && cached.expiresAt > currentTime) {
      if (cached.kind === "error") throw cached.error;
      return cached.value;
    }
    if (cached) values.delete(key);
    if (inFlight.has(key)) return inFlight.get(key);

    const pending = Promise.resolve().then(load).then(value => {
      // A zero success TTL means "coalesce in-flight only". Do not leave even
      // a same-millisecond value behind; callers may intentionally own a
      // separate success cache and must be able to retry partial results.
      if (successTtlMs > 0) {
        remember(key, { kind: "value", value, expiresAt: now() + successTtlMs });
      }
      return value;
    }).catch(error => {
      if (isTransientProviderFailure(error)) {
        const cooldown = readRetryAfterMs(error, now(), failureCooldownMs, maxFailureCooldownMs);
        remember(key, { kind: "error", error, expiresAt: now() + cooldown });
      }
      throw error;
    }).finally(() => inFlight.delete(key));

    inFlight.set(key, pending);
    return pending;
  };
}
