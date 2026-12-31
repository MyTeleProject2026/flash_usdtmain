import "dotenv/config";
import { pathToFileURL } from "node:url";
import mongoose from "mongoose";
import TronWeb from "tronweb";
import connectDb from "../config/dbconnection.js";
import OracleObservation from "../models/OracleObservation.js";
import {
  getNetworkConfig, getNetworkEnvValue, getProviderHeaders
} from "../services/tronService.js";
import { getConfiguredTokens } from "../services/tokenRegistry.js";
import { aggregateVerifiedPoolTwaps } from "../services/oracleTwapAggregation.js";
import { verifyUsdtPoolCandidatesOnChain } from "../services/tronPoolVerifier.js";
import { assertTronNetworkIdentity } from "../services/tronChainIdentity.js";

const USDT_MAINNET = "TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t";
const USDT_IDENTITY_ABI = [
  { constant: true, inputs: [], name: "name", outputs: [{ name: "", type: "string" }], stateMutability: "view", type: "function" },
  { constant: true, inputs: [], name: "symbol", outputs: [{ name: "", type: "string" }], stateMutability: "view", type: "function" },
  { constant: true, inputs: [], name: "decimals", outputs: [{ name: "", type: "uint8" }], stateMutability: "view", type: "function" }
];
const ORACLE_ABI = [
  { constant: true, inputs: [], name: "owner", outputs: [{ name: "", type: "address" }], stateMutability: "view", type: "function" },
  { constant: true, inputs: [{ name: "reporter", type: "address" }], name: "reporters", outputs: [{ name: "", type: "bool" }], stateMutability: "view", type: "function" },
  { constant: true, inputs: [], name: "minimumSources", outputs: [{ name: "", type: "uint16" }], stateMutability: "view", type: "function" },
  { constant: true, inputs: [], name: "maxPriceAge", outputs: [{ name: "", type: "uint256" }], stateMutability: "view", type: "function" },
  { constant: true, inputs: [], name: "paused", outputs: [{ name: "", type: "bool" }], stateMutability: "view", type: "function" }
];

const checks = [];
const record = (name, ok, detail) => checks.push({ name, status: ok ? "pass" : "blocked", detail });
const validTronAddress = value => /^T[1-9A-HJ-NP-Za-km-z]{33}$/.test(String(value || "").trim());
const normalizeAddress = (web, value) => web.address.toHex(value).toLowerCase();

