# VexaSwap AMM (independent TRON contracts)

VexaSwap is a VexaWallet-owned, permissionless constant-product AMM with its own factory, liquidity pools, and router. The Solidity source is isolated in this directory; it does not replace, regenerate, or modify the existing `token_dev` contracts or checked-in artifacts.

## Contract model

- `VexaSwapFactory` creates one pool for each unordered pair of TRC-20 contract addresses.
- `VexaSwapPool` holds the actual two token reserves, issues transferable LP shares, supports liquidity deposits/withdrawals, and executes exact-input swaps.
- The pool uses the constant-product formula with a 0.30% fee retained in pool reserves.
- Token approvals are exact amounts to the pool contract. The wallet signs locally.
- Anyone can create a pool, add liquidity, withdraw their own LP shares, and swap. Deposits are ratio-adjusted against existing reserves to avoid silently donating an imbalanced excess amount.
- The VexaWallet Flutter screen exposes pool discovery, permission-gated pool creation, exact token approvals for liquidity deposits, and LP-share withdrawal. Backend confirmation checks the factory/pool state after a solidified receipt.
- There is no owner function to mint assets, edit reserves, set an exchange rate, or withdraw user deposits.

## Redemption and pricing

The executable spot price is derived from pool reserves. A token can be swapped to TRON USDT only when a pool containing that token and the canonical USDT contract has enough USDT liquidity. A custom token's displayed operator valuation is not a redemption promise. The UI must distinguish (1) an external market quote, (2) an AMM pool spot price, (3) the estimated output after fees/price impact, and (4) actual USDT received after a successful on-chain receipt.

This version includes direct token-pair pools and a router for paths of up to four pool hops. Each hop must have an existing pool with sufficient reserves. TWAP/oracle protection, protocol-fee accounting, and a formal independent security audit are not included. Do not enable mainnet swaps until the bytecode has been compiled with the pinned TRON-compatible toolchain, tested on a TRON test network, independently reviewed, and deployed. The source is not evidence of a deployed or audited exchange.

## Important token compatibility limits

A contract address being syntactically valid does not make its token safe or transferable. Tokens with transfer restrictions, rebasing, malicious callbacks, blacklist rules, or non-standard behavior may not work. Fee-on-transfer and rebasing tokens are not guaranteed to be compatible. Their transfer behavior can make an off-chain quote differ from execution; use only tokens whose transfer semantics have been reviewed. Output transfers that deliver less than the requested minimum are rejected. Users must inspect the token contract and pool liquidity before trading.

## Deployment isolation

Use a separate TronBox project/configuration and separate deployment address records for VexaSwap. Never overwrite `token_dev/contracts/FlashUSDT.sol`, existing `token_dev/build/contracts` artifacts, or existing Mainnet token configuration as part of deploying VexaSwap. Never place deployer keys in source control.

## Separate build and deployment

This directory pins TronBox 4.13.0 and compiles with the TRON-supported Solidity 0.8.31 compiler. Use Node.js 24. The dedicated GitHub Actions workflow compiles these contracts using a dummy compile-only key and never runs migrations.

For a private deployment, set `TRON_NETWORK`, `TRON_RPC_URL`, `TRON_CHAIN_ID`, `TRON_DEPLOYER_PRIVATE_KEY`, and `TRON_FEE_LIMIT` in a secure deployment environment. Run `npm install`, then `npm run compile` and `npm run migrate` from this directory. Record the deployed factory and router addresses securely. Do not reuse the test compile key or place deployer keys in source control. Deployment is not performed by CI.
