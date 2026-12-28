import test from "node:test";
import assert from "node:assert/strict";
import { getWalletCapabilities } from "../src/server/controllers/tokenController.js";

const envKeys = [
  "TRON_NETWORK","TRON_NETWORK_ENABLED","TRON_NETWORKS_JSON","TRON_CHAIN_ID","TRON_RPC_URL","TRON_API_URL","TRON_HISTORY_API_URL","TRON_FEE_LIMIT",
  "TRON_WRITES_ENABLED","TRON_TRANSFER_ENABLED","TRON_TOKEN_WITHDRAW_ENABLED",
  "TRON_TRX_TRANSFER_ENABLED","TRON_APPROVE_ENABLED","TRON_TRANSFER_FROM_ENABLED",
  "TRON_MINT_ENABLED","TRON_BURN_ENABLED","TRON_BALANCE_READ_ENABLED",
  "TRON_NATIVE_BALANCE_READ_ENABLED","TRON_ALLOWANCE_ENABLED","TRON_TOKEN_INFO_ENABLED",
  "TRON_TRANSACTION_HISTORY_ENABLED","TRON_TRANSACTION_VERIFY_ENABLED",
  "TRON_CONTRACT_ALLOWLIST_ENABLED","TRON_BANDWIDTH_ENABLED","TRON_ENERGY_ENABLED","TRON_TOKEN_PRICE_ENABLED","TRON_TOKEN_PRICE_SOURCE","TRON_TOKEN_PRICE_USD","TRON_TOKEN_PRICE_NETWORK","TRON_TOKEN_PRICE_API_URL","TRON_DAPP_URL","TRON_WALLET_CALLBACK_URL"
];

function response() {
  return {
    statusCode: 200,
    body: null,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; }
  };
}

test("wallet capabilities keep read operations available but reflect explicit write restrictions", async () => {
  const previous = Object.fromEntries(envKeys.map(key => [key, process.env[key]]));
  for (const key of envKeys) delete process.env[key];
  Object.assign(process.env, {
    TRON_NETWORK: "mainnet",
    TRON_NETWORK_ENABLED: "true",
    TRON_CHAIN_ID: "0x2b6653dc",
    TRON_RPC_URL: "https://rpc.mainnet.example",
    TRON_WRITES_ENABLED: "false",
    TRON_TRANSFER_ENABLED: "false",
    TRON_TOKEN_WITHDRAW_ENABLED: "false",
    TRON_TRX_TRANSFER_ENABLED: "false",
    TRON_APPROVE_ENABLED: "false",
    TRON_TRANSFER_FROM_ENABLED: "false",
    TRON_MINT_ENABLED: "false",
    TRON_BURN_ENABLED: "false",
    TRON_BALANCE_READ_ENABLED: "false",
    TRON_NATIVE_BALANCE_READ_ENABLED: "false",
    TRON_ALLOWANCE_ENABLED: "false",
    TRON_TOKEN_INFO_ENABLED: "false",
    TRON_TRANSACTION_HISTORY_ENABLED: "false",
    TRON_TRANSACTION_VERIFY_ENABLED: "false",
    TRON_CONTRACT_ALLOWLIST_ENABLED: "true"
  });
  try {
    const res = response();
    await getWalletCapabilities({ query: {} }, res);
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.configurationReady, true);
    for (const feature of [
      "balanceRead","nativeBalanceRead","allowanceRead","tokenInfoRead","transactionVerify"
    ]) {
      assert.equal(res.body[feature], true, feature + " remains available for reads");
    }
    for (const feature of [
      "writes","tokenWrite","nativeWrite","transfer","tokenWithdraw",
      "trxTransfer","approve","transferFrom","mint","burn"
    ]) {
      assert.equal(res.body[feature], false, feature + " must reflect the explicit disabled write permission");
    }
    assert.equal(res.body.contractAllowlist, false);
    assert.equal(res.body.permissionSource, "wallet-owner-signature-and-on-chain-contract-rules");
  } finally {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});


test("wallet capabilities expose only the explicitly enabled write actions", async () => {
  const previous = Object.fromEntries(envKeys.map(key => [key, process.env[key]]));
  for (const key of envKeys) delete process.env[key];
  Object.assign(process.env, {
    TRON_NETWORK: "mainnet",
    TRON_NETWORK_ENABLED: "true",
    TRON_CHAIN_ID: "0x2b6653dc",
    TRON_RPC_URL: "https://rpc.mainnet.example",
    TRON_TRANSFER_ENABLED: "true",
    TRON_TOKEN_WITHDRAW_ENABLED: "false",
    TRON_TRX_TRANSFER_ENABLED: "true",
    TRON_APPROVE_ENABLED: "true",
    TRON_TRANSFER_FROM_ENABLED: "false",
    TRON_MINT_ENABLED: "true",
    TRON_BURN_ENABLED: "false"
  });
  try {
    const res = response();
    await getWalletCapabilities({ query: {} }, res);
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.writes, true);
    assert.equal(res.body.tokenWrite, true);
    assert.equal(res.body.nativeWrite, true);
    assert.equal(res.body.transfer, true);
    assert.equal(res.body.tokenWithdraw, false);
    assert.equal(res.body.trxTransfer, true);
    assert.equal(res.body.approve, true);
    assert.equal(res.body.transferFrom, false);
    assert.equal(res.body.mint, true);
    assert.equal(res.body.burn, false);
  } finally {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});
