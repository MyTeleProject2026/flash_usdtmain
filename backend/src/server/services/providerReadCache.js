const DEFAULT_TTL_MS = 4_000;
const DEFAULT_FAILURE_TTL_MS = 1_500;
const MAX_FAILURE_TTL_MS = 30_000;
const DEFAULT_MAX_ENTRIES = 500;

function retryAfterMs(error, now, fallback) {
  let current = error;
  for (let depth = 0; current && depth < 4; depth += 1, current = current.cause) {
    const raw = current?.response?.headers?.["retry-after"] ?? current?.retryAfter;
    if (raw == null || raw === "") continue;
    const seconds = Number(raw);
    if (Number.isFinite(seconds) && seconds >= 0) {
      return Math.min(MAX_FAILURE_TTL_MS, Math.max(1_000, seconds * 1_000));
    }
    const date = Date.parse(String(raw));
    if (Number.isFinite(date)) {
      return Math.min(MAX_FAILURE_TTL_MS, Math.max(1_000, date - now));
    }
  }
  return fallback;
}

function upstreamStatus(error) {
  let current = error;
  for (let depth = 0; current && depth < 4; depth += 1, current = current.cause) {
    const status = Number(current?.response?.status ?? current?.status ?? current?.statusCode ?? 0);
    if (Number.isInteger(status) && status >= 100 && status <= 599) return status;
  }
  return null;
}

/**
 * Coalesce identical provider reads, cache successful values briefly, and
 * apply a short per-key cooldown after 429/503 responses. Writes must never
 * use this helper. Failed reads other than throttling/temporary overload are
 * not cached.
 */
export function createProviderReadCache({
  ttlMs = DEFAULT_TTL_MS,
  failureTtlMs = DEFAULT_FAILURE_TTL_MS,
  maxEntries = DEFAULT_MAX_ENTRIES,
  now = Date.now
} = {}) {
  const values = new Map();
  const inFlight = new Map();

  const prune = () => {
    while (values.size >= maxEntries) {
      const oldest = values.keys().next().value;
      if (oldest === undefined) break;
      values.delete(oldest);
    }
  };

  const read = async (key, load) => {
    const currentTime = now();
    const cached = values.get(key);
    if (cached && cached.expiresAt > currentTime) {
      if (cached.error) throw cached.error;
      return cached.value;
    }
    if (cached) values.delete(key);
    if (inFlight.has(key)) return inFlight.get(key);

    const pending = Promise.resolve().then(load).then(value => {
      prune();
      values.set(key, { value, expiresAt: now() + ttlMs });
      return value;
    }).catch(error => {
      const status = upstreamStatus(error);
      if (status === 429 || status === 503) {
        prune();
        values.set(key, {
          error,
          expiresAt: now() + retryAfterMs(error, now(), failureTtlMs)
        });
      }
      throw error;
    }).finally(() => inFlight.delete(key));

    inFlight.set(key, pending);
    return pending;
  };

  return {
    read,
    clear() {
      values.clear();
      inFlight.clear();
    },
    get size() {
      return values.size;
    }
  };
}
