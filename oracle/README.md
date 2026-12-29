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

The pool-discovery service now queries GeckoTerminal and DEX Screener independently. A candidate is accepted only when both providers report the same direct TRON-USDT pair address, prices agree within 5%, and the stricter of the two liquidity, volume, and transaction observations passes policy. A provider failure, missing pair match, stale GeckoTerminal trade, or price disagreement rejects the candidate. This is independent API corroboration, not cryptographic proof: both aggregators may ultimately rely on overlapping upstream indexers, and their pool metadata can be wrong or manipulated. The API therefore continues to report `oracleEligible: false`. Before publication, the reporter must independently verify the pair's factory, token addresses, reserves, and pool implementation directly against TRON Mainnet state, then apply manipulation-resistant weighting and deviation controls.

The public market-pools endpoint now also performs a direct read-only verification pass when an operator has configured audited V2-compatible factory contracts in `TRON_DEX_FACTORY_ADDRESSES_JSON`. Each entry must identify its network and factory address, with an optional DEX identifier, for example `[{"network":"mainnet","factoryAddress":"T...","dexId":"sunswap"}]`. The verifier calls each configured factory's `getPair(token, canonical USDT)`, requires the returned pair address to match the candidate, reads the pair's token0/token1 and reserves, confirms deployed bytecode, reads both token decimals, checks the on-chain USDT reserve floor, and compares the reserve-derived spot price with the corroborated quote. The endpoint reports these checks under `onChainVerification`; it still hard-codes `oracleEligible: false` because a verified pool read is not yet a protected reporter or a manipulation-resistant oracle.

GeckoTerminal's public API is rate-limited and cached. The backend caches pool discovery responses for 60 seconds. The initial pool eligibility policy requires at least USD 10,000 liquidity, USD 1,000 24-hour volume, five 24-hour trades, and a trade observed within 24 hours. These are conservative starting thresholds, not a guarantee against manipulation; review and tune them before Mainnet oracle publication.

## What is not complete yet

- Independent second market-data source and consensus/median aggregation.
- On-chain verification of each pool's factory, pair token addresses and reserves against the selected TRON network.
- A protected reporter service with key custody outside the web app and explicit operational authorization.
- Reporter integration, retry/reconciliation, and monitoring.
- Nile deployment tests, independent security audit, and Mainnet deployment.
- Explorer-specific submissions. A public oracle does not automatically cause TRONSCAN or other explorers to display prices.

## Two-provider discovery behavior

The public market-pools endpoint now includes:
- `sourceCount` and per-provider `providerStatus`.
- A pool candidate only when GeckoTerminal and DEX Screener identify the same pool address and the prices agree within 5%.
- Conservative liquidity, volume, and transaction values based on the lower of the two provider observations.
- Both USD and USDT-denominated candidate prices. The USDT figure is derived from GeckoTerminal's reported USDT/USD mark and is still a provider estimate.
- `oracleEligible: false` unconditionally until direct on-chain pool verification and protected reporter controls are complete.

This is still a market-data candidate service, not a price oracle publication system. Do not change the oracle contract's minimum source setting or authorize a reporter based only on these API responses.


## TWAP calculation foundation

The backend now includes a pure Uniswap-V2-compatible cumulative-price TWAP calculator at backend/src/server/services/v2Twap.js. It handles Q112.112 cumulative prices, uint32 timestamp rollover, uint256 cumulative rollover, token/quote decimal normalization, and strict observation-window bounds. It also provides a median helper for multiple already-verified pool TWAPs.

This calculator is deliberately not wired into oracleEligible or the reporter yet. It requires two durable, independently timestamped on-chain cumulative observations per verified pool, collected at least 30 minutes apart, plus a policy that rejects stale observations, shallow pools, source overlap, and excessive pool-to-pool deviation. Until persistent observation storage, live TRON pair compatibility checks, and reporter controls are implemented and tested, the public API must continue to return oracleEligible: false.

The Solidity oracle now also rejects token addresses without deployed code, refuses observations that are not strictly newer than the previous update, protects the uint80 round counter from overflow, and treats invalidated/zero-answer records as stale in getPrice.
