const networkName = process.env.TRON_NETWORK;
const rpcUrl = process.env.TRON_RPC_URL;
const chainId = process.env.TRON_CHAIN_ID;
const deployerKey = process.env.TRON_DEPLOYER_PRIVATE_KEY;

if (!networkName || !rpcUrl || !chainId || !deployerKey) {
  throw new Error("Set TRON_NETWORK, TRON_RPC_URL, TRON_CHAIN_ID and TRON_DEPLOYER_PRIVATE_KEY in the deployment environment.");
}

const configuredNetwork = {
  privateKey: deployerKey,
  fullHost: rpcUrl,
  network_id: chainId,
  userFeePercentage: Number(process.env.TRON_USER_FEE_PERCENTAGE || 100),
  feeLimit: Number(process.env.TRON_FEE_LIMIT || 100000000)
};

module.exports = {
  networks: { [networkName]: configuredNetwork },
  compilers: {
    solc: {
      version: "0.8.0",
      optimizer: { enabled: true, runs: 200 },
      evmVersion: "petersburg"
    }
  }
};
