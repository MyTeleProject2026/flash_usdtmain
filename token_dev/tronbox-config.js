const testnet = {
  privateKey: process.env.TRON_DEPLOYER_PRIVATE_KEY,
  fullHost: process.env.TRON_TESTNET_RPC_URL,
  network_id: process.env.TRON_TESTNET_NETWORK_ID,
  userFeePercentage: Number(process.env.TRON_USER_FEE_PERCENTAGE || 100),
  feeLimit: Number(process.env.TRON_FEE_LIMIT || 100000000),
};

const mainnet = {
  privateKey: process.env.TRON_DEPLOYER_PRIVATE_KEY,
  fullHost: process.env.TRON_MAINNET_RPC_URL,
  network_id: process.env.TRON_MAINNET_NETWORK_ID,
  userFeePercentage: Number(process.env.TRON_USER_FEE_PERCENTAGE || 100),
  feeLimit: Number(process.env.TRON_FEE_LIMIT || 100000000),
};

module.exports = {
  networks: {
    testnet,
    mainnet,
  },
  compilers: {
    solc: {
      version: "0.8.0",
      optimizer: {
        enabled: true,
        runs: 200,
      },
      evmVersion: "petersburg",
    },
  },
};
