import test from "node:test";
import assert from "node:assert/strict";
import { assertTronNetworkIdentity, TRON_CHAIN_IDS } from "../src/server/services/tronChainIdentity.js";

function response(result, status = 200) {
  return { ok: status >= 200 && status < 300, status, json: async () => result };
}

test("accepts the official TRON Mainnet chain ID in hexadecimal and decimal config forms", async () => {
  for (const configuredChainId of [TRON_CHAIN_IDS.mainnet.hex, TRON_CHAIN_IDS.mainnet.decimal]) {
    const result = await assertTronNetworkIdentity({
      network: "mainnet", configuredChainId, rpcUrl: "https://api.trongrid.io",
      fetchImpl: async (url, options) => {
        assert.equal(String(url), "https://api.trongrid.io/jsonrpc");
        assert.equal(options.method, "POST");
        assert.equal(JSON.parse(options.body).method, "eth_chainId");
        return response({ jsonrpc: "2.0", id: 1, result: TRON_CHAIN_IDS.mainnet.hex });
      }
    });
    assert.equal(result.chainId, TRON_CHAIN_IDS.mainnet.hex);
  }
});

test("preserves a provider RPC path when appending the JSON-RPC endpoint", async () => {
  const result = await assertTronNetworkIdentity({
    network: "mainnet", configuredChainId: TRON_CHAIN_IDS.mainnet.decimal,
    rpcUrl: "https://rpc.swiftnodes.io/rpc/tron",
    fetchImpl: async url => {
      assert.equal(String(url), "https://rpc.swiftnodes.io/rpc/tron/jsonrpc");
      return response({ result: TRON_CHAIN_IDS.mainnet.hex });
    }
  });
  assert.equal(result.jsonRpcPath, "/rpc/tron/jsonrpc");
});

test("uses an explicit JSON-RPC URL when configured", async () => {
  await assertTronNetworkIdentity({
    network: "mainnet", configuredChainId: TRON_CHAIN_IDS.mainnet.decimal,
    rpcUrl: "https://rpc.swiftnodes.io/rpc/tron",
    jsonRpcUrl: "https://api.trongrid.io/jsonrpc",
    fetchImpl: async url => {
      assert.equal(String(url), "https://api.trongrid.io/jsonrpc");
      return response({ result: TRON_CHAIN_IDS.mainnet.hex });
    }
  });
});

test("accepts legacy TRON Mainnet profile labels", async () => {
  for (const network of ["tron", "tron-mainnet"]) {
    const result = await assertTronNetworkIdentity({
      network, configuredChainId: TRON_CHAIN_IDS.mainnet.decimal, rpcUrl: "https://rpc.example",
      fetchImpl: async () => response({ result: TRON_CHAIN_IDS.mainnet.hex })
    });
    assert.equal(result.chainId, TRON_CHAIN_IDS.mainnet.hex);
  }
});

test("rejects an RPC connected to Nile when Mainnet is configured", async () => {
  await assert.rejects(() => assertTronNetworkIdentity({
    network: "mainnet", configuredChainId: "728126428", rpcUrl: "https://rpc.example",
    fetchImpl: async () => response({ result: TRON_CHAIN_IDS.nile.hex })
  }), /chain mismatch/);
});

test("rejects a configured chain ID that contradicts the requested network", async () => {
  await assert.rejects(() => assertTronNetworkIdentity({
    network: "mainnet", configuredChainId: TRON_CHAIN_IDS.nile.decimal,
    rpcUrl: "https://rpc.example", fetchImpl: async () => response({ result: TRON_CHAIN_IDS.mainnet.hex })
  }), /TRON_CHAIN_ID/);
});

test("fails closed when JSON-RPC chain identity is unavailable", async () => {
  await assert.rejects(() => assertTronNetworkIdentity({
    network: "mainnet", configuredChainId: "728126428", rpcUrl: "https://rpc.example",
    fetchImpl: async () => response({ error: { message: "method not found" } })
  }), /valid eth_chainId/);
});

test("rejects insecure or credential-bearing RPC URLs", async () => {
  for (const rpcUrl of ["http://rpc.example", "https://user:pass@rpc.example", "https://rpc.example/?apiKey=secret"]) {
    await assert.rejects(() => assertTronNetworkIdentity({
      network: "mainnet", configuredChainId: "728126428", rpcUrl,
      fetchImpl: async () => response({ result: TRON_CHAIN_IDS.mainnet.hex })
    }), /must use HTTPS/);
  }
});

test("recognizes the official Nile and Shasta chain IDs", async () => {
  for (const network of ["nile", "shasta"]) {
    const result = await assertTronNetworkIdentity({
      network, configuredChainId: TRON_CHAIN_IDS[network].decimal, rpcUrl: "https://rpc.example",
      fetchImpl: async () => response({ result: TRON_CHAIN_IDS[network].hex })
    });
    assert.equal(result.network, network);
  }
});
