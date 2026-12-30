import test from "node:test";
import assert from "node:assert/strict";
import { readFailureDiagnostics, nativeBalanceRestUrl } from "../src/server/controllers/tokenController.js";

test("reports the primary provider failure when no read fallback is available", () => {
  const result = readFailureDiagnostics(
    Object.assign(new Error("method not allowed"), { status: 405 }),
    { fullHost: "https://rpc.primary.example", apiUrl: "https://api.read.example" },
    "trc20_decimals"
  );

  assert.equal(result.providerDiagnostic.category, "provider_method_not_allowed");
  assert.equal(result.providerDiagnostic.providerHost, "rpc.primary.example");
  assert.equal(result.providerDiagnostic.upstreamStatus, 405);
  assert.equal(result.fallbackProviderDiagnostic, null);
});

test("keeps primary and fallback provider failures separately diagnosable", () => {
  const error = new Error("both providers failed");
  error.rpcCause = Object.assign(new Error("primary method not allowed"), { status: 405 });
  error.fallbackCause = Object.assign(new Error("fallback rate limited"), { status: 429, retryAfter: "3" });

  const result = readFailureDiagnostics(
    error,
    { fullHost: "https://rpc.primary.example", apiUrl: "https://api.read.example" },
    "trc20_balance"
  );

  assert.equal(result.providerDiagnostic.category, "provider_method_not_allowed");
  assert.equal(result.providerDiagnostic.providerHost, "rpc.primary.example");
  assert.equal(result.fallbackProviderDiagnostic.category, "provider_rate_limited");
  assert.equal(result.fallbackProviderDiagnostic.providerHost, "api.read.example");
  assert.equal(result.fallbackProviderDiagnostic.retryAfter, "3");
});

test("preserves provider diagnostics already attached by contract setup", () => {
  const providerDiagnostic = {
    operation: "trc20_contract_interface",
    category: "provider_method_not_allowed",
    providerHost: "rpc.primary.example",
    upstreamStatus: 405,
    summary: "RPC method is not supported"
  };
  const result = readFailureDiagnostics(
    Object.assign(new Error("contract setup failed"), { status: 502, providerDiagnostic }),
    { fullHost: "https://rpc.primary.example", apiUrl: "" },
    "trc20_token_registry"
  );
  assert.equal(result.providerDiagnostic, providerDiagnostic);
});

test("native TRX fallback uses the configured REST API endpoint, not the history endpoint", () => {
  assert.equal(nativeBalanceRestUrl({ historyApiUrl: "https://history.example/v1", apiUrl: "https://rpc-rest.example" }), "https://rpc-rest.example");
  assert.equal(nativeBalanceRestUrl({ historyApiUrl: "https://history.example/v1", apiUrl: "" }), "");
  assert.equal(nativeBalanceRestUrl({ historyApiUrl: "", apiUrl: "https://rpc-rest.example" }), "https://rpc-rest.example");
});

test("uses the TRC-20 read fallback REST host for fallback diagnostics", () => {
  const error = new Error("both providers failed");
  error.rpcCause = Object.assign(new Error("primary unavailable"), { status: 503 });
  error.fallbackCause = Object.assign(new Error("TRC-20 REST provider rejected request"), { status: 401 });

  const result = readFailureDiagnostics(
    error,
    {
      fullHost: "https://rpc.primary.example",
      apiUrl: "https://trc20-read-api.example/v1",
      historyApiUrl: "https://history-api.example/v1"
    },
    "trc20_metadata"
  );

  assert.equal(result.fallbackProviderDiagnostic.providerHost, "trc20-read-api.example");
  assert.equal(result.fallbackProviderDiagnostic.upstreamStatus, 401);
});
