# VexaWallet: one Render-selected TRON network

This deployment model uses exactly one active TRON network per backend deployment. Render environment variables are the source of truth. The value of `TRON_NETWORK` is only an internal label; it does not select Mainnet, Nile, Shasta, or any other network class.

Do not configure `TRON_NETWORKS_JSON`, `TRON_MAINNET_ENABLED`, `TRON_TESTNET_ENABLED`, `TRON_MAINNET_ONLY_WRITES`, `TRON_TESTNET_ONLY_WRITES`, or network-suffixed endpoint/credential/permission variables. They are not used by this implementation.

## Stage 1 — required network and token settings

Add these generic variables to the VexaWallet backend Web Service in Render. Replace the values marked `<...>` with the values for the one network and provider you actually operate.

| Variable | Value |
|---|---|
| `TRON_NETWORK` | `tron` |
| `TRON_NETWORK_DISPLAY_NAME` | `TRON` |
| `TRON_NETWORK_ENABLED` | `true` |
| `TRON_CHAIN_ID` | `<chain identifier supplied by your RPC/provider>` |
| `TRON_RPC_URL` | `<HTTPS TRON JSON-RPC endpoint>` |
| `TRON_API_URL` | `<HTTPS TRON REST/indexer API base URL>` |
| `TRON_API_KEY` | `<provider API key, or blank if not required>` |
| `TRON_API_KEY_HEADER` | `<provider header name; TRON-PRO-API-KEY for TRON Grid>` |
| `TRON_CONTRACT_ADDRESS` | `TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t` for genuine TRON USDT |
| `TRON_TOKEN_DECIMALS` | `6` for genuine TRON USDT |
| `TRON_TOKENS_JSON` | `[{"contractAddress":"TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t","name":"Tether USD","symbol":"USDT","decimals":6,"priceSource":"coingecko","priceNetwork":"tron","priceEnabled":true}]` |
| `TRON_ALLOWED_CONTRACT_ADDRESSES` | `TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t` |
| `TRON_CONTRACT_ALLOWLIST_ENABLED` | `false` for user-added arbitrary TRC-20 contracts on this testnet deployment |

For this testnet wallet, set `TRON_CONTRACT_ALLOWLIST_ENABLED=false` to let users add any valid deployed TRC-20 contract address on the one Render-selected testnet. The backend still validates the address and requires a usable TRC-20 contract interface before returning metadata or balances. Set the flag to `true` only if you intentionally want to restrict users to the addresses in the operator allowlist/registry. Do not label an unrelated token as USDT.

## Stage 2 — history provider authentication

For TRON Grid, use the documented header name exactly:

| Variable | Value |
|---|---|
| `TRON_HISTORY_API_KEY` | `<TRON Grid API key; may be the same provider key>` |
| `TRON_HISTORY_API_KEY_HEADER` | `TRON-PRO-API-KEY` |

`TRON_API_URL` must be the provider's REST API base URL, not its RPC URL or dashboard URL. HTTP 429 means the provider is rate-limiting requests; valid credentials do not remove provider rate limits.

## Stage 3 — market price

Use this configuration for contract-specific CoinGecko pricing:

| Variable | Value |
|---|---|
| `TRON_TOKEN_PRICE_ENABLED` | `true` |
| `TRON_TOKEN_PRICE_SOURCE` | `geckoterminal` |
| `TRON_TOKEN_PRICE_NETWORK` | `tron` |
| `TRON_TOKEN_PRICE_API_URL` | `https://api.geckoterminal.com/api/v2/simple/networks/{network}/token_price/{addresses}` |
| `TRON_TOKEN_PRICE_API_KEY` | blank (public endpoint) |
| `TRON_TOKEN_PRICE_API_KEY_HEADER` | blank |
| `TRON_TOKEN_PRICE_USD` | blank |

The API URL must contain both literal placeholders `{network}` and `{addresses}`. The application substitutes the configured provider network and the exact token contract address. It does not assign a USDT price to a different contract. GeckoTerminal's public endpoint does not require an API key. Only tokens with supported market data/pools receive a quote; other contracts remain unpriced.

