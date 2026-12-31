import "dotenv/config";
import { readFile } from "node:fs/promises";
import path from "node:path";
import TronWeb from "tronweb";
import {
  getNetworkConfig, getNetworkEnvValue, getProviderHeaders
} from "../services/tronService.js";
import { assertTronNetworkIdentity } from "../services/tronChainIdentity.js";

const ORACLE_ABI = [
  { constant: true, inputs: [], name: "owner", outputs: [{ name: "", type: "address" }], stateMutability: "view", type: "function" },
  { constant: true, inputs: [], name: "minimumSources", outputs: [{ name: "", type: "uint16" }], stateMutability: "view", type: "function" },
  { constant: true, inputs: [], name: "maxPriceAge", outputs: [{ name: "", type: "uint256" }], stateMutability: "view", type: "function" }
];

function required(value, name) {
  const result = String(value || "").trim();
  if (!result) throw new Error(name + " is required");
  return result;
}

async function main() {
  const config = getNetworkConfig();
  const network = String(config.network || "").trim().toLowerCase();
  const privateKey = required(process.env.TRON_ORACLE_DEPLOYER_PRIVATE_KEY,
    "TRON_ORACLE_DEPLOYER_PRIVATE_KEY (local-only; never put this in Render)");
  const artifactPath = path.resolve(String(process.env.TRON_ORACLE_ARTIFACT_PATH ||
    "../token_dev/build/contracts/VexaPriceOracle.json").trim());
  const artifact = JSON.parse(await readFile(artifactPath, "utf8"));
  const abi = artifact.abi;
  const bytecode = String(artifact.bytecode || artifact.evm?.bytecode?.object || "")
    .replace(/^0x/i, "").trim();
  if ((artifact.contractName && artifact.contractName !== "VexaPriceOracle") ||
      !Array.isArray(abi) || !bytecode || !/^(?:[0-9a-f]{2})+$/i.test(bytecode)) {
    throw new Error("Artifact must contain a valid ABI and non-empty compiled EVM bytecode");
  }
  const constructor = abi.find(item => item?.type === "constructor");
  const requiredFunctions = ["owner", "reporters", "minimumSources", "maxPriceAge", "paused", "setReporter", "updatePrice", "getPrice"];
  const availableFunctions = new Set(abi.filter(item => item?.type === "function").map(item => item.name));
  if (!constructor || constructor.inputs?.length !== 1 || constructor.inputs[0]?.type !== "address" ||
      requiredFunctions.some(name => !availableFunctions.has(name))) {
    throw new Error("Artifact ABI does not match the expected VexaPriceOracle constructor and required functions");
  }
  const headers = getProviderHeaders(network, config.fullHost);
  const jsonRpcUrl = [
    getNetworkEnvValue("TRON_JSON_RPC_URL", network, ""),
    getNetworkEnvValue("SWIFTNODES_TRON_RPC_URL", network, "")
  ].map(value => String(value ?? "").trim()).find(Boolean) || null;
  const identity = await assertTronNetworkIdentity({
    network, configuredChainId: config.chainId, rpcUrl: config.fullHost,
    jsonRpcUrl, headers
  });
  const web = new TronWeb({ fullHost: config.fullHost, headers, privateKey });
  const deployerAddress = web.address.fromPrivateKey(privateKey);
  if (!deployerAddress) throw new Error("Unable to derive the deployment wallet address from the local private key");
  const ownerAddress = String(process.env.TRON_ORACLE_OWNER_ADDRESS || deployerAddress).trim();
  if (!web.isAddress(ownerAddress)) throw new Error("TRON_ORACLE_OWNER_ADDRESS is not a valid TRON address");
  const feeLimit = Number(process.env.TRON_ORACLE_DEPLOY_FEE_LIMIT || "1000000000");
  if (!Number.isSafeInteger(feeLimit) || feeLimit < 1 || feeLimit > 1_000_000_000) {
    throw new Error("TRON_ORACLE_DEPLOY_FEE_LIMIT must be between 1 and 1,000,000,000 SUN");
  }

  const balanceSun = BigInt(await web.trx.getBalance(deployerAddress));
  const minimumReserveSun = BigInt(process.env.TRON_ORACLE_DEPLOY_MIN_BALANCE_SUN || "10000000");
  if (balanceSun <= minimumReserveSun) {
    throw new Error("Deployment wallet needs more TRX than the configured reserve. No transaction was created.");
  }
  const tx = await web.transactionBuilder.createSmartContract({
    abi, bytecode, feeLimit, callValue: 0, userFeePercentage: 100,
    originEnergyLimit: 10_000_000, parameters: [ownerAddress]
  }, deployerAddress);
  if (!tx?.txID || !tx?.raw_data) throw new Error("TRON RPC did not return a complete deployment transaction");

  console.log(JSON.stringify({
    event: "oracle_deployment_confirmation_required",
    network, chainId: identity.chainId, rpcOrigin: identity.endpoint,
    deployerAddress, ownerAddress, feeLimitSun: feeLimit,
    balanceSun: balanceSun.toString(), transactionId: tx.txID,
    warning: "This command will sign and broadcast a contract deployment using the local private key and spend TRX. Review network, owner, artifact and fee limit before continuing."
  }, null, 2));
  if (String(process.env.CONFIRM_TRON_ORACLE_DEPLOYMENT || "") !== "YES") {
    throw new Error("Deployment not broadcast. Set CONFIRM_TRON_ORACLE_DEPLOYMENT=YES after reviewing the displayed details.");
  }

  const signed = await web.trx.sign(tx, privateKey);
  const broadcast = await web.trx.sendRawTransaction(signed);
  if (!broadcast?.result || String(broadcast.txid || broadcast.transaction?.txID || tx.txID).toLowerCase() !== tx.txID.toLowerCase()) {
    throw new Error("TRON node did not accept the expected oracle deployment transaction: " + JSON.stringify(broadcast));
  }
  console.log(JSON.stringify({ event: "oracle_deployment_submitted", network, txID: tx.txID }));

  const deadline = Date.now() + 180_000;
  let receipt = null;
  while (Date.now() < deadline) {
    receipt = await web.trx.getTransactionInfo(tx.txID).catch(() => null);
    if (receipt?.id && String(receipt.id).toLowerCase() === tx.txID.toLowerCase()) break;
    await new Promise(resolve => setTimeout(resolve, 3000));
  }
  if (!receipt?.id || String(receipt.id).toLowerCase() !== tx.txID.toLowerCase()) {
    throw new Error("Deployment was broadcast but is not yet confirmed. Reconcile this transaction ID before retrying: " + tx.txID);
  }
  const receiptStatus = String(receipt.receipt?.result || "").toUpperCase();
  if (receiptStatus !== "SUCCESS") {
    throw new Error("Deployment receipt is not successful (" + (receiptStatus || "unknown") + "). Transaction: " + tx.txID);
  }
  const contractHex = String(receipt.contract_address || "");
  if (!contractHex) throw new Error("Successful deployment receipt did not include a contract address");
  const contractAddress = web.address.fromHex(contractHex);
  const deployed = await web.trx.getContract(contractAddress);
  if (!deployed?.bytecode || /^0x?0*$/.test(String(deployed.bytecode))) {
    throw new Error("Deployment receipt succeeded but deployed bytecode could not be independently read");
  }
  const oracle = await web.contract(ORACLE_ABI, contractAddress);
  const actualOwner = await oracle.owner().call();
  if (web.address.toHex(actualOwner).toLowerCase() !== web.address.toHex(ownerAddress).toLowerCase()) {
    throw new Error("Deployed oracle owner does not match the requested owner address");
  }
  const [minimumSources, maxPriceAge, paused] = await Promise.all([
    oracle.minimumSources().call(), oracle.maxPriceAge().call(), oracle.paused().call()
  ]);
  if (Number(minimumSources) < 2 || Number(maxPriceAge) < 60 ||
      !(paused === false || String(paused).toLowerCase() === "false")) {
    throw new Error("Deployed oracle default source, freshness, or pause policy did not match the expected safe defaults");
  }
  console.log(JSON.stringify({
    event: "oracle_deployment_verified", network, chainId: identity.chainId,
    contractAddress, ownerAddress, txID: tx.txID,
    blockNumber: receipt.blockNumber, feeSun: receipt.fee,
    minimumSources: Number(minimumSources), maxPriceAgeSeconds: Number(maxPriceAge),
    paused: paused === true || String(paused).toLowerCase() === "true", bytecodeVerified: true, ownerVerified: true
  }, null, 2));
}

main().catch(error => {
  console.error("Oracle deployment stopped:", error.message);
  process.exitCode = 1;
});
