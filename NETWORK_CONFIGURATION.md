# Operator-managed network configuration

The backend is TRON/TRC-20-specific. It supports multiple independently configured TRON-compatible network profiles. It does not silently choose a network or supply RPC/API endpoints: Render environment variables are the source of truth.

## Switch standard TRON profiles with Render booleans

You can keep the existing non-empty `TRON_NETWORKS_JSON` value. When any of the following profile switches is configured, the backend merges the standard profiles with the existing JSON profiles and lets the dedicated booleans control the matching profile's enabled state:

- `TRON_NETWORK_MAINNET_ENABLED`
- `TRON_NETWORK_NILE_ENABLED`
- `TRON_NETWORK_SHASTA_ENABLED`

Set **exactly one** of these to `true` and the other two to `false`. The backend automatically selects that profile; you do not need to edit `TRON_NETWORK` or rewrite the JSON array. Zero or multiple selected profiles fail closed. The existing global gate `TRON_NETWORK_ENABLED=true` and the class gate (`TRON_MAINNET_ENABLED=true` and/or `TRON_TESTNET_ENABLED=true`) must also permit the selected profile.

Example Nile selection:

```env
TRON_NETWORK_ENABLED=true
TRON_MAINNET_ENABLED=true
TRON_TESTNET_ENABLED=true
TRON_NETWORK_MAINNET_ENABLED=false
TRON_NETWORK_NILE_ENABLED=true
TRON_NETWORK_SHASTA_ENABLED=false
```

To switch later to mainnet, change only the three profile switches so mainnet is the sole `true` value. Keep all transaction write switches false unless you separately intend to authorize on-chain writes. These profile switches select the network; they do not grant transaction permissions.

Profile endpoint and contract values are resolved from existing JSON first, then dedicated Render variables:
- Mainnet RPC: `SWIFTNODES_TRON_RPC_URL` or `TRON_RPC_URL`
- Nile RPC: `SWIFTNODES_TRON_NILE_RPC_URL` or `TRON_TESTNET_RPC_URL`
- Shasta RPC: `SWIFTNODES_TRON_SHASTA_RPC_URL`
- Testnet history REST APIs must use `TRON_API_URL_NILE` or `TRON_API_URL_SHASTA`; the mainnet `TRON_API_URL` is not reused for testnets.
- Optional per-profile metadata: `TRON_CHAIN_ID_<PROFILE>`, `TRON_API_URL_<PROFILE>`, and `TRON_CONTRACT_ADDRESS_<PROFILE>` (replace `<PROFILE>` with `MAINNET`, `NILE`, or `SHASTA`).

For safety, a profile without its own contract address does not inherit a different network's generic contract address unless it is the currently configured legacy `TRON_NETWORK`. Configure and verify the correct testnet token contract before expecting token balances on Nile or Shasta.

## Required Render variables

- `TRON_NETWORKS_JSON`: JSON array of network profiles.
- `TRON_NETWORK`: optional default profile name; clients may request another enabled profile using the network query/body field.
- `TRON_NETWORK_ENABLED=true`: global master switch. A profile must also have `enabled: true` (or omit enabled).
- `TRON_MAINNET_ENABLED=true` and/or `TRON_TESTNET_ENABLED=true`: explicit gates for recognized mainnet and testnet profiles. Both default to disabled when absent. Custom profile names must still pass the global and profile-level gates.
- `JWT_SECRET`, `MONGODB_URI`, `FRONTEND_URL`: application settings.
- Provider credentials belong in Render secret variables, never in JSON literals.

Each profile requires `network`, `chainId`, and `rpcUrl`; chain IDs are never guessed or synthesized from a network name. Supply `chainId` in each JSON profile or the matching Render variable (`TRON_CHAIN_ID_MAINNET`, `TRON_CHAIN_ID_NILE`, `TRON_CHAIN_ID_SHASTA`, or generic `TRON_CHAIN_ID` for the legacy selected profile). A profile also supports optional `displayName` (or `label`), optional `networkType` (`mainnet`, `testnet`, `production`, or `devnet`), `apiUrl`, `apiUrl`, `enabled`, `apiKeyEnv`, `apiKeyHeader`, `contractAddress`, `allowedContractAddresses`, `decimals`, `feeLimit`, and price metadata. The profile-specific `rpcUrl` takes precedence over legacy global/provider RPC variables. A legacy `permissions` object may remain in existing JSON, but it is ignored for authorization: only Render environment variables can grant or deny application capabilities. The Flutter app discovers the profile list at runtime and displays operator labels; it does not require network names to be compiled into the app.

