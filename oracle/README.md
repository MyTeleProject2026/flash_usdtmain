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

The current reporter computes a deterministic SHA-256 digest (schema v2) over the network, token address, quote currency, TWAP value, accepted pool and factory addresses, explicit DEX venue identities, observation timestamps, TWAP windows, and deviations. Digest generation fails closed unless the provenance contains at least two distinct factory addresses and two distinct venue identities. The venue identifiers are included in the digest so an auditor can reproduce exactly which operator-declared venues were counted. The contract stores this digest as opaque provenance metadata. The digest is not an on-chain proof that the underlying market data is truthful; integrators must obtain the corresponding observation records and independently reproduce the digest.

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

The public market-pools endpoint now also performs a direct read-only verification pass when an operator has configured audited V2-compatible factory contracts in `TRON_DEX_FACTORY_ADDRESSES_JSON`. Each entry must identify its network, factory address, and explicit operator-verified DEX venue identifier, for example `[{"network":"mainnet","factoryAddress":"T...","dexId":"sunswap"}]`. The verifier calls each configured factory's `getPair(token, canonical USDT)`, requires the returned pair address to match the candidate, reads the pair's token0/token1 and reserves, confirms deployed bytecode, reads both token decimals, checks the on-chain USDT reserve floor, and compares the reserve-derived spot price with the corroborated quote. The endpoint reports these checks under `onChainVerification`; it still hard-codes `oracleEligible: false` because a verified pool read is not yet a protected reporter or a manipulation-resistant oracle.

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
- Reporter execution and transaction/retry reconciliation against a deployed Nile oracle, followed by independent security review.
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

This calculator is deliberately not wired into oracleEligible or the reporter yet. It requires two durable, independently timestamped on-chain cumulative observations per verified pool, collected at least 30 minutes apart, plus a policy that rejects stale observations, shallow pools, source overlap, and excessive pool-to-pool deviation. Until persistent observation storage, live TRON pair compatibility checks, and reporter controls are implemented and tested, the public API must continue to return oracleEligible: false.

The Solidity oracle now also rejects token addresses without deployed code, refuses observations that are not strictly newer than the previous update, protects the uint80 round counter from overflow, and treats invalidated/zero-answer records as stale in getPrice.


## Read-only TWAP observation collector

A scheduled backend worker now persists TRON Mainnet V2 cumulative-price observations in MongoDB:

- Model: `backend/src/server/models/OracleObservation.js`.
- Worker: `backend/src/server/jobs/collectOracleObservations.js`.
- Run command from the backend directory: `npm run oracle:observe`.
- Recommended Render Cron schedule: every 10 minutes (`*/10 * * * *`).
- The worker reads the current Mainnet block, discovers eligible direct USDT pools, requires the configured factory to return the exact candidate pair, and reads the pair's cumulative-price accumulator and reserves.
- It stores observations keyed by network, token, pool, and block. When an observation at least 30 minutes older is available, it calculates and stores that pool's V2 cumulative-price TWAP. Observation windows longer than 24 hours are not accepted.
- The worker is read-only with respect to TRON. It does not sign transactions, publish prices, authorize a reporter, or change oracle contract state.
- It scans up to 100 distinct tokens per run from the configured token registry and user-registered Mainnet custom tokens. This limit is deliberate to bound provider and database load.

Before enabling the Render Cron Job, configure a genuine, independently checked V2-compatible Mainnet factory in `TRON_DEX_FACTORY_ADDRESSES_JSON`, ensure the backend's existing MongoDB and TRON Mainnet provider settings work, and confirm that the configured factory ABI is compatible with the selected DEX. A missing or invalid factory configuration produces no verified pool observations.

This worker is an observation-collection milestone, not a completed oracle reporter. A single pool's TWAP is not enough to publish a market price. The remaining work includes independent multi-pool TWAP aggregation, pool/source independence checks, staleness and deviation policy, durable provenance generation, a separately secured reporter signer, and testnet validation. The public API and Solidity oracle must continue to treat all prices as not oracle-published until those controls have been independently tested.


## Multi-pool TWAP aggregation policy

### Market-price API and factory configuration

For TRON, the default `TRON_TOKEN_PRICE_API_URL` is the GeckoTerminal address-based endpoint:

```env
TRON_TOKEN_PRICE_ENABLED=true
TRON_TOKEN_PRICE_SOURCE=geckoterminal
TRON_TOKEN_PRICE_NETWORK=tron
TRON_TOKEN_PRICE_API_URL=https://api.geckoterminal.com/api/v2/simple/networks/{network}/token_price/{addresses}
```

This is not a Tether-operated price API. It requests a quote for the exact token contract address. A token that happens to use the symbol `USDT` must not inherit the canonical Tether contract's quote.

