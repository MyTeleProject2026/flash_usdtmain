const networkName = String(process.env.TRON_NETWORK || "").trim();
const rpcUrl = String(process.env.TRON_RPC_URL || "").trim();
const chainId = String(process.env.TRON_CHAIN_ID || "").trim();
const deployerKey = String(process.env.TRON_DEPLOYER_PRIVATE_KEY || "").trim();

if (!networkName || !rpcUrl || !chainId || !/^(?:0x)?[0-9a-fA-F]{64}$/.test(deployerKey)) {
  throw new Error("Set TRON_NETWORK, TRON_RPC_URL, TRON_CHAIN_ID and TRON_DEPLOYER_PRIVATE_KEY in the private VexaSwap deployment environment.");
}
let parsedRpcUrl;
try { parsedRpcUrl = new URL(rpcUrl); } catch { throw new Error("TRON_RPC_URL must be a valid HTTPS URL."); }
if (parsedRpcUrl.protocol !== "https:" || parsedRpcUrl.search || parsedRpcUrl.hash) {
  throw new Error("TRON_RPC_URL must use HTTPS and must not contain query-string credentials.");
}
const feeLimit = Number(process.env.TRON_FEE_LIMIT || 100000000);
if (!Number.isSafeInteger(feeLimit) || feeLimit <= 0) throw new Error("TRON_FEE_LIMIT must be a positive safe integer.");

module.exports = {
  contracts_directory: "./contracts",
  contracts_build_directory: "./build/contracts",
  migrations_directory: "./migrations",
  networks: {
    [networkName]: {
      privateKey: deployerKey.replace(/^0x/, ""),
      fullHost: parsedRpcUrl.toString(),
      network_id: chainId,
      feeLimit
    }
  },
  compilers: {
    solc: {
      version: "0.8.0",
      optimizer: { enabled: true, runs: 200 },
      evmVersion: "petersburg"
    }
  }
};