Example shape (replace all placeholder values with operator-verified values):

```json
[
  {
    "network": "operator-network-one",
    "chainId": "OPERATOR_CHAIN_ID_ONE",
    "rpcUrl": "https://RPC_HOST_ONE",
    "apiUrl": "https://REST_API_HOST_ONE",
    "enabled": true,
    "apiKeyEnv": "TRON_PROVIDER_ONE_API_KEY",
    "apiKeyHeader": "TRON-PRO-API-KEY",
    "contractAddress": "VERIFIED_TOKEN_CONTRACT_ONE",
    "allowedContractAddresses": ["VERIFIED_TOKEN_CONTRACT_ONE", "ANOTHER_VERIFIED_CONTRACT_ONE"],
    "decimals": 6,
    "feeLimit": 100000000,
    "priceNetwork": "PROVIDER_NETWORK_SLUG_ONE",
    "permissions": {
      "TRON_BALANCE_READ_ENABLED": true,
      "TRON_TRANSACTION_HISTORY_ENABLED": true,
      "TRON_WRITES_ENABLED": true,
      "TRON_BALANCE_WRITE_ENABLED": true,
      "TRON_TRANSFER_ENABLED": true,
      "TRON_APPROVE_ENABLED": true,
      "TRON_TRANSFER_FROM_ENABLED": true,
      "TRON_BURN_ENABLED": false,
      "TRON_MINT_ENABLED": false
    }
  },
  {
    "network": "operator-network-two",
    "chainId": "OPERATOR_CHAIN_ID_TWO",
    "rpcUrl": "https://RPC_HOST_TWO",
    "apiUrl": "https://REST_API_HOST_TWO",
    "enabled": false,
    "apiKeyEnv": "TRON_PROVIDER_TWO_API_KEY",
    "apiKeyHeader": "TRON-PRO-API-KEY",
    "contractAddress": "VERIFIED_TOKEN_CONTRACT_TWO",
    "allowedContractAddresses": ["VERIFIED_TOKEN_CONTRACT_TWO"],
    "decimals": 6,
    "feeLimit": 100000000,
    "permissions": {
      "TRON_BALANCE_READ_ENABLED": true,
      "TRON_WRITES_ENABLED": false
    }
  }
]
```

The example names and addresses are placeholders, not usable network endpoints or contracts. Do not copy them as actual settings.

## Render variables consumed by the application

The backend resolves the active profile at request time from Render's environment. The Flutter app calls authenticated backend endpoints for the selected network and capabilities; it does not read Render variables directly and it must never receive provider secrets.

For each standard profile, these variables are recognized:

| Setting | Mainnet | Nile | Shasta |
|---|---|---|---|
| Enable profile | `TRON_NETWORK_MAINNET_ENABLED` | `TRON_NETWORK_NILE_ENABLED` | `TRON_NETWORK_SHASTA_ENABLED` |
| Chain ID | `TRON_CHAIN_ID_MAINNET` | `TRON_CHAIN_ID_NILE` | `TRON_CHAIN_ID_SHASTA` |
| RPC URL | `SWIFTNODES_TRON_RPC_URL` or `TRON_RPC_URL` for the legacy default | `SWIFTNODES_TRON_NILE_RPC_URL` or `TRON_TESTNET_RPC_URL` for the legacy default | `SWIFTNODES_TRON_SHASTA_RPC_URL` |
| REST/history URL | `TRON_API_URL_MAINNET` or legacy `TRON_API_URL` | `TRON_API_URL_NILE` | `TRON_API_URL_SHASTA` |
| Token contract | `TRON_CONTRACT_ADDRESS_MAINNET` | `TRON_CONTRACT_ADDRESS_NILE` | `TRON_CONTRACT_ADDRESS_SHASTA` |
| Token decimals | `TRON_TOKEN_DECIMALS_MAINNET` | `TRON_TOKEN_DECIMALS_NILE` | `TRON_TOKEN_DECIMALS_SHASTA` |
| Fee limit | `TRON_FEE_LIMIT_MAINNET` | `TRON_FEE_LIMIT_NILE` | `TRON_FEE_LIMIT_SHASTA` |
| History API key | `TRON_HISTORY_API_KEY_MAINNET` | `TRON_HISTORY_API_KEY_NILE` | `TRON_HISTORY_API_KEY_SHASTA` |
| History API key header | `TRON_HISTORY_API_KEY_HEADER_MAINNET` | `TRON_HISTORY_API_KEY_HEADER_NILE` | `TRON_HISTORY_API_KEY_HEADER_SHASTA` |
| Price source | `TRON_TOKEN_PRICE_SOURCE_MAINNET` | `TRON_TOKEN_PRICE_SOURCE_NILE` | `TRON_TOKEN_PRICE_SOURCE_SHASTA` |
| Operator price | `TRON_TOKEN_PRICE_USD_MAINNET` | `TRON_TOKEN_PRICE_USD_NILE` | `TRON_TOKEN_PRICE_USD_SHASTA` |
| Price-provider network slug | `TRON_TOKEN_PRICE_NETWORK_MAINNET` | `TRON_TOKEN_PRICE_NETWORK_NILE` | `TRON_TOKEN_PRICE_NETWORK_SHASTA` |

