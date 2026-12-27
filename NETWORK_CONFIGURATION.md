# VexaWallet network and token configuration

This version supports multiple independently configured TRON network profiles in one Render backend deployment. Render environment variables remain the source of truth. The client may request only a profile present in `TRON_NETWORKS_JSON`; unknown or disabled profiles are rejected.

## 1. Required application settings

Render supplies `PORT`. Configure these application values on the **VexaWallet-server** web service:

- `NODE_ENV=production`
- `FRONTEND_URL=https://vexawallet.onrender.com` (or the exact deployed Flutter web origin)
- `MONGODB_URI` (your MongoDB connection string)
- `JWT_SECRET` (a randomly generated secret of at least 32 characters)

Do not share or commit `MONGODB_URI`, `JWT_SECRET`, or provider credentials.

## 2. Network profiles

Set `TRON_NETWORK` to the default profile and configure `TRON_NETWORKS_JSON` as a JSON array. Each profile has its own endpoint, chain identity, contract, and permission map:

```json
[
  {
    "network": "mainnet",
    "displayName": "TRON Mainnet",
    "enabled": true,
    "chainId": "<verified-mainnet-chain-id>",
    "rpcUrl": "https://<mainnet-rpc-host>",
    "apiUrl": "https://<mainnet-rest-host>",
    "historyApiUrl": "https://<mainnet-history-host>",
    "contractAddress": "<mainnet-trc20-contract>",
    "decimals": 6,
    "feeLimit": 70000000,
    "permissions": {
      "TRON_NATIVE_BALANCE_READ_ENABLED": true,
      "TRON_BALANCE_READ_ENABLED": true,
      "TRON_TOKEN_INFO_ENABLED": true,
      "TRON_ALLOWANCE_ENABLED": true,
      "TRON_TRANSACTION_HISTORY_ENABLED": true,
      "TRON_TRANSACTION_VERIFY_ENABLED": true,
      "TRON_TRANSFER_ENABLED": false,
      "TRON_TOKEN_WITHDRAW_ENABLED": false,
      "TRON_TRX_TRANSFER_ENABLED": false,
      "TRON_APPROVE_ENABLED": false,
      "TRON_TRANSFER_FROM_ENABLED": false,
      "TRON_MINT_ENABLED": false,
      "TRON_BURN_ENABLED": false
    }
  },
  {
    "network": "nile",
    "displayName": "Nile Testnet",
    "enabled": true,
    "chainId": "<verified-nile-chain-id>",
    "rpcUrl": "https://<nile-rpc-host>",
    "apiUrl": "https://<nile-rest-host>",
    "contractAddress": "<nile-trc20-contract>",
    "decimals": 6,
    "permissions": {
      "TRON_TRANSFER_ENABLED": true,
      "TRON_TOKEN_WITHDRAW_ENABLED": true,
      "TRON_TRX_TRANSFER_ENABLED": true,
      "TRON_APPROVE_ENABLED": true,
      "TRON_TRANSFER_FROM_ENABLED": true,
      "TRON_MINT_ENABLED": false,
      "TRON_BURN_ENABLED": false
    }
  },
  {
    "network": "shasta",
    "displayName": "Shasta Testnet",
    "enabled": true,
    "chainId": "<verified-shasta-chain-id>",
    "rpcUrl": "https://<shasta-rpc-host>",
    "apiUrl": "https://<shasta-rest-host>",
    "contractAddress": "<shasta-trc20-contract>",
    "decimals": 6,
    "permissions": {}
  }
]
```

Replace every placeholder with the actual endpoint, chain ID, and deployed contract for that network. Do not copy a contract address or chain ID across networks. The service validates HTTPS endpoints and rejects unknown or disabled profile names.

For each profile, secrets can be supplied through network-prefixed Render variables rather than embedded in JSON. Examples: `TRON_MAINNET_API_KEY`, `TRON_MAINNET_API_KEY_HEADER`, `TRON_NILE_HISTORY_API_KEY`. Network-specific variables support both prefix and suffix forms, such as `TRON_MAINNET_TRANSFER_ENABLED` or `TRON_TRANSFER_ENABLED_MAINNET`, and `TRON_MAINNET_API_KEY` or `TRON_API_KEY_MAINNET`. Explicit network-specific Render permission variables take precedence over generic Render permission variables. Generic Render permission variables take precedence over the profile's JSON `permissions` map, which acts as a fallback when no matching environment switch is set.

Legacy single-network configuration remains supported when `TRON_NETWORKS_JSON` is blank. In that mode, the generic `TRON_RPC_URL`, `TRON_CHAIN_ID`, and related settings define the sole profile.

## 3. Provider credentials and transaction history

For TronGrid set:

```env
TRON_API_KEY=<your TronGrid API key>
TRON_API_KEY_HEADER=TRON-PRO-API-KEY
TRON_HISTORY_API_KEY=<same key or a separate history key>
TRON_HISTORY_API_KEY_HEADER=TRON-PRO-API-KEY
```

The API key is the header **value**. The header-name variable contains only the literal header name, not the key or a complete header line. Do not put credentials in URLs.

