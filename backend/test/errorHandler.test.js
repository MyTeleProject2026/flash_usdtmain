import test from "node:test";
import assert from "node:assert/strict";
import { errorHandler } from "../src/server/middleware/errorHandler.js";

function responseMock() {
  return {
    statusCode: null,
    body: null,
    headers: {},
    set(name, value) { this.headers[name] = value; return this; },
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; }
  };
}

test("error handler never logs Axios request credentials or raw request config", () => {
  const original = console.error;
  const logged = [];
  console.error = (...args) => logged.push(args);
  try {
    const response = responseMock();
    const error = new Error("Request failed with status code 401");
    error.config = {
      url: "https://rpc.swiftnodes.io/rpc/tron?key=secret-value",
      headers: { "x-api-key": "secret-value" }
    };
    error.response = { status: 401 };
    errorHandler(error, {}, response, () => {});
    assert.equal(response.statusCode, 500);
    assert.equal(JSON.stringify(logged).includes("secret-value"), false);
    assert.equal(JSON.stringify(logged).includes("config"), false);
  } finally {
    console.error = original;
  }
});

test("logs safe TRON provider diagnostics without exposing provider credentials", () => {
  const original = console.error;
  const logged = [];
  console.error = (...args) => logged.push(args);
  try {
    const response = responseMock();
    const error = new Error("TRC-20 balance read failed");
    error.status = 502;
    error.expose = true;
    error.providerDiagnostic = {
      operation: "trc20_balance",
      category: "provider_authentication",
      providerHost: "api.trongrid.io",
      upstreamStatus: 401,
      providerCode: "ERR_BAD_REQUEST",
      retryAfter: null,
      summary: "Provider rejected credentials",
      apiKey: "must-not-be-logged"
    };
    errorHandler(error, {}, response, () => {});
    const serialized = JSON.stringify(logged);
    assert.equal(response.statusCode, 502);
    assert.equal(response.body.providerDiagnostic.category, "provider_authentication");
    assert.equal(serialized.includes("provider_authentication"), true);
    assert.equal(serialized.includes("api.trongrid.io"), true);
    assert.equal(serialized.includes("401"), true);
    assert.equal(serialized.includes("must-not-be-logged"), false);
    assert.equal(serialized.includes("ERR_BAD_REQUEST"), true);
  } finally {
    console.error = original;
  }
});