The generic legacy variables (`TRON_RPC_URL`, `TRON_API_URL`, `TRON_CHAIN_ID`, `TRON_CONTRACT_ADDRESS`, `TRON_TOKEN_DECIMALS`, `TRON_FEE_LIMIT`, `TRON_HISTORY_API_KEY`, and generic price variables) are only used as fallback for the network named by `TRON_NETWORK`. They are not silently reused as a different selected profile's contract, history endpoint, decimals, or price.

The shared `SWIFTNODES_API_KEY` is sent only to the SwiftNodes RPC host in the `x-api-key` header. History API credentials are sent only to the selected history endpoint. Generic `TRON_API_KEY`, `TRON-PRO-API-KEY`, and `TRONGRID_API_KEY` remain supported as provider compatibility fallbacks. Never put a key in an endpoint URL or in `TRON_NETWORKS_JSON`.

The backend network and capabilities responses expose only safe metadata and readiness indicators (for example, selected network, chain ID, provider hostname, and whether an RPC/history endpoint or token contract is configured). They do not return API keys, private keys, or full credential-bearing URLs.

## Render-authoritative permissions and restrictions

**Render environment variables are the sole permission authority.** The Flutter app receives a safe capability snapshot for display, but cannot grant itself access. Existing `permissions` values inside `TRON_NETWORKS_JSON` are ignored by the backend for authorization. A stale client selection, modified request, or visible UI button cannot bypass these server-side checks.

A network-scoped Render variable takes precedence over its generic counterpart. Use the suffix `_MAINNET`, `_NILE`, `_SHASTA`, or the uppercase custom profile name with punctuation replaced by underscores. Examples:
- `TRON_BALANCE_READ_ENABLED_NILE=true`
- `TRON_TRANSFER_ENABLED_NILE=false`
- `TRON_TRANSACTION_HISTORY_ENABLED_MAINNET=false`

For ordinary feature permissions (including read capabilities and operation-specific switches), the scoped variable overrides the generic Render variable. If both are absent, the capability is disabled. Invalid boolean text is also treated as disabled. The global network master (`TRON_NETWORK_ENABLED`), global write master (`TRON_WRITES_ENABLED`), token/native write-class gates (`TRON_BALANCE_WRITE_ENABLED` and `TRON_NATIVE_BALANCE_WRITE_ENABLED`), and mainnet/testnet class gates are non-bypassable: their generic switch must be `true`, and a scoped `false` can further disable that profile. A scoped `true` cannot bypass a generic master set to `false`. Write restrictions are fail-closed in the opposite direction: either a generic or scoped `TRON_TESTNET_ONLY_WRITES` / `TRON_MAINNET_ONLY_WRITES` set to `true` applies the restriction.

