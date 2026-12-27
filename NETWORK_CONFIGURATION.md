# VexaWallet network and token configuration

This version uses **one operator-selected TRON network per Render backend deployment**. Render environment variables are the source of truth. The client cannot switch the backend to another chain by sending a query parameter. Do not use the legacy multi-profile configuration described in older notes.

## 1. Required application settings

Render supplies `PORT`. Configure these application values on the **VexaWallet-server** web service:

- `NODE_ENV=production`
- `FRONTEND_URL=https://vexawallet.onrender.com` (or the exact deployed Flutter web origin)
- `MONGODB_URI` (your MongoDB connection string)
- `JWT_SECRET` (a randomly generated secret of at least 32 characters)

Do not share or commit `MONGODB_URI`, `JWT_SECRET`, or provider credentials.

## 2. Required single-network settings

Set all of the following to values for the **same** network:

- `TRON_NETWORK`: a label such as `nile` or `mainnet`. This is an identity label, not an endpoint selector.
- `TRON_NETWORK_ENABLED=true`
- `TRON_CHAIN_ID`: the exact chain identifier expected for the selected endpoint.
- `TRON_RPC_URL`: the provider's HTTPS TRON node/RPC base URL.
- `TRON_API_URL`: the provider's HTTPS REST API base URL for account history.
- `TRON_CONTRACT_ADDRESS`: the deployed TRC-20 contract address on that same chain.
- `TRON_TOKEN_DECIMALS`: the contract's actual on-chain decimals, if you want an explicit configured fallback.

The backend rejects missing network identity, disabled network access, missing RPC URL, missing chain ID, invalid URLs, and credential-bearing endpoint URLs. It does not infer chain IDs, contracts, or endpoints.

For TronGrid, use the matching base URL for both RPC and REST when supported by your plan:

| Network | Base URL |
|---|---|
| Mainnet | `https://api.trongrid.io` |
| Nile | `https://nile.trongrid.io` |
| Shasta | `https://api.shasta.trongrid.io` |

Do not add `/v1`, `/wallet`, or `/jsonrpc` to the base URL. The backend constructs the API paths. Confirm the selected chain ID and contract address from the provider/network explorer before enabling the app.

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

Read switches can be set independently. Recommended initial read configuration:

```env
TRON_NATIVE_BALANCE_READ_ENABLED=true
TRON_BALANCE_READ_ENABLED=true
TRON_TOKEN_INFO_ENABLED=true
TRON_ALLOWANCE_ENABLED=true
TRON_TRANSACTION_HISTORY_ENABLED=true
TRON_TRANSACTION_VERIFY_ENABLED=true
TRON_BANDWIDTH_ENABLED=true
TRON_ENERGY_ENABLED=true
TRON_WALLET_CONNECT_ENABLED=false
```

Keep all writes disabled while validating provider reads and test-network transactions:

```env
TRON_WRITES_ENABLED=false
TRON_TRANSFER_ENABLED=false
TRON_TOKEN_WITHDRAW_ENABLED=false
TRON_TRX_TRANSFER_ENABLED=false
TRON_APPROVE_ENABLED=false
TRON_TRANSFER_FROM_ENABLED=false
TRON_MINT_ENABLED=false
TRON_BURN_ENABLED=false
```

A write operation requires the global `TRON_WRITES_ENABLED=true` switch, the matching operation-specific switch, and a locally signed transaction from the registered wallet. TRC-20 contract calls use a source-code default `TRON_FEE_LIMIT` of `70000000` SUN (70 TRX maximum execution-fee cap); set the optional Render `TRON_FEE_LIMIT` variable to override it. This is a cap, not an up-front charge, and the actual network fee depends on execution and available resources. Native TRX transfers use the network's native transaction fee. Enabling an environment switch does not grant contract owner/minter permissions or create token balances. The contract and chain remain authoritative.

Only after live read checks and a successful test-network prepare → local sign → broadcast → transaction lookup → solidified receipt verification should the relevant write switches be enabled. Do not enable mint or burn unless the selected contract supports the configured method and the signer has the required on-chain role.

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
