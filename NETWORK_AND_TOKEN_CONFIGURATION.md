# Network and token configuration

The backend does not select a particular chain or provider in source code. Render environment variables are the operator-controlled source of truth.

## Switch standard TRON profiles using booleans

You may leave your current `TRON_NETWORKS_JSON` value in place. Configure `TRON_NETWORK_MAINNET_ENABLED`, `TRON_NETWORK_NILE_ENABLED`, and `TRON_NETWORK_SHASTA_ENABLED`; exactly one must be `true`. The backend automatically chooses that profile and merges it with any existing JSON profile data. You do not need to change `TRON_NETWORK` or edit the JSON when switching among these standard profiles. Keep `TRON_NETWORK_ENABLED=true` and the relevant class gate(s) enabled. Set both class gates true if you want future mainnet/testnet switching to require changing only the three profile booleans.

For example, Nile active: mainnet=false, Nile=true, Shasta=false. To switch to mainnet, set mainnet=true and Nile/Shasta=false. If none or more than one profile switch is true, the backend rejects selection rather than guessing. These switches do not enable transactions; keep `TRON_WRITES_ENABLED` and every operation-specific write flag false unless separately authorized.

Per-profile RPCs use the existing `SWIFTNODES_TRON_RPC_URL`, `SWIFTNODES_TRON_NILE_RPC_URL`, and `SWIFTNODES_TRON_SHASTA_RPC_URL` variables (with the documented dedicated fallback for Nile). Optional `TRON_CHAIN_ID_MAINNET/NILE/SHASTA`, `TRON_API_URL_MAINNET/NILE/SHASTA`, and `TRON_CONTRACT_ADDRESS_MAINNET/NILE/SHASTA` keep chain metadata and contracts isolated. Do not reuse a mainnet token contract on testnet.

## Select an active network profile

Set `TRON_NETWORK_ENABLED=true`, enable the matching `TRON_MAINNET_ENABLED` or `TRON_TESTNET_ENABLED` gate for recognized profiles, and define one or more profiles in `TRON_NETWORKS_JSON`. `TRON_NETWORK` is an optional default profile; users can switch between profiles that are enabled:

```json
[
  {
    "network": "operator-network-a",
    "chainId": "YOUR_CHAIN_ID_A",
    "rpcUrl": "https://YOUR_RPC_PROVIDER_A",
    "apiUrl": "https://YOUR_REST_PROVIDER_A",
    "enabled": true,
    "apiKeyEnv": "TRON_PROVIDER_A_KEY",
    "apiKeyHeader": "TRON-PRO-API-KEY",
    "contractAddress": "YOUR_DEFAULT_TOKEN_CONTRACT_A",
    "feeLimit": 100000000,
    "decimals": 6,
    "priceNetwork": "YOUR_COINGECKO_NETWORK_SLUG"
  },
  {
    "network": "operator-network-b",
    "chainId": "YOUR_CHAIN_ID_B",
    "rpcUrl": "https://YOUR_RPC_PROVIDER_B",
    "apiUrl": "https://YOUR_REST_PROVIDER_B",
    "enabled": true,
    "apiKeyEnv": "TRON_PROVIDER_B_KEY",
    "apiKeyHeader": "TRON-PRO-API-KEY",
    "contractAddress": "YOUR_DEFAULT_TOKEN_CONTRACT_B",
    "feeLimit": 100000000,
    "decimals": 6,
    "priceNetwork": "YOUR_COINGECKO_NETWORK_SLUG"
  }
]
```

The app can select any profile marked `enabled: true` in `TRON_NETWORKS_JSON`; the selected profile is sent with each read and transaction request. `TRON_NETWORK` is the optional default profile used when a user has not selected one. `TRON_NETWORK_ENABLED=true` is the global operator gate; setting it to false disables every profile. A profile with `enabled: false` is unavailable even when the global gate is enabled. Each profile supplies its own RPC URL, REST API URL, chain ID, optional provider-key environment-variable name, default contract, decimals, price-network identifier and fee limit. Provider keys remain separate Render secrets; the JSON stores only environment-variable names. If `TRON_NETWORKS_JSON` is empty, the existing single-network variables (`TRON_RPC_URL`, `TRON_API_URL`, `TRON_CHAIN_ID`, `TRON_CONTRACT_ADDRESS`) remain supported and only the configured `TRON_NETWORK` can be used.

