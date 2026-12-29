# Network and token configuration

The backend does not select a particular chain or provider in source code. Render environment variables are the operator-controlled source of truth.

## Configure and select TRON network profiles

For multiple networks, define `TRON_NETWORKS_JSON` as a non-empty JSON array. Every entry needs a unique `network` label and a valid HTTPS `rpcUrl`; labels are operator-defined and are not restricted to Mainnet, Nile, or Shasta. `enabled` defaults to true when omitted; set `enabled: false` to disable a profile explicitly. `chainId` is optional for read-only access and required before transaction preparation. The selected profile is the value of `TRON_NETWORK`, or the explicit `network` supplied to an API request. The backend does not infer or automatically choose a network from separate Mainnet/Nile/Shasta boolean switches.

Each profile can supply its own REST/history URLs, contract address, decimals, fee limit, token pricing settings, and fallback `permissions` map. Per-profile Render variables use names such as `TRON_MAINNET_RPC_URL` and `TRON_NILE_TRANSFER_ENABLED`; the suffix form, such as `TRON_TRANSFER_ENABLED_NILE`, is also supported. Network-specific permission variables take precedence over generic Render variables, which take precedence over the profile JSON permission map.

If `TRON_NETWORKS_JSON` is not set, the backend uses the legacy single-network variables (`TRON_NETWORK`, `TRON_NETWORK_ENABLED`, `TRON_RPC_URL`, `TRON_API_URL`, `TRON_CHAIN_ID`, and `TRON_CONTRACT_ADDRESS`). In this legacy mode, an explicitly configured `TRON_NETWORK_ENABLED=false` disables access; when the flag is omitted but an RPC URL is configured, read-only access is enabled. In multi-profile mode, each profile defaults to enabled unless explicitly disabled; an explicit global or profile-specific false switch still disables it.

Do not reuse a Mainnet token contract on a test network. Keep provider credentials in Render secrets, not in profile JSON or URLs.

## Select an active network profile

Set `TRON_NETWORK` to the profile label that should be active by default. Every profile used by the app must have `enabled: true`. In multi-profile mode, `TRON_NETWORK_ENABLED` is not a global gate; it is only required by legacy single-network mode. If no default `TRON_NETWORK` is set, API operations that do not include an explicit network cannot select a profile reliably.

A profile may contain `rpcUrl`, `apiUrl`, and `historyApiUrl`. The RPC endpoint is used for contract reads and transaction operations. The REST API endpoint is used for native-account fallback reads. The history endpoint must expose the TRON account-history REST routes used by this backend; it can be a different provider from the RPC endpoint. Provider hostnames and profile labels are not hard-coded. Standard wallet read endpoints do not call `eth_chainId` or reject a provider because its reported chain ID differs from the profile label or configured chain ID. The selected provider's actual response determines whether a read succeeds.

Provider credentials are Render environment variables, not profile JSON values or URL query parameters:

- `TRON_API_KEY` and `TRON_API_KEY_HEADER` configure the non-history provider requests.
- `TRON_HISTORY_API_KEY` and `TRON_HISTORY_API_KEY_HEADER` configure the account-history provider.
- Network-specific forms are supported, for example `TRON_MAINNET_API_KEY`, `TRON_MAINNET_HISTORY_API_KEY`, `TRON_MAINNET_API_KEY_HEADER`, and `TRON_MAINNET_HISTORY_API_KEY_HEADER`. The suffix form is also supported, such as `TRON_API_KEY_MAINNET`.
- Existing aliases are also accepted: `TRON_FULL_HOST` and `SWIFTNODES_TRON_RPC_URL` can supply the RPC URL; `TRON_REST_API_URL` and `TRONGRID_API_URL` can supply the REST URL; `SWIFTNODES_TRON_API_KEY` or `SWIFTNODES_API_KEY` can supply the RPC credential, with `SWIFTNODES_TRON_API_KEY_HEADER` or `SWIFTNODES_API_KEY_HEADER` supplying its header name. Profile-prefixed and suffix forms of these aliases are supported.
- When the history endpoint and RPC endpoint use the same hostname, the history request may reuse the generic API key and header if dedicated history values are absent. When they use different hosts, the RPC key and header are not forwarded to the history provider; configure the dedicated history key and header if that provider requires authentication.

Header names are provider-specific. For example, `TRON-PRO-API-KEY` is commonly used with TronGrid, while another provider may require a different header. Set the exact header required by the selected provider in the corresponding Render variable. Do not assume the RPC provider's header is also valid for a separate history provider.

For a separate history provider, set `TRON_HISTORY_API_URL` or the profile's `historyApiUrl` to its HTTPS REST API base URL. Do not point it at an RPC-only URL unless that provider explicitly supports the account-history routes. Use the profile-specific Render environment variable forms for credentials; keep keys in Render secrets rather than URLs or committed files. The profile parser can also read credential properties from the JSON profile, but Render secret variables are preferred.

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

In multi-profile mode, network access is enabled by default unless the selected profile or an explicit Render switch disables it; in legacy single-network mode, an explicitly configured `TRON_NETWORK_ENABLED=false` disables access. Read features are controlled separately by `TRON_BALANCE_READ_ENABLED`, `TRON_NATIVE_BALANCE_READ_ENABLED`, `TRON_ALLOWANCE_ENABLED`, `TRON_TOKEN_INFO_ENABLED`, `TRON_TRANSACTION_HISTORY_ENABLED`, and `TRON_TRANSACTION_VERIFY_ENABLED`.

Transaction preparation is controlled by the matching operation switch (`TRON_TRANSFER_ENABLED`, `TRON_TOKEN_WITHDRAW_ENABLED`, `TRON_TRX_TRANSFER_ENABLED`, `TRON_APPROVE_ENABLED`, `TRON_TRANSFER_FROM_ENABLED`, `TRON_MINT_ENABLED`, or `TRON_BURN_ENABLED`) for the selected profile. There is no mandatory global `TRON_WRITES_ENABLED` gate, and legacy balance-write switches do not gate these operations. An explicit network-specific Render switch takes precedence over a generic Render switch; generic Render switches take precedence over the profile JSON `permissions` fallback. In legacy single-network mode, `TRON_NETWORK_ENABLED=true` is still required. The connected wallet must still sign. Set the correct `TRON_CHAIN_ID` before enabling writes; it is bound to the prepared transaction and must remain unchanged through broadcast. The Mainnet-only oracle observer/publisher has its own stricter RPC identity checks because it can publish public market data. Contract owner/minter roles, balances, allowances, network fees and contract method support remain authoritative.

The authenticated API endpoints `GET /api/token/network`, `GET /api/token/capabilities`, and `GET /api/token/tokens` expose the active network, feature permissions and configured token registry without exposing provider credentials.