async function main() {
  let config;
  let mainnetConfigValid = false;
  let webClient = null;
  let rpcHeaders = {};
  try {
    config = getNetworkConfig();
    const chainId = String(config.chainId || "").trim().toLowerCase();
    mainnetConfigValid = /mainnet/i.test(String(config.networkKind || config.networkClass || config.network)) ||
      String(config.network).toLowerCase() === "tron" ||
      chainId === "728126428" || chainId === "0x2b6653dc";
    record("TRON Mainnet RPC configuration", mainnetConfigValid && Boolean(config.fullHost),
      mainnetConfigValid ? `Configured Mainnet profile resolved: ${config.network}` : `Resolved profile ${config.network} is not identified as TRON Mainnet`);
  } catch (error) {
    record("TRON Mainnet RPC configuration", false, error.message);
  }
  const profileNetwork = config?.network || "mainnet";
  const oracleAddress = String(getNetworkEnvValue("TRON_ORACLE_CONTRACT_ADDRESS", profileNetwork, "")).trim();
  const reporterAddress = String(getNetworkEnvValue("TRON_ORACLE_REPORTER_ADDRESS", profileNetwork, "")).trim();
  const reportingEnabled = String(getNetworkEnvValue("TRON_ORACLE_REPORTING_ENABLED", profileNetwork, "false")).trim().toLowerCase() === "true";
  const walletPublishingEnabled = String(getNetworkEnvValue("TRON_ORACLE_WALLET_PUBLISHING_ENABLED", profileNetwork, "false")).trim().toLowerCase() === "true";
  record("Interactive existing-wallet publication gate", true,
    walletPublishingEnabled ? "Enabled by Render; publication still requires live source, oracle, reporter, wallet-signature and receipt checks" : "Disabled by Render; no interactive publication can be prepared");
  const legacyPublisherPrivateKey = String(getNetworkEnvValue("TRON_ORACLE_REPORTER_PRIVATE_KEY", profileNetwork, "")).trim();
  record("Legacy background publisher signer", !reportingEnabled || Boolean(legacyPublisherPrivateKey),
    reportingEnabled ? (legacyPublisherPrivateKey ? "Legacy cron signer secret is present; value intentionally not displayed" : "Background publication is enabled but its legacy signer secret is missing") : "Background publisher disabled; interactive local wallet signing does not require this secret");
  const factoriesRaw = String(getNetworkEnvValue("TRON_DEX_FACTORY_ADDRESSES_JSON", profileNetwork, "[]"));
  let factories = [];

  try {
    factories = JSON.parse(factoriesRaw);
    if (!Array.isArray(factories)) throw new Error("Expected a JSON array");
    record("Factory configuration JSON", true, `${factories.length} entries configured`);
  } catch (error) {
    record("Factory configuration JSON", false, error.message);
  }

  const mainnetFactories = Array.isArray(factories)
    ? factories.filter(item => ["mainnet", String(profileNetwork).toLowerCase()].includes(String(item?.network || "").toLowerCase()) &&
      validTronAddress(item?.factoryAddress) && typeof item?.dexId === "string" && item.dexId.trim())
    : [];
  const factoryByAddress = new Map();
  for (const item of mainnetFactories) {
    const address = String(item.factoryAddress).trim();
    factoryByAddress.set(address, address);
  }
  const uniqueFactories = [...factoryByAddress.values()];
  const uniqueVenues = new Set(mainnetFactories.map(item => String(item.dexId).trim().toLowerCase()));
  record("Distinct configured Mainnet factories and DEX venues",
    uniqueFactories.length >= 2 && uniqueVenues.size >= 2,
    `${uniqueFactories.length} syntactically valid distinct factory address(es), ${uniqueVenues.size} distinct operator-declared DEX venue identifier(s); bytecode and economic independence require separate review`);

  record("Oracle contract address", validTronAddress(oracleAddress),
    oracleAddress ? "Address format accepted; deployed bytecode will be checked" : "TRON_ORACLE_CONTRACT_ADDRESS is missing");
  record("Reporter address", validTronAddress(reporterAddress),
    reporterAddress ? "Public reporter address configured" : "Set TRON_ORACLE_REPORTER_ADDRESS to the intended signing address");
  record("Reporter signing mode", true,
    "Interactive oracle publication uses the authenticated wallet signer in the client; no reporter private key is required in Render");

  if (config && mainnetConfigValid) {
    try {
      const jsonRpcUrl = [
      getNetworkEnvValue("TRON_JSON_RPC_URL", config.network, ""),
      getNetworkEnvValue("SWIFTNODES_TRON_RPC_URL", config.network, "")
    ].map(value => String(value ?? "").trim()).find(Boolean) || null;
      rpcHeaders = getProviderHeaders(config.network, jsonRpcUrl || config.fullHost);
      const chainIdentity = await assertTronNetworkIdentity({
        network: "mainnet", configuredChainId: config.chainId,
        rpcUrl: config.fullHost, jsonRpcUrl, headers: rpcHeaders
      });
      record("TRON RPC chain identity", true, `Connected to ${chainIdentity.network} (${chainIdentity.chainId})`);
      webClient = new TronWeb({ fullHost: config.fullHost, headers: rpcHeaders });
    } catch (error) {
      record("TRON RPC chain identity", false, error.message);
    }
  } else {
    record("TRON RPC chain identity", false, "A configured TRON Mainnet profile is required for oracle preflight");
  }

  if (config && webClient && validTronAddress(oracleAddress) && validTronAddress(reporterAddress)) {
    try {
      const web = webClient;
      const [oracleCode, usdtCode] = await Promise.all([
        web.trx.getContract(oracleAddress),
        web.trx.getContract(USDT_MAINNET)
      ]);
      const hasCode = value => Boolean(value?.bytecode && !/^0x?0*$/.test(String(value.bytecode)));
      record("Oracle deployed bytecode", hasCode(oracleCode), hasCode(oracleCode) ? "Contract code found on configured Mainnet RPC" : "No deployed bytecode found");
      record("Canonical TRON USDT contract bytecode", hasCode(usdtCode), hasCode(usdtCode) ? "Contract code found at the canonical TRON USDT address" : "USDT contract code could not be verified");
      if (hasCode(usdtCode)) {
        try {
          const usdt = await web.contract(USDT_IDENTITY_ABI, USDT_MAINNET);
          const [name, symbol, decimals] = await Promise.all([
            usdt.name().call(), usdt.symbol().call(), usdt.decimals().call()
          ]);
          const identityMatches = String(name).trim() === "Tether USD" &&
            String(symbol).trim().toUpperCase() === "USDT" && Number(decimals) === 6;
          record("Canonical TRON USDT identity", identityMatches,
            identityMatches ? "Tether USD / USDT / 6 decimals verified" : "Name, symbol, or decimals do not match canonical TRON USDT");
        } catch (error) {
          record("Canonical TRON USDT identity", false, error.message);
        }
      }
      const factoryCodeResults = await Promise.all(uniqueFactories.map(async address => {
        const code = await web.trx.getContract(address).catch(() => null);
        return { address, deployed: hasCode(code) };
      }));
      const deployedFactories = factoryCodeResults.filter(item => item.deployed).length;
      record("Configured DEX factory bytecode", deployedFactories >= 2,
        `${deployedFactories}/${factoryCodeResults.length} configured factory contracts have deployed bytecode`);

      if (hasCode(oracleCode)) {
        const oracle = await web.contract(ORACLE_ABI, oracleAddress);
        const [owner, authorized, minimumSources, maxPriceAge, paused] = await Promise.all([
          oracle.owner().call(),
          oracle.reporters(reporterAddress).call(),
          oracle.minimumSources().call(),
          oracle.maxPriceAge().call(),
          oracle.paused().call()
        ]);
        const sourceCount = Number(minimumSources);
        const maxAge = Number(maxPriceAge);
        const reporterAuthorized = authorized === true || String(authorized).toLowerCase() === "true";
        record("Reporter authorization", reporterAuthorized,
          reporterAuthorized ? "Configured reporter is authorized" : "Configured reporter is not authorized by the oracle owner");
        record("Reporter/owner relationship", validTronAddress(owner),
          web.address.toHex(owner) === web.address.toHex(reporterAddress)
            ? "The existing wallet is both owner and reporter; the contract permits this, and each publication still requires a local wallet signature"
            : "Reporter is distinct from the owner; the owner must authorize this existing wallet address");
        record("Oracle policy", Number.isInteger(sourceCount) && sourceCount >= 2 && sourceCount <= 20 &&
          Number.isSafeInteger(maxAge) && maxAge >= 60 && maxAge <= 86400,
          `minimumSources=${sourceCount}; maxPriceAge=${maxAge}s`);
        record("Oracle pause state", !(paused === true || String(paused).toLowerCase() === "true"),
          paused === true || String(paused).toLowerCase() === "true" ? "Oracle is paused" : "Oracle is not paused");
        record("Oracle owner", validTronAddress(owner), "Owner address returned by deployed contract");
      }
    } catch (error) {
      record("Read-only Mainnet contract checks", false, error.message);
    }
  }

  try {
    await connectDb();
    const observationCount = await OracleObservation.countDocuments({ network: "mainnet" });
    record("MongoDB connectivity", true, `${observationCount} Mainnet oracle observation(s) stored`);
    const tokens = getConfiguredTokens("mainnet");
    record("Configured Mainnet token list", tokens.length > 0,
      `${tokens.length} configured token contract(s); custom user tokens are not included in this count`);

    if (webClient && tokens.length) {
      const block = await webClient.trx.getCurrentBlock();
      const nowSeconds = Math.floor(Number(block?.block_header?.raw_data?.timestamp) / 1000);
      let readyTokenCount = 0;
      let checkedTokenCount = 0;
      const readinessFailures = [];
      for (const token of tokens.slice(0, 25)) {
        try {
          const tokenAddress = String(token.contractAddress || "").trim();
          if (!webClient.isAddress(tokenAddress)) continue;
          const tokenKey = normalizeAddress(webClient, tokenAddress);
          const rows = await OracleObservation.find({
            network: "mainnet", tokenAddress: tokenKey,
            onChainVerified: true, marketSourceCount: { $gte: 1 },
            twapFromPrevious: { $ne: null }
          }).sort({ blockTimestamp: -1 }).limit(100).lean();
          const latestByPool = new Map();
          for (const row of rows) {
            if (!latestByPool.has(row.poolAddress)) latestByPool.set(row.poolAddress, row);
          }
          const aggregate = aggregateVerifiedPoolTwaps({
            observations: [...latestByPool.values()], nowSeconds
          });
          checkedTokenCount++;
          if (!aggregate.eligibleForReporter) {
            readinessFailures.push({ tokenAddress, reason: aggregate.reason });
            continue;
          }
          const rowByPool = new Map(rows.map(row => [row.poolAddress, row]));
          const verification = await verifyUsdtPoolCandidatesOnChain({
            contractAddress: tokenAddress, network: "mainnet", profileNetwork: config.network, tronWeb: webClient,
            candidatePools: aggregate.pools.map(pool => {
              const row = rowByPool.get(pool.poolAddress);
              return {
                poolAddress: pool.poolAddress, dex: row?.dex || "",
                eligible: true, sourceAgreement: Number(row?.marketSourceCount) >= 2,
                marketPriceUsdt: row?.marketPriceUsdt || null
              };
            })
          });
          const freshFactoryByPool = new Map((verification.pools || [])
            .filter(pool => pool.verified && pool.factoryAddress)
            .map(pool => [normalizeAddress(webClient, pool.poolAddress), normalizeAddress(webClient, pool.factoryAddress)]));
          const allPoolsStillVerified = aggregate.pools.every(pool =>
            freshFactoryByPool.get(normalizeAddress(webClient, pool.poolAddress)) ===
            normalizeAddress(webClient, pool.factoryAddress));
          if (allPoolsStillVerified) readyTokenCount++;
          else readinessFailures.push({ tokenAddress, reason: "One or more stored TWAP pools no longer match their configured factory or current reserve-derived price" });
        } catch (error) {
          readinessFailures.push({ tokenAddress: String(token.contractAddress || ""), reason: error.message });
        }
      }
      record("Fresh independent TWAP and pool verification", readyTokenCount > 0,
        `${readyTokenCount} token(s) currently pass fresh multi-factory TWAP and live pool verification; checked ${checkedTokenCount} token(s); ${readinessFailures.length} not ready`);
      if (readinessFailures.length) {
        console.log(JSON.stringify({ event: "oracle_preflight_token_readiness", failures: readinessFailures }));
      }
    } else {
      record("Fresh independent TWAP and pool verification", false,
        "RPC client or configured token list is unavailable; no candidate token could be checked");
    }
  } catch (error) {
    record("MongoDB and token configuration", false, error.message);
  }

  const failed = checks.filter(item => item.status !== "pass");
  console.log(JSON.stringify({
    event: "vexawallet_oracle_preflight",
    mode: "read-only",
    network: "mainnet",
    signingAttempted: false,
    transactionBroadcast: false,
    checks,
    legacyBackgroundPublisherEnabled: reportingEnabled,
    interactiveWalletPublishingEnabled: walletPublishingEnabled,
    readyForReporterDryRun: failed.length === 0 && !reportingEnabled,
    readyForActivation: failed.length === 0,
    readyForPublication: failed.length === 0 && walletPublishingEnabled
  }, null, 2));
  if (failed.length) process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error => {
    console.error("Oracle preflight failed:", error.message);
    process.exitCode = 1;
  }).finally(async () => {
    if (mongoose.connection.readyState !== 0) await mongoose.disconnect();
  });
}
