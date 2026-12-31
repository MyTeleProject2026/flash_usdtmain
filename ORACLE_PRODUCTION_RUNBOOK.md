# VexaWallet TRON Mainnet price-oracle production runbook

This runbook separates read-only validation from actions that sign or broadcast transactions. Oracle deployment, reporter authorization, and publication are intentionally opt-in. A passing software test does not prove that a Mainnet contract or market source is trustworthy.

## Required architecture

- The oracle contract stores a USDT-denominated price with 8 decimal places. It does not hold USDT reserves, make a token redeemable, or guarantee a $1 peg.
- Market discovery must find a direct canonical TRON USDT pool and independent provider corroboration.
- The observer verifies the pool against an operator-configured V2 factory on-chain, then stores cumulative-price observations. A TWAP needs at least 30 minutes of elapsed history.
- The interactive publisher prepares only fresh observations from distinct verified pools and distinct factory contracts. The existing wallet signs the prepared transaction locally; the backend never receives its private key.
- The wallet reads a fresh published oracle answer first. A cross-checked market quote or single-provider quote is clearly distinguished and is not described as an on-chain publication.

## Environment variables

Set these in the backend service's protected environment. Use the profile-specific naming convention already supported by `tronService.js` when using a network profile.

- `TRON_ORACLE_CONTRACT_ADDRESS`: deployed VexaPriceOracle contract address on TRON Mainnet.
- `TRON_ORACLE_REPORTER_ADDRESS`: public address of the existing wallet registered in VexaWallet. Copy the existing wallet address into this setting for read-only preflight. This is not a secret and does not require creating another wallet.
- `TRON_ORACLE_REPORTER_PRIVATE_KEY`: not used by interactive wallet publication and should be unset. The private key stays in the user's device secure storage and is used only by the existing local transaction signer.
- `TRON_ORACLE_WALLET_PUBLISHING_ENABLED=false`: keep false during setup. Set true only after the oracle is deployed, the existing wallet is authorized, independent sources pass preflight, and you are ready to expose the dashboard's explicit wallet-signing actions.
- `TRON_ORACLE_REPORTING_ENABLED=false`: keep false. This controls the legacy unattended publisher, which requires a private key in its runtime and is not used by the existing-wallet flow.
- `TRON_ORACLE_MIN_SOURCES=2` and `TRON_ORACLE_MAX_PRICE_AGE_SECONDS=900`: wallet read-side acceptance policy. These must not be weaker than the deployed contract policy.
- `TRON_ORACLE_FEE_LIMIT=100000000`: publisher transaction fee limit in SUN. Set according to measured Mainnet execution cost and operational limits.
- `TRON_DEX_FACTORY_ADDRESSES_JSON`: JSON array of independently verified Mainnet V2-compatible factory entries, for example `[{"network":"mainnet","dexId":"verified-dex-a","factoryAddress":"T..."}]`. Configure at least two genuinely independent factory contracts. Do not copy an address from a token/pool aggregator without independently verifying the factory bytecode, ownership, pair mapping, and deployment provenance.

The backend also verifies the actual RPC chain using TRON's `eth_chainId` JSON-RPC method before collecting observations or signing a publication. For Mainnet, `TRON_CHAIN_ID` must be `0x2b6653dc` (decimal `728126428`). Set `TRON_JSON_RPC_URL` only when your provider exposes JSON-RPC at a different URL than the default `/jsonrpc` path on the configured RPC host. A profile label or manually entered chain ID is not treated as proof of the connected network.

The oracle contract still must be deployed and its reporter mapping must authorize the existing wallet. The same existing wallet can be the oracle owner and reporter because the contract permits its owner to authorize itself. Deployment remains a separate, explicit operation; this wallet-signing feature does not deploy a contract or silently authorize a reporter.

## Safe execution order

