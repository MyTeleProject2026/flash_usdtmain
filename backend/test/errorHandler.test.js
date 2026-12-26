import test from "node:test";
import assert from "node:assert/strict";
import { errorHandler } from "../src/server/middleware/errorHandler.js";

test("error handler never logs Axios request credentials or raw request config", () => {
  const original = console.error;
  const logged = [];
  console.error = (...args) => logged.push(args);
  try {
    const response = {
      statusCode: null,
      body: null,
      headers: {},
      set(name, value) { this.headers[name] = value; return this; },
      status(code) { this.statusCode = code; return this; },
      json(body) { this.body = body; return this; }
    };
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


test("error handler logs and returns allowlisted provider diagnostics without extra fields", () => {
  const original = console.error;
  const logged = [];
  console.error = (...args) => logged.push(args);
  try {
    const response = {
      statusCode: null, body: null, headers: {},
      set(name, value) { this.headers[name] = value; return this; },
      status(code) { this.statusCode = code; return this; },
      json(body) { this.body = body; return this; }
    };
    const error = new Error("Balance read failed");
    error.status = 502;
    error.expose = true;
    error.providerDiagnostic = {
      operation: "native_balance",
      category: "provider_authentication",
      providerHost: "rpc.example",
      upstreamStatus: 403,
      summary: "Provider rejected credentials",
      apiKey: "must-not-leak"
    };
    errorHandler(error, {}, response, () => {});
    assert.equal(response.statusCode, 502);
    assert.equal(response.body.providerDiagnostic.category, "provider_authentication");
    assert.equal(response.body.providerDiagnostic.apiKey, undefined);
    assert.equal(JSON.stringify(logged).includes("must-not-leak"), false);
    assert.equal(logged[0][1].providerDiagnostic.providerHost, "rpc.example");
  } finally {
    console.error = original;
  }
});
