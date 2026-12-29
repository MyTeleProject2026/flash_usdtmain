# VexaWallet public TRON price oracle

This directory contains the first on-chain oracle contract for publishing externally verified TRC-20 prices in USDT.

## Contract behavior

- One price record per exact token contract address.
- Price precision is 8 decimals: 100000000 means 1.0 USDT per token.
- Only explicitly authorized reporter addresses can publish or invalidate prices.
- The owner controls reporters, pause state, maximum observation age, and minimum independent source count.
- Every update emits a PriceUpdated event containing the token, round, price, observation time, source count, and provenance digest.
- getPrice(token) returns the record and an explicit stale flag.
- latestRoundData(token) offers an aggregator-shaped read interface and rejects missing or stale records.

## Security and economic meaning

This contract publishes a reporter-attested market observation. It does not prove that a token is redeemable, backed by USDT, or liquid. Those claims must never be inferred from an oracle quote.

The reporter must independently verify the token address, pool identity, quote-token address, liquidity, trading activity, source independence, price deviation, and observation freshness before calling updatePrice. A token without qualifying markets must not be published.

The source digest should be a keccak256 hash of canonical provenance data containing the network, token address, accepted pool addresses, quote-token addresses, source names, observation timestamps, and validation-policy version. Store the full provenance off-chain in the public API so integrators can audit the digest.

## Deployment status

The contract is source code only. It has not been compiled, audited, deployed, verified, or funded. Mainnet deployment and reporter authorization require an explicitly approved TRON signing account and transaction fees. Do not place a wallet seed phrase or private key in the application repository or ordinary application environment.

## Integration

Integrators should use the deployed contract address and ABI:
- Call decimals() to read precision (8).
- Call getPrice(token) for the price, timestamp, source count, provenance digest, and stale flag.
- Or call latestRoundData(token) for the aggregator-shaped response.

A positive answer means the oracle has a current reporter-published quote. It does not make the token's price automatically appear in third-party explorers. Explorers must separately index or accept the token's market data.

## Public backend read endpoints

The backend exposes unauthenticated, read-only endpoints for integrators:

- `GET /api/token/market-price/:contractAddress?network=mainnet`
  Returns an exact-contract GeckoTerminal market quote when available. The value is USD-denominated provider data, not an oracle publication and not a guarantee of redemption.
- `GET /api/token/market-pools/:contractAddress?network=mainnet`
  Returns direct TRON USDT pool candidates, pool liquidity, 24-hour volume, activity, trade freshness, and a candidate price converted from the pool's USD marks into USDT using the paired USDT quote-token USD mark.

The pool-discovery response currently uses one aggregator (GeckoTerminal), so it reports `sourceCount: 1` and `oracleEligible: false`. It is deliberately not sufficient to call the oracle reporter. Before a price can be published, a second independent source and direct on-chain verification of the pool factory/pair token addresses and reserves must be implemented. A single API provider's pool relationship metadata is discovery evidence, not cryptographic proof of pool identity.

GeckoTerminal's public API is rate-limited and cached. The backend caches pool discovery responses for 60 seconds. The initial pool eligibility policy requires at least USD 10,000 liquidity, USD 1,000 24-hour volume, five 24-hour trades, and a trade observed within 24 hours. These are conservative starting thresholds, not a guarantee against manipulation; review and tune them before Mainnet oracle publication.

## What is not complete yet

- Independent second market-data source and consensus/median aggregation.
- On-chain verification of each pool's factory, pair token addresses and reserves against the selected TRON network.
- A protected reporter service with key custody outside the web app and explicit operational authorization.
- Reporter integration, retry/reconciliation, and monitoring.
- Nile deployment tests, independent security audit, and Mainnet deployment.
- Explorer-specific submissions. A public oracle does not automatically cause TRONSCAN or other explorers to display prices.
