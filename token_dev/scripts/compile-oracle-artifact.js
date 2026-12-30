#!/usr/bin/env node
/**
 * Compile the shared VexaPriceOracle source with pinned solc 0.8.0.
 * This is a build-only operation: it never connects to TRON or signs transactions.
 */
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const crypto = require("node:crypto");

const root = path.resolve(__dirname, "..");
const sourcePath = path.resolve(root, "../oracle/contracts/VexaPriceOracle.sol");
const outputPath = path.resolve(root, "build/contracts/VexaPriceOracle.json");
const source = fs.readFileSync(sourcePath, "utf8");
const input = {
  language: "Solidity",
  sources: { "VexaPriceOracle.sol": { content: source } },
  settings: {
    optimizer: { enabled: true, runs: 200 },
    evmVersion: "petersburg",
    outputSelection: { "*": { "*": ["abi", "evm.bytecode.object", "evm.deployedBytecode.object", "metadata"] } }
  }
};

const command = process.platform === "win32" ? "npx.cmd" : "npx";
const result = spawnSync(command, ["--yes", "solc@0.8.0", "--standard-json"], {
  cwd: root,
  input: JSON.stringify(input),
  encoding: "utf8",
  maxBuffer: 20 * 1024 * 1024
});
if (result.error) throw result.error;
if (result.status !== 0) {
  process.stderr.write(result.stderr || "");
  throw new Error("solc 0.8.0 compilation failed");
}
const raw = String(result.stdout || "");
const start = raw.indexOf("{");
if (start < 0) throw new Error("solc did not return standard JSON output: " + raw.slice(0, 1000));
const output = JSON.parse(raw.slice(start));
const errors = (output.errors || []).filter(item => item.severity === "error");
for (const item of output.errors || []) {
  const stream = item.severity === "error" ? process.stderr : process.stdout;
  stream.write(item.formattedMessage || item.message || String(item) + "\n");
}
if (errors.length) throw new Error("Oracle compilation produced " + errors.length + " error(s)");
const compiled = output.contracts?.["VexaPriceOracle.sol"]?.VexaPriceOracle;
if (!compiled?.abi?.length || !compiled?.evm?.bytecode?.object) {
  throw new Error("Compiler output is missing the oracle ABI or bytecode");
}
const bytecode = compiled.evm.bytecode.object;
if (!/^(?:[0-9a-f]{2})+$/i.test(bytecode)) throw new Error("Compiler returned malformed bytecode");
const artifact = {
  contractName: "VexaPriceOracle",
  sourceName: "VexaPriceOracle.sol",
  compiler: { name: "solc", version: "0.8.0" },
  settings: input.settings,
  sourceSha256: crypto.createHash("sha256").update(source).digest("hex"),
  abi: compiled.abi,
  bytecode: "0x" + bytecode,
  deployedBytecode: "0x" + (compiled.evm.deployedBytecode?.object || ""),
  metadata: compiled.metadata
};
fs.mkdirSync(path.dirname(outputPath), { recursive: true });
fs.writeFileSync(outputPath, JSON.stringify(artifact, null, 2) + "\n");
console.log("Compiled VexaPriceOracle with solc 0.8.0");
console.log("Source SHA-256: " + artifact.sourceSha256);
console.log("ABI entries: " + artifact.abi.length);
console.log("Creation bytecode bytes: " + (bytecode.length / 2));
console.log("Artifact: " + path.relative(root, outputPath));
