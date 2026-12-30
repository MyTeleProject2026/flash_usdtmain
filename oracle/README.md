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

The current reporter computes a deterministic SHA-256 digest (schema v2) over the network, token address, quote currency, TWAP value, accepted pool and factory addresses, explicit DEX venue identities, observation timestamps, TWAP windows, and deviations. Digest generation fails closed unless at least two distinct factory addresses and two distinct venue identities are represented. The contract stores this digest as opaque provenance metadata. The digest is not an on-chain proof that the underlying market data is truthful; integrators must obtain the corresponding observation records and independently reproduce the digest.

## Deployment status

The contract is source code only. It has not been compiled, audited, deployed, verified, or funded. Mainnet deployment and reporter authorization require an explicitly approved TRON signing account and transaction fees. Do not place a wallet seed phrase or private key in the application repository or ordinary application environment.

Before observation collection or publication, the backend verifies the configured RPC's live `eth_chainId` response. TRON Mainnet is `0x2b6653dc` (decimal `728126428`); Nile is `0xcd8690dc`; Shasta is `0x94a9059e`. If a provider exposes JSON-RPC on a non-default URL, configure `TRON_JSON_RPC_URL`. A profile name or configured chain ID alone is not accepted as proof of network identity.

## Integration

Integrators should use the deployed contract address and ABI:
- Call decimals() to read precision (8).
- Call getPrice(token) for the price, timestamp, source count, provenance digest, and stale flag.
- Or call latestRoundData(token) for the aggregator-shaped response.

A positive answer means the oracle has a current reporter-published quote. It does not make the token's price automatically appear in third-party explorers. Explorers must separately index or accept the token's market data.

## Public backend read endpoints

The backend exposes unauthenticated, read-only endpoints for integrators:

- `GET /api/token/market-price/:contractAddress?network=mainnet`
  Returns separate `marketPriceUsd` and `marketPriceUsdt` fields when each is available. `marketPriceUsd` is USD-denominated market-provider data; `marketPriceUsdt` is the USDT-denominated quote. When a fresh VexaPriceOracle answer exists, it is exposed only as `marketPriceUsdt` and is never copied into the USD field. Neither quote guarantees redemption or backing.
- `GET /api/token/market-pools/:contractAddress?network=mainnet`
  Returns direct TRON USDT pool candidates, pool liquidity, 24-hour volume, activity, trade freshness, and a candidate price converted from the pool's USD marks into USDT using the paired USDT quote-token USD mark.

The pool-discovery service queries GeckoTerminal and DEX Screener independently. When both providers report the same direct TRON-USDT pair, prices agree within 5%, and the stricter liquidity, volume, transaction and freshness checks pass, the candidate receives dual-provider corroboration. If GeckoTerminal is unavailable (including HTTP 429), DEX Screener candidates that meet liquidity, volume and activity thresholds are retained without a market USD/USDT quote. These DEX-only candidates are not treated as dual-provider market data: the backend must independently verify the exact factory/pair identity, canonical USDT address, deployed pair bytecode, and live reserves on-chain, then derive the USDT-per-token quote from those reserves. The UI labels that result as cross-verified by the market-discovery source plus on-chain pair state, and does not invent a USD price from USDT parity. Both modes remain ineligible for oracle publication until the reporter's multi-factory TWAP requirements pass.

The public market-pools endpoint performs a direct read-only verification pass using V2-compatible factory contracts in `TRON_DEX_FACTORY_ADDRESSES_JSON`. Factory entries must be explicitly configured in Render; there is no implicit factory fallback for oracle verification. Each entry must identify its network, factory address, and explicit operator-verified DEX venue identifier, for example `[{"network":"mainnet","factoryAddress":"T...","dexId":"verified-venue-a"}]`. Configure at least two distinct factory addresses and two distinct venue identifiers. The identifiers are operator assertions, not cryptographic proof of economic independence; independently verify venue ownership, factory deployment provenance, liquidity sources, and provider overlap. The verifier calls each configured factory's `getPair(token, canonical USDT)`, requires the returned pair address to match the candidate, reads the pair's token0/token1 and reserves, confirms deployed bytecode, reads both token decimals, checks the on-chain USDT reserve floor, and compares the reserve-derived spot price with the corroborated quote. The endpoint reports these checks under `onChainVerification`; it still hard-codes `oracleEligible: false` because a verified pool read is not yet a protected reporter or a manipulation-resistant oracle.

GeckoTerminal's public API is rate-limited and cached. The backend caches pool discovery responses for 60 seconds. The initial pool eligibility policy requires at least USD 10,000 liquidity, USD 1,000 24-hour volume, five 24-hour trades, and a trade observed within 24 hours. These are conservative starting thresholds, not a guarantee against manipulation; review and tune them before Mainnet oracle publication.


