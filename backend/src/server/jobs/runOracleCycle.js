import { spawnSync } from "node:child_process";

const run = (script, label) => {
  console.log(JSON.stringify({ event: "oracle_cycle_step_started", step: label }));
  const result = spawnSync(process.execPath, [script], { stdio: "inherit", env: process.env });
  if (result.error) {
    console.error(JSON.stringify({ event: "oracle_cycle_step_failed", step: label, error: result.error.message }));
    return 1;
  }
  return Number.isInteger(result.status) ? result.status : 1;
};

// Always attempt publication after collection. A single token's collection
// failure must not prevent already-mature observations for other tokens from
// being published in the same scheduled cycle.
const observationStatus = run("src/server/jobs/collectOracleObservations.js", "collect");
const publicationStatus = run("src/server/jobs/publishOraclePrices.js", "publish");
const exitCode = publicationStatus !== 0 ? publicationStatus : observationStatus;
console.log(JSON.stringify({
  event: "oracle_cycle_complete",
  observationStatus,
  publicationStatus,
  exitCode
}));
process.exitCode = exitCode;
