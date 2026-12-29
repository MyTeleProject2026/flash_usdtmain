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