Market-data APIs identify candidate pools; they are not a trusted source of DEX factory addresses. Configure only independently verified V2-compatible factory contracts in `TRON_DEX_FACTORY_ADDRESSES_JSON`. The backend checks factory bytecode and calls `getPair(token, canonical USDT)` directly on the configured TRON RPC. Do not copy a factory address from an aggregator response and treat it as trusted without checking the DEX's official deployment documentation and on-chain contract.

A per-user custom-token fallback such as `fallbackPriceUsdt=1` is an informational 1:1 USDT-per-token assumption. It is shown separately from the market quote, converted using a live USDT/USD reference where available, and never marked as a verified market price or redeemable USDT.

The backend now includes a pure reporter-readiness filter at `backend/src/server/services/oracleTwapAggregation.js`. It accepts only persisted Mainnet observations marked as on-chain verified and carrying two-provider market-data corroboration. It rejects stale/future observations, invalid TWAP windows, duplicate pools, and pools whose TWAP deviates more than the configured median threshold. It requires at least two distinct factory contract addresses, two distinct configured DEX venue identifiers (`dex` / `dexId`), and two surviving pools before returning `eligibleForReporter: true`. A second factory address carrying the same venue identifier does not increase the independent source count. Venue identifiers must be configured by the operator only after independently verifying that the venues have separate control and do not share the same underlying pool/liquidity source; unique strings alone are not proof of independence.

The aggregator returns a median price scaled by 1e18 plus the accepted pool/factory provenance. It deliberately returns `oracleEligible: false`: it is not connected to a signer or the Solidity contract, and two distinct factory addresses do not by themselves prove economic independence. Before publication, a reviewer must validate the venues, factory ownership, pool liquidity/depth, provider overlap, and the reporter's key custody and operational controls. The aggregator now fails closed when venue identity is missing or when multiple factories claim the same configured venue.


## Disabled-by-default protected reporter

A separate reporter worker is now available at `backend/src/server/jobs/publishOraclePrices.js`:

- Command: `npm run oracle:publish` from the backend directory.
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

## Local Oracle contract deployment utility

The backend includes a guarded local deployment command:

```bash
cd backend
npm run oracle:deploy:local
```

Before running it, generate the reproducible compiler artifact from the shared source using the pinned Solidity 0.8.0 compiler:\n\n```bash\ncd token_dev\nnpm install\nnpm run compile:oracle\n```\n\nThis build-only command writes `token_dev/build/contracts/VexaPriceOracle.json`, including the ABI, creation bytecode, deployed bytecode, compiler version, and source SHA-256. It does not connect to TRON or use a wallet. Review the source hash and artifact before deployment. The deployment utility uses this artifact path by default; set `TRON_ORACLE_ARTIFACT_PATH` only when using a different reviewed artifact.

The command reads these values only from the **local deployment shell**:

- `TRON_ORACLE_ARTIFACT_PATH`: optional path to the reviewed compiler artifact; defaults to `../token_dev/build/contracts/VexaPriceOracle.json` when run from `backend`.
- `TRON_ORACLE_DEPLOYER_PRIVATE_KEY`: the existing wallet's private key, supplied from a secure local source. It must never be placed in Render, Git, a shared project file, or chat.
- `TRON_ORACLE_OWNER_ADDRESS`: optional owner address; defaults to the address derived from the local deployer key.
- `TRON_ORACLE_DEPLOY_FEE_LIMIT`: optional maximum deployment fee in SUN; defaults to 1,000,000,000 SUN.
- `TRON_ORACLE_DEPLOY_MIN_BALANCE_SUN`: optional TRX reserve that must remain after funding the deployment; defaults to 10,000,000 SUN.
- `CONFIRM_TRON_ORACLE_DEPLOYMENT=YES`: mandatory second-step confirmation after reviewing the printed network, chain ID, RPC origin, deployer, owner, fee cap, balance and transaction ID.

The script checks the live TRON chain identity, artifact ABI and bytecode, deployer address and balance before building the transaction. It does not sign or broadcast unless the explicit confirmation value is present. After broadcast it waits for a successful transaction receipt, then independently checks deployed bytecode, the owner address, minimum source count, maximum price age and pause state.

This is a local deployment path, not a Render backend setting and not a reporter service. It does **not** require `TRON_ORACLE_REPORTER_PRIVATE_KEY` in Render. It also does not authorize the reporter automatically. After deployment, reporter authorization remains a separate, explicit transaction signed by the existing wallet through VexaWallet.

Adding this utility does not mean the contract has been deployed. No deployment transaction is sent by CI or by this source-code change. Test on Nile first; do not deploy to Mainnet until the contract source, compiler artifact, factory configuration, fee budget and owner address have been independently reviewed.