1. Run backend tests and Flutter analysis/build. Resolve all failures before touching a chain.
2. Deploy to a dedicated TRON test network using a test-only owner and reporter. Verify ownership, pause behavior, reporter authorization, stale-price rejection, source-count rejection, monotonic observation timestamps, invalidation, and public reads.
3. Review the exact compiled bytecode and constructor arguments. Have an independent reviewer verify the source and deployment transaction.
4. Verify Mainnet RPC chain identity, canonical USDT contract bytecode, at least two independent V2 factories, and direct pool mappings for each candidate token.
5. Deploy Mainnet oracle with a dedicated owner or multisig. Record the contract address and deployment transaction. Verify bytecode and ownership independently.
6. Use the existing wallet address as the reporter. If that wallet is the oracle owner, use the dashboard's **Authorize this existing wallet as reporter** action and approve the locally signed `setReporter(wallet,true)` transaction. If a different owner controls the oracle, that owner must authorize the existing wallet. Verify `reporters(wallet)` on-chain. Set the oracle policy deliberately and leave the contract paused until test observations and controls are reviewed.
7. Configure the Render environment variables. Keep `TRON_ORACLE_REPORTING_ENABLED=false`.
8. Run the read-only preflight: `cd backend && npm run oracle:preflight`. It does not sign or broadcast. It checks RPC contract bytecode, canonical USDT bytecode, reporter authorization, oracle policy, pause state, factory configuration, and MongoDB connectivity. Resolve every blocked check.
9. Run `npm run oracle:observe` repeatedly over at least the configured TWAP window. Confirm two or more fresh, verified pools from distinct factories for each token. A single pool or single factory is not enough.
10. Review the observation logs and provenance. Confirm prices agree with independent market data and that liquidity/volume/transaction thresholds are met.
11. Set `TRON_ORACLE_WALLET_PUBLISHING_ENABLED=true` in Render after all prerequisites pass. In VexaWallet, select the token and use **Publish verified price**. The backend prepares a fresh unsigned Mainnet oracle update; the app signs it locally with the existing wallet; the backend broadcasts the signed transaction and waits for a confirmed receipt. Review the token, price, source count, fee limit, and wallet approval before signing.
12. Verify each published answer directly from the deployed contract and through the public wallet endpoint. Confirm the dashboard shows the oracle source and USDT denomination. Confirm no unavailable token has been assigned an invented price.

## Scheduling and operations

Create one Render Cron Job from the same repository and deployment branch. Set **Root Directory** to `backend`, **Build Command** to `npm ci`, **Start Command** to `npm run oracle:observe`, and schedule it every 5 minutes. It uses the backend RPC, MongoDB, market-data providers, and factory configuration. It does not sign or broadcast.

- Do not schedule `npm run oracle:publish` for the existing-wallet mode. That legacy background job requires a private key in its runtime and is intentionally not used by this flow. Use the authenticated VexaWallet dashboard action for wallet-authorized publication.
- Preflight: run `npm run oracle:preflight` manually from a one-off Render Shell session or controlled operator environment. It is read-only and must pass before activation.
- Do not configure a reporter private key on either the web service or observer Cron Job. The observer only collects evidence and updates request eligibility. The existing wallet must locally sign each publication transaction.

Give the observation Cron Job the required backend configuration and MongoDB access. Do not configure a reporter private key in Render for interactive publication. The wallet address submitting the update must already be authorized by the oracle contract. The app verifies the successful receipt before displaying a published status. The connected wallet pays the TRX transaction fee.

Run observation collection every 5 minutes to maintain cumulative-price snapshots, but do not publish until a full valid TWAP window exists. Publication remains an explicit, locally signed wallet action. Do not run multiple observer instances against the same database without a deliberate concurrency design.

Alert on failed observations, insufficient independent pools, failed receipts, low liquidity, source divergence, stale prices, unexpected reporter/owner changes, and contract pause state. Keep an emergency owner/multisig process to pause the oracle and revoke the reporter. Never automatically publish a fallback fixed price.

## Current activation status

The application accepts authenticated shared requests for token verification and the observer prioritizes those requests. Eligible requests still require an authorized existing wallet to sign a publication transaction locally. This repository change does not deploy a contract, configure Render, authorize the wallet in the contract, or publish prices automatically. The oracle must already be deployed, the existing wallet must be authorized as a reporter, and the account must have enough TRX for the transaction fee. The legacy background publisher remains disabled and is not used by this flow.