## Public on-chain oracle read endpoint

The backend also exposes an unauthenticated, read-only endpoint for the deployed oracle:

- `GET /api/token/oracle-price/:contractAddress?network=mainnet`
- Requires `TRON_ORACLE_CONTRACT_ADDRESS` in the backend's private environment.
- Validates the requested TRC-20 address, restricts reads to TRON Mainnet, checks that the configured oracle address has deployed bytecode, and calls the oracle's `getPrice(token)` view.
- Returns the exact token address, oracle address, USDT-per-token answer formatted from the contract's 8-decimal integer, update timestamp, source count, provenance digest, and explicit availability/staleness flags.
- Returns no price when the on-chain record is missing, invalidated, or stale. It never substitutes a market API estimate or a fixed dollar value.
- The endpoint is a read interface only. It cannot deploy the contract, authorize reporters, sign transactions, or publish prices.

Example response fields: `priceUsdtPerToken`, `answerRaw`, `updatedAt`, `sourceCount`, `sourceDigest`, `oraclePriceAvailable`. A returned on-chain answer is still a reporter-attested observation, not proof of backing or redemption.

## What is not complete yet

- Confirmed operation against audited, genuinely independent Mainnet DEX factories and live market pools.
- Nile deployment and contract-behavior testing with a dedicated test owner/reporter. The current observation collector, pool verifier, and publisher are deliberately Mainnet-only because their quote-token and factory policy is bound to canonical Mainnet USDT; full testnet reporter integration needs a separate Nile USDT/pool fixture and explicit network-aware oracle configuration.
- A live publication/retry reconciliation drill against a deployed oracle, followed by independent contract and economic-security review.
- Dedicated reporter key custody, operational monitoring/alerting, and documented incident response.
- Nile deployment and upgrade/recovery drills, independent contract and economic-security audit, then separately approved Mainnet deployment.
- Explorer-specific integrations. A public oracle does not automatically cause TRONSCAN or other explorers to display prices.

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

The calculator is now used by the persistent observation collector and protected publisher. Observations are collected at least 5 minutes apart; a publishable pool TWAP requires at least a 30-minute window and no more than 24 hours. Aggregation rejects stale observations, duplicate pools, fewer than two distinct configured factory contracts, and excessive pool-to-pool deviation. The public API continues to report `oracleEligible: false` for market discovery and pool verification responses; only a successful on-chain oracle read is described as published.

The Solidity oracle now also rejects token addresses without deployed code, refuses observations that are not strictly newer than the previous update, protects the uint80 round counter from overflow, and treats invalidated/zero-answer records as stale in getPrice.


## Read-only TWAP observation collector

A scheduled backend worker now persists TRON Mainnet V2 cumulative-price observations in MongoDB:

- Model: `backend/src/server/models/OracleObservation.js`.
- Worker: `backend/src/server/jobs/collectOracleObservations.js`.
- Run command from the backend directory: `npm run oracle:observe`.
- Recommended Render Cron schedule: run `npm run oracle:cycle` every 5 minutes (`*/5 * * * *`). The cycle always runs publication after collection, so one token's collection failure does not prevent mature observations for other tokens from being published.
- The worker reads the current Mainnet block, discovers eligible direct USDT pools, requires the configured factory to return the exact candidate pair, and reads the pair's cumulative-price accumulator and reserves.
- It stores observations keyed by network, token, pool, and block. When an observation at least 30 minutes older is available, it calculates and stores that pool's V2 cumulative-price TWAP. Observation windows longer than 24 hours are not accepted.
- The worker is read-only with respect to TRON. It does not sign transactions, publish prices, authorize a reporter, or change oracle contract state.
- It scans all distinct token contracts from the active Render profile's configured token registry, saved custom-token lists, and indexed TRC-20 holdings for registered wallet addresses. Contracts are deduplicated by normalized address and the canonical USDT contract itself is excluded from publication.

Before enabling the Render Cron Job, configure a genuine, independently checked V2-compatible Mainnet factory in `TRON_DEX_FACTORY_ADDRESSES_JSON`, ensure the backend's existing MongoDB and TRON Mainnet provider settings work, and confirm that the configured factory ABI is compatible with the selected DEX. A missing or invalid factory configuration produces no verified pool observations.

This worker is an observation-collection milestone, not a completed oracle reporter. A single pool's TWAP is not enough to publish a market price. The remaining work includes independent multi-pool TWAP aggregation, pool/source independence checks, staleness and deviation policy, durable provenance generation, a separately secured reporter signer, and testnet validation. The public API and Solidity oracle must continue to treat all prices as not oracle-published until those controls have been independently tested.


