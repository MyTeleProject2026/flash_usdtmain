# Network and token configuration

The backend does not select a particular chain or provider in source code. Render environment variables are the operator-controlled source of truth.

## Configure and select TRON network profiles

For multiple networks, define `TRON_NETWORKS_JSON` as a non-empty JSON array. Every entry must have a unique `network` label, its own `enabled: true` setting, an HTTPS `rpcUrl`, and a `chainId`. The selected profile is the value of `TRON_NETWORK`, or the explicit `network` supplied to an API request. A profile marked `enabled: false` is unavailable. The backend does not infer or automatically choose a network from separate Mainnet/Nile/Shasta boolean switches.

Each profile can supply its own REST/history URLs, contract address, decimals, fee limit, token pricing settings, and fallback `permissions` map. Per-profile Render variables use names such as `TRON_MAINNET_RPC_URL` and `TRON_NILE_TRANSFER_ENABLED`; the suffix form, such as `TRON_TRANSFER_ENABLED_NILE`, is also supported. Network-specific permission variables take precedence over generic Render variables, which take precedence over the profile JSON permission map.

If `TRON_NETWORKS_JSON` is not set, the backend uses the legacy single-network variables (`TRON_NETWORK`, `TRON_NETWORK_ENABLED`, `TRON_RPC_URL`, `TRON_API_URL`, `TRON_CHAIN_ID`, and `TRON_CONTRACT_ADDRESS`). In this legacy mode, `TRON_NETWORK_ENABLED=true` is required. The multi-profile mode instead relies on each profile's `enabled` property and does not use the legacy global network switch.

Do not reuse a Mainnet token contract on a test network. Keep provider credentials in Render secrets, not in profile JSON or URLs.

## Select an active network profile

Set `TRON_NETWORK` to the profile label that should be active by default. Every profile used by the app must have `enabled: true`. In multi-profile mode, `TRON_NETWORK_ENABLED` is not a global gate; it is only required by legacy single-network mode. If no default `TRON_NETWORK` is set, API operations that do not include an explicit network cannot select a profile reliably.

A profile may contain `rpcUrl`, `apiUrl`, and `historyApiUrl`. The RPC endpoint is used for contract reads and transaction operations. The REST API endpoint is used for native-account fallback reads. The history endpoint must expose the TRON account-history REST routes used by this backend; it can be a different provider from the RPC endpoint.

Provider credentials are Render environment variables, not profile JSON values or URL query parameters:

- `TRON_API_KEY` and `TRON_API_KEY_HEADER` configure the non-history provider requests.
- `TRON_HISTORY_API_KEY` and `TRON_HISTORY_API_KEY_HEADER` configure the account-history provider.
- Network-specific forms are supported, for example `TRON_MAINNET_API_KEY`, `TRON_MAINNET_HISTORY_API_KEY`, `TRON_MAINNET_API_KEY_HEADER`, and `TRON_MAINNET_HISTORY_API_KEY_HEADER`. The suffix form is also supported, such as `TRON_API_KEY_MAINNET`.
- When the history endpoint and RPC endpoint use the same hostname, the history request may reuse the generic API key and header if dedicated history values are absent. When they use different hosts, the RPC key and header are not forwarded to the history provider; configure the dedicated history key and header if that provider requires authentication.

Header names are provider-specific. For example, `TRON-PRO-API-KEY` is commonly used with TronGrid, while another provider may require a different header. Set the exact header required by the selected provider in the corresponding Render variable. Do not assume the RPC provider's header is also valid for a separate history provider.

For a separate history provider, set `TRON_HISTORY_API_URL` or the profile's `historyApiUrl` to its HTTPS REST API base URL. Do not point it at an RPC-only URL unless that provider explicitly supports the account-history routes. Keep all API keys in Render secrets and never place them in `TRON_NETWORKS_JSON` or a URL.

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

In multi-profile mode, network access requires the selected profile's `enabled: true`; in legacy single-network mode, `TRON_NETWORK_ENABLED=true` is required. Read features are controlled separately by `TRON_BALANCE_READ_ENABLED`, `TRON_NATIVE_BALANCE_READ_ENABLED`, `TRON_ALLOWANCE_ENABLED`, `TRON_TOKEN_INFO_ENABLED`, `TRON_TRANSACTION_HISTORY_ENABLED`, and `TRON_TRANSACTION_VERIFY_ENABLED`.

