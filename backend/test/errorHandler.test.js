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