The same suffix convention applies to network-specific contract allowlists and function/provider settings where supported, including `TRON_ALLOWED_CONTRACT_ADDRESSES_NILE`, `TRON_MINT_FUNCTION_NILE`, `TRON_BURN_FUNCTION_NILE`, `TRON_TOKEN_PRICE_API_URL_NILE`, `TRON_TOKEN_PRICE_API_KEY_NILE`, `TRON_TOKEN_PRICE_API_KEY_HEADER_NILE`, `TRON_DAPP_URL_NILE`, and `TRON_WALLET_CALLBACK_URL_NILE`. Use the corresponding `_MAINNET`, `_SHASTA`, or custom-profile suffix as appropriate. Secrets remain in Render and are never returned to the client.

Supported Render switches:
- Reads: `TRON_BALANCE_READ_ENABLED`, `TRON_NATIVE_BALANCE_READ_ENABLED`, `TRON_ALLOWANCE_ENABLED`, `TRON_TOKEN_INFO_ENABLED` (token metadata and registry), `TRON_TRANSACTION_HISTORY_ENABLED` (chain and saved transaction history), `TRON_TRANSACTION_VERIFY_ENABLED`, `TRON_WALLET_CONNECT_ENABLED`, `TRON_BANDWIDTH_ENABLED`, `TRON_ENERGY_ENABLED`.
- Global write master: `TRON_WRITES_ENABLED`.
- Token/native write class gates: `TRON_BALANCE_WRITE_ENABLED`, `TRON_NATIVE_BALANCE_WRITE_ENABLED`.
- Operations: `TRON_TRANSFER_ENABLED`, `TRON_TOKEN_WITHDRAW_ENABLED`, `TRON_TRX_TRANSFER_ENABLED`, `TRON_APPROVE_ENABLED`, `TRON_TRANSFER_FROM_ENABLED`, `TRON_MINT_ENABLED`, `TRON_BURN_ENABLED`.
- Contract policy: `TRON_CONTRACT_ALLOWLIST_ENABLED`.

A token write is permitted only when all of these are true: the global `TRON_WRITES_ENABLED`, `TRON_BALANCE_WRITE_ENABLED`, and the exact operation switch. A native TRX transfer requires `TRON_WRITES_ENABLED`, `TRON_NATIVE_BALANCE_WRITE_ENABLED`, and `TRON_TRX_TRANSFER_ENABLED`. The same checks are repeated at preparation, signing, and broadcast, so changing Render permissions after preparation prevents a later step from proceeding. The wallet owner must still sign each transaction locally; Render permission is not a substitute for user authorization.

`TRON_TESTNET_ONLY_WRITES=true` restricts writes to profiles identified as testnets; `TRON_MAINNET_ONLY_WRITES=true` restricts writes to profiles identified as mainnets. Do not enable both. Network profile enable switches, network-class gates, global network gate, feature permissions, and write restrictions are separate controls. Enabling a network does not enable reads or writes. Enabling a read does not enable writes.

Contract allowlisting is a separate restriction. Keep `TRON_CONTRACT_ALLOWLIST_ENABLED=true` and configure the selected profile's contract address, `allowedContractAddresses`, or a network-matched token registry entry. Provider readiness (RPC, history API, contract, fee limit) is reported separately from permission status. No API key, private key, or credential-bearing URL is sent to Flutter.

## Token registry

`TRON_TOKENS_JSON` is a JSON array. Each entry supports `network`, `contractAddress`, `name`, `symbol`, `decimals`, `priceSource`, `priceNetwork`, `priceEnabled`, and `priceUsd`. Use a separate entry for each contract on each profile. Decimals are checked against the contract's on-chain value when available. A token symbol/name in configuration is display metadata, not proof of issuer identity.

## Operational notes

- RPC and REST API URLs must be HTTPS. The RPC URL is used for chain reads and transaction construction; the REST API URL is used for account history.
- Use `apiKeyEnv` to name a separate Render secret containing that profile's provider API key. Never place secret values in `TRON_NETWORKS_JSON`.
- Keep `TRON_CONTRACT_ALLOWLIST_ENABLED=true` unless you intentionally want to allow arbitrary token contracts. Profile allowlists and token registry entries are network-scoped.
- The API's selected network is explicit in responses and prepared transactions. Always submit the same network when checking balances, preparing, signing, broadcasting, and verifying.
- These profiles cover TRON-compatible networks only. Other blockchain families need separate adapters and transaction/signature verification implementations.
- Test-network assets can be used for actual transactions on their configured chain, but their balances are not redeemable USDT and must not be presented as spendable dollar value.