## Multi-pool TWAP aggregation policy

The backend now includes a pure reporter-readiness filter at `backend/src/server/services/oracleTwapAggregation.js`. It accepts only persisted Mainnet observations marked as on-chain verified and carrying at least one market-discovery source. Dual-provider corroboration is retained when available; during a GeckoTerminal outage, on-chain reserve-derived quotes can be collected from DEX-only candidates. Oracle publication still requires the configured minimum number of distinct factory contracts, fresh TWAPs, and re-verification immediately before signing. It rejects stale/future observations, invalid TWAP windows, duplicate pools, and pools whose TWAP deviates more than the configured median threshold. It requires at least two distinct factory contract addresses and two surviving pools before returning `eligibleForReporter: true`.

The aggregator returns a median price scaled by 1e18 plus the accepted pool/factory provenance. It deliberately returns `oracleEligible: false`: it is not connected to a signer or the Solidity contract, and distinct factory addresses still require protocol ownership, liquidity-depth, and economic-independence review. Before publication, a reviewer must validate the venues, factory ownership, pool liquidity/depth, provider overlap, and the reporter's key custody and operational controls.


## Disabled-by-default protected reporter

A separate reporter worker is now available at `backend/src/server/jobs/publishOraclePrices.js`:

- Command: `npm run oracle:publish` from the backend directory, or use the combined scheduled command `npm run oracle:cycle` to collect observations and then publish every eligible token in one cycle.
- It is disabled unless `TRON_ORACLE_REPORTING_ENABLED=true` is explicitly set.
- It requires a deployed TRON Mainnet oracle address and a dedicated reporter private key supplied only as a backend/Cron secret. Never put the key in Flutter, Git, logs, or a public API.
- Before signing, it checks that the oracle has deployed bytecode, the configured signer is authorized by the contract, the contract's minimum source and freshness policies are valid, and the token has a callable decimals method.
- It reads the latest on-chain price timestamp to avoid replaying an older observation, then converts the 18-decimal TWAP result to the oracle contract's 8-decimal answer units.
- It creates a deterministic SHA-256 provenance digest over the token, quote, TWAP, accepted pools, factory addresses, timestamps and deviations.
- It refuses publication unless the aggregation policy has enough fresh pools and distinct configured factory addresses to meet the deployed contract's minimum source count.

This worker has not been run against a deployed oracle and has not sent a transaction. Keep reporting disabled until the oracle contract has been independently reviewed and deployed, a dedicated low-balance reporter account has been created, its address has been authorized by the contract owner, and the factory/pool independence policy has been reviewed. The private key must be configured only in the Render Cron Job's secret environment, never in the public web service. The worker does not deploy contracts, authorize reporters, or change owner/policy settings.


## TRON deployment path for the oracle contract

The shared Solidity source is imported into TronBox through `token_dev/contracts/VexaPriceOracle.sol`. Its pragma now matches the repository's existing Solidity 0.8.0 compiler configuration.

The new migration `token_dev/migrations/3_deploy_price_oracle.js` is opt-in and does nothing unless `TRON_DEPLOY_PRICE_ORACLE=true`. When enabled, it requires `TRON_ORACLE_INITIAL_OWNER_ADDRESS` and deploys the contract with that address as owner. This is separate from the backend reporter key.

Deployment environment variables belong only in the private deployment environment:
- `TRON_NETWORK`: the selected TRON network name already configured in TronBox.
- `TRON_RPC_URL`: HTTPS RPC endpoint.
- `TRON_CHAIN_ID`: chain identifier already used by the repository's TronBox configuration.
- `TRON_DEPLOYER_PRIVATE_KEY`: deployment wallet key, kept out of Git and the public backend service.
- `TRON_ORACLE_INITIAL_OWNER_ADDRESS`: intended owner address, preferably an appropriately controlled multisig account.
- `TRON_DEPLOY_PRICE_ORACLE=true`: explicit opt-in to the migration.

The existing migration 2 still deploys the separate test token and requires `TRON_INITIAL_SUPPLY` on a fresh migration run. If the project has already run migrations 1 and 2, run only the pending migration 3 using the TronBox version's supported migration range option after verifying the CLI syntax and selected network. Do not run migrations on Mainnet merely to test this path. Validate first on Nile with a dedicated deployment wallet, inspect the resulting contract address and owner, then perform independent review before any Mainnet deployment.

The deployment migration does not authorize a reporter. After deployment, the owner must separately call `setReporter(reporterAddress, true)` for the dedicated backend reporter account. Neither deployment nor reporter authorization is performed automatically by VexaWallet's backend.
