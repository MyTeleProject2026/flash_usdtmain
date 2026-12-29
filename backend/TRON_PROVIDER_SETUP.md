# TRON provider setup for Render

This guide configures the existing VexaWallet backend. It does not change Render values, select a network, or enable transaction permissions.

## 1. Create a TronGrid API key

1. Open the official TronGrid console: https://www.trongrid.io/
2. Sign in or create an account.
3. Open the API key management page and create a backend key.
4. Copy the key directly into Render. Do not commit it to GitHub or paste it into chat.

Official instructions: https://developers.tron.network/reference/select-network

TronGrid requires the HTTP header name `TRON-PRO-API-KEY`. The key is the header value; the header name is not a secret.

## 2. Choose the endpoint for the network you intend to use

Use the matching base URL for BOTH `TRON_RPC_URL` and `TRON_API_URL` when using TronGrid for node calls and indexed history:

| Network | Base URL |
| --- | --- |
| Mainnet | `https://api.trongrid.io` |
| Shasta | `https://api.shasta.trongrid.io` |
| Nile | `https://nile.trongrid.io` |

The application reads one operator-selected network per Render deployment. Set `TRON_NETWORK`, `TRON_CHAIN_ID`, the endpoint variables, token contract registry and permissions to values that all refer to the same chain. The backend does not infer or switch networks from a client query parameter.

Do not append `/v1`, `/wallet`, or `/jsonrpc` to these base URLs in the environment variables; the backend constructs the API paths it needs.

## 3. Render environment variables for TronGrid

Set these on the existing VexaWallet-server service:

```env
TRON_RPC_URL=<matching TronGrid base URL>
TRON_API_URL=<same matching TronGrid base URL>
TRON_API_KEY=<your TronGrid API key>
TRON_API_KEY_HEADER=TRON-PRO-API-KEY
TRON_HISTORY_API_KEY=<your TronGrid API key>
TRON_HISTORY_API_KEY_HEADER=TRON-PRO-API-KEY
```

You may use a separate TronGrid key for history if you prefer. If you do, put that key in `TRON_HISTORY_API_KEY`. Never put a key in the URL.

The backend's history service specifically validates `TRON_HISTORY_API_KEY_HEADER`. Setting that variable to a UUID, key value, or other credential instead of the literal header name causes HTTP 503.

## 4. Chain and token consistency

- `TRON_NETWORK` is the operator's network label.
- `TRON_CHAIN_ID` must identify the same chain as the selected endpoint.
- Every address in `TRON_TOKENS_JSON`, `TRON_CONTRACT_ADDRESS`, and `TRON_ALLOWED_CONTRACT_ADDRESSES` must be deployed on that same chain.
- Use each token contract's actual decimals. Do not assume every token uses six decimals.
- A contract address from one chain will not resolve on another chain.

## 5. Price source is separate from the RPC provider

TronGrid supplies chain data; it does not supply a market price feed. Configure the market-price provider separately using `TRON_TOKEN_PRICE_SOURCE`, `TRON_TOKEN_PRICE_NETWORK`, and `TRON_TOKEN_PRICE_API_URL`.

For an arbitrary token, use the public GeckoTerminal exact-address endpoint by default:

```env
TRON_TOKEN_PRICE_ENABLED=true
TRON_TOKEN_PRICE_SOURCE=geckoterminal
TRON_TOKEN_PRICE_NETWORK=tron
TRON_TOKEN_PRICE_API_URL=https://api.geckoterminal.com/api/v2/simple/networks/{network}/token_price/{addresses}
TRON_TOKEN_PRICE_API_KEY=
TRON_TOKEN_PRICE_API_KEY_HEADER=
```

The URL must retain both literal placeholders. Only display a market quote when the provider response identifies the exact requested contract on the selected network. A USDT reference price must not be substituted for a custom token's price. If no reliable quote exists, keep the price unavailable or use an explicitly operator-configured value with a clear label.

## 6. Safe verification order

1. Save provider values in Render and deploy the existing service.
2. Confirm the backend starts and `/health` is healthy.
3. Sign in to VexaWallet and check the network profile.
4. Refresh native TRX balance, token metadata and a known contract balance.
5. Check history after the history header is corrected.
6. Keep all write permissions disabled until reads work and a wallet-signed transaction has been independently verified.

TronGrid API keys provide access to the API; they do not sign transactions or grant smart-contract permissions. Transaction signing still requires the wallet's private key to remain under the wallet owner's control.

Official TRON network and API references:
- https://developers.tron.network/docs/networks
- https://developers.tron.network/docs/connect-to-the-tron-network
- https://developers.tron.network/docs/api
