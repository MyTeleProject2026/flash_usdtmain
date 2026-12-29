# VexaWallet TRON Mainnet price-oracle production runbook

This runbook separates read-only validation from actions that sign or broadcast transactions. Oracle deployment, reporter authorization, and publication are intentionally opt-in. A passing software test does not prove that a Mainnet contract or market source is trustworthy.

## Required architecture

- The oracle contract stores a USDT-denominated price with 8 decimal places. It does not hold USDT reserves, make a token redeemable, or guarantee a $1 peg.
- Market discovery must find a direct canonical TRON USDT pool and independent provider corroboration.
- The observer verifies the pool against an operator-configured V2 factory on-chain, then stores cumulative-price observations. A TWAP needs at least 30 minutes of elapsed history.
- The publisher accepts only fresh observations from distinct verified pools and distinct factory contracts. It checks the reporter authorization and deployed oracle policy before calling `updatePrice`.
- The wallet reads a fresh published oracle answer first. A cross-checked market quote or single-provider quote is clearly distinguished and is not described as an on-chain publication.

## Environment variables

Set these in the backend service's protected environment. Use the profile-specific naming convention already supported by `tronService.js` when using a network profile.

- `TRON_ORACLE_CONTRACT_ADDRESS`: deployed VexaPriceOracle contract address on TRON Mainnet.
- `TRON_ORACLE_REPORTER_ADDRESS`: public address of the dedicated reporter account. It must match the private key used by the publisher.
- `TRON_ORACLE_REPORTER_PRIVATE_KEY`: reporter signing key. Store only as a protected secret. Never commit it, paste it into source control, or use the wallet owner's everyday key.
- `TRON_ORACLE_REPORTING_ENABLED=false`: keep false throughout deployment and initial verification. Set true only for an explicitly approved publication activation.
- `TRON_ORACLE_MIN_SOURCES=2` and `TRON_ORACLE_MAX_PRICE_AGE_SECONDS=900`: wallet read-side acceptance policy. These must not be weaker than the deployed contract policy.
- `TRON_ORACLE_FEE_LIMIT=100000000`: publisher transaction fee limit in SUN. Set according to measured Mainnet execution cost and operational limits.
- `TRON_DEX_FACTORY_ADDRESSES_JSON`: JSON array of independently verified Mainnet V2-compatible factory entries, for example `[{"network":"mainnet","dexId":"verified-dex-a","factoryAddress":"T..."}]`. Configure at least two genuinely independent factory contracts. Do not copy an address from a token/pool aggregator without independently verifying the factory bytecode, ownership, pair mapping, and deployment provenance.

The backend also verifies the actual RPC chain using TRON's `eth_chainId` JSON-RPC method before collecting observations or signing a publication. For Mainnet, `TRON_CHAIN_ID` must be `0x2b6653dc` (decimal `728126428`). Set `TRON_JSON_RPC_URL` only when your provider exposes JSON-RPC at a different URL than the default `/jsonrpc` path on the configured RPC host. A profile label or manually entered chain ID is not treated as proof of the connected network.

The deployment environment for TronBox separately requires `TRON_NETWORK`, `TRON_RPC_URL`, `TRON_CHAIN_ID`, `TRON_DEPLOYER_PRIVATE_KEY`, and `TRON_ORACLE_INITIAL_OWNER_ADDRESS`. Keep the deployment key separate from the reporter key. Set `TRON_DEPLOY_PRICE_ORACLE=true` only for an explicitly approved deployment run.

## Safe execution order

1. Run backend tests and Flutter analysis/build. Resolve all failures before touching a chain.
2. Deploy to a dedicated TRON test network using a test-only owner and reporter. Verify ownership, pause behavior, reporter authorization, stale-price rejection, source-count rejection, monotonic observation timestamps, invalidation, and public reads.
3. Review the exact compiled bytecode and constructor arguments. Have an independent reviewer verify the source and deployment transaction.
4. Verify Mainnet RPC chain identity, canonical USDT contract bytecode, at least two independent V2 factories, and direct pool mappings for each candidate token.
5. Deploy Mainnet oracle with a dedicated owner or multisig. Record the contract address and deployment transaction. Verify bytecode and ownership independently.
6. Authorize the dedicated reporter from the owner/multisig account. Verify `reporters(reporterAddress)` on-chain. Set the oracle policy deliberately and leave the contract paused until test observations and controls are reviewed.
7. Configure the Render environment variables. Keep `TRON_ORACLE_REPORTING_ENABLED=false`.
8. Run the read-only preflight: `cd backend && npm run oracle:preflight`. It does not sign or broadcast. It checks RPC contract bytecode, canonical USDT bytecode, reporter authorization, oracle policy, pause state, factory configuration, and MongoDB connectivity. Resolve every blocked check.
9. Run `npm run oracle:observe` repeatedly over at least the configured TWAP window. Confirm two or more fresh, verified pools from distinct factories for each token. A single pool or single factory is not enough.
10. Review the observation logs and provenance. Confirm prices agree with independent market data and that liquidity/volume/transaction thresholds are met.
11. Only after explicit production approval, enable the reporter gate and run `npm run oracle:publish` as a scheduled, single-instance job. Monitor successful receipts, skipped candidates, failures, fees, and stale data.
12. Verify each published answer directly from the deployed contract and through the public wallet endpoint. Confirm the dashboard shows the oracle source and USDT denomination. Confirm no unavailable token has been assigned an invented price.

## Scheduling and operations

Create two separate Render Cron Jobs from the same repository and deployment branch. Set each service's **Root Directory** to `backend` and **Build Command** to `npm ci`.

- Observation collector: **Start Command** `npm run oracle:observe`; schedule every 5 minutes. It uses the backend RPC, MongoDB, market-data providers, and factory configuration. It does not sign or broadcast.
- Oracle publisher: **Start Command** `npm run oracle:publish`; schedule every 5 minutes, but leave `TRON_ORACLE_REPORTING_ENABLED=false` until publication has been explicitly approved. While false, the command exits without signing or broadcasting. When enabled, this job can broadcast real Mainnet transactions and spend the configured reporter's TRX.
- Preflight: run `npm run oracle:preflight` manually from a one-off Render Shell session or controlled operator environment. It is read-only and must pass before activation.

Give both Cron Jobs the same required backend configuration and MongoDB access. Give the publisher the reporter private key only as a protected secret. Configure `TRON_ORACLE_REPORTER_ADDRESS` to the public address derived from that key. The publisher verifies the key/address match, checks the reporter is authorized, rejects a paused oracle, requires a reporter account separate from the oracle owner, checks canonical USDT and configured factory bytecode, and re-verifies each candidate pool against its configured factory and current reserves before publication. Use one publisher Cron Job only. Do not run the publisher as a public HTTP endpoint.

Run observation collection frequently enough to maintain fresh cumulative-price snapshots, for example every 5 minutes, but do not publish until a full valid TWAP window exists. Run publication no more frequently than needed for the contract freshness policy, for example every 5 minutes after the first valid window. Use separate Render Cron Jobs or a single-instance scheduler, not multiple competing reporter instances.

Alert on failed observations, insufficient independent pools, failed receipts, low liquidity, source divergence, stale prices, unexpected reporter/owner changes, and contract pause state. Keep an emergency owner/multisig process to pause the oracle and revoke the reporter. Never automatically publish a fallback fixed price.

## Current activation status

This repository change adds a read-only preflight command. It does not deploy a contract, configure Render secrets, authorize a reporter, schedule jobs, or publish prices. Production activation remains blocked until the operator supplies and independently verifies the deployment addresses and completes the approvals above.
