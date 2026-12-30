import test from "node:test";
import assert from "node:assert/strict";
import {
  prepareWalletOraclePublication,
  prepareWalletReporterAuthorization
} from "../src/server/services/oracleWalletPublication.js";
import "../src/server/jobs/oracleProductionPreflight.js";
import tokenRoutes from "../src/server/routes/tokenRoutes.js";

test("oracle wallet publication service and reporter authorization load without missing runtime dependencies", () => {
  assert.equal(typeof prepareWalletOraclePublication, "function");
  assert.equal(typeof prepareWalletReporterAuthorization, "function");
  assert.equal(typeof tokenRoutes.use, "function");
});
