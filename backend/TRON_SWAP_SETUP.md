# VexaWallet TRON token-to-USDT swaps

## Runtime

Backend runtime requires Node.js 22.23.4 or later for the SUN Universal Router SDK.

## Scope and safety

The swap integration uses SUN.io's Universal Router on **TRON Mainnet only**. It converts an imported TRC-20 token to the canonical TRON USDT contract only when SUN.io returns a route with available liquidity. A displayed token price or a quote is not a redemption promise.

The backend never receives a wallet private key. It prepares unsigned transactions; the authenticated wallet signs locally. Broadcast and receipt verification use the existing VexaWallet transaction lifecycle.

## Render environment variables

Leave these disabled until the Mainnet RPC and contract configuration have been independently verified:

```env
TRON_SWAP_QUOTE_API_URL=https://open.sun.io
TRON_SWAP_QUOTES_ENABLED=false
TRON_SWAP_ENABLED=false
TRON_USDT_CONTRACT_ADDRESS=
```

The quote API base URL is required and has no hard-coded fallback. Set `TRON_SWAP_QUOTE_API_URL=https://open.sun.io` and keep it on the official SUN.io host. For read-only quotes, set `TRON_SWAP_QUOTES_ENABLED=true` and set `TRON_USDT_CONTRACT_ADDRESS` to the canonical Mainnet USDT contract:

`TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t`

For transaction preparation, also set `TRON_SWAP_ENABLED=true`, `TRON_WRITES_ENABLED=true`, and a reviewed `TRON_FEE_LIMIT`. The existing `TRON_APPROVE_ENABLED=true` permission is required for the first token-to-Permit2 approval step. Do not enable writes until the wallet and provider are tested with a low-value wallet.

The backend verifies that the selected network is `mainnet` and that the configured RPC's genesis block matches TRON Mainnet before building swap or Permit2 approval transactions.

## API sequence

1. Import/register the input token for the authenticated wallet.
2. Request a quote: `GET /api/token/swap/quote?contractAddress=...&amountRaw=...&slippageBips=50`.
3. If the time-limited Permit2 allowance for the canonical Router is insufficient, prepare it first: `POST /api/token/swap/prepare-permit2-approval` with input `contractAddress`, exact `amountRaw`, and `network=mainnet`. This approval is stored in Permit2 and expires after ten minutes; it does not yet grant Permit2 access to the token contract.
4. Sign locally, broadcast once, and wait for the confirmed receipt. The backend verifies the Permit2 amount and expiration for the canonical Universal Router.
5. If the token's underlying allowance to canonical Permit2 is insufficient, prepare a standard approval using the existing `POST /api/token/prepare/approve` endpoint with:
   - `contractAddress`: input token contract
   - `ownerAddress`: registered wallet
   - `signerAddress`: registered wallet
   - `spenderAddress`: `TTJxU3P8rHycAyFY4kVtGNfmnMH4ezcuM9`
   - `amountRaw`: exact input amount, not unlimited
6. Sign locally, broadcast once, and wait for the confirmed receipt. The backend verifies the actual token allowance. The token approval is deliberately the last authorization step to reduce the window in which Permit2 can access the approved amount.
7. Prepare the swap: `POST /api/token/swap/prepare` with `contractAddress`, exact `amountRaw`, `slippageBips`, and `network=mainnet`.
8. Review the input amount, expected USDT, minimum USDT, route, and deadline. Sign locally, then broadcast through the existing prepared-transaction endpoint.
9. Poll `GET /api/token/transactions/:txID`. A swap is only marked confirmed after a solidified SUCCESS receipt includes a USDT Transfer event to the registered wallet with at least the quoted minimum output.

The route is refreshed server-side when preparing the transaction. The quote's minimum output is encoded into the Universal Router commands; the wallet must not reuse stale unsigned transactions after expiry, account changes, or network changes.

## Important limitations

- Tokens with no available SUN.io route cannot be swapped.
- A quote is time-sensitive and can change before execution.
- Network fees require TRX and depend on energy/bandwidth conditions.
- The first token approval is an on-chain TRC-20 approval to Permit2. The second is an exact, ten-minute Permit2 allowance to the router.
- No mint operation creates USDT or collateral. This integration only swaps tokens for USDT when liquidity exists.
- This integration does not guarantee any fixed $1 redemption value.
