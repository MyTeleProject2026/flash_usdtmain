function preserveTransientProviderFailure(target, failures) {
  // Prefer a rate-limit response so Retry-After reflects the provider's
  // actual cooldown even when another fallback failed with a different status.
  const rateLimited = failures.find(item =>
    Number(item?.status ?? item?.statusCode ?? item?.response?.status) === 429
  );
  const transient = rateLimited || failures.find(item =>
    [408, 429, 502, 503, 504].includes(
      Number(item?.status ?? item?.statusCode ?? item?.response?.status)
    )
  );
  if (!transient) return target;
  target.status = Number(
    transient.status ?? transient.statusCode ?? transient.response?.status
  );
  target.retryAfter = transient.retryAfter
    ?? transient.response?.headers?.["retry-after"]
    ?? transient.response?.headers?.["Retry-After"]
    ?? null;
  if (transient.code) target.code = transient.code;
  return target;
}

/**
 * Native balance REST reads must use TRON_API_URL, which is the configured
 * REST node endpoint. TRON_HISTORY_API_URL is reserved for indexed history
 * and holdings endpoints; it may point at a provider that does not expose
 * account-balance routes.
 */
export function resolveNativeBalanceRestUrl(config = {}) {
  const value = String(config.apiUrl || "").trim();
  if (!value) return "";
  try {
    const url = new URL(value);
    // SwiftNodes exposes TRON RPC at /rpc/tron, not the TronGrid-style
    // GET /v1/accounts/{address} REST API used by this fallback.
    if (url.hostname.toLowerCase() === "rpc.swiftnodes.io" &&
        /^\/rpc\/(?:tron|tron-evm)(?:\/|$)/i.test(url.pathname)) return "";
  } catch {}
  return value;
}

/**
 * Read native TRX balance using the configured RPC first, then the network's
 * configured REST account endpoint when RPC is unavailable.
 * Provider errors are never converted into zero. A successful account query
 * with data: [] represents an unactivated address and therefore zero TRX.
 */
export async function readNativeTrxBalance({
  address,
  rpcRead,
  restApiUrl,
  restHeaders = {},
  fetchImpl = globalThis.fetch,
  timeoutMs = 12000
}) {
  if (typeof rpcRead !== "function") throw new TypeError("rpcRead must be a function");
  try {
    return { sun: normalizeSun(await rpcRead()), source: "rpc" };
  } catch (rpcCause) {
    if (!restApiUrl) {
      const error = new Error("Native TRX RPC balance read failed and no REST account endpoint is configured");
      error.rpcCause = rpcCause;
      preserveTransientProviderFailure(error, [rpcCause]);
      throw error;
    }
    if (typeof fetchImpl !== "function") {
      const error = new Error("Native TRX REST fallback is unavailable in this runtime");
      error.rpcCause = rpcCause;
      throw error;
    }
    try {
      const base = String(restApiUrl).trim().replace(/\/+$/, "").replace(/\/v1$/i, "");
      const endpoint = base + "/v1/accounts/" + encodeURIComponent(address);
      const response = await fetchImpl(endpoint, {
        method: "GET",
        headers: { Accept: "application/json", ...restHeaders },
        signal: AbortSignal.timeout(timeoutMs)
      });
      if (!response.ok) {
        const error = new Error("TRON REST account endpoint returned HTTP " + response.status);
        error.status = response.status;
        error.retryAfter = response.headers?.get?.("retry-after") || null;
        throw error;
      }
      const contentType = response.headers?.get?.("content-type") || "";
      if (contentType && !contentType.toLowerCase().includes("json")) {
        throw new Error("TRON REST account endpoint returned a non-JSON response");
      }
      const payload = await response.json();
      if (!payload || !Array.isArray(payload.data)) {
        throw new Error("TRON REST account endpoint returned an invalid account response");
      }
      const account = payload.data[0];
      return { sun: account == null ? "0" : normalizeSun(account.balance), source: "rest" };
    } catch (restCause) {
      const error = new Error("Native TRX balance could not be read from either the configured RPC or REST account endpoint");
      error.rpcCause = rpcCause;
      error.restCause = restCause;
      error.cause = restCause;
      // Preserve transient provider metadata from either upstream path.
      preserveTransientProviderFailure(error, [rpcCause, restCause]);
      throw error;
    }
  }
}
function normalizeSun(value) {
  const raw = typeof value === "bigint" ? value.toString() : String(value ?? "").trim();
  if (!/^\d+$/.test(raw)) throw new Error("TRON provider returned an invalid native balance");
  return BigInt(raw).toString();
}
