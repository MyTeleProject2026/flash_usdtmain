# VexaWallet engineering milestones

All work stays on the existing `main` branch and preserves the current app architecture and five bottom-navigation tabs.

| Milestone | Scope implemented | Automated verification | Live verification still required |
|---|---|---|---|
| 1. Encrypted wallet backup and recovery | AES-256-GCM encryption, PBKDF2-SHA256 key derivation, authenticated per-user cloud backup save/read/delete endpoints, restore into local secure storage | Flutter backup encrypt/decrypt round-trip and tamper/invalid-input tests; backend backup controller ownership and payload validation tests | Run a real authenticated save → MongoDB read → restore cycle against the configured Render database |
| 2. Wallet authorization | Bind wallet signing to the prepared transaction hash, account, signer address, configured network and chain ID; reject expired, multi-contract, wrong-owner and mismatched operation requests | Node tests for authorization acceptance and rejection cases | Complete a wallet approval/rejection callback test with the configured wallet and test network |
| 3. Transaction confirmation | Verify transactions through the configured TRON node; only solidified SUCCESS receipts become confirmed; unknown receipt data remains pending and explicit execution errors fail | Node tests for SUCCESS, pending/unknown and failure receipt classification | Submit an authorized test-network transaction and verify its solidified receipt and persisted status |
| 4. Network configuration | Network, chain ID, RPC/API endpoints, contract allow-list and operation enable flags remain Render environment controlled; no source-code pinning to testnet or mainnet | Node tests for network enable/disable, HTTPS RPC, chain ID and invalid configuration | Verify the live Render environment against the intended test-network endpoint and contract |
| 5. Dedicated wallet operation pages | Separate Mint, Burn, Transfer, Transfer From, Approve, Send and TRC-20 Withdraw screens; operation hub; Home dashboard shortcuts; existing Home, Transfer, Allowance, Backup and History tabs retained | Flutter widget tests for each dedicated operation screen | Verify the flows on mobile/web using a funded test wallet and contracts with the required permissions |
| 6. Build and deployment gates | Render frontend build runs Flutter analysis, widget/unit tests and release web build; backend Docker image runs syntax/build checks and Node tests | Render build logs and test output | Confirm the latest frontend deployment is Live and backend deployment is healthy after the new gates run |

## Safety and transaction semantics

- Minting only works when the selected contract exposes the configured mint method and authorizes the connected signer. Application feature flags cannot grant contract roles.
- TRC-20 withdrawal calls the selected token contract's `transfer(address,uint256)` method from the connected wallet; it is not a native TRX transfer.
- `TRON_TOKEN_WITHDRAW_ENABLED` controls whether the backend prepares TRC-20 withdrawals. `TRON_MINT_ENABLED`, `TRON_BURN_ENABLED`, `TRON_TRANSFER_ENABLED`, `TRON_TRANSFER_FROM_ENABLED`, and `TRON_APPROVE_ENABLED` control their respective preparation paths. Set a flag to `false` in Render to disable that feature; a missing flag retains the existing default-enabled behavior.
- `TRON_ALLOWED_CONTRACT_ADDRESSES`, when populated, restricts operations to the listed token contract addresses.
- Burn, transfer, transfer-from and approval are real contract calls. A UI submission is not treated as confirmation.
- A zero-value approval is supported as an allowance revocation.
- Simulation balances remain clearly marked as simulated and are not transferable on-chain.
- Never put private keys, recovery passwords, RPC credentials or API keys into source code or logs.