RPC and REST endpoints must use HTTPS. The REST endpoint is required for account history; the RPC endpoint is required for contract reads and transactions.

## Configure multiple token contracts

Set `TRON_TOKENS_JSON` to an array. Each entry may include `network`, `contractAddress`, `name`, `symbol`, `decimals`, `priceSource`, `priceNetwork`, `priceEnabled`, and `priceUsd`.

```json
[
  {
    "network": "operator-network-a",
    "contractAddress": "YOUR_TOKEN_CONTRACT_A",
    "name": "Token A",
    "symbol": "TKA",
    "decimals": 6,
    "priceSource": "coingecko",
    "priceNetwork": "YOUR_COINGECKO_NETWORK_SLUG",
    "priceEnabled": true
  },
  {
    "network": "operator-network-a",
    "contractAddress": "YOUR_TOKEN_CONTRACT_B",
    "name": "Token B",
    "symbol": "TKB",
    "decimals": 18,
    "priceSource": "none",
    "priceEnabled": false
  }
]
```

Decimals are validated against the contract's on-chain `decimals()` value. A mismatch is reported rather than silently formatting a balance incorrectly. If a token is not included in the registry, the user may enter its contract address only when `TRON_CONTRACT_ALLOWLIST_ENABLED=false`; otherwise it must be in the registry or `TRON_ALLOWED_CONTRACT_ADDRESSES`.

## CoinGecko on-chain token prices

For tokens with an active supported market pool, configure:

```env
TRON_TOKEN_PRICE_API_URL=https://api.coingecko.com/api/v3/onchain/simple/networks/{network}/token_price/{addresses}
TRON_TOKEN_PRICE_API_KEY=YOUR_PRIVATE_API_KEY
TRON_TOKEN_PRICE_API_KEY_HEADER=x-cg-pro-api-key
```

Set each token's `priceNetwork` to the network identifier accepted by CoinGecko's on-chain API, or set `TRON_TOKEN_PRICE_NETWORK` globally. The key is optional for plans that allow unauthenticated access; otherwise keep it in Render and never put it in the app. For a Pro key, use the provider's required header name.

A contract without returned market data keeps its real on-chain balance, but its USD valuation is unavailable. The app does not invent a price. The on-chain endpoint returns USD prices by contract address and ignores addresses for which it has no data: https://docs.coingecko.com/demo/reference/onchain-simple-price

## Permissions

Network access requires `TRON_NETWORK_ENABLED=true`. Read features are controlled separately by `TRON_BALANCE_READ_ENABLED`, `TRON_NATIVE_BALANCE_READ_ENABLED`, `TRON_ALLOWANCE_ENABLED`, `TRON_TOKEN_INFO_ENABLED`, `TRON_TRANSACTION_HISTORY_ENABLED`, and `TRON_TRANSACTION_VERIFY_ENABLED`.

Transaction preparation is controlled by the matching operation switch (`TRON_TRANSFER_ENABLED`, `TRON_TOKEN_WITHDRAW_ENABLED`, `TRON_TRX_TRANSFER_ENABLED`, `TRON_APPROVE_ENABLED`, `TRON_TRANSFER_FROM_ENABLED`, `TRON_MINT_ENABLED`, or `TRON_BURN_ENABLED`) for the selected profile. There is no mandatory global `TRON_WRITES_ENABLED` gate, and legacy balance-write switches do not gate these operations. An explicit network-specific Render switch takes precedence over a generic Render switch; generic Render switches take precedence over the profile JSON `permissions` fallback. In legacy single-network mode, `TRON_NETWORK_ENABLED=true` is still required. The connected wallet must still sign. Contract owner/minter roles, balances, allowances, network fees and contract method support remain authoritative.

The authenticated API endpoints `GET /api/token/network`, `GET /api/token/capabilities`, and `GET /api/token/tokens` expose the active network, feature permissions and configured token registry without exposing provider credentials.