Transaction preparation is controlled by the matching operation switch (`TRON_TRANSFER_ENABLED`, `TRON_TOKEN_WITHDRAW_ENABLED`, `TRON_TRX_TRANSFER_ENABLED`, `TRON_APPROVE_ENABLED`, `TRON_TRANSFER_FROM_ENABLED`, `TRON_MINT_ENABLED`, or `TRON_BURN_ENABLED`) for the selected profile. There is no mandatory global `TRON_WRITES_ENABLED` gate, and legacy balance-write switches do not gate these operations. An explicit network-specific Render switch takes precedence over a generic Render switch; generic Render switches take precedence over the profile JSON `permissions` fallback. In legacy single-network mode, `TRON_NETWORK_ENABLED=true` is still required. The connected wallet must still sign. Contract owner/minter roles, balances, allowances, network fees and contract method support remain authoritative.

The authenticated API endpoints `GET /api/token/network`, `GET /api/token/capabilities`, and `GET /api/token/tokens` expose the active network, feature permissions and configured token registry without exposing provider credentials.


## Integrate the separate MOCK-USDT project (Nile testnet only)

The companion repository [MOCK-USDT](https://github.com/MyTeleProject2026/MOCK-USDT) contains a small OpenZeppelin ERC-20-compatible contract intended for TRON testing. Its current `MockUSDT.sol` has these properties:

- Token name: `Tether USD`
- Symbol: `USDT`
- Decimals: `6`
- Constructor mints the supplied initial amount to the deployer.
- It does not currently implement an owner-only `mint` function or a redemption function. The README's claim about arbitrary minting is therefore not accurate for the checked-in Solidity source.
- The contract source does not create a DEX pool, USDT backing, a price oracle, or a right to redeem real Tether.

Because the name and symbol imitate genuine Tether, register this contract in VexaWallet only as an explicitly labelled **mock/test token on Nile**. Never register it as the canonical Mainnet USDT contract, never use the symbol alone to identify real USDT, and never assign it a 1:1 redeemable valuation.

### Safe integration sequence

1. Deploy the mock contract to TRON Nile using the companion repository's `tronbox.js` Nile network configuration. Do not deploy it to Mainnet.
2. Record the deployed contract address from the successful deployment output and verify the contract page and transaction on Nile's TRONSCAN explorer.
3. Add the deployed address to the Nile token registry below. Keep `priceSource` set to `none` and `priceEnabled` set to `false`; the wallet will still read its actual on-chain balance and support standard TRC-20 operations permitted by the selected network.
4. Confirm the active VexaWallet network is the Nile profile before importing or transacting with the mock token. Never copy the Nile address into the Mainnet token registry.
5. Test transfer and receipt verification using Nile test funds only. A successful testnet transfer is not a Mainnet transfer and does not create real USDT value.

Example token registry entry (replace the placeholder only after a successful Nile deployment):

```json
[
  {
    "network": "nile",
    "contractAddress": "YOUR_DEPLOYED_NILE_MOCK_USDT_ADDRESS",
    "name": "Mock USDT (Nile test token)",
    "symbol": "MOCK-USDT",
    "decimals": 6,
    "priceSource": "none",
    "priceEnabled": false
  }
]
```

The display name and symbol above are wallet-side labels; the deployed contract itself still reports `Tether USD` and `USDT`. The wallet should make its mock/test status prominent so users do not confuse it with canonical Tether.

### Companion repository issues to resolve before relying on its test script

- `test.js` reads `FULL_NODE_DEVELOPMENT`, while the documented deployment target is Nile. Set the test RPC explicitly to Nile (or update the script to use a clearly named `FULL_NODE_NILE` variable) before testing a Nile deployment.
- The script requires `TEST_PRIVATE_KEY` but also constructs `ownerWeb` from `OWNER_PRIVATE_KEY` without validating that it exists.
- The script sends a transfer but does not wait for or assert a confirmed receipt, and it contains no assertions for decimals, total supply, balances, or transfer effects.
- `sample-env` contains a dummy private-key-looking value. Do not use it as a credential. Keep real keys in a local ignored `.env` file or wallet signer; never commit them or put them in Render.
- The migration's initial supply argument is expressed in raw six-decimal units. Keep that unit conversion explicit when changing the supply.

The companion repository is a test-token source, not a source of DEX factory addresses or a VexaPriceOracle deployment. It must remain separate from the Mainnet Oracle publication and genuine USDT valuation pipeline.