- `TRON_HISTORY_API_URL` is optional. If set, it overrides `TRON_API_URL` for history requests.
- `TRON_HISTORY_API_KEY` and `TRON_HISTORY_API_KEY_HEADER` are optional when the shared `TRON_API_KEY` and `TRON_API_KEY_HEADER` are valid for the history provider.
- History uses the provider's REST endpoints for native and TRC-20 account transactions. A provider that does not support those endpoints needs a compatible REST history URL.

## 4. Token registry and contract policy

Optional settings:

- `TRON_TOKENS_JSON`: JSON array of additional token contracts on the same selected chain. Each entry can include `contractAddress`, `name`, `symbol`, `decimals`, `priceSource`, `priceNetwork`, `priceEnabled`, and `priceUsd`.
- `TRON_ALLOWED_CONTRACT_ADDRESSES`: comma-separated contract addresses allowed by the contract policy.
- `TRON_CONTRACT_ALLOWLIST_ENABLED=true`: restrict operations to the configured primary contract, registry contracts, and explicit allowlist entries. Leave false only if you intentionally permit users to register arbitrary valid TRC-20 contracts.

The backend checks token decimals against the on-chain `decimals()` method when available. A configured mismatch must be corrected, not ignored.

## 5. Token price display

Choose one pricing mode:

**Operator-configured display value**
```env
TRON_TOKEN_PRICE_ENABLED=true
TRON_TOKEN_PRICE_SOURCE=operator-configured
TRON_TOKEN_PRICE_USD=1
```

This is an operator-entered display valuation only. It is not a market quote, proof of reserves, collateral, redemption, or evidence that the token is worth or can be exchanged for one US dollar.

**Live market price**
```env
TRON_TOKEN_PRICE_ENABLED=true
TRON_TOKEN_PRICE_SOURCE=geckoterminal
TRON_TOKEN_PRICE_NETWORK=<GeckoTerminal network slug for the selected chain>
TRON_TOKEN_PRICE_API_URL=https://api.geckoterminal.com/api/v2/networks/{network}/tokens/{addresses}
```

The application accepts only a USD price associated with the exact requested token contract. If the provider returns no price for that contract, USD valuation remains unavailable. Optional API credentials, if required by the chosen provider, belong in `TRON_TOKEN_PRICE_API_KEY` and `TRON_TOKEN_PRICE_API_KEY_HEADER`.

## 6. Read and write permissions

Read permissions can be set independently in each profile's `permissions` object. The same object contains independent write permissions for each operation. There is **no mandatory global `TRON_WRITES_ENABLED` gate**. For example, enabling `TRON_TRANSFER_ENABLED` on Nile does not enable it on Mainnet.

Each write operation remains disabled unless its matching permission is explicitly true for that profile:

- `TRON_TRANSFER_ENABLED`: TRC-20 transfer
- `TRON_TOKEN_WITHDRAW_ENABLED`: token withdrawal
- `TRON_TRX_TRANSFER_ENABLED`: native TRX transfer
- `TRON_APPROVE_ENABLED`: TRC-20 approval
- `TRON_TRANSFER_FROM_ENABLED`: transferFrom
- `TRON_MINT_ENABLED`: contract mint method
- `TRON_BURN_ENABLED`: contract burn method

The permissions authorize transaction preparation only. The registered wallet must still locally sign the exact prepared transaction, the backend validates the signer and immutable transaction payload, and the contract enforces owner/minter/allowance roles. Enabling a flag cannot create balances or grant contract privileges. Keep mint and burn disabled unless the deployed contract and signer are explicitly authorized. Test signing, broadcast, and solidified receipt verification on a test network before enabling any Mainnet write permission.

TRC-20 calls use the source-code default `TRON_FEE_LIMIT` of `70000000` SUN (70 TRX maximum execution-fee cap); the profile's `feeLimit` value or optional environment override can change it. This is a cap, not an up-front charge. Native TRX transfers use the network's native transaction fee.

## 7. Wallet signing and Flutter API URL

The private key is derived/validated and stored in the Flutter device's secure storage; it must never be sent to the backend. Local signing is the intended path.

- `TRON_DAPP_URL` and `TRON_WALLET_CALLBACK_URL` are required only for the optional external wallet/deep-link flow. They are not required for local signing.
- Keep `TRON_WALLET_CONNECT_ENABLED=false` if you do not want the optional third-party wallet-connect flow.
- Build Flutter with `--dart-define=API_BASE_URL=https://vexawallet-server.onrender.com`. This is a Flutter build-time setting, not a backend Render runtime variable.

## 8. Verification order

1. Confirm `/health` returns HTTP 200 and reports the configured network.
2. Sign in and inspect the authenticated network/capabilities response.
3. Refresh a known wallet's native TRX balance, token metadata, and TRC-20 balance.
4. Verify history with the provider's REST API.
5. On the test network, exercise a wallet-signed transaction and verify its transaction ID and solidified receipt.
6. Only then enable the specific write permissions needed.

A green Render deployment only verifies the service process started. It does not prove provider credentials, chain ID, contract address, history endpoint, or transaction execution are correct.
