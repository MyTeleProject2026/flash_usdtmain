# VexaWallet engineering milestones

All work stays on the existing `main` branch and preserves the current app architecture and five bottom-navigation tabs.

| Milestone | Scope implemented | Automated verification | Live verification still required |
|---|---|---|---|
| 1. Encrypted wallet backup and recovery | AES-256-GCM encryption, PBKDF2-SHA256 key derivation, authenticated per-user cloud backup save/read/delete endpoints, restore into local secure storage | Flutter backup encrypt/decrypt round-trip and tamper/invalid-input tests; backend backup controller ownership and payload validation tests | Run a real authenticated save → MongoDB read → restore cycle against the configured Render database |
| 2. Wallet authorization | Bind wallet signing to the prepared transaction hash, account, signer address, configured network and chain ID; reject expired, multi-contract, wrong-owner and mismatched operation requests | Node tests for authorization acceptance and rejection cases | Complete a wallet approval/rejection callback test with the configured wallet and test network |
| 3. Transaction confirmation | Verify transactions through the configured TRON node; only solidified SUCCESS receipts become confirmed; unknown receipt data remains pending and explicit execution errors fail | Node tests for SUCCESS, pending/unknown and failure receipt classification | Submit an authorized test-network transaction and verify its solidified receipt and persisted status |
| 4. Network configuration | Network, chain ID, RPC/API endpoints, contract allow-list and operation enable flags remain Render environment controlled; no source-code pinning to testnet or mainnet | Node tests for network enable/disable, HTTPS RPC, chain ID and invalid configuration | Verify the live Render environment against the intended test-network endpoint and contract |
| 5. Frontend tabs and operation interfaces | Five bottom tabs: Home, Tools, Allowance, Backup and History. Home includes wallet connection, live token/TRX/resource panels, recent activity, refresh and shortcuts to all wallet actions. Tools opens separate Send, Transfer, Transfer From, Approve, Mint, Burn, TRX transfer and TRC-20 Withdraw forms. Allowance, Backup and History retain their own working controls. | Flutter analysis and widget tests pass on latest `main`; operation-screen tests cover every operation form. | Complete end-to-end mobile wallet interaction and confirm the UI against the configured live network and contract. |
| 6. Spend preflight and balance safety | Before wallet signing, token sends/transfers/withdrawals/burns check the selected network's raw token balance; TRX transfers check native balance; Transfer From checks both owner balance and the connected spender's on-chain allowance. Integer base units are compared to avoid floating-point errors. | Latest-main Flutter analysis/tests and backend source verification pass. | The contract and network remain authoritative; a balance can change between preflight and execution, so verify the resulting transaction receipt. |

| 7. Simulation removal | Removed the simulation-balance API route and controller, removed the dashboard simulation loader/state, and removed simulation settings from the backend environment example. The wallet UI reads balances from the selected TRON network only. | Latest-main backend source verification passed. | Confirm the new backend deployment is Live before relying on the route removal in the hosted service. |
| 8. CI and deployment verification | GitHub Actions runs Flutter analysis/tests and backend source verification on the existing `main` branch. Latest verified commit: `756d9150d7ec9e4cf353b0e3a9fb78baa51d38f3`. | Main Branch Build and Source Verification: passed. Flutter CI: passed. | Render backend deployment for the latest commit is queued; hosted rollout and live health remain unverified. |

## Safety and transaction semantics

- Minting only works when the selected contract exposes the configured mint method and authorizes the connected signer. Application feature flags cannot grant contract roles.
- TRC-20 withdrawal calls the selected token contract's `transfer(address,uint256)` method from the connected wallet; it is not a native TRX transfer.
- `TRON_TOKEN_WITHDRAW_ENABLED` controls whether the backend prepares TRC-20 withdrawals. `TRON_MINT_ENABLED`, `TRON_BURN_ENABLED`, `TRON_TRANSFER_ENABLED`, `TRON_TRANSFER_FROM_ENABLED`, and `TRON_APPROVE_ENABLED` control their respective preparation paths. Set a flag to `false` in Render to disable that feature; a missing flag retains the existing default-enabled behavior.
- `TRON_ALLOWED_CONTRACT_ADDRESSES`, when populated, restricts operations to the listed token contract addresses.
- Burn, transfer, transfer-from and approval are real contract calls. A UI submission is not treated as confirmation.
- A zero-value approval is supported as an allowance revocation.
- Simulated balance display/API paths have been removed from the application. Balance panels use the selected network's on-chain reads.
- Never put private keys, recovery passwords, RPC credentials or API keys into source code or logs.

## 9. Live TRC-20 read-path repair

- Added a standard TRC-20 ABI fallback when the configured node does not publish the contract ABI. This addresses the observed `contract.balanceOf is not a function` runtime failure for ordinary TRC-20 contracts.
- Added a backend test that checks the fallback ABI contains balance, allowance, metadata, transfer, approval and transfer-from methods.
- Live TRON history still depends on `TRON_API_URL` being a provider REST API root that supports `/v1/accounts/{address}/transactions` and `/v1/accounts/{address}/transactions/trc20`. The current Render logs show HTTP 404 from both endpoints, so the configured REST API URL must be corrected by the operator.
- Live contract overrides still require the configured default contract or an address in `TRON_ALLOWED_CONTRACT_ADDRESSES`. A 403 means the requested address is not currently permitted by that Render setting.
- Wallet connection/signing also requires `TRON_DAPP_URL` and `TRON_WALLET_CALLBACK_URL`; these keys were not present in the latest Render backend environment-variable name listing and must be added by the operator.
