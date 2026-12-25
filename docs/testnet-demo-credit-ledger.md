# Testnet demo-credit ledger

VexaWallet demo credits are an application-only sandbox ledger. They are not TRON balances, TRC-20 tokens, deposits, redeemable USDT, or spendable funds. The credit endpoints are separate from the on-chain transaction preparation and broadcaster routes; a demo credit cannot satisfy an on-chain balance or allowance check.

## Enable on one testnet profile only

Merge these fields into the existing selected testnet object inside `TRON_NETWORKS_JSON`. Preserve that profile's existing `network`, `rpcUrl`, `apiUrl`, `chainId`, contract allow-list, and other settings. Do not copy these fields into a mainnet profile.

```json
{
  "isTestnet": true,
  "demoCreditsEnabled": true,
  "demoCreditAssets": [
    {
      "symbol": "USDT-DEMO",
      "name": "Testnet USDT demo credits",
      "decimals": 6,
      "maxGrant": "10000",
      "priceId": "tether"
    },
    {
      "symbol": "TRX-DEMO",
      "name": "Testnet TRX demo credits",
      "decimals": 6,
      "maxGrant": "10000",
      "priceId": "tron"
    },
    {
      "symbol": "TOKEN-DEMO",
      "name": "Testnet token demo credits",
      "decimals": 6,
      "maxGrant": "10000"
    }
  ]
}
```

Set these additional Render variables manually:

- `TRON_DEMO_CREDITS_ENABLED=true`
- `TRON_DEMO_PRICE_API_URL=https://api.coingecko.com/api/v3/simple/price?ids=tether,tron&vs_currencies=usd`
- Optionally, `TRON_DEMO_PRICE_API_KEY` and `TRON_DEMO_PRICE_API_KEY_HEADER=x-cg-demo-api-key` if using a CoinGecko Demo API key.

The service does not set a fallback price of $1. It uses the provider's returned USD quote and reports the quote as unavailable if the provider is not configured or reachable. Prices are indicative references only and do not establish redemption value or backing.

## API

Both endpoints require the normal VexaWallet bearer session:

- `GET /api/demo-credits?network=<configured-testnet>`
- `POST /api/demo-credits` with JSON `{"network":"<configured-testnet>","asset":"USDT-DEMO","amount":"25.5","label":"UI testing"}`

A request may include an `Idempotency-Key` header. Replays return the existing ledger entry rather than creating another credit.

## Actual on-chain testnet assets

Actual TRX and TRC-20 balances continue to come only from the selected TRON testnet RPC. To test a token transfer, configure a real testnet token contract in the token registry and allow-list. Minting is possible only if that test contract implements minting and the signing wallet has the contract's required authority. Render flags cannot grant smart-contract privileges. Mainnet operations must remain disabled while this testnet-only validation is in progress.