For a manually managed price instead, set `TRON_TOKEN_PRICE_SOURCE=operator-configured`, set `TRON_TOKEN_PRICE_USD` to the operator's price, and do not expect an external market quote. That value is an informational estimate, not a market quote, redemption value, or spendable USD balance.

## Stage 4 — enable reads

Set the following values to `true` to expose the corresponding read capabilities:

```env
TRON_NATIVE_BALANCE_READ_ENABLED=true
TRON_BALANCE_READ_ENABLED=true
TRON_TOKEN_INFO_ENABLED=true
TRON_ALLOWANCE_ENABLED=true
TRON_TRANSACTION_HISTORY_ENABLED=true
TRON_TRANSACTION_VERIFY_ENABLED=true
TRON_BANDWIDTH_ENABLED=true
TRON_ENERGY_ENABLED=true
```

WalletConnect-style third-party connection remains off by default to preserve the local-wallet signing model:

```env
TRON_WALLET_CONNECT_ENABLED=false
```

## Stage 5 — write permissions

Writes are controlled only by one global master switch and the operation-specific switches below. There are no Mainnet-only or testnet-only write gates. Keep writes off until the active chain, contract, balances, and local signing flow have been verified.

```env
TRON_WRITES_ENABLED=false
TRON_TRANSFER_ENABLED=false
TRON_TOKEN_WITHDRAW_ENABLED=false
TRON_TRX_TRANSFER_ENABLED=false
TRON_APPROVE_ENABLED=false
TRON_TRANSFER_FROM_ENABLED=false
TRON_MINT_ENABLED=false
TRON_BURN_ENABLED=false
TRON_FEE_LIMIT=<fee limit in SUN, selected for your contract and provider>
```

After successful read and signing tests, enable only the operations you intend to expose. Setting `TRON_WRITES_ENABLED=true` enables each action unless its individual switch is explicitly set to `false`; omitted action switches inherit the global decision. Set an individual switch to `true` only when you want to override a separate configuration default, and set it to `false` to keep that action blocked. Mint and burn still require the configured contract to implement the corresponding methods and the signing wallet to hold the necessary contract privileges.

The old `TRON_BALANCE_WRITE_ENABLED` and `TRON_NATIVE_BALANCE_WRITE_ENABLED` switches are not required. Token and native transfers use their action-specific switches above.

## Stage 6 — wallet callback settings

```env
TRON_DAPP_URL=https://vexawallet.onrender.com
TRON_WALLET_CALLBACK_URL=https://vexawallet-server.onrender.com/api/token/wallet/callback
TRON_DAPP_NAME=VexaWallet
TRON_MINT_FUNCTION=mint(address,uint256)
TRON_BURN_FUNCTION=burn(uint256)
```

Third-party wallet-connect/deep-link integration is opt-in and remains disabled by default (`TRON_WALLET_CONNECT_ENABLED=false`). VexaWallet's local-wallet signing flow does not require that integration. The callback settings above are needed only if an operator deliberately enables the separate third-party connection flow.

The backend never receives or stores a user's private key for transaction signing. Prepared transactions must be signed by the user's local wallet and are validated before broadcast.

## Before enabling writes

1. Confirm `GET /api/token/network` reports exactly one active network and the expected chain ID.
2. Confirm `GET /api/token/capabilities` reports the expected read permissions.
3. Confirm native TRX and token balances return real on-chain values for a known address.
4. Confirm token metadata and decimals match the deployed contract.
5. Confirm transaction history uses the configured REST endpoint and provider credentials.
6. Confirm the market-price endpoint returns a quote for the exact contract.
7. Test local signing and transaction verification with a small, controlled transaction before enabling other operations.

The repository's `.env.example` contains the same generic variable names. Do not paste provider keys into source files or commit them to Git.


## Flutter API endpoint

The Flutter app has no embedded backend URL fallback. Build it with `--dart-define=API_BASE_URL=https://<your-render-backend-domain>`. Configure `FRONTEND_URL` in Render for the allowed frontend origin. The backend requires `PORT` from its hosting platform and does not fall back to a developer-local port.
